import { messageId, sameMessageView, toView, toViews } from '../core/message.js';
import { countNpcPhotos, hasPhotoSlot, isEmptyPhotoMessage, photoAttemptActive, photoOf } from '../core/character-photo.js';
import { isSpeakableText, speakTextHash, voiceAttemptActive, voiceFileUrl, voiceOf } from '../core/voice.js';
import { pendingForSummary } from '../core/memory.js';
import { readUpTo } from '../core/read.js';
import { debitProactive, proactiveHistory, recentProactiveSpend, refundProactive } from '../core/proactive.js';
import { generatedPhotoUrl, userImageUrl } from '../core/image-path.js';
import { makeFileName, makeHeader, splitChat, hasSvyazMark, isSvyazFileName } from '../core/chatfile.js';
import { getCtx, isOpenInTavern, warn } from './ctx.js';
import { activePhotoIds, npcPhotoLimitFor, npcPhotoLimitInContext, photoLimitFor, photoLimitInContext } from './character-photos.js';
import { isSendingOutgoing, withBrowserLock } from './browser-lock.js';
import { fileIsOpenInTavern } from './chat-guard.js';
import { getStory } from './story-storage.js';

const HISTORY_HASH_OFFSET = 2166136261;
const HISTORY_HASH_PRIME = 16777619;

function addReplyChoices(messages, choices) {
    if (!choices?.length || !messages.length || messages.at(-1).is_user) return;
    const last = messages.at(-1);
    messages[messages.length - 1] = { ...last, extra: { ...last.extra, svyazChoices: choices } };
}

function withoutReplyChoices(message) {
    if (!message?.extra || !Object.hasOwn(message.extra, 'svyazChoices')) return message;
    const extra = { ...message.extra };
    delete extra.svyazChoices;
    return { ...message, extra };
}

const conversations = new Map();
const draftsByAvatar = new Map();
const openingByAvatar = new Map();
const cacheKey = (avatar, file) => JSON.stringify([avatar, file]);
const messageListeners = new Set();
const writeListeners = new Set();

export function onConversationMessage(listener) {
    messageListeners.add(listener);
}

export function onConversationWritten(listener) {
    writeListeners.add(listener);
}

function conversationWritten(snapshot) {
    for (const listener of writeListeners) {
        try {
            listener(snapshot);
        } catch {
            warn('не удалось отправить сигнал о записи переписки');
        }
    }
}

function messageWritten(avatar) {
    for (const listener of messageListeners) {
        try {
            listener(avatar);
        } catch {
            warn('не удалось отправить сигнал о записи сообщения');
        }
    }
}

function opportunityFor(token, count) {
    let hash = HISTORY_HASH_OFFSET;
    for (const symbol of token) hash = Math.imul(hash ^ symbol.codePointAt(0), HISTORY_HASH_PRIME);
    return `${count}:${(hash >>> 0).toString(16)}`;
}

export function newMessageId() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function post(url, body, { onUncertain, signal } = {}) {
    signal?.throwIfAborted();
    const options = {
        method: 'POST',
        headers: getCtx().getRequestHeaders(),
        body: JSON.stringify(body),
        cache: 'no-cache',
        ...(signal && { signal }),
    };
    let response;
    try {
        response = await fetch(url, options);
    } catch (error) {
        onUncertain?.();
        throw error;
    }
    if (!response.ok) {
        if (response.status === 408 || response.status >= 500) onUncertain?.();
        throw new Error(`${url}: HTTP ${response.status}`);
    }
    try {
        return await response.json();
    } catch (error) {
        onUncertain?.();
        throw error;
    }
}

class ChatListError extends Error {
    constructor(mayBeMissingDirectory) {
        super('Не удалось получить список переписок SillyTavern.');
        this.mayBeMissingDirectory = mayBeMissingDirectory;
    }
}

async function listFiles(avatar, { allowMissing = false, signal } = {}) {
    const chats = await post('/api/characters/chats', { avatar_url: avatar, simple: true }, { signal });
    if (!Array.isArray(chats)) {
        // ST 1.19 возвращает этот ответ и для отсутствующей папки, и при сбое чтения.
        if (allowMissing && chats?.error === true) return [];
        throw new ChatListError(chats?.error === true);
    }
    return chats.map(chat => chat?.file_id).filter(isSvyazFileName).sort();
}

async function readFile(avatar, file, signal) {
    const data = await post('/api/chats/get', { avatar_url: avatar, file_name: file }, { signal });
    if (signal && !Array.isArray(data)) throw new Error('некорректный ответ при чтении переписки');
    return splitChat(data);
}

function withWriteLock(avatar, write) {
    return withBrowserLock(`svyaz-chat:${avatar}`, 'writes', write);
}

function fileWasReplaced(header, freshHeader) {
    const previousIntegrity = header.chat_metadata.integrity;
    const freshIntegrity = freshHeader.chat_metadata.integrity;
    return (header.create_date && freshHeader.create_date && header.create_date !== freshHeader.create_date)
        || (previousIntegrity && freshIntegrity && previousIntegrity !== freshIntegrity);
}

function conversationFor(avatar, file, chat) {
    let { header, messages, hasFile = true } = chat;
    let fileReplaced = false;
    let unsaved = [];
    let queue = Promise.resolve();
    let operations = 0;
    let holders = 0;
    const firstName = file;
    const key = cacheKey(avatar, firstName);

    function forgetDraft() {
        if (draftsByAvatar.get(avatar) === conversation) draftsByAvatar.delete(avatar);
    }

    function forgetIfIdle() {
        if (holders || operations || unsaved.length) return;
        forgetDraft();
        const currentKey = cacheKey(avatar, file);
        if (conversations.get(currentKey) === conversation) conversations.delete(currentKey);
    }

    function finishOperation() {
        operations -= 1;
        forgetIfIdle();
    }

    function enqueue(task) {
        operations += 1;
        const operation = queue.then(task);
        queue = operation.then(finishOperation, finishOperation);
        return operation;
    }

    function checkActiveFile() {
        if (isOpenInTavern({ file, avatar })) {
            throw new Error('файл переписки открыт в обычном чате SillyTavern');
        }
    }

    function snapshot() {
        return hasFile ? { avatar, file, header, messages } : null;
    }

    function notifyWrite() {
        if (writeListeners.size) conversationWritten(snapshot());
    }

    async function writeFile(prepare, { onUncertain, requireIdle = false } = {}) {
        const [opened, sending] = await Promise.all([
            fileIsOpenInTavern({ file, avatar }),
            requireIdle && isSendingOutgoing(avatar),
        ]);
        if (opened) throw new Error('файл переписки открыт в обычном чате SillyTavern');
        if (sending) return false;
        checkActiveFile();
        const change = prepare();
        if (!change) return false;
        const { header: nextHeader = header, messages: prepared = messages } = change;
        let nextMessages = prepared;
        if (prepared !== messages && prepared.some(message => message?.extra?.svyazChoices)) {
            const lastIndex = prepared.findLastIndex(message => message && !message.is_system);
            nextMessages = prepared.map((message, index) =>
                index === lastIndex && !message.is_user ? message : withoutReplyChoices(message));
        }
        await post('/api/chats/save', {
            avatar_url: avatar, file_name: file, chat: [nextHeader, ...nextMessages], force: true,
        }, { onUncertain });
        hasFile = true;
        forgetDraft();
        header = nextHeader;
        messages = nextMessages;
        notifyWrite();
        return true;
    }

    function savedViews() {
        return toViews(messages, location.origin);
    }

    function save({ replyTo, positionalTarget, retryId, photoEntry, reconciliationId, choices } = {}) {
        return withWriteLock(avatar, async () => {
            checkActiveFile();
            const pending = unsaved;
            const fresh = await refresh({ chooseName: true });
            if (replyTo != null) {
                if (!fresh) return null;
                const views = savedViews();
                const target = views.find(view => view.isUser && view.id === replyTo);
                const shifted = positionalTarget && !sameMessageView(positionalTarget, target);
                if (!target || shifted || readUpTo(views).has(replyTo)) return null;
            }
            if (!fresh) throw new Error('файл переписки изменился');
            if (photoEntry && !await canReservePhoto()) {
                unsaved = unsaved.filter(entry => entry !== photoEntry);
            }
            checkActiveFile();
            const writable = retryId == null
                ? unsaved.filter(entry => !entry.uncertain && !entry.prepareImage)
                : unsaved.filter(entry => messageId(entry.message) === retryId);
            if (writable.length) {
                const batch = writable.map(entry => entry.message);
                addReplyChoices(batch, choices);
                const nextMessages = [...messages, ...batch];
                const persona = writable.findLast(entry => entry.message.is_user && entry.persona)?.persona;
                const nextMood = reconciliationId && writable.some(entry => !entry.message.is_user)
                    ? moodAfterReply(reconciliationId) : undefined;
                const fields = { ...(persona && { persona }), ...(nextMood && { mood: nextMood }) };
                const nextHeader = persona || nextMood ? svyazHeader(fields) : header;
                const onUncertain = () => {
                    for (const entry of writable) entry.uncertain = true;
                };
                await writeFile(() => ({ header: nextHeader, messages: nextMessages }), { onUncertain });
                const written = new Set(writable);
                unsaved = unsaved.filter(entry => !written.has(entry));
            }
            const remaining = new Set(unsaved);
            const recorded = new Map(messages.map(message => [messageId(message), message]));
            const confirmedIds = pending.filter(entry => !remaining.has(entry) && recorded.has(messageId(entry.message)))
                .map(entry => messageId(entry.message));
            const confirmedMessages = confirmedIds.map(id => recorded.get(id));
            if (!writable.length && confirmedIds.length) notifyWrite();
            if (writable.length) messageWritten(avatar);
            return { confirmedIds, confirmedMessages };
        });
    }

    function views() {
        const failed = new Map(unsaved.map(entry => [messageId(entry.message), entry]));
        return toViews([...messages, ...unsaved.map(entry => entry.message)], location.origin).map(view => {
            const entry = failed.get(view.id);
            if (!entry) return view;
            return { ...view, state: 'failed', ...(entry.prepareImage && { previewFile: entry.imageFile }) };
        });
    }

    async function prepareImage(entry) {
        checkActiveFile();
        const url = await entry.prepareImage();
        const extra = { ...entry.message.extra, media: [{ url, type: 'image', source: 'upload' }] };
        entry.message = { ...entry.message, extra };
        entry.prepareImage = undefined;
        entry.imageFile = undefined;
    }

    function useName(name) {
        if (name === file) return;
        const oldKey = cacheKey(avatar, file);
        if (conversations.get(oldKey) === conversation) conversations.delete(oldKey);
        file = name;
        conversations.set(cacheKey(avatar, file), conversation);
    }

    function useFile(name, fresh) {
        useName(name);
        hasFile = true;
        forgetDraft();
        header = fresh.header;
        messages = fresh.messages;
        const savedIds = new Set(messages.map(messageId));
        unsaved = unsaved.filter(entry => !savedIds.has(messageId(entry.message)));
    }

    async function refresh({ chooseName = false, findExisting = false, allowMissing = true, requireSameFile = false, signal } = {}) {
        signal?.throwIfAborted();
        if (hasFile) {
            const fresh = await readFile(avatar, file, signal);
            if (!hasSvyazMark(fresh.header)) return false;
            // Фоновое перечитывание может заметить замену раньше, чем пользователь запросит удаление.
            if (fileWasReplaced(header, fresh.header)) fileReplaced = true;
            if (requireSameFile && fileReplaced) return false;
            useFile(file, fresh);
            return true;
        }
        if (!unsaved.length && !findExisting) return true;
        const listed = new Set(await listFiles(avatar, { allowMissing, signal }));
        for (const candidate of listed) {
            const fresh = await readFile(avatar, candidate, signal);
            if (hasSvyazMark(fresh.header)) {
                if (requireSameFile) return false;
                useFile(candidate, fresh);
                return true;
            }
        }
        if (!chooseName) return true;
        for (let suffix = 1; ; suffix += 1) {
            const candidate = suffix === 1 ? firstName : `${firstName} (${suffix})`;
            if (listed.has(candidate)) continue;
            const fresh = await readFile(avatar, candidate, signal);
            if (hasSvyazMark(fresh.header)) {
                useFile(candidate, fresh);
                return true;
            }
            if (!fresh.header && !fresh.messages.length) {
                useName(candidate);
                return true;
            }
        }
    }

    function append(messageOrPrepare, { retryOnFailure = true, replyTo, positionalTarget, imageFile, upload,
        persona, reconciliationId, choices } = {}) {
        return enqueue(async () => {
            const prepared = typeof messageOrPrepare === 'function' ? await messageOrPrepare() : messageOrPrepare;
            const isBatch = Array.isArray(prepared);
            const batch = (isBatch ? prepared : [prepared]).map(message => messageId(message) ? message
                : { ...message, extra: { ...message.extra, svyazId: newMessageId() } });
            if (!batch.length) return { messages: [], confirmedIds: [] };
            const entries = batch.map(message => ({ message, uncertain: false }));
            if (persona) {
                const outgoing = entries.findLast(entry => entry.message.is_user);
                if (outgoing) outgoing.persona = { name: persona.userName, description: persona.persona ?? '' };
            }
            const photoEntry = entries.find(entry => photoOf(entry.message)?.state === 'pending');
            if (imageFile) Object.assign(entries[0], { imageFile, prepareImage: upload });
            unsaved.push(...entries);
            function removeBatch() {
                const discarded = new Set(entries);
                unsaved = unsaved.filter(entry => !discarded.has(entry));
            }
            try {
                if (imageFile) await prepareImage(entries[0]);
                const saved = await save({ replyTo, positionalTarget, photoEntry, reconciliationId, choices });
                if (!saved) {
                    removeBatch();
                    return null;
                }
                const { confirmedIds, confirmedMessages } = saved;
                const batchIds = new Set(batch.map(messageId));
                const writtenBatch = confirmedMessages.filter(message => batchIds.has(messageId(message)));
                if (!writtenBatch.length && photoEntry) return { views: views(), photoSkipped: true };
                return isBatch ? { messages: writtenBatch, confirmedIds, views: views() }
                    : { message: writtenBatch[0] ?? entries[0].message, confirmedIds, views: views() };
            } catch (error) {
                if (!retryOnFailure) removeBatch();
                throw error;
            }
        });
    }

    function withFreshFile(task, { create = false, allowEmpty = create, allowMissing = true } = {}) {
        return enqueue(() => withWriteLock(avatar, async () => {
            checkActiveFile();
            if (!await refresh({ findExisting: true, chooseName: create, allowMissing }) || (!hasFile && !allowEmpty)) return false;
            checkActiveFile();
            return task();
        }));
    }

    function proactiveState({ allowEmpty = false } = {}) {
        if (!allowEmpty && !hasFile) return null;
        const chat = messages.filter(message => !message.is_system);
        if (!allowEmpty && !chat.length) return null;
        const token = JSON.stringify(chat.map(message => [Boolean(message.is_user), messageId(message)
            ?? [message.send_date, message.mes, message.name]]));
        const { proactive, persona } = header.chat_metadata.svyaz;
        const history = proactiveHistory(chat, proactive);
        return {
            ...history, token, opportunity: opportunityFor(token, chat.length),
            legacySpend: !proactive?.spent && Object.keys(history.ledger.spent).length > 0,
            unsaved: unsaved.length > 0,
            persona: {
                userName: persona?.name || chat.findLast(message => message.is_user)?.name || header.user_name,
                persona: typeof persona?.description === 'string' ? persona.description : '',
            },
        };
    }

    function migrateProactiveSpend() {
        return mergeFile(() => {
            const state = proactiveState();
            if (!state?.legacySpend) return;
            const proactive = { ...state.ledger, spent: recentProactiveSpend(state.ledger, Date.now()) };
            return { header: svyazHeader({ proactive }) };
        });
    }

    async function reserveProactive(expected, authorize, { allowEmpty = false, background = true } = {}) {
        let attempt;
        try {
            const wrote = await withFreshFile(() => writeFile(() => {
                const state = proactiveState({ allowEmpty });
                if (!state || state.unsaved || state.token !== expected.token
                    || state.ledger.attempt?.id !== expected.ledger.attempt?.id) return;
                const request = authorize(state);
                if (!request) return;
                const proactive = debitProactive(state.ledger, { ...request, id: newMessageId() });
                if (!proactive) return;
                attempt = proactive.attempt;
                return { header: svyazHeader({ proactive }) };
            }, { requireIdle: true }), { create: allowEmpty, allowMissing: !background });
            return wrote ? attempt : null;
        } catch (error) {
            if (attempt) {
                await releaseProactive(attempt.id).catch(() => warn('не удалось отменить резерв проактивного запроса'));
            }
            if (background && error instanceof ChatListError) return null;
            throw error;
        }
    }

    function releaseProactive(attemptId) {
        return mergeFile(() => {
            const ledger = header.chat_metadata.svyaz.proactive;
            const proactive = ledger && refundProactive(ledger, attemptId);
            if (proactive) return { header: svyazHeader({ proactive }) };
        });
    }

    function appendProactive(batch, token, attemptId, sendDates, reconciliationId, choices) {
        return withFreshFile(async () => {
            const photo = batch.find(message => photoOf(message)?.state === 'pending');
            const allowed = photo && !await canReservePhoto(messageId(photo))
                ? batch.filter(message => message !== photo)
                : batch;
            let written;
            try {
                const wrote = await writeFile(() => {
                    const state = proactiveState();
                    if (!state || state.unsaved || state.token !== token || state.ledger.attempt?.id !== attemptId) return;
                    const dates = sendDates(state);
                    if (!dates.length || !allowed.length) return;
                    const deliveredAt = Date.now();
                    written = allowed.slice(0, dates.length).map((message, index) => ({
                        ...message, send_date: new Date(dates[index]).toISOString(),
                        ...(message.extra.svyazProactive === 'catchUp' && {
                            extra: { ...message.extra, svyazProactiveDeliveredAt: deliveredAt },
                        }),
                    }));
                    addReplyChoices(written, choices);
                    const nextMood = moodAfterReply(reconciliationId);
                    return { messages: [...messages, ...written], header: nextMood ? svyazHeader({ mood: nextMood }) : header };
                }, { requireIdle: true });
                if (!wrote) return null;
            } catch (error) {
                if (!written || !await refresh().catch(() => false)) throw error;
                const freshIds = new Set(messages.map(messageId));
                if (!written.every(message => freshIds.has(messageId(message)))) throw error;
                notifyWrite();
            }
            const writtenIds = new Set(written.map(messageId));
            const recorded = messages.filter(message => writtenIds.has(messageId(message)));
            messageWritten(avatar);
            return { messages: recorded, views: views() };
        });
    }

    function mergeFile(update) {
        return withFreshFile(async () => {
            const change = await update();
            if (!change) return false;
            return writeFile(() => change);
        });
    }

    async function quotaHasSlot(ownPhotoId, ownNpcPhotoId, npc = false) {
        const activeIds = await activePhotoIds();
        if (!activeIds) return false;
        const limit = npc ? npcPhotoLimitInContext() : photoLimitInContext({ avatar, file });
        const now = Date.now();
        const npcPhotos = countNpcPhotos(getStory(avatar), now, ownNpcPhotoId);
        return hasPhotoSlot(messages, limit - npcPhotos, activeIds, now, ownPhotoId);
    }

    async function canReservePhoto(retryPhotoId) {
        if (!await photoLimitFor({ avatar, file })) return false;
        return quotaHasSlot(retryPhotoId);
    }

    async function hasReplyPhotoSlot() {
        if (!await photoLimitFor({ avatar, file })) return false;
        return withFreshFile(() => quotaHasSlot()).catch(() => false);
    }

    function unchangedMessage(expected) {
        const id = messageId(expected);
        if (!id) return;
        const matches = messages.filter(message => messageId(message) === id);
        const [current] = matches;
        if (matches.length === 1
            && JSON.stringify(withoutReplyChoices(current)) === JSON.stringify(withoutReplyChoices(expected))) return current;
    }

    function unchangedEmptyPhoto(expected) {
        // Снимок включает attemptId, поэтому запоздалый результат не заменит повтор.
        const current = unchangedMessage(expected);
        if (current && isEmptyPhotoMessage(current)) return current;
    }

    function replaceMessage(update) {
        return mergeFile(async () => {
            const changed = await update();
            if (changed) return { messages: messages.map(message =>
                messageId(message) === messageId(changed) ? changed : message) };
        });
    }

    function replacePhoto(expected, update) {
        return replaceMessage(() => {
            const current = unchangedEmptyPhoto(expected);
            if (current) return update(current);
        });
    }

    async function startPhoto(expected) {
        let started;
        try {
            const wrote = await replacePhoto(expected, async current => {
                const photo = photoOf(current);
                if (photo?.state !== 'pending' || !await quotaHasSlot(messageId(current))) return;
                const svyazPhoto = { ...photo, startedAt: Date.now(), attemptId: photo.attemptId || newMessageId() };
                started = { ...current, extra: { ...current.extra, svyazPhoto } };
                return started;
            });
            if (wrote) return started;
        } catch (error) {
            // POST мог сохранить новый срок без подтверждения.
            if (started && await conversation.refresh().catch(() => false) && unchangedEmptyPhoto(started)) return started;
            throw error;
        }
    }

    async function retryPhoto(id) {
        const expected = messages.find(message => messageId(message) === id);
        let pending;
        const wrote = await replacePhoto(expected, async current => {
            const photo = photoOf(current);
            if (!photo || photo.state === 'done' || photoAttemptActive(photo) || !await canReservePhoto(id)) return;
            const svyazPhoto = { prompt: photo.prompt, state: 'pending', startedAt: Date.now(), attemptId: newMessageId() };
            pending = { ...current, extra: { ...current.extra, svyazPhoto } };
            return pending;
        });
        if (wrote) return pending;
    }

    function finishPhoto(expected, url, generatedAt) {
        const photo = photoOf(expected);
        if (photo?.state !== 'pending') return false;
        const valid = generatedPhotoUrl(url, location.origin);
        return replacePhoto(expected, current => {
            const extra = {
                ...current.extra,
                svyazPhoto: { prompt: photo.prompt, state: valid ? 'done' : 'failed' },
            };
            if (valid) {
                extra.media = [{ url, type: 'image', source: 'generated' }];
                extra.svyazPhoto.generatedAt = generatedAt;
            }
            return { ...current, extra };
        });
    }

    function canRetryVoice(voice, allowOwnPending) {
        return voice && voice.state !== 'done' && (allowOwnPending || !voiceAttemptActive(voice));
    }

    function voiceRetryTarget(id, allowOwnPending) {
        const current = messages.find(message => messageId(message) === id);
        const voice = voiceOf(current, location.origin);
        if (canRetryVoice(voice, allowOwnPending)) return current;
    }

    function canStartVoice(expected) {
        return withFreshFile(async () => {
            const voice = voiceOf(unchangedMessage(expected), location.origin);
            return voice?.state === 'pending' && (!voice.attemptId || voiceAttemptActive(voice))
                && !await fileIsOpenInTavern({ file, avatar });
        });
    }

    function withVoiceState(current, voice, state) {
        return { ...current, extra: { ...current.extra, svyazVoice: { ...voice, state } } };
    }

    async function retryVoice(expected, allowOwnPending) {
        let pending;
        const wrote = await replaceMessage(() => {
            const current = unchangedMessage(expected);
            const voice = voiceOf(current, location.origin);
            if (!canRetryVoice(voice, allowOwnPending)) return;
            pending = withVoiceState(current, { ...voice, startedAt: Date.now(), attemptId: newMessageId() }, 'pending');
            return pending;
        });
        if (wrote) return pending;
    }

    function finishVoice(expected, url) {
        return replaceMessage(() => {
            const current = unchangedMessage(expected);
            const voice = voiceOf(current, location.origin);
            if (voice?.state !== 'pending') return;
            const valid = voiceFileUrl(url, messageId(current), location.origin);
            const changed = withVoiceState(current, voice, valid ? 'done' : 'failed');
            if (valid) changed.extra.media = [{ url, type: 'audio', source: 'generated' }];
            return changed;
        });
    }

    function findSpeakMessage(view) {
        const { speakId, speakPosition, speakSendDate } = view;
        if (!speakId) {
            const message = messages[speakPosition];
            if (!message || messageId(message) || message.send_date !== speakSendDate) return;
            const current = toView(message, speakPosition, location.origin);
            if (current?.canSpeak && sameMessageView(view, current)) return message;
            return;
        }
        // Если ST скопировал ID, дата защищает от записи в другую строку после удаления оригинала.
        let closest;
        let distance = Infinity;
        for (const [index, message] of messages.entries()) {
            if (messageId(message) !== speakId || message.send_date !== speakSendDate
                || message.mes !== view.text || !isSpeakableText(message)) continue;
            const offset = Math.abs(index - speakPosition);
            if (offset >= distance) continue;
            closest = message;
            distance = offset;
        }
        return closest;
    }

    function cachedSpeakUrl(message, textHash) {
        const cached = message.extra?.svyazSpeak;
        if (cached?.textHash !== textHash) return;
        return voiceFileUrl(cached.path, cached.fileId ?? messageId(message), location.origin, textHash);
    }

    function copySpeakUrl(view, textHash) {
        if (!view.speakId) return;
        for (const copy of messages) {
            if (messageId(copy) !== view.speakId || copy.mes !== view.text || !isSpeakableText(copy)) continue;
            const url = cachedSpeakUrl(copy, textHash);
            if (url) return url;
        }
    }

    function speakTarget(view) {
        const message = findSpeakMessage(view);
        if (!message) return;
        const textHash = speakTextHash(message.mes);
        const url = cachedSpeakUrl(message, textHash) || copySpeakUrl(view, textHash);
        return { message, textHash, url };
    }

    function readSpeak(view) {
        return withFreshFile(async () => {
            const target = speakTarget(view);
            if (!target || await fileIsOpenInTavern({ file, avatar })) return;
            const { textHash, url } = target;
            return { textHash, url };
        });
    }

    async function saveSpeak(view, fileId, path) {
        let url;
        await mergeFile(() => {
            const target = speakTarget(view);
            if (!target) return;
            const { message, textHash } = target;
            url = target.url || voiceFileUrl(path, fileId, location.origin, textHash);
            if (!url || target.url) return;
            const extra = { ...message.extra, svyazSpeak: { path, textHash, fileId } };
            const updated = { ...message, extra };
            return { messages: messages.map(entry => entry === message ? updated : entry) };
        });
        return url;
    }

    function memory() {
        const { summary, summaryResetId } = header.chat_metadata.svyaz;
        return { summary, summaryResetId };
    }

    function svyazHeader(fields) {
        const metadata = header.chat_metadata;
        return { ...header, chat_metadata: { ...metadata, svyaz: { ...metadata.svyaz, ...fields } } };
    }

    function mood() {
        return header.chat_metadata.svyaz.mood;
    }

    function moodAfterReply(id) {
        const state = mood();
        if (id && state?.reconciliationId === id) return { ...state, reconciliationId: undefined };
    }

    function changeMood(update, options) {
        return withFreshFile(() => {
            const previous = mood();
            const next = update(previous, savedViews());
            if (!next || JSON.stringify(next) === JSON.stringify(previous)) return false;
            return writeFile(() => ({ header: svyazHeader({ mood: next }) }));
        }, options);
    }

    function saveSummary(previous, pending, summary, { historyLength, summaryEvery }) {
        return mergeFile(() => {
            if (JSON.stringify(memory()) !== JSON.stringify(previous)) return;
            const fresh = pendingForSummary(savedViews(), previous.summary, historyLength, summaryEvery);
            const unchanged = pending.every((view, index) => sameMessageView(view, fresh[index]));
            if (!unchanged) return;
            return { header: svyazHeader({ summary }) };
        });
    }

    function resetSummary() {
        return mergeFile(() => {
            const svyaz = { ...header.chat_metadata.svyaz, summaryResetId: newMessageId() };
            delete svyaz.summary;
            return { header: { ...header, chat_metadata: { ...header.chat_metadata, svyaz } } };
        });
    }

    function saveCaptions(captions) {
        return mergeFile(() => {
            const views = savedViews();
            let viewIndex = 0;
            let changed = false;
            const nextMessages = messages.map(message => {
                if (message.is_system) return message;
                const view = views[viewIndex++];
                const captioned = captions.get(view.id);
                if (!view.isUser || view.caption || !captioned
                    || JSON.stringify(view.images) !== JSON.stringify(captioned.images)) return message;
                changed = true;
                return { ...message, extra: { ...message.extra, svyazCaption: captioned.caption } };
            });
            if (changed) return { messages: nextMessages };
        });
    }

    function retry(id) {
        return enqueue(async () => {
            const entry = unsaved.find(entry => messageId(entry.message) === id);
            if (entry?.prepareImage) await prepareImage(entry);
            const { confirmedIds } = await save({ retryId: id });
            return { confirmedIds, views: views() };
        });
    }

    async function refreshBeforeDeletion() {
        checkActiveFile();
        if (!await refresh({ findExisting: true, requireSameFile: true })) {
            const message = 'удаление отменено: файл переписки изменился';
            warn(message);
            throw new Error(message);
        }
        checkActiveFile();
    }

    function deleteMessage(id) {
        return enqueue(() => withWriteLock(avatar, async () => {
            await refreshBeforeDeletion();
            unsaved = unsaved.filter(entry => messageId(entry.message) !== id);
            const nextMessages = typeof id === 'number'
                ? messages.filter((_, index) => index !== id)
                : messages.filter(message => messageId(message) !== id);
            if (hasFile && nextMessages.length !== messages.length) {
                await writeFile(() => ({ header, messages: nextMessages }));
                messageWritten(avatar);
            }
            return views();
        }));
    }

    function clearMessages() {
        return enqueue(() => withWriteLock(avatar, async () => {
            await refreshBeforeDeletion();
            unsaved = [];
            if (hasFile) {
                const svyaz = { ...header.chat_metadata.svyaz, summaryResetId: newMessageId() };
                delete svyaz.summary;
                const nextHeader = { ...header, chat_metadata: { ...header.chat_metadata, svyaz } };
                await writeFile(() => ({ header: nextHeader, messages: [] }));
                messageWritten(avatar);
            }
            return [];
        }));
    }

    const flush = () => queue;

    function acquire() {
        holders += 1;
        conversations.set(cacheKey(avatar, file), conversation);
        if (!hasFile) draftsByAvatar.set(avatar, conversation);
        let released = false;
        function requireOpen() {
            if (released) throw new Error('переписка уже закрыта');
        }
        return {
            key,
            get file() { return file; },
            avatar,
            views() {
                requireOpen();
                return views();
            },
            count() {
                requireOpen();
                return messages.length + unsaved.length;
            },
            proactiveState,
            migrateProactiveSpend,
            reserveProactive,
            releaseProactive,
            appendProactive,
            refresh(options) {
                requireOpen();
                return conversation.refresh(options);
            },
            async append(messageOrPrepare, options) {
                requireOpen();
                return append(messageOrPrepare, options);
            },
            async deleteMessage(id) {
                requireOpen();
                return deleteMessage(id);
            },
            async clearMessages() {
                requireOpen();
                return clearMessages();
            },
            async retry(id) {
                requireOpen();
                return retry(id);
            },
            retryPhoto(id) {
                requireOpen();
                return retryPhoto(id);
            },
            hasPhotoSlot() {
                requireOpen();
                return hasReplyPhotoSlot();
            },
            withNpcPhotoSlot(ownNpcPhotoId, useSlot) {
                requireOpen();
                return withFreshFile(async () => {
                    if (await npcPhotoLimitFor() && await quotaHasSlot(undefined, ownNpcPhotoId, true)) return useSlot();
                    return false;
                }, { allowEmpty: true, allowMissing: false });
            },
            startPhoto(expected) {
                requireOpen();
                return startPhoto(expected);
            },
            finishPhoto(expected, url, generatedAt = Date.now()) {
                requireOpen();
                return finishPhoto(expected, url, generatedAt);
            },
            voiceRetryTarget(id, allowOwnPending) {
                requireOpen();
                return voiceRetryTarget(id, allowOwnPending);
            },
            retryVoice(expected, allowOwnPending) {
                requireOpen();
                return retryVoice(expected, allowOwnPending);
            },
            canStartVoice(expected) {
                requireOpen();
                return canStartVoice(expected);
            },
            finishVoice(expected, url) {
                requireOpen();
                return finishVoice(expected, url);
            },
            readSpeak(view) {
                requireOpen();
                return readSpeak(view);
            },
            saveSpeak(view, fileId, path) {
                requireOpen();
                return saveSpeak(view, fileId, path);
            },
            memory() {
                requireOpen();
                return memory();
            },
            mood() {
                requireOpen();
                return mood();
            },
            changeMood(update, options) {
                requireOpen();
                return changeMood(update, options);
            },
            saveSummary(previous, pending, summary, settings) {
                requireOpen();
                return saveSummary(previous, pending, summary, settings);
            },
            resetSummary() {
                requireOpen();
                return resetSummary();
            },
            saveCaptions(captions) {
                requireOpen();
                return saveCaptions(captions);
            },
            retain() {
                requireOpen();
                return acquire();
            },
            flush,
            release() {
                if (released) return;
                released = true;
                holders -= 1;
                forgetIfIdle();
            },
        };
    }

    const conversation = {
        acquire,
        snapshot,
        refresh(options) {
            return enqueue(() => refresh(options));
        },
    };
    return conversation;
}

// Каждое открытие перечитывает файл после всех отправок, поставленных в его очередь.
async function loadConversation(character, signal) {
    const avatar = character.avatar;
    const draft = draftsByAvatar.get(avatar);
    if (draft) {
        if (await draft.refresh({ allowMissing: false, findExisting: Boolean(signal), signal })) return draft;
        if (draftsByAvatar.get(avatar) === draft) draftsByAvatar.delete(avatar);
    }
    for (const file of await listFiles(avatar, { signal })) {
        const key = cacheKey(avatar, file);
        const cached = conversations.get(key);
        if (cached) {
            if (await cached.refresh({ signal })) return cached;
            conversations.delete(key);
            continue;
        }
        const chat = await readFile(avatar, file, signal);
        if (!hasSvyazMark(chat.header)) continue;
        return conversationFor(avatar, file, chat);
    }

    return null;
}

export async function readConversationSnapshot(character, signal) {
    const conversation = await loadConversation(character, signal);
    return conversation?.snapshot() ?? null;
}

function draftConversation(character) {
    const file = makeFileName();
    const header = makeHeader({ userName: getCtx().name1, characterName: character.name });
    return conversationFor(character.avatar, file, { header, messages: [], hasFile: false });
}

export async function openConversation(character, { existingOnly = false, background = false } = {}) {
    const avatar = character.avatar;
    const opening = openingByAvatar.get(avatar) ?? loadConversation(character);
    openingByAvatar.set(avatar, opening);
    try {
        let conversation;
        try {
            conversation = await opening;
        } catch (error) {
            if (background || !(error instanceof ChatListError) || !error.mayBeMissingDirectory) throw error;
        }
        conversation ??= existingOnly ? null : draftsByAvatar.get(avatar) ?? draftConversation(character);
        if (!conversation) return null;
        return conversation.acquire();
    } finally {
        if (openingByAvatar.get(avatar) === opening) openingByAvatar.delete(avatar);
    }
}

export async function withNpcPhotoSlot(character, ownNpcPhotoId, useSlot) {
    try {
        return await checkSlot();
    } catch (error) {
        if (!(error instanceof ChatListError) || !error.mayBeMissingDirectory) throw error;
        // В ST 1.19 запрос без имени файла создаёт каталог, если тот отсутствует.
        await withWriteLock(character.avatar, () => post('/api/chats/get', { avatar_url: character.avatar }));
        return checkSlot();
    }

    async function checkSlot() {
        const conv = await openConversation(character, { background: true });
        try {
            return await conv.withNpcPhotoSlot(ownNpcPhotoId, useSlot);
        } finally {
            conv.release();
        }
    }
}

// Храним путь из upload в том же виде, в котором ST ищет файл на диске.
export async function uploadImage(file, folder) {
    const ext = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' })[file.type];
    if (!ext) throw new Error('формат изображения не поддерживается');
    const b64 = await new Promise((res, rej) => {
        const fr = new FileReader();
        fr.onload = () => res(String(fr.result).split(',')[1] ?? '');
        fr.onerror = () => rej(fr.error);
        fr.readAsDataURL(file);
    });
    const d = await post('/api/images/upload', {
        image: b64, format: ext, ch_name: folder, filename: `svz_${Date.now()}`,
    });
    if (!userImageUrl(d?.path, location.origin)) throw new Error('сервер не вернул путь к пользовательскому изображению');
    return d.path;
}
