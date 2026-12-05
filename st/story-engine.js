// Движок сюжетных НПС-диалогов и внутрисюжетных уведомлений для каждого персонажа.
import {
    emptyStory, normalizeStory, buildCharacterDigest, normalizeCustomEnding,
    buildStoryStartPrompt, buildNpcReplyPrompt, buildStoryEventPrompt,
    parseStoryPacket, applyStoryPacket, appendUserNpcMessage, npcMessageBlockReason, genreMeta,
    deleteNpcMessage, clearNpcMessages, removeNpc,
    createCheckpoint, restoreCheckpoint, toggleTask, canStartStoryEvent,
} from '../core/story.js';
import {
    BUILTIN_SCENARIOS, normalizeScenario, buildStoryFromScenario, importScenarioJson,
} from '../core/scenarios.js';
import { dayKey } from '../core/time.js';
import { getCtx, getSettings, log, proactiveSettingsKey, refreshProactiveSettings, warn } from './ctx.js';
import { generateReply } from './generate.js';
import { openConversation } from './chatstore.js';
import { withReplyLock } from './browser-lock.js';
import { fileIsOpenInTavern } from './chat-guard.js';

const STORAGE_PREFIX = 'svz_story_v1:';
const SCENARIOS_KEY = 'svz_custom_scenarios_v1';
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

function storageKey(avatar) {
    return `${STORAGE_PREFIX}${avatar}`;
}

export function getStory(avatar, charName = '') {
    if (!avatar) return emptyStory('', charName);
    try {
        const raw = localStorage.getItem(storageKey(avatar));
        return raw ? normalizeStory(JSON.parse(raw), avatar, charName) : emptyStory(avatar, charName);
    } catch {
        return emptyStory(avatar, charName);
    }
}

export function saveStory(story) {
    if (!story?.avatar) return story;
    const clean = normalizeStory(story, story.avatar, story.charName);
    try {
        localStorage.setItem(storageKey(clean.avatar), JSON.stringify(clean));
    } catch { /* квота localStorage */ }
    for (const fn of listeners) {
        try { fn(clean); } catch { /* не ломаем подписчиков */ }
    }
    return clean;
}

export function updateStory(avatar, updater, charName = '') {
    const cur = getStory(avatar, charName);
    const next = typeof updater === 'function' ? updater(cur) : { ...cur, ...updater };
    return saveStory(next);
}

export function resetStory(avatar, charName = '') {
    const fresh = emptyStory(avatar, charName);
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

export async function startCharacterStory(character, {
    genre = 'horror', sourceMode = 'fresh', customHook = '', customEnding = '', lethalMode = true, suggestReplies = true,
} = {}) {
    if (!character?.avatar) throw new Error('Персонаж не выбран');
    const avatar = character.avatar;
    if (busyChars.has(avatar)) throw new Error('Мастер уже готовит сюжет…');
    setStoryBusy(avatar, true);
    try {
        const ctx = getCtx();
        const digest = buildCharacterDigest(ctx, character);
        const g = genreMeta(genre);

        if (genre === 'normal') {
            return saveStory({ ...emptyStory(avatar, character.name), mode: 'normal', genre: 'normal' });
        }

        const ending = normalizeCustomEnding(customEnding);
        const prompt = buildStoryStartPrompt(digest, { genre, sourceMode, customHook, customEnding: ending, suggestReplies });
        let raw = await callStoryModel(prompt, character, digest.userName);
        let packet = parseStoryPacket(raw, 'Неизвестный контакт');
        if (!packet.messages.length) {
            warn('сюжет попытка 1 не разобрана, повторяю…', String(raw || '').slice(0, 300));
            const retryPrompt = appendStrictJsonHint(
                prompt,
                'ВАЖНО: верни ТОЛЬКО валидный JSON с полями title, hook, npc, messages без лишнего текста.',
            );
            raw = await callStoryModel(retryPrompt, character, digest.userName, 3200);
            packet = parseStoryPacket(raw, 'Неизвестный контакт');
        }
        if (!packet.messages.length) {
            warn('сырой ответ сюжета не разобран:', String(raw || '').slice(0, 600));
            throw new Error('Модель вернула неполный JSON. Попробуйте ещё раз.');
        }

        const base = emptyStory(avatar, character.name);
        base.mode = 'story';
        base.genre = g.id;
        base.customEnding = ending;
        base.lethalMode = lethalMode !== false;
        base.suggestReplies = suggestReplies !== false;
        const { story: initialStory, npc, added, taskCompleted } = applyStoryPacket(base, packet, { markUnread: true });
        const story = saveStory(createCheckpoint(initialStory, `Глава ${initialStory.chapter} · Старт истории`));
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

    const initialStory = getStory(avatar, character.name);
    const initialNpc = initialStory.npcs.find(n => n.id === npcId);
    const blockedReason = npcMessageBlockReason(initialStory, initialNpc);
    if (blockedReason) throw new Error(blockedReason);

    const ctx = getCtx();
    const userName = String(ctx?.name1 || 'Игрок').trim() || 'Игрок';
    const preCheckpoint = initialStory.checkpoints?.length
        ? initialStory
        : createCheckpoint(initialStory, `Глава ${initialStory.chapter} · ${initialStory.chapterTitle || initialStory.title}`);
    const step1 = appendUserNpcMessage(preCheckpoint, npcId, userName, clean, forward, voice);
    if (!step1.message) return null;
    saveStory(step1.story);
    onDelivered?.(step1);

    if (busyChars.has(avatar)) return null;
    setStoryBusy(avatar, true);
    try {
        const mainViews = initialNpc.knowsMainChat ? await mainViewsFor(character) : [];
        const pending = readPendingReply();
        if (!pending) return null;
        const { story: curStory, npc } = pending;
        const digest = buildCharacterDigest(ctx, character, mainViews);

        const prompt = buildNpcReplyPrompt(curStory, npc, digest, clean, forward);
        const privateReply = npc.knowsMainChat;
        const packetOptions = { allowMainChatGrant: false };
        const request = { onRequestStart: () => Boolean(readPendingReply(privateReply)) };
        let raw = await callStoryModel(prompt, character, digest.userName, 0, request);
        if (raw == null) return null;
        let current = readPendingReply(privateReply);
        if (!current) return null;
        let packet = parseStoryPacket(raw, npc.name, packetOptions);
        if (!packet.messages.length && !packet.noReply && !packet.playerDead) {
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
        if (!packet.messages.length && !packet.noReply && !packet.playerDead) {
            warn('сырой ответ НПС не разобран:', String(raw || '').slice(0, 600));
            throw new Error('НПС прислал пустой или обрезанный ответ. Попробуйте отправить ещё раз.');
        }
        packet.npc.id = current.npc.id;
        packet.npc.name = current.npc.name;
        const result = applyStoryPacket(current.story, packet, {
            markUnread: false,
            activeNpcId: npcId,
            privateReply,
        });
        let finalStory = result.story;
        if (!finalStory.playerDead && finalStory.chapter > current.story.chapter) {
            finalStory = createCheckpoint(finalStory, `Глава ${finalStory.chapter} · ${finalStory.chapterTitle || 'Новый этап'}`);
        }
        finalStory = saveStory(finalStory);
        return { ...result, story: finalStory, packet, noReply: Boolean(packet.noReply) };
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
        const prevChapter = curStory.chapter;
        const prompt = buildStoryEventPrompt(curStory, digest, reason);
        let raw = await request(prompt);
        if (raw == null) return null;
        let packet = parseStoryPacket(raw, curStory.npcs[0]?.name || 'Участник');
        if (!packet.messages.length && !packet.noReply && !packet.playerDead) {
            const retryPrompt = appendStrictJsonHint(
                prompt,
                'ВАЖНО: верни ТОЛЬКО валидный JSON с непустым массивом "messages" (1–4 реплики от 1-го лица) и "npc".',
            );
            raw = await request(retryPrompt, 3200, true);
            if (raw == null) return null;
            packet = parseStoryPacket(raw, curStory.npcs[0]?.name || 'Участник');
        }
        if (!packet.messages.length && !packet.noReply && !packet.playerDead) {
            warn('событие НПС вернуло пустые сообщения — пропускаю шаг.');
            return null;
        }
        const currentStory = getStory(avatar, character.name);
        if (currentStory.playerDead) return null;
        const checkpointed = createCheckpoint(currentStory, `Глава ${prevChapter} · Перед поворотом`);
        const result = applyStoryPacket(checkpointed, packet, {
            markUnread: true,
            activeNpcId: getActiveNpcId?.(),
        });
        let finalStory = result.story;
        if (!finalStory.playerDead && finalStory.chapter > prevChapter) {
            finalStory = createCheckpoint(finalStory, `Глава ${finalStory.chapter} · ${finalStory.chapterTitle || 'Новый этап'}`);
        }
        finalStory = saveStory(finalStory);
        return { ...result, story: finalStory, packet };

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
    const cur = getStory(avatar, charName);
    const restored = restoreCheckpoint(cur, checkpointId);
    if (!restored) return null;
    return saveStory(restored);
}

export function toggleStoryTask(avatar, taskId, charName = '') {
    return updateStory(avatar, st => toggleTask(st, taskId), charName);
}

export function appendNpcCallLog(avatar, npcId, transcriptText, charName = '') {
    const clean = String(transcriptText || '').trim();
    if (!clean) return null;
    return updateStory(avatar, st => {
        const next = normalizeStory(st, avatar, charName);
        const npc = next.npcs.find(n => n.id === npcId);
        if (!npc) return next;
        const msg = {
            id: `ncall_${Date.now().toString(36)}`,
            isUser: false,
            name: npc.name,
            text: clean,
            ts: Date.now(),
        };
        npc.messages.push(msg);
        npc.lastIgnored = false;
        npc.ignoredReason = '';
        next.updatedAt = Date.now();
        return next;
    }, charName);
}

export function applyCallOutcomeToStory(avatar, npcId, packet, charName = '', { privateReply = false } = {}) {
    if (!avatar || !packet) return null;
    return updateStory(avatar, st => {
        const next = normalizeStory(st, avatar, charName);
        if (next.mode !== 'story' || next.playerDead) return next;
        const npc = npcId ? next.npcs.find(n => n.id === npcId) : null;
        const privateContext = privateReply || npc?.knowsMainChat;
        if (!privateContext && packet.hint) {
            next.nextHint = packet.hint;
            if (!next.clues.some(c => c.text.toLowerCase() === packet.hint.toLowerCase())) {
                next.clues.push({ id: `clue_${Date.now().toString(36)}`, text: packet.hint });
            }
        }
        if (npc && packet.npcState) {
            npc.state = packet.npcState;
            if (npc.state === 'dead') npc.status = 'нет сигнала';
            else if (npc.state === 'blocked') npc.status = 'в чёрном списке';
        }
        if (next.lethalMode && packet.playerDead) {
            next.playerDead = true;
            next.deathTitle = (!privateContext && packet.deathTitle) || 'ЗВОНОК ОБОРВАЛСЯ';
            const reason = privateContext ? '' : packet.deathReason || packet.reply;
            next.deathReason = reason || 'Фатальная ошибка во время разговора.';
        }
        next.updatedAt = Date.now();
        return next;
    }, charName);
}

function readCustomScenarios() {
    try {
        const raw = localStorage.getItem(SCENARIOS_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr.map(s => normalizeScenario({ ...s, builtin: false })) : [];
    } catch {
        return [];
    }
}

function writeCustomScenarios(list) {
    try {
        localStorage.setItem(SCENARIOS_KEY, JSON.stringify(list));
    } catch { /* квота */ }
}

export function listScenarios() {
    return [...readCustomScenarios(), ...BUILTIN_SCENARIOS];
}

export function saveCustomScenario(rawScenario) {
    const sc = normalizeScenario({ ...rawScenario, builtin: false, updatedAt: Date.now() });
    const list = readCustomScenarios();
    const idx = list.findIndex(item => item.id === sc.id);
    if (idx >= 0) list[idx] = sc;
    else list.unshift(sc);
    writeCustomScenarios(list);
    return sc;
}

export function deleteCustomScenario(id) {
    const next = readCustomScenarios().filter(item => item.id !== id);
    writeCustomScenarios(next);
    return next;
}

export function importCustomScenario(jsonText) {
    const sc = importScenarioJson(jsonText);
    return saveCustomScenario(sc);
}

export function startAuthoredScenario(character, scenario) {
    if (!character?.avatar) throw new Error('Персонаж не выбран');
    const story = buildStoryFromScenario(scenario, character.avatar, character.name);
    const saved = saveStory(story);
    const npc = saved.npcs[0] || null;
    log('запущена авторская история:', saved.title, 'НПС:', saved.npcs.length);
    return { story: saved, npc, added: npc?.messages || [] };
}
