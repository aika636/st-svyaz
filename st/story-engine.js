// Движок сюжетных НПС-диалогов и внутрисюжетных уведомлений для каждого персонажа.
import {
    emptyStory, normalizeStory, buildCharacterDigest, normalizeCustomEnding,
    buildStoryStartPrompt, buildNpcReplyPrompt, buildStoryEventPrompt,
    parseStoryPacket, applyStoryPacket, appendUserNpcMessage, npcMessageBlockReason, genreMeta,
    deleteNpcMessage, clearNpcMessages, removeNpc,
    createCheckpoint, restoreCheckpoint, toggleTask, canStartStoryEvent, canApplyNpcState, matchesCallStory,
} from '../core/story.js';
import {
    BUILTIN_SCENARIOS, normalizeScenario, buildStoryFromScenario, importScenarioJson, SCENARIO_SCHEMA_VERSION,
} from '../core/scenarios.js';
import { STORY_GRAPH_VERSION } from '../core/story-graph.js';
import { dayKey } from '../core/time.js';
import { npcPhotoUsage, photoAttemptActive } from '../core/character-photo.js';
import { generatedPhotoUrl } from '../core/image-path.js';
import { getCtx, getSettings, log, proactiveSettingsKey, refreshProactiveSettings, toast, warn } from './ctx.js';
import { generateReply } from './generate.js';
import { newMessageId, openConversation, withNpcPhotoSlot } from './chatstore.js';
import { withReplyLock } from './browser-lock.js';
import { fileIsOpenInTavern } from './chat-guard.js';
import { currentPhotoPromptStyle, generateNpcPhoto, mediaChannel, npcPhotoLimitFor, reservePhoto } from './character-photos.js';
import { getStory, storyStorageKey, withStoryLock } from './story-storage.js';

export { getStory } from './story-storage.js';

const SCENARIOS_KEY = 'svz_custom_scenarios_v1';
const SCENARIOS_BACKUP_KEY = `${SCENARIOS_KEY}_backup`;
const listeners = new Set();
const busyChars = new Set();
const busyListeners = new Set();

function setStoryBusy(avatar, busy) {
    if (!avatar) return;
    if (busy) busyChars.add(avatar);
    else busyChars.delete(avatar);
    for (const fn of busyListeners) {
        try { fn(avatar, busy); } catch { /* ignore */ }
    }
}

export function onStoryBusyChanged(fn) {
    busyListeners.add(fn);
    return () => busyListeners.delete(fn);
}

function writeStory(story, previous, counterChanges) {
    if (!story?.avatar) return story;
    const clean = normalizeStory(story, story.avatar, story.charName);
    const now = Date.now();
    // У старых историй готовое фото могло храниться только в самом сообщении.
    const previousPhotos = npcPhotoUsage({ npcs: previous.npcs }, now);
    const spent = new Map([...previousPhotos, ...npcPhotoUsage(clean, now)]);
    clean.npcPhotoSpend = [...spent.values()];
    try {
        localStorage.setItem(storyStorageKey(clean.avatar), JSON.stringify(clean));
    } catch { /* квота localStorage */ }
    for (const fn of listeners) {
        try { fn(clean, counterChanges); } catch { /* не ломаем подписчиков */ }
    }
    return clean;
}

export function saveStory(story) {
    return updateStory(story.avatar, previous => ({
        ...story, npcPhotoSpend: [...previous.npcPhotoSpend, ...(story.npcPhotoSpend ?? [])],
    }), story.charName);
}

export function updateStory(avatar, updater, charName = '', lockOptions) {
    return withStoryLock(avatar, () => {
        const cur = getStory(avatar, charName);
        const next = typeof updater === 'function' ? updater(cur) : { ...cur, ...updater };
        return writeStory(next, cur);
    }, lockOptions);
}

export function resetStory(avatar, charName = '') {
    const fresh = { ...emptyStory(avatar, charName), restorationId: newMessageId() };
    return saveStory(fresh);
}

export function markNpcRead(avatar, npcId) {
    return updateStory(avatar, st => {
        const npc = st.npcs.find(n => n.id === npcId);
        if (npc) npc.unread = 0;
        return st;
    });
}

export function removeStoryClue(avatar, clueId) {
    return updateStory(avatar, st => ({
        ...st,
        clues: st.clues.filter(c => c.id !== clueId),
    }));
}

export function deleteStoryNpcMessage(avatar, npcId, msgId) {
    return updateStory(avatar, st => deleteNpcMessage(st, npcId, msgId));
}

export function clearStoryNpcMessages(avatar, npcId) {
    return updateStory(avatar, st => clearNpcMessages(st, npcId));
}

export function removeStoryNpc(avatar, npcId) {
    return updateStory(avatar, st => removeNpc(st, npcId));
}

export function onStoryChanged(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

export function isStoryBusy(avatar) {
    return busyChars.has(avatar);
}

async function mainViewsFor(character) {
    let conv;
    try {
        conv = await openConversation(character, { existingOnly: true });
        return conv ? conv.views() : [];
    } catch {
        return [];
    } finally {
        conv?.release();
    }
}

async function callStoryModel(messages, character, userName, maxTokensOverride = 0, request = {}) {
    const settings = getSettings();
    const maxTokens = Math.max(maxTokensOverride || 0, 2400, Math.min(4096, (settings.maxTokens || 1000) * 4));
    return await generateReply(messages, {
        profileId: settings.profileId,
        maxTokens,
        lowReasoning: true,
        charName: character?.name || 'Мастер',
        userName: userName || 'Игрок',
        ...request,
    });
}

function appendStrictJsonHint(prompt, hint) {
    return prompt.map((m, idx) => (idx === prompt.length - 1
        ? { ...m, content: `${m.content}\n\n${hint}` }
        : m));
}

async function withNpcPhotoQuota(character, useSlot, ownPhotoId) {
    try {
        if (!globalThis.navigator?.locks && !globalThis.indexedDB) return false;
        if (!await npcPhotoLimitFor()) return false;
        return await withNpcPhotoSlot(character, ownPhotoId, useSlot);
    } catch {
        return false;
    }
}

async function npcPhotoStyle(character) {
    return await withNpcPhotoQuota(character, () =>
        withStoryLock(character.avatar, currentPhotoPromptStyle, { required: true })) || undefined;
}

function findNpcPhoto(story, target) {
    if (story.mode !== 'story' || story.restorationId !== target.restorationId) return null;
    const npc = story.npcs.find(contact => contact.id === target.npcId);
    const message = npc?.messages.find(entry => entry.id === target.id);
    if (!message?.photo || message.photo.attemptId !== target.attemptId) return null;
    return { story, npc, message };
}

function announceNpcPhoto(avatar, npcId) {
    mediaChannel()?.postMessage({ npcPhotoAvatar: avatar, npcId });
}

function npcPhotoTarget(story, npcId, message) {
    return { npcId, id: message.id, restorationId: story.restorationId, attemptId: message.photo.attemptId };
}

async function runNpcPhoto(character, target, prompt, releasePhoto) {
    const { avatar, name } = character;
    let url;
    try {
        try {
            url = await generateNpcPhoto(prompt, authorize);
        } catch {
            log('генерация фото НПС завершилась ошибкой');
        }
        await updateStory(avatar, finish, name, { required: true });
        announceNpcPhoto(avatar, target.npcId);
    } finally {
        releasePhoto();
    }

    function finish(story) {
        const current = findNpcPhoto(story, target);
        if (current?.message.photo.state !== 'pending') return null;
        const ready = url && !npcMessageBlockReason(story, current.npc);
        const photo = current.message.photo;
        photo.state = ready ? 'ready' : 'failed';
        photo.url = ready ? url : '';
        if (ready) photo.generatedAt = Date.now();
        return story;
    }

    async function authorize(invokeImagine) {
        let imageRequest;
        await withNpcPhotoQuota(character, () => withStoryLock(avatar, () => {
            imageRequest = Promise.resolve(invokeImagine(debit));
            void imageRequest.catch(() => {});
            announceNpcPhoto(avatar, target.npcId);
            return true;
        }, { required: true }), target.id);
        return imageRequest;

        function debit() {
            const story = getStory(avatar, name);
            const current = findNpcPhoto(story, target);
            if (!maySendPhoto(current)) return false;
            const chargedAt = Date.now();
            current.message.photo.startedAt = chargedAt;
            current.message.photo.chargedAt = chargedAt;
            story.npcPhotoSpend.push({ attemptId: target.attemptId, chargedAt });
            writeStory(story, story);

            // Сверяем запись синхронно перед вызовом ST и под той же блокировкой, что и откат.
            const latestStory = getStory(avatar, name);
            const latest = findNpcPhoto(latestStory, target);
            const recorded = latestStory.npcPhotoSpend.some(entry => entry.attemptId === target.attemptId && entry.chargedAt === chargedAt);
            if (recorded && maySendPhoto(latest) && latest.message.photo.chargedAt === chargedAt) return true;
            if (recorded) {
                latestStory.npcPhotoSpend = latestStory.npcPhotoSpend.filter(entry => entry.attemptId !== target.attemptId);
                writeStory(latestStory, latestStory);
            }
            return false;
        }
    }
}

function maySendPhoto(current) {
    return current?.message.photo.state === 'pending' && !npcMessageBlockReason(current.story, current.npc);
}

async function queueNpcPhoto(character, story, npcId, message) {
    const releasePhoto = await reservePhoto(message.id);
    if (!releasePhoto) return;
    await runNpcPhoto(character, npcPhotoTarget(story, npcId, message), message.photo.prompt, releasePhoto);
}

export async function retryStoryNpcPhoto(character, npcId, id) {
    const story = getStory(character.avatar, character.name);
    const npc = story.npcs.find(contact => contact.id === npcId);
    const message = npc?.messages.find(entry => entry.id === id);
    if (!message?.photo || npcMessageBlockReason(story, npc)) return false;
    const previous = npcPhotoTarget(story, npcId, message);
    const releasePhoto = await reservePhoto(id);
    if (!releasePhoto) return false;
    let started = false;
    try {
        return await withNpcPhotoQuota(character, () => withStoryLock(character.avatar, () => {
            const story = getStory(character.avatar, character.name);
            const current = findNpcPhoto(story, previous);
            if (!current || npcMessageBlockReason(current.story, current.npc)) return false;
            const photo = current.message.photo;
            if (photoAttemptActive(photo)) return false;
            if (photo.state === 'ready' && generatedPhotoUrl(photo.url, location.origin)) return false;
            current.message.photo = { prompt: photo.prompt, state: 'pending', startedAt: Date.now(), attemptId: newMessageId(), url: '' };
            const target = npcPhotoTarget(story, npcId, current.message);
            writeStory(story, story);
            if (!findNpcPhoto(getStory(character.avatar, character.name), target)) return false;
            announceNpcPhoto(story.avatar, npcId);
            started = true;
            void runNpcPhoto(character, target, photo.prompt, releasePhoto).catch(() => warn('не удалось обновить состояние фото НПС'));
            return true;
        }, { required: true }), id) || false;
    } finally {
        if (!started) releasePhoto();
    }
}

function packetHasReply(packet, allowPhoto = true) {
    return packet.messages.length || (allowPhoto && packet.photoTagged) || packet.noReply || packet.playerDead;
}

async function saveNpcPacket(character, packet, photoStyle, readCurrent, {
    checkpointBefore, getActiveNpcId, ...options
}) {
    function commit(photoAttemptId) {
        const current = readCurrent();
        if (!current) return null;
        const previous = current.story;
        const base = checkpointBefore
            ? createCheckpoint(previous, `Глава ${previous.chapter} · Перед поворотом`)
            : previous;
        const activeNpcId = getActiveNpcId?.() ?? options.activeNpcId;
        const result = applyStoryPacket(base, packet, { ...options, activeNpcId, photoAttemptId });
        let finalStory = result.story;
        if (!finalStory.graph && !finalStory.playerDead && finalStory.chapter > previous.chapter) {
            finalStory = createCheckpoint(finalStory, `Глава ${finalStory.chapter} · ${finalStory.chapterTitle || 'Новый этап'}`);
        }
        finalStory = writeStory(finalStory, previous, result.counterChanges);
        return { ...result, story: finalStory, packet };
    }

    if (photoStyle && packet.photo && !packet.noReply) {
        const saved = await withNpcPhotoQuota(character, () =>
            withStoryLock(character.avatar, () => commit(newMessageId()), { required: true }));
        if (saved) {
            const photo = saved.added.find(message => message.photo);
            if (photo) {
                announceNpcPhoto(character.avatar, saved.npc.id);
                void queueNpcPhoto(character, saved.story, saved.npc.id, photo).catch(() => warn('не удалось обновить состояние фото НПС'));
            }
            return saved;
        }
    }
    return withStoryLock(character.avatar, () => commit());
}

export async function startCharacterStory(character, {
    genre = 'horror', sourceMode = 'fresh', customHook = '', customEnding = '', lethalMode = true, suggestReplies = true,
} = {}) {
    if (!character?.avatar) throw new Error('Персонаж не выбран');
    const avatar = character.avatar;
    if (busyChars.has(avatar)) throw new Error('Мастер уже готовит сюжет…');
    const previousBranch = getStory(avatar, character.name).restorationId;
    setStoryBusy(avatar, true);
    try {
        const ctx = getCtx();
        const digest = buildCharacterDigest(ctx, character);
        const g = genreMeta(genre);

        if (genre === 'normal') {
            return await saveStory({ ...emptyStory(avatar, character.name), genre: 'normal', restorationId: newMessageId() });
        }

        const ending = normalizeCustomEnding(customEnding);
        const prompt = buildStoryStartPrompt(digest, { genre, sourceMode, customHook, customEnding: ending, suggestReplies });
        const request = { onRequestStart: () => getStory(avatar, character.name).restorationId === previousBranch };
        let raw = await callStoryModel(prompt, character, digest.userName, 0, request);
        if (raw == null) return null;
        let packet = parseStoryPacket(raw, 'Неизвестный контакт');
        if (!packet.messages.length) {
            warn('сюжет попытка 1 не разобрана, повторяю…', String(raw || '').slice(0, 300));
            const retryPrompt = appendStrictJsonHint(
                prompt,
                'ВАЖНО: верни ТОЛЬКО валидный JSON с полями title, hook, npc, messages без лишнего текста.',
            );
            raw = await callStoryModel(retryPrompt, character, digest.userName, 3200, request);
            if (raw == null) return null;
            packet = parseStoryPacket(raw, 'Неизвестный контакт');
        }
        if (!packet.messages.length) {
            warn('сырой ответ сюжета не разобран:', String(raw || '').slice(0, 600));
            throw new Error('Модель вернула неполный JSON. Попробуйте ещё раз.');
        }

        const base = emptyStory(avatar, character.name);
        base.restorationId = newMessageId();
        base.mode = 'story';
        base.genre = g.id;
        base.customEnding = ending;
        base.lethalMode = lethalMode !== false;
        base.suggestReplies = suggestReplies !== false;
        const { story: initialStory, npc, added, taskCompleted } = applyStoryPacket(base, packet, { markUnread: true });
        const story = await updateStory(avatar, previous => {
            if (previous.restorationId !== previousBranch) return null;
            return createCheckpoint({ ...initialStory, npcPhotoSpend: previous.npcPhotoSpend },
                `Глава ${initialStory.chapter} · Старт истории`);
        }, character.name);
        if (!story) return null;
        log('сюжет запущен:', story.title, 'НПС:', npc.name);
        return { story, npc, added, taskCompleted, packet };
    } finally {
        setStoryBusy(avatar, false);
    }
}

export async function sendNpcMessage(character, npcId, text, { forward = null, voice = null, onDelivered } = {}) {
    if (!character?.avatar) return null;
    const avatar = character.avatar;
    const clean = String(text || '').trim();
    if (!clean && !forward?.text && !voice) return null;

    const ctx = getCtx();
    const userName = String(ctx?.name1 || 'Игрок').trim() || 'Игрок';
    const step1 = await withStoryLock(avatar, () => {
        const initial = getStory(avatar, character.name);
        const npc = initial.npcs.find(n => n.id === npcId);
        const blockedReason = npcMessageBlockReason(initial, npc);
        if (blockedReason) throw new Error(blockedReason);
        const preCheckpoint = initial.checkpoints.length
            ? initial
            : createCheckpoint(initial, `Глава ${initial.chapter} · ${initial.chapterTitle || initial.title}`);
        const sent = appendUserNpcMessage(preCheckpoint, npcId, userName, clean, forward, voice);
        if (!sent.message) return null;
        writeStory(sent.story, initial);
        return { ...sent, knowsMainChat: npc.knowsMainChat };
    });
    if (!step1) return null;
    onDelivered?.(step1);

    if (busyChars.has(avatar)) return null;
    setStoryBusy(avatar, true);
    try {
        const mainViews = step1.knowsMainChat ? await mainViewsFor(character) : [];
        const photoStyle = step1.story.graph ? undefined : await npcPhotoStyle(character);
        const pending = readPendingReply();
        if (!pending) return null;
        const { story: curStory, npc } = pending;
        const digest = buildCharacterDigest(ctx, character, mainViews);

        const prompt = buildNpcReplyPrompt(curStory, npc, digest, clean, forward, photoStyle);
        const privateReply = npc.knowsMainChat;
        const packetOptions = { allowMainChatGrant: false };
        const request = { onRequestStart: () => Boolean(readPendingReply(privateReply)) };
        let raw = await callStoryModel(prompt, character, digest.userName, 0, request);
        if (raw == null) return null;
        let current = readPendingReply(privateReply);
        if (!current) return null;
        let packet = parseStoryPacket(raw, npc.name, packetOptions);
        if (!packetHasReply(packet, !curStory.graph)) {
            warn('ответ НПС попытка 1 не разобран, повторяю…', String(raw || '').slice(0, 300));
            const retryPrompt = appendStrictJsonHint(
                prompt,
                'ВАЖНО: верни ТОЛЬКО валидный JSON с массивом messages или no_reply=true, без лишнего текста.',
            );
            raw = await callStoryModel(retryPrompt, character, digest.userName, 3200, request);
            if (raw == null) return null;
            current = readPendingReply(privateReply);
            if (!current) return null;
            packet = parseStoryPacket(raw, npc.name, packetOptions);
        }
        if (!packetHasReply(packet, !curStory.graph)) {
            warn('сырой ответ НПС не разобран:', String(raw || '').slice(0, 600));
            throw new Error('НПС прислал пустой или обрезанный ответ. Попробуйте отправить ещё раз.');
        }
        packet.npc.id = current.npc.id;
        packet.npc.name = current.npc.name;
        const result = await saveNpcPacket(character, packet, photoStyle, () => readPendingReply(privateReply), {
            markUnread: false,
            activeNpcId: npcId,
            privateReply,
        });
        return result && { ...result, noReply: Boolean(packet.noReply) };
    } catch (e) {
        warn('ответ НПС не удался:', e);
        throw e;
    } finally {
        setStoryBusy(avatar, false);
    }

    function readPendingReply(usedMainChat = false) {
        const story = getStory(avatar, character.name);
        const npc = story.npcs.find(contact => contact.id === npcId);
        if (story.restorationId !== step1.story.restorationId || npcMessageBlockReason(story, npc)) return null;
        if (story.graph && story.chapter !== step1.story.chapter) return null;
        if (usedMainChat && !npc.knowsMainChat) return null;
        if (!npc.messages.some(message => message.isUser && message.id === step1.message.id)) return null;
        return { story, npc };
    }
}

async function callAutomaticStoryModel(prompt, character, userName, conv, { reason, maxTokens, retry, settings }) {
    let history = conv.proactiveState({ allowEmpty: true });
    const token = history.token;
    while (true) {
        const limit = settings.proactivePerDay;
        if (!settings.enabled || history.unsaved || history.token !== token || !allowed(history, Date.now(), limit)) return null;
        const settingsKey = proactiveSettingsKey(settings);
        let attempt;
        let requestStarted = false;
        let dayChanged = false;
        let refunded = false;

        function sameDay() {
            dayChanged = dayKey(Date.now()) !== attempt.day;
            return !dayChanged;
        }

        async function beforeRequest() {
            if (settingsKey !== proactiveSettingsKey(getSettings())) return false;
            let authorizedHistory;
            attempt = await conv.reserveProactive(history, state => {
                const now = Date.now();
                if (!allowed(state, now, limit)) return;
                authorizedHistory = state;
                return { now, day: dayKey(now), limit, storyEvent: true };
            }, { allowEmpty: true });
            if (!attempt) return false;
            const [refreshed, opened] = await Promise.all([
                conv.refresh({ allowMissing: false }), fileIsOpenInTavern(conv), refreshProactiveSettings(),
            ]);
            if (!refreshed || opened) return false;
            const fresh = conv.proactiveState({ allowEmpty: true });
            return !fresh.unsaved && fresh.token === token && fresh.ledger.attempt?.id === attempt.id
                && sameDay() && settingsKey === proactiveSettingsKey(getSettings())
                && allowed(authorizedHistory, Date.now(), limit);
        }

        try {
            const raw = await callStoryModel(prompt, character, userName, maxTokens, {
                beforeRequest,
                onRequestStart() {
                    if (!sameDay()) return false;
                    requestStarted = true;
                },
            });
            if (!dayChanged) return raw;
        } finally {
            if (attempt && !requestStarted) {
                refunded = await conv.releaseProactive(attempt.id).catch(() => warn('не удалось отменить резерв сюжетного запроса'));
            }
        }
        if (!refunded) return null;
        history = conv.proactiveState({ allowEmpty: true });
        settings = await refreshProactiveSettings();
    }

    function allowed(history, now, limit) {
        return canStartStoryEvent(getStory(character.avatar, character.name), {
            reason, now, hidden: globalThis.document?.hidden, history, limit, retry,
        });
    }
}

export async function triggerStoryNpcEvent(character, { reason = 'mid_chat', getActiveNpcId } = {}) {
    if (!character?.avatar || !getSettings().enabled) return null;
    const { avatar, name } = character;
    const manual = reason === 'manual';
    const initialStory = getStory(avatar, name);
    if (isStoryBusy(avatar) || !allowed(initialStory)) return null;

    try {
        return await withReplyLock(avatar, async () => {
            if (manual) return runEvent();
            const conv = await openConversation(character, { background: true });
            try {
                return await runEvent(conv);
            } finally {
                conv.release();
            }
        }, { ifAvailable: true, required: true });
    } catch (error) {
        warn('событие НПС не сработало:', error);
        return null;
    }

    async function runEvent(conv) {
        const history = conv?.proactiveState({ allowEmpty: true });
        if (history?.unsaved || !allowed(initialStory, history)) return null;
        const settings = conv ? await refreshProactiveSettings() : getSettings();
        const curStory = getStory(avatar, name);
        if (!settings.enabled || isStoryBusy(avatar) || !allowed(curStory, history, settings.proactivePerDay)) return null;

        setStoryBusy(avatar, true);
        try {
            return await generateEvent(curStory, conv, settings);
        } finally {
            setStoryBusy(avatar, false);
        }
    }

    function allowed(story, history, limit) {
        return canStartStoryEvent(story, {
            reason, now: Date.now(), hidden: globalThis.document?.hidden, history, limit,
        });
    }

    async function generateEvent(curStory, conv, settings) {
        const ctx = getCtx();
        const digest = buildCharacterDigest(ctx, character);
        const photoStyle = await npcPhotoStyle(character);
        const prompt = buildStoryEventPrompt(curStory, digest, reason, photoStyle);
        let raw = await request(prompt);
        if (raw == null) return null;
        let packet = parseStoryPacket(raw, curStory.npcs[0]?.name || 'Участник');
        if (!packetHasReply(packet)) {
            const retryPrompt = appendStrictJsonHint(
                prompt,
                'ВАЖНО: верни ТОЛЬКО валидный JSON с непустым массивом "messages" (1–4 реплики от 1-го лица) и "npc".',
            );
            raw = await request(retryPrompt, 3200, true);
            if (raw == null) return null;
            packet = parseStoryPacket(raw, curStory.npcs[0]?.name || 'Участник');
        }
        if (!packetHasReply(packet)) {
            warn('событие НПС вернуло пустые сообщения — пропускаю шаг.');
            return null;
        }
        return saveNpcPacket(character, packet, photoStyle, readCurrent, {
            checkpointBefore: true,
            markUnread: true,
            getActiveNpcId,
        });

        function readCurrent() {
            const story = getStory(avatar, character.name);
            if (story.mode !== 'story' || story.playerDead || story.graph || story.restorationId !== curStory.restorationId) return null;
            return { story };
        }

        async function request(messages, maxTokens, retry = false) {
            if (!conv) return callStoryModel(messages, character, digest.userName, maxTokens);
            const current = retry ? await refreshProactiveSettings() : settings;
            return callAutomaticStoryModel(messages, character, digest.userName, conv, {
                reason, maxTokens, retry, settings: current,
            });
        }
    }
}

export function saveStoryCheckpoint(avatar, label = '', charName = '') {
    return updateStory(avatar, st => createCheckpoint(st, label), charName);
}

export function restoreStoryCheckpoint(avatar, checkpointId = null, charName = '') {
    return updateStory(avatar, current => {
        const restored = restoreCheckpoint(current, checkpointId);
        if (restored) restored.restorationId = newMessageId();
        return restored;
    }, charName);
}

export function toggleStoryTask(avatar, taskId, charName = '') {
    return updateStory(avatar, st => toggleTask(st, taskId), charName);
}

export function appendNpcCallLog(avatar, npcId, transcriptText, charName = '', callStory = {}) {
    const clean = String(transcriptText || '').trim();
    if (!clean) return null;
    return updateStory(avatar, story => {
        if (!matchesCallStory(story, callStory)) return null;
        const npc = story.npcs.find(n => n.id === npcId);
        if (!npc) return null;
        const msg = {
            id: `ncall_${newMessageId()}`,
            isUser: false,
            name: npc.name,
            text: clean,
            ts: Date.now(),
        };
        npc.messages.push(msg);
        npc.lastIgnored = false;
        npc.ignoredReason = '';
        story.updatedAt = msg.ts;
        return story;
    }, charName);
}

export function applyCallOutcomeToStory(avatar, npcId, packet, charName = '', options = {}) {
    if (!avatar || !packet) return null;
    return updateStory(avatar, st => {
        if (!matchesCallStory(st, options)) return null;
        const next = normalizeStory(st, avatar, charName);
        if (next.ending) return null;
        if (next.mode !== 'story' || next.playerDead) return next;
        const npc = npcId ? next.npcs.find(n => n.id === npcId) : null;
        const privateContext = options.privateReply || npc?.knowsMainChat;
        if (!next.graph && !privateContext && packet.hint) {
            next.nextHint = packet.hint;
            if (!next.clues.some(c => c.text.toLowerCase() === packet.hint.toLowerCase())) {
                next.clues.push({ id: `clue_${Date.now().toString(36)}`, text: packet.hint });
            }
        }
        if (next.lethalMode && packet.playerDead) {
            next.playerDead = true;
            next.deathTitle = (!privateContext && packet.deathTitle) || 'ЗВОНОК ОБОРВАЛСЯ';
            const reason = privateContext ? '' : packet.deathReason || packet.reply;
            next.deathReason = reason || 'Фатальная ошибка во время разговора.';
        }
        if (npc && packet.npcState && canApplyNpcState(next, npc, packet.npcState)) {
            npc.state = packet.npcState;
            if (npc.state === 'dead') npc.status = 'нет сигнала';
            else if (npc.state === 'blocked') npc.status = 'в чёрном списке';
        }
        next.updatedAt = Date.now();
        return next;
    }, charName);
}

function normalizeLibraryEntry(raw) {
    if (!raw || typeof raw.id !== 'string' || !raw.id.trim()) return null;
    if (raw.version != null && raw.version !== SCENARIO_SCHEMA_VERSION && raw.version !== STORY_GRAPH_VERSION) return null;
    try {
        return normalizeScenario({ ...raw, builtin: false });
    } catch {
        return null;
    }
}

function readCustomScenarios() {
    const source = localStorage.getItem(SCENARIOS_KEY);
    if (source == null) return { entries: [] };
    try {
        const entries = JSON.parse(source);
        if (Array.isArray(entries)) {
            return { entries: entries.map(raw => ({ raw, scenario: normalizeLibraryEntry(raw) })) };
        }
    } catch { /* Сохраняем исходную строку при восстановлении библиотеки. */ }
    return { entries: [], damagedSource: source };
}

function backupDamagedLibrary(source) {
    try {
        let key = SCENARIOS_BACKUP_KEY;
        let backup = localStorage.getItem(key);
        for (let index = 2; backup != null && backup !== source; index++) {
            key = `${SCENARIOS_BACKUP_KEY}_${index}`;
            backup = localStorage.getItem(key);
        }
        if (backup == null) localStorage.setItem(key, source);
    } catch {
        throw new Error('Не удалось сохранить резервную копию библиотеки историй.');
    }
    toast('error', 'Не удалось прочитать библиотеку историй. Сохранена резервная копия.');
}

function writeCustomScenarios(entries, damagedSource) {
    if (damagedSource !== undefined) backupDamagedLibrary(damagedSource);
    try {
        localStorage.setItem(SCENARIOS_KEY, JSON.stringify(entries.map(entry => entry.raw)));
    } catch { /* квота */ }
}

function libraryCard({ raw, scenario }) {
    return scenario ?? { damaged: true, raw };
}

export function listScenarios() {
    try {
        return [...readCustomScenarios().entries.map(libraryCard), ...BUILTIN_SCENARIOS];
    } catch {
        return [...BUILTIN_SCENARIOS];
    }
}

export function saveCustomScenario(rawScenario) {
    const sc = normalizeScenario({ ...rawScenario, builtin: false, updatedAt: Date.now() });
    const { entries, damagedSource } = readCustomScenarios();
    const index = entries.findIndex(entry => entry.scenario?.id === sc.id);
    const entry = { raw: sc, scenario: sc };
    if (index >= 0) entries[index] = entry;
    else entries.unshift(entry);
    writeCustomScenarios(entries, damagedSource);
    return sc;
}

export function deleteCustomScenario(id) {
    const { entries } = readCustomScenarios();
    const kept = entries.filter(entry => !entry.scenario || entry.scenario.id !== id);
    if (kept.length !== entries.length) writeCustomScenarios(kept);
    return kept.map(libraryCard);
}

export function deleteDamagedScenario(raw) {
    const { entries } = readCustomScenarios();
    const serialized = JSON.stringify(raw);
    const index = entries.findIndex(entry => !entry.scenario && JSON.stringify(entry.raw) === serialized);
    if (index < 0) return;
    entries.splice(index, 1);
    writeCustomScenarios(entries);
}

export function importCustomScenario(jsonText) {
    const sc = importScenarioJson(jsonText);
    return saveCustomScenario(sc);
}

export async function startAuthoredScenario(character, scenario) {
    if (!character?.avatar) throw new Error('Персонаж не выбран');
    const story = buildStoryFromScenario(scenario, character.avatar, character.name);
    const saved = await saveStory({ ...story, restorationId: newMessageId() });
    const npc = saved.npcs[0] || null;
    log('запущена авторская история:', saved.title, 'НПС:', saved.npcs.length);
    return { story: saved, npc, added: npc?.messages || [] };
}
