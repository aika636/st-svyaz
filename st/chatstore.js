import { messageId, sameMessageView, toViews } from '../core/message.js';
import { hasPhotoSlot, isEmptyPhotoMessage, photoOf } from '../core/character-photo.js';
import { pendingForSummary } from '../core/memory.js';
import { readUpTo } from '../core/read.js';
import { generatedPhotoUrl, userImageUrl } from '../core/image-path.js';
import { makeFileName, makeHeader, splitChat, hasSvyazMark, isSvyazFileName } from '../core/chatfile.js';
import { getCtx, isOpenInTavern } from './ctx.js';
import { activePhotoIds, photoLimitFor, photoLimitInContext } from './character-photos.js';

const conversations = new Map();
const draftsByAvatar = new Map();
const openingByAvatar = new Map();
const cacheKey = (avatar, file) => JSON.stringify([avatar, file]);

export function newMessageId() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function post(url, body, onUncertain) {
    const options = {
        method: 'POST',
        headers: getCtx().getRequestHeaders(),
        body: JSON.stringify(body),
        cache: 'no-cache',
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

async function listFiles(avatar) {
    const chats = await post('/api/characters/chats', { avatar_url: avatar, simple: true });
    return Array.isArray(chats) ? chats.map(chat => chat?.file_id).filter(isSvyazFileName).sort() : [];
}

const readFile = async (avatar, file) => splitChat(await post('/api/chats/get', { avatar_url: avatar, file_name: file }));

function withWriteLock(avatar, write) {
    const locks = globalThis.navigator?.locks;
    return locks ? locks.request(`svyaz-chat:${avatar}`, write) : write();
}

function conversationFor(avatar, file, chat) {
    let { header, messages, hasFile = true } = chat;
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

    async function writeFile(nextHeader, nextMessages, onUncertain) {
        await post('/api/chats/save', {
            avatar_url: avatar, file_name: file, chat: [nextHeader, ...nextMessages], force: true,
        }, onUncertain);
        hasFile = true;
        forgetDraft();
        header = nextHeader;
        messages = nextMessages;
    }

    function savedViews() {
        return toViews(messages, location.origin);
    }

    function save({ replyTo, positionalTarget, retryId, photoEntry } = {}) {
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
                const nextMessages = [...messages, ...writable.map(entry => entry.message)];
                await writeFile(header, nextMessages, () => {
                    for (const entry of writable) entry.uncertain = true;
                });
                const written = new Set(writable);
                unsaved = unsaved.filter(entry => !written.has(entry));
            }
            const remaining = new Set(unsaved);
            const ids = new Set(messages.map(messageId));
            return pending.filter(entry => !remaining.has(entry) && ids.has(messageId(entry.message)))
                .map(entry => messageId(entry.message));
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

    async function refresh({ chooseName = false, findExisting = false } = {}) {
        if (hasFile) {
            const fresh = await readFile(avatar, file);
            if (!hasSvyazMark(fresh.header)) return false;
            useFile(file, fresh);
            return true;
        }
        if (!unsaved.length && !findExisting) return true;
        const listed = new Set(await listFiles(avatar));
        for (const candidate of listed) {
            const fresh = await readFile(avatar, candidate);
            if (hasSvyazMark(fresh.header)) {
                useFile(candidate, fresh);
                return true;
            }
        }
        if (!chooseName) return true;
        for (let suffix = 1; ; suffix += 1) {
            const candidate = suffix === 1 ? firstName : `${firstName} (${suffix})`;
            if (listed.has(candidate)) continue;
            const fresh = await readFile(avatar, candidate);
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

    function append(messageOrPrepare, { retryOnFailure = true, replyTo, positionalTarget, imageFile, upload } = {}) {
        return enqueue(async () => {
            const prepared = typeof messageOrPrepare === 'function' ? await messageOrPrepare() : messageOrPrepare;
            const isBatch = Array.isArray(prepared);
            const batch = (isBatch ? prepared : [prepared]).map(message => messageId(message) ? message
                : { ...message, extra: { ...message.extra, svyazId: newMessageId() } });
            if (!batch.length) return { messages: [], confirmedIds: [] };
            const entries = batch.map(message => ({ message, uncertain: false }));
            const photoEntry = entries.find(entry => photoOf(entry.message)?.state === 'pending');
            if (imageFile) Object.assign(entries[0], { imageFile, prepareImage: upload });
            unsaved.push(...entries);
            function removeBatch() {
                const discarded = new Set(entries);
                unsaved = unsaved.filter(entry => !discarded.has(entry));
            }
            try {
                if (imageFile) await prepareImage(entries[0]);
                const confirmedIds = await save({ replyTo, positionalTarget, photoEntry });
                if (!confirmedIds) {
                    removeBatch();
                    return null;
                }
                const writtenBatch = batch.filter(message => confirmedIds.includes(messageId(message)));
                if (!writtenBatch.length && photoEntry) return { views: views(), photoSkipped: true };
                return isBatch ? { messages: writtenBatch, confirmedIds, views: views() }
                    : { message: entries[0].message, confirmedIds, views: views() };
            } catch (error) {
                if (!retryOnFailure) removeBatch();
                throw error;
            }
        });
    }

    function withFreshFile(task) {
        return enqueue(() => withWriteLock(avatar, async () => {
            checkActiveFile();
            if (!await refresh({ findExisting: true }) || !hasFile) return false;
            checkActiveFile();
            return task();
        }));
    }

    function mergeFile(update) {
        return withFreshFile(async () => {
            const change = await update();
            if (!change) return false;
            checkActiveFile();
            await writeFile(change.header ?? header, change.messages ?? messages);
            return true;
        });
    }

    async function quotaHasSlot(ownPhotoId) {
        const activeIds = await activePhotoIds();
        if (!activeIds) return false;
        activeIds.delete(ownPhotoId);
        const limit = photoLimitInContext({ avatar, file });
        return hasPhotoSlot(messages, limit, activeIds);
    }

    async function canReservePhoto(retryPhotoId) {
        if (!await photoLimitFor({ avatar, file })) return false;
        return quotaHasSlot(retryPhotoId);
    }

    async function hasReplyPhotoSlot() {
        if (!await photoLimitFor({ avatar, file })) return false;
        return withFreshFile(() => quotaHasSlot()).catch(() => false);
    }

    function unchangedEmptyPhoto(expected) {
        const id = messageId(expected);
        if (!id) return;
        const matches = messages.filter(message => messageId(message) === id);
        const [current] = matches;
        if (matches.length === 1 && isEmptyPhotoMessage(current)
            && JSON.stringify(current) === JSON.stringify(expected)) return current;
    }

    function replacePhoto(expected, update) {
        return mergeFile(async () => {
            const current = unchangedEmptyPhoto(expected);
            if (!current) return;
            const changed = await update(current);
            if (changed) return { messages: messages.map(message => message === current ? changed : message) };
        });
    }

    function canStartPhoto(expected) {
        return withFreshFile(() => {
            if (photoOf(unchangedEmptyPhoto(expected))?.state !== 'pending') return false;
            return quotaHasSlot(messageId(expected));
        });
    }

    async function retryPhoto(id) {
        const current = messages.find(message => messageId(message) === id);
        const photo = current && photoOf(current);
        if (!photo || photo.state === 'done') return;
        const pending = { ...current, extra: { ...current.extra, svyazPhoto: { prompt: photo.prompt, state: 'pending' } } };
        const wrote = await replacePhoto(current, async () => await canReservePhoto(id) && pending);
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

    function memory() {
        const { summary, summaryResetId } = header.chat_metadata.svyaz;
        return { summary, summaryResetId };
    }

    function memoryHeader(fields) {
        const metadata = header.chat_metadata;
        return { ...header, chat_metadata: { ...metadata, svyaz: fields } };
    }

    function saveSummary(previous, pending, summary, { historyLength, summaryEvery }) {
        return mergeFile(() => {
            if (JSON.stringify(memory()) !== JSON.stringify(previous)) return;
            const fresh = pendingForSummary(savedViews(), previous.summary, historyLength, summaryEvery);
            const unchanged = pending.every((view, index) => sameMessageView(view, fresh[index]));
            if (!unchanged) return;
            return { header: memoryHeader({ ...header.chat_metadata.svyaz, summary }) };
        });
    }

    function resetSummary() {
        return mergeFile(() => {
            const svyaz = { ...header.chat_metadata.svyaz, summaryResetId: newMessageId() };
            delete svyaz.summary;
            return { header: memoryHeader(svyaz) };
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
            return { confirmedIds: await save({ retryId: id }), views: views() };
        });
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
            refresh() {
                requireOpen();
                return conversation.refresh();
            },
            async append(messageOrPrepare, options) {
                requireOpen();
                return append(messageOrPrepare, options);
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
            canStartPhoto(expected) {
                requireOpen();
                return canStartPhoto(expected);
            },
            finishPhoto(expected, url, generatedAt = Date.now()) {
                requireOpen();
                return finishPhoto(expected, url, generatedAt);
            },
            memory() {
                requireOpen();
                return memory();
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
        refresh() {
            return enqueue(refresh);
        },
    };
    return conversation;
}

// Каждое открытие перечитывает файл после всех отправок, поставленных в его очередь.
async function loadConversation(character) {
    const avatar = character.avatar;
    const draft = draftsByAvatar.get(avatar);
    if (draft) {
        if (await draft.refresh()) return draft;
        if (draftsByAvatar.get(avatar) === draft) draftsByAvatar.delete(avatar);
    }
    for (const file of await listFiles(avatar)) {
        const key = cacheKey(avatar, file);
        const cached = conversations.get(key);
        if (cached) {
            if (await cached.refresh()) return cached;
            conversations.delete(key);
            continue;
        }
        const chat = await readFile(avatar, file);
        if (!hasSvyazMark(chat.header)) continue;
        return conversationFor(avatar, file, chat);
    }

    const file = makeFileName();
    const header = makeHeader({ userName: getCtx().name1, characterName: character.name });
    return conversationFor(avatar, file, { header, messages: [], hasFile: false });
}

export async function openConversation(character) {
    const avatar = character.avatar;
    const opening = openingByAvatar.get(avatar) ?? loadConversation(character);
    openingByAvatar.set(avatar, opening);
    try {
        const conversation = await opening;
        return conversation.acquire();
    } finally {
        if (openingByAvatar.get(avatar) === opening) openingByAvatar.delete(avatar);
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
