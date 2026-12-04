// Движок сюжетных НПС-диалогов и внутрисюжетных уведомлений для каждого персонажа.
import {
    emptyStory, normalizeStory, buildCharacterDigest,
    buildStoryStartPrompt, buildNpcReplyPrompt, buildStoryEventPrompt,
    parseStoryPacket, applyStoryPacket, appendUserNpcMessage, genreMeta,
    deleteNpcMessage, clearNpcMessages, removeNpc,
} from '../core/story.js';
import { getCtx, getSettings, log, warn } from './ctx.js';
import { generateReply } from './generate.js';
import { openConversation } from './chatstore.js';

const STORAGE_PREFIX = 'svz_story_v1:';
const listeners = new Set();
const busyChars = new Set();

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

async function callStoryModel(messages, character, userName, maxTokensOverride = 0) {
    const settings = getSettings();
    const maxTokens = Math.max(maxTokensOverride || 0, 2400, Math.min(4096, (settings.maxTokens || 1000) * 4));
    return await generateReply(messages, {
        profileId: settings.profileId,
        maxTokens,
        lowReasoning: true,
        charName: character?.name || 'Мастер',
        userName: userName || 'Игрок',
    });
}

function appendStrictJsonHint(prompt, hint) {
    return prompt.map((m, idx) => (idx === prompt.length - 1
        ? { ...m, content: `${m.content}\n\n${hint}` }
        : m));
}

export async function startCharacterStory(character, { genre = 'horror', sourceMode = 'fresh', customHook = '' } = {}) {
    if (!character?.avatar) throw new Error('Персонаж не выбран');
    const avatar = character.avatar;
    if (busyChars.has(avatar)) throw new Error('Мастер уже готовит сюжет…');
    busyChars.add(avatar);
    try {
        const ctx = getCtx();
        const mainViews = await mainViewsFor(character);
        const digest = buildCharacterDigest(ctx, character, mainViews);
        const g = genreMeta(genre);

        if (genre === 'normal') {
            return saveStory({ ...emptyStory(avatar, character.name), mode: 'normal', genre: 'normal' });
        }

        const prompt = buildStoryStartPrompt(digest, { genre, sourceMode, customHook });
        let raw = await callStoryModel(prompt, character, digest.userName);
        let packet = parseStoryPacket(raw, 'Неизвестный контакт');
        if (!packet.messages.length) {
            warn('сюжет попытка 1 не разобрана, повторяю…', String(raw || '').slice(0, 300));
            const retryPrompt = appendStrictJsonHint(
                prompt,
                'ВАЖНО: верни ТОЛЬКО валидный JSON с полями title, hook, npc, messages, choices без лишнего текста.',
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
        const { story, npc, added } = applyStoryPacket(base, packet, { markUnread: true });
        saveStory(story);
        log('сюжет запущен:', story.title, 'НПС:', npc.name);
        return { story, npc, added };
    } finally {
        busyChars.delete(avatar);
    }
}

export async function sendNpcMessage(character, npcId, text, { forward = null, onDelivered } = {}) {
    if (!character?.avatar) return null;
    const avatar = character.avatar;
    const clean = String(text || '').trim();
    if (!clean && !forward?.text) return null;

    const ctx = getCtx();
    const userName = String(ctx?.name1 || 'Игрок').trim() || 'Игрок';
    const step1 = appendUserNpcMessage(getStory(avatar, character.name), npcId, userName, clean, forward);
    saveStory(step1.story);
    onDelivered?.(step1);

    if (busyChars.has(avatar)) return null;
    busyChars.add(avatar);
    try {
        const mainViews = await mainViewsFor(character);
        const digest = buildCharacterDigest(ctx, character, mainViews);
        const curStory = getStory(avatar, character.name);
        const npc = curStory.npcs.find(n => n.id === npcId);
        if (!npc) return null;

        const prompt = buildNpcReplyPrompt(curStory, npc, digest, clean, forward);
        let raw = await callStoryModel(prompt, character, digest.userName);
        let packet = parseStoryPacket(raw, npc.name);
        if (!packet.messages.length) {
            warn('ответ НПС попытка 1 не разобран, повторяю…', String(raw || '').slice(0, 300));
            const retryPrompt = appendStrictJsonHint(
                prompt,
                'ВАЖНО: верни ТОЛЬКО валидный JSON с полями new_clues, messages, choices без лишнего текста.',
            );
            raw = await callStoryModel(retryPrompt, character, digest.userName, 3200);
            packet = parseStoryPacket(raw, npc.name);
        }
        if (!packet.messages.length) {
            warn('сырой ответ НПС не разобран:', String(raw || '').slice(0, 600));
            throw new Error('НПС прислал пустой или обрезанный ответ. Попробуйте отправить ещё раз.');
        }
        packet.npc.id = npc.id;
        packet.npc.name = npc.name;
        const result = applyStoryPacket(getStory(avatar, character.name), packet, {
            markUnread: false,
            activeNpcId: npcId,
        });
        saveStory(result.story);
        return result;
    } catch (e) {
        warn('ответ НПС не удался:', e);
        throw e;
    } finally {
        busyChars.delete(avatar);
    }
}

export async function triggerStoryNpcEvent(character, { reason = 'mid_chat', activeNpcId = null } = {}) {
    if (!character?.avatar) return null;
    const avatar = character.avatar;
    const curStory = getStory(avatar, character.name);
    if (curStory.mode !== 'story') return null;
    if (busyChars.has(avatar)) return null;

    busyChars.add(avatar);
    try {
        const ctx = getCtx();
        const mainViews = await mainViewsFor(character);
        const digest = buildCharacterDigest(ctx, character, mainViews);
        const prompt = buildStoryEventPrompt(curStory, digest, reason);
        let raw = await callStoryModel(prompt, character, digest.userName);
        let packet = parseStoryPacket(raw, curStory.npcs[0]?.name || 'Участник');
        if (!packet.messages.length) {
            warn('событие НПС попытка 1 без сообщений, повторяю…', String(raw || '').slice(0, 300));
            const retryPrompt = appendStrictJsonHint(
                prompt,
                'ВАЖНО: верни ТОЛЬКО валидный JSON с непустым массивом "messages" (1–3 реплики от 1-го лица) и "npc".',
            );
            raw = await callStoryModel(retryPrompt, character, digest.userName, 3200);
            packet = parseStoryPacket(raw, curStory.npcs[0]?.name || 'Участник');
        }
        if (!packet.messages.length) {
            warn('событие НПС вернуло пустые сообщения — пропускаю шаг.');
            return null;
        }
        const result = applyStoryPacket(getStory(avatar, character.name), packet, {
            markUnread: true,
            activeNpcId,
        });
        saveStory(result.story);
        return result;
    } catch (e) {
        warn('событие НПС не сработало:', e);
        return null;
    } finally {
        busyChars.delete(avatar);
    }
}
