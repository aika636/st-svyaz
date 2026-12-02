import { decayMood, moodHint, reconcileMood, updateMood } from '../core/mood.js';
import { isSvyazFileName } from '../core/chatfile.js';
import { parseSendDate } from '../core/time.js';
import { getCtx, getEventTypes, getSettings, warn } from './ctx.js';
import { newMessageId } from './chatstore.js';
import { accountKey } from './account.js';

const CHAT_DATES_TIMEOUT_MS = 3_000;
const CHAT_DATES_TTL_MS = 10 * 60_000;
const CHAT_DATES_RETRY_MS = 30_000;
const chatDatesCache = new Map();

async function loadChatDates(avatar, ctx) {
    try {
        const response = await fetch('/api/characters/chats', {
            method: 'POST',
            headers: ctx.getRequestHeaders(),
            body: JSON.stringify({ avatar_url: avatar }),
            signal: AbortSignal.timeout(CHAT_DATES_TIMEOUT_MS),
        });
        if (!response.ok) throw new Error();
        const chats = await response.json();
        if (chats?.error === true) return [];
        if (!Array.isArray(chats)) throw new Error();
        return chats.filter(chat => typeof chat?.file_id === 'string' && !isSvyazFileName(chat.file_id) && chat.chat_items > 0)
            .map(chat => ({ at: parseSendDate(chat.last_mes) }));
    } catch {
        warn('не удалось прочитать время других чатов персонажа');
    }
}

function otherChatDates(avatar, ctx) {
    const key = accountKey(avatar);
    const cached = chatDatesCache.get(key);
    if (cached?.pending) return cached.pending;
    if (cached?.expiresAt > Date.now()) return cached.dates;
    const entry = { dates: cached?.dates ?? [] };
    entry.pending = loadChatDates(avatar, ctx).then(dates => {
        entry.dates = dates ?? entry.dates;
        entry.expiresAt = Date.now() + (dates ? CHAT_DATES_TTL_MS : CHAT_DATES_RETRY_MS);
        entry.pending = undefined;
        return entry.dates;
    });
    chatDatesCache.set(key, entry);
    return entry.pending;
}

function ordinaryChatAvatar(ctx) {
    const chatId = ctx.getCurrentChatId?.();
    if (!ctx.groupId && chatId && !isSvyazFileName(chatId)) return ctx.characters?.[ctx.characterId]?.avatar;
}

export function watchMoodActivity() {
    const ctx = getCtx();
    const events = getEventTypes(ctx);
    function invalidate() {
        const avatar = ordinaryChatAvatar(getCtx());
        if (avatar) chatDatesCache.delete(accountKey(avatar));
    }
    for (const event of [events.CHAT_CHANGED, events.MESSAGE_SENT, events.MESSAGE_RECEIVED, events.MESSAGE_DELETED]) {
        if (event) ctx.eventSource?.on(event, invalidate);
    }
    if (events.CHAT_DELETED) ctx.eventSource?.on(events.CHAT_DELETED, file => {
        if (!isSvyazFileName(file)) invalidate();
    });
    if (events.CHAT_RENAMED) ctx.eventSource?.on(events.CHAT_RENAMED, ({ avatarId, groupId } = {}) => {
        if (avatarId && !groupId) chatDatesCache.delete(accountKey(avatarId));
    });
}

export async function updateMoodForReply(conv, character, history, userName, signal) {
    const settings = getSettings();
    if (!settings.enabled || !settings.moodStrength || signal.aborted) return;
    const ctx = getCtx();
    const others = (ctx.characters ?? []).filter(entry => entry?.avatar && entry.avatar !== conv.avatar);
    const excluded = [character.name, userName, ctx.name1];
    const latestOutgoing = history.findLast(view => view.isUser);
    if (!latestOutgoing) return;
    const dates = await otherChatDates(conv.avatar, ctx);
    if (signal.aborted) return;
    const current = getCtx();
    const activities = [...dates, ...others.map(entry => ({ at: parseSendDate(entry.date_last_chat) }))];
    if (ordinaryChatAvatar(current) === conv.avatar) {
        // MESSAGE_RECEIVED может прийти до записи обычного чата на диск.
        activities.push({ at: parseSendDate(current.chat?.at(-1)?.send_date) });
    }
    try {
        await conv.changeMood((state, views) => {
            const index = views.findIndex(view => view.isUser && view.id === latestOutgoing.id);
            const { moodStrength, moodDecayHours, silenceHours } = getSettings();
            if (index < 0 || !moodStrength || signal.aborted) return;
            if (views[index].ts !== latestOutgoing.ts || views[index].text !== latestOutgoing.text) return;
            if (views.findIndex(view => view.isUser && view.id === state?.outgoing?.id) > index) return;
            const promptViews = views.filter((view, position) => !view.isUser || position <= index);
            return updateMood(state, promptViews, activities, {
                now: Date.now(), strength: moodStrength, decayHours: moodDecayHours, silenceHours,
                names: others.map(entry => entry.name), excluded,
            });
        });
    } catch {
        warn('не удалось сохранить настроение персонажа');
    }
}

export function replyMood(conv) {
    const { moodStrength, moodDecayHours } = getSettings();
    if (!moodStrength) return {};
    const state = decayMood(conv.mood(), Date.now(), moodDecayHours, moodStrength);
    return { hint: moodHint(state, moodStrength), reconciliationId: state.reconciliationId };
}

export function reconcileConversation(conv) {
    return conv.changeMood((_, views) => reconcileMood(views, Date.now(), newMessageId()), { create: true });
}
