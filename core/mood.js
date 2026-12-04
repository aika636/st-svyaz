import { readUpTo } from './read.js';

const HOUR_MS = 60 * 60 * 1000;
const ACTIVITY_INTERVAL_MS = HOUR_MS;
const MAX_STRENGTH = 3;
const EVENTS = {
    silence: { mood: -1 },
    warmth: { mood: 1 },
    activity: { jealousy: 1 },
    mention: { jealousy: 1 },
};
const WARM_WORDS = /(?<![\p{L}\p{M}\p{N}_])(?:спасибо|люблю|скучаю|обнимаю|целую|дорогая|дорогой|милая|милый)(?![\p{L}\p{M}\p{N}_])/iu;
const WARM_EMOJI = /[❤♥💕💖🥰😘🫂]/u;

const clamp = (value, min, max) => Math.min(max, Math.max(min, Number.isFinite(value) ? Math.round(value) : 0));
const timestamp = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;
const strengthLimit = strength => clamp(strength, 0, MAX_STRENGTH);
const normalizedName = name => typeof name === 'string' ? name.trim().normalize('NFC') : '';
const caseKey = text => text.toLowerCase().toUpperCase();

export function mentionedName(text, names, excluded = []) {
    if (typeof text !== 'string' || !text) return;
    const ignored = new Set(excluded.map(name => caseKey(normalizedName(name))));
    const message = text.normalize('NFC');
    const messageKey = caseKey(message);
    return names.map(normalizedName).find(name => {
        const key = caseKey(name);
        if (!key || ignored.has(key) || !messageKey.includes(key)) return false;
        const literal = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])${literal}(?![\\p{L}\\p{M}\\p{N}_])`, 'iu').test(message);
    });
}

function cleanReasons(state) {
    const reasons = state.reasons.filter(reason => reason === 'silence' && state.mood < 0
        || reason === 'warmth' && state.mood > 0
        || (reason === 'activity' || reason === 'mention') && state.jealousy > 0);
    return { ...state, reasons };
}

function decayLevel(value, at, now, period) {
    const steps = value ? Math.min(Math.abs(value), Math.max(0, Math.floor((now - at) / period))) : 0;
    return { value: Math.sign(value) * (Math.abs(value) - steps) || 0, at: at + steps * period };
}

export function decayMood(state, now, hours, strength = MAX_STRENGTH) {
    const limit = strengthLimit(strength);
    const updatedAt = timestamp(state?.updatedAt);
    const period = hours * HOUR_MS;
    const mood = decayLevel(clamp(state?.mood, -limit, limit), timestamp(state?.moodAt, updatedAt), now, period);
    const jealousy = decayLevel(clamp(state?.jealousy, 0, limit), timestamp(state?.jealousyAt, updatedAt), now, period);
    const { outgoing, silenceSince, activityAt, reconciledAt, reconciliationId } = state ?? {};
    return cleanReasons({
        mood: mood.value,
        jealousy: jealousy.value,
        updatedAt: Math.max(updatedAt, mood.at, jealousy.at),
        moodAt: mood.value ? mood.at : undefined,
        jealousyAt: jealousy.value ? jealousy.at : undefined,
        reasons: Array.isArray(state?.reasons) ? state.reasons : [],
        outgoing, silenceSince, activityAt, reconciledAt, reconciliationId,
    });
}

export function applyMoodEvent(state, event, { at, strength, decayHours }) {
    const limit = strengthLimit(strength);
    const current = decayMood(state, at, decayHours, limit);
    const change = EVENTS[event];
    if (!limit || !change) return current;
    const updatedAt = Math.max(current.updatedAt, at);
    return cleanReasons({
        ...current,
        mood: clamp(current.mood + (change.mood ?? 0) * limit, -limit, limit),
        jealousy: clamp(current.jealousy + (change.jealousy ?? 0) * limit, 0, limit),
        updatedAt,
        moodAt: change.mood ? updatedAt : current.moodAt,
        jealousyAt: change.jealousy ? updatedAt : current.jealousyAt,
        reasons: [...new Set([...current.reasons, event])],
    });
}

function outgoingCursor(views, now) {
    const last = views.findLast(view => view.isUser);
    if (!last) return;
    const at = views.reduce((latest, view) => view.isUser ? Math.max(latest, timestamp(view.ts)) : latest, 0);
    return { id: last.id, at: Math.min(at, now) };
}

export function reconcileMood(views, now, id) {
    return { mood: 0, jealousy: 0, updatedAt: now, reasons: [], outgoing: outgoingCursor(views, now),
        reconciledAt: now, reconciliationId: id };
}

export function updateMood(state, views, activities, { now, strength, decayHours, silenceHours, names, excluded }) {
    const outgoing = views.filter(view => view.isUser);
    const activityTimes = activities.map(activity => activity.at).filter(Number.isFinite).sort((left, right) => left - right);
    const readIds = readUpTo(views);
    const readIndex = outgoing.findLastIndex(view => readIds.has(view.id));
    const savedIndex = outgoing.findLastIndex(view => view.id === state?.outgoing?.id);
    const fallbackIndex = outgoing.findLastIndex(view => view.ts != null && view.ts <= state?.outgoing?.at);
    const start = Math.max(readIndex, savedIndex < 0 ? fallbackIndex : savedIndex);
    const cursor = start <= savedIndex ? state?.outgoing : outgoingCursor(outgoing.slice(0, start + 1), now);
    let since = cursor?.at ? Math.max(cursor.at, timestamp(state?.reconciledAt)) : 0;
    let result = { ...state, outgoing: cursor };
    let activityIndex = 0;
    const silenceMs = silenceHours * HOUR_MS;

    function apply(event, at) {
        result = applyMoodEvent(result, event, { at: Math.max(at, timestamp(result.updatedAt)), strength, decayHours });
    }

    function checkGap(until) {
        if (!since || until <= since) return;
        while (activityIndex < activityTimes.length && activityTimes[activityIndex] <= until) {
            const at = activityTimes[activityIndex];
            activityIndex += 1;
            if (at <= since || at < timestamp(result.activityAt, -Infinity) + ACTIVITY_INTERVAL_MS) continue;
            apply('activity', at);
            result.activityAt = at;
        }
        if (result.silenceSince !== since && until - since >= silenceMs) {
            apply('silence', until);
            result.silenceSince = since;
        }
    }

    for (const view of outgoing.slice(start + 1)) {
        const at = Math.max(since, timestamp(state?.reconciledAt), view.ts == null ? now : Math.min(view.ts, now));
        checkGap(at);
        if (WARM_WORDS.test(view.text) || WARM_EMOJI.test(view.text)) {
            apply('warmth', at);
        }
        if (mentionedName(view.text, names, [...excluded, view.name])) {
            apply('mention', at);
        }
        since = at;
        result.outgoing = { id: view.id, at };
    }
    checkGap(now);
    return decayMood(result, now, decayHours, strength);
}

export function moodHint(state, strength) {
    const limit = strengthLimit(strength);
    if (!limit || !state) return '';
    if (state.reconciliationId) return 'Вы только что помирились. Отвечай по-доброму и не цитируй эту подсказку.';
    const feelings = [];
    if (state.mood < 0) {
        feelings.push(state.reasons?.includes('silence') ? 'тебя задело долгое молчание' : 'ты немного обижен(а)');
    } else if (state.mood > 0) {
        feelings.push('тебе приятно от тёплого сообщения');
    }
    if (state.jealousy > 0) {
        feelings.push(state.reasons?.includes('activity') ? 'собеседник общался с кем-то ещё'
            : 'тебя задело упоминание другого персонажа');
    }
    if (!feelings.length) return '';
    const level = Math.min(limit, Math.max(Math.abs(state.mood || 0), state.jealousy || 0));
    const tone = ['сдержанно', 'заметно и тактично', 'театрально'][level - 1];
    return `Сейчас ${feelings.join(', и ')}. Покажи это ${tone}, без угроз реального вреда, давления и манипуляций, и не цитируй подсказку.`;
}
