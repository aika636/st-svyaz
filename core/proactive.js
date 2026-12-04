import { dayKey, parseSendDate } from './time.js';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const WINDOW_JITTER_MS = 5 * MINUTE_MS;
const MINUTES_PER_DAY = 24 * 60;
const CATCH_UP_BUBBLES = 3;
const LIVE_BUBBLES = 4;
const SPENT_HISTORY_DAYS = 7;
const LEGACY_BATCH_MS = 3;

function minuteOfDay(value) {
    const [hour, minute] = value.split(':').map(Number);
    return hour * 60 + minute;
}

export function isActiveTime(at, { activeFrom, activeTo }) {
    const date = new Date(at);
    const minute = date.getHours() * 60 + date.getMinutes();
    const from = minuteOfDay(activeFrom);
    const to = minuteOfDay(activeTo);
    if (!Number.isFinite(minute)) return false;
    if (from === to) return true;
    if (from < to) return minute >= from && minute < to;
    return minute >= from || minute < to;
}

function nextDay(at) {
    const date = new Date(at);
    return date.setHours(24, 0, 0, 0);
}

export function nextActiveTime(at, settings, random) {
    if (isActiveTime(at, settings)) return at;
    const date = new Date(at);
    const from = minuteOfDay(settings.activeFrom);
    const to = minuteOfDay(settings.activeTo);
    const [hour, minute] = settings.activeFrom.split(':').map(Number);
    const lengthMs = ((to - from + MINUTES_PER_DAY) % MINUTES_PER_DAY) * MINUTE_MS;
    const jitter = Math.floor(random() * Math.min(WINDOW_JITTER_MS, lengthMs - 1));
    let start = date.setHours(hour, minute, 0, 0);
    if (start < at || !isActiveTime(start + jitter, settings)) {
        date.setDate(date.getDate() + 1);
        start = date.setHours(hour, minute, 0, 0);
    }
    // DST может целиком пропустить короткое окно. Следующий пересчёт попробует снова.
    if (!isActiveTime(start + jitter, settings)) return null;
    return start + jitter;
}

export function nextProactive({ now, settings, lastUserAt, lastCharAt, todayCount = 0, lastProactiveAt,
    unanswered = 0, random = Math.random }) {
    const lastAt = Math.max(lastUserAt ?? -Infinity, lastCharAt ?? -Infinity);
    if (!Number.isFinite(lastAt) || !settings.proactivePerDay || unanswered >= settings.maxUnanswered) return null;
    const gap = settings.gapMin + random() * (settings.gapMax - settings.gapMin);
    const intervalAt = lastAt + Math.round(gap * MINUTE_MS);
    const alreadyFollowedUp = lastProactiveAt != null && lastProactiveAt >= lastUserAt;
    const silenceAt = lastUserAt != null && !alreadyFollowedUp
        ? Math.max(lastAt + 1, lastUserAt + settings.silenceHours * HOUR_MS)
        : Infinity;
    const reason = silenceAt <= intervalAt ? 'silence' : 'interval';
    const quotaAt = todayCount >= settings.proactivePerDay ? nextDay(now) : now;
    const at = nextActiveTime(Math.max(quotaAt, Math.min(intervalAt, silenceAt)), settings, random);
    return at == null ? null : { at, reason };
}

function oldestSpentDay(now) {
    const date = new Date(now);
    date.setDate(date.getDate() - SPENT_HISTORY_DAYS);
    return date.setHours(0, 0, 0, 0);
}

export function proactiveHistory(messages, ledger) {
    const spent = ledger?.spent ?? {};
    let previousLegacy;
    let lastUserAt = null;
    let lastCharAt = null;
    let lastProactiveAt = null;
    let lastDeliveryAt = null;
    let unanswered = 0;
    for (const message of messages) {
        const previous = previousLegacy;
        previousLegacy = undefined;
        if (message.is_system) continue;
        const at = parseSendDate(message.send_date);
        if (message.is_user) {
            unanswered = 0;
            if (at != null) lastUserAt = Math.max(lastUserAt ?? at, at);
            continue;
        }
        if (at != null) lastCharAt = Math.max(lastCharAt ?? at, at);
        if (!message.extra?.svyazProactive) {
            unanswered = 0;
            continue;
        }
        unanswered += 1;
        const deliveredAt = parseSendDate(message.extra.svyazProactiveDeliveredAt);
        if (deliveredAt != null) lastDeliveryAt = Math.max(lastDeliveryAt ?? deliveredAt, deliveredAt);
        if (at == null) continue;
        lastProactiveAt = Math.max(lastProactiveAt ?? at, at);
        if (!ledger?.spent) {
            const day = dayKey(at);
            const reason = message.extra.svyazProactive;
            const sameBatch = previous?.day === day && previous.reason === reason
                && at >= previous.start && at - previous.start <= LEGACY_BATCH_MS;
            if (!sameBatch) spent[day] = (spent[day] ?? 0) + 1;
            previousLegacy = { day, reason, start: sameBatch ? previous.start : at };
        }
    }
    const lastAt = Math.max(lastUserAt ?? -Infinity, lastCharAt ?? -Infinity);
    return { lastAt: Number.isFinite(lastAt) ? lastAt : null, lastUserAt, lastCharAt, lastProactiveAt,
        lastDeliveryAt, unanswered, ledger: { ...ledger, spent } };
}

export function countProactive(history, at) {
    const count = history.ledger.spent[dayKey(at)];
    return Number.isSafeInteger(count) && count > 0 ? count : 0;
}

export function recentProactiveSpend(ledger, now) {
    const firstDay = dayKey(oldestSpentDay(now));
    return Object.fromEntries(Object.entries(ledger.spent).filter(([date, count]) =>
        date >= firstDay && Number.isSafeInteger(count) && count > 0));
}

function attemptMarker(ledger) {
    if (Array.isArray(ledger.automatic)) {
        const { id, at } = ledger.attempt ?? {};
        return { id, day: dayKey(at), opportunity: ledger.automatic.at(-1) };
    }
    return ledger.automatic;
}

export function hasProactiveAttempt(ledger, opportunity, now) {
    const marker = attemptMarker(ledger);
    return marker?.opportunity === opportunity && marker?.day === dayKey(now);
}

export function debitProactive(ledger, { id, day, now, limit, opportunity, manual, storyEvent = false }) {
    const firstDay = dayKey(oldestSpentDay(now));
    const seen = !storyEvent && hasProactiveAttempt(ledger, opportunity, now);
    if (day < firstDay || (seen && !manual)) return null;
    const spent = recentProactiveSpend(ledger, now);
    const count = spent[day] ?? 0;
    if (count >= limit) return null;
    spent[day] = count + 1;
    const attempt = { id, day, at: now };
    const automatic = attemptMarker(ledger);
    if (storyEvent) {
        return {
            ...ledger,
            spent,
            attempt: { ...attempt, previousStoryEventAt: ledger.storyEventAt ?? 0 },
            ...(automatic && { automatic }),
            storyEventAt: now,
        };
    }
    return { ...ledger, spent, attempt,
        automatic: seen ? automatic : { id, day: dayKey(now), opportunity } };
}

export function refundProactive(ledger, id) {
    const { attempt, automatic, ...remaining } = ledger;
    if (!attempt || attempt.id !== id) return null;
    const spent = { ...remaining.spent };
    const count = spent[attempt.day];
    if (count > 1) spent[attempt.day] = count - 1;
    else delete spent[attempt.day];
    if (attempt.previousStoryEventAt) remaining.storyEventAt = attempt.previousStoryEventAt;
    else if (Object.hasOwn(attempt, 'previousStoryEventAt')) delete remaining.storyEventAt;
    return { ...remaining, spent, ...(automatic && automatic.id !== id && { automatic }) };
}

export function proactiveTiming(history, observedAt) {
    const charAt = Math.max(history.lastCharAt ?? -Infinity, history.lastDeliveryAt ?? -Infinity);
    return {
        ...history,
        lastAt: history.lastAt == null ? null : Math.min(history.lastAt, observedAt),
        lastCharAt: Number.isFinite(charAt) ? Math.min(charAt, observedAt) : null,
        lastUserAt: history.lastUserAt == null ? null : Math.min(history.lastUserAt, observedAt),
    };
}

export function missedProactive({ since = -Infinity, until, now = until, history, settings, random }) {
    if (!settings.catchUp || history.lastAt == null || history.lastAt >= until) return null;
    const first = nextProactive({ ...proactiveTiming(history, now), now: history.lastAt, settings, random });
    if (!first || first.at < since) return null;
    const firstDay = oldestSpentDay(now);
    let at = first.at < firstDay ? nextActiveTime(firstDay, settings, random) : first.at;
    while (at != null && at < until) {
        if (countProactive(history, at) < settings.proactivePerDay) return { at, reason: 'catchUp' };
        at = nextActiveTime(nextDay(at), settings, random);
    }
    return null;
}

function proactiveSendDates({ at, until, limit, settings }) {
    const dates = [];
    const day = dayKey(at);
    for (let time = at; dates.length < limit && time <= until && dayKey(time) === day; time += 1) {
        if (!isActiveTime(time, settings)) break;
        dates.push(time);
    }
    return dates;
}

export function proactiveBatchDates(plan, history, settings, now, manual = false) {
    const catchUp = plan.reason === 'catchUp';
    if (!manual && !isActiveTime(now, settings)) return [];
    const unanswered = manual ? LIVE_BUBBLES : settings.maxUnanswered - history.unanswered;
    const limit = Math.min(unanswered, catchUp ? CATCH_UP_BUBBLES : LIVE_BUBBLES);
    if (limit < 1) return [];
    if (catchUp) {
        if (!settings.catchUp || plan.at <= history.lastAt) return [];
        return proactiveSendDates({ at: plan.at, until: Math.min(plan.until, now - 1), limit, settings });
    }
    return Array(limit).fill(now);
}
