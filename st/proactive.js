import { avatarThumbnail, generateProactive, isAvatarVisible, isConversationOpenInTabs, isConversationVisible, isReplyBusy,
    openForAvatar, showProactiveReply } from '../app.js';
import { messageId } from '../core/message.js';
import { countProactive, hasProactiveAttempt, missedProactive, nextActiveTime, nextProactive,
    proactiveBatchDates, proactiveTiming } from '../core/proactive.js';
import { dayKey } from '../core/time.js';
import { validAvatar } from '../core/settings.js';
import { showProactiveToast } from '../ui/proactive-notice.js';
import { touchRecentDialog } from '../ui/recents.js';
import { playUiSound } from '../ui/sounds.js';
import { isSendingOutgoing, withReplyLock } from './browser-lock.js';
import { accountKey, checkProactiveAccount } from './account.js';
import { fileIsOpenInTavern } from './chat-guard.js';
import { onConversationMessage, openConversation } from './chatstore.js';
import { getCtx, getSettings, onSettingsChanged, proactiveSettingsKey, refreshProactiveSettings, toast, warn } from './ctx.js';

const MAX_SLEEP_MS = 5 * 60_000;
const HOUR_MS = 60 * 60_000;
const PREVIEW_LENGTH = 80;
const HASH_MULTIPLIER = 31;
const RANDOM_MULTIPLIER = 1664525;
const RANDOM_INCREMENT = 1013904223;
const UINT32_RANGE = 2 ** 32;
const missedRanges = new Map();
const plans = new Map();
let timer;
let leadership;
let leader = false;
let scanning = false;
let rescan = false;
let suspended = false;
let hiddenAt;
let channel;
let activeRequest;
let policy;

function allowsAutomatic(settings, avatar) {
    return settings.enabled && settings.proactiveEnabled && settings.proactiveChars.includes(avatar);
}

function planningKey(settings) {
    return JSON.stringify([settings.activeFrom, settings.activeTo, settings.gapMin, settings.gapMax,
        settings.silenceHours, settings.proactivePerDay, settings.maxUnanswered, settings.catchUp]);
}

function stableRandom(avatar, history) {
    // Один и тот же интервал при перечитывании файла и смене ведущей вкладки.
    let seed = 0;
    for (const symbol of `${avatar}:${history.lastAt}`) {
        seed = (Math.imul(seed, HASH_MULTIPLIER) + symbol.codePointAt(0)) >>> 0;
    }
    return () => {
        seed = (Math.imul(seed, RANDOM_MULTIPLIER) + RANDOM_INCREMENT) >>> 0;
        return seed / UINT32_RANGE;
    };
}

function rememberMissed(settings, range) {
    if (!settings.enabled || !settings.proactiveEnabled || !settings.catchUp) return;
    for (const avatar of settings.proactiveChars) {
        const prior = missedRanges.get(avatar);
        if (!prior) {
            missedRanges.set(avatar, range);
            continue;
        }
        missedRanges.set(avatar, {
            since: Math.min(prior.since ?? -Infinity, range.since ?? -Infinity),
            until: Math.max(prior.until, range.until),
        });
    }
}

function schedule(delay = 0) {
    clearTimeout(timer);
    if (!leader || suspended) return;
    if (scanning) {
        rescan = true;
        return;
    }
    timer = setTimeout(() => void scan(), Math.min(MAX_SLEEP_MS, Math.max(0, delay)));
}

function stopLeading() {
    clearTimeout(timer);
    leader = false;
    leadership?.abort();
    leadership = undefined;
    if (!activeRequest?.manual) activeRequest?.controller.abort();
}

function reconcile(settings = getSettings()) {
    for (const avatar of missedRanges.keys()) {
        if (!settings.catchUp || !allowsAutomatic(settings, avatar)) missedRanges.delete(avatar);
    }
    for (const avatar of plans.keys()) {
        if (!allowsAutomatic(settings, avatar)) plans.delete(avatar);
    }
    if (activeRequest && (activeRequest.key !== proactiveSettingsKey(settings)
        || (!activeRequest.manual && !allowsAutomatic(settings, activeRequest.avatar)))) {
        activeRequest.controller.abort();
    }
    if (suspended || !settings.enabled || !settings.proactiveEnabled || !settings.proactiveChars.length
        || !settings.proactivePerDay) {
        stopLeading();
        return;
    }
    if (leadership) {
        schedule();
        return;
    }
    const controller = new AbortController();
    leadership = controller;
    const locks = globalThis.navigator?.locks;
    if (!locks) {
        leader = true;
        schedule();
        return;
    }
    void locks.request(accountKey('svyaz-proactive'), { signal: controller.signal }, () => {
        if (controller.signal.aborted) return;
        leader = true;
        schedule();
        return new Promise(resolve => controller.signal.addEventListener('abort', resolve, { once: true }));
    }).catch(() => {
        if (!controller.signal.aborted) {
            stopLeading();
            warn('не удалось выбрать ведущую вкладку');
        }
    });
}

function planFor(avatar, history, settings, now, observedAt) {
    if (history.lastAt == null) return null;
    const random = () => stableRandom(avatar, history);
    const range = missedRanges.get(avatar);
    if (range) {
        const missed = missedProactive({ ...range, history, now, settings, random: random() });
        if (missed) {
            const wakeAt = nextActiveTime(now, settings, random());
            return wakeAt == null ? null : { ...missed, wakeAt, until: range.until - 1 };
        }
        missedRanges.delete(avatar);
    }
    const timing = proactiveTiming(history, observedAt);
    const baseline = nextProactive({ ...timing, now: timing.lastAt, settings, random: random() });
    const current = nextProactive({ ...timing, now, settings, todayCount: countProactive(history, now), random: random() });
    if (!baseline || !current) return null;
    const at = Math.max(baseline.at, current.at);
    return { at, reason: baseline.reason, wakeAt: at };
}

function notify(character, views) {
    const view = views.find(view => view.text.trim()) ?? views[0];
    const characters = Array.from(view?.text.replace(/\s+/gu, ' ').trim() || 'Фото');
    const snippet = characters.slice(0, PREVIEW_LENGTH).join('') + (characters.length > PREVIEW_LENGTH ? '…' : '');
    touchRecentDialog(character.avatar, { snippet, ts: Date.now(), lastFromUser: false, incUnread: 1 });
    playUiSound(getSettings().uiTheme, 'incoming', getSettings().uiSounds);
    function open() {
        window.focus();
        void openForAvatar(character.avatar);
    }
    try {
        showProactiveToast(character.name, snippet, open);
    } catch {
        warn('не удалось показать тост о новом сообщении');
    }
    if (!document.hidden || !getSettings().notifications || globalThis.Notification?.permission !== 'granted') return;
    try {
        const icon = avatarThumbnail(character.avatar);
        const notification = new Notification(character.name, { body: snippet, ...(icon && { icon }) });
        notification.onclick = () => {
            notification.close();
            open();
        };
    } catch {
        warn('браузер не показал системное уведомление');
    }
}

async function deliver(conv, character, saved) {
    const ids = new Set(saved.messages.map(messageId));
    channel?.postMessage({ avatar: conv.avatar, ids: [...ids] });
    if (isConversationVisible(conv)) {
        await showProactiveReply(conv, ids, saved.views);
    } else if (!channel || !await isConversationOpenInTabs(conv)) {
        notify(character, saved.views.filter(view => ids.has(view.id)));
    }
}

async function loadCharacter(avatar) {
    const ctx = getCtx();
    const index = ctx.characters?.findIndex(character => character?.avatar === avatar);
    const character = ctx.characters?.[index];
    if (!character?.shallow) return character;
    try {
        await ctx.unshallowCharacter?.(String(index));
    } catch {
        return null;
    }
    const loaded = getCtx().characters?.find(entry => entry?.avatar === avatar);
    return loaded && !loaded.shallow ? loaded : null;
}

async function requestProactive(conv, history, plan, { plannedSettings, manual = false } = {}) {
    const { avatar } = conv;
    return withReplyLock(avatar, async () => {
        if (activeRequest) return 'deferred';
        const settings = await refreshProactiveSettings();
        if (!settings.enabled) return 'disabled';
        if (!manual && planningKey(plannedSettings) !== planningKey(settings)) return 'deferred';
        const key = proactiveSettingsKey(settings);
        const controller = new AbortController();
        const { signal } = controller;
        const historical = plan.reason === 'catchUp';
        let attempt;
        let requestStarted = false;

        function datesFor(state, now) {
            const current = getSettings();
            if (suspended || signal.aborted || key !== proactiveSettingsKey(current) || state?.token !== history.token
                || state.unsaved || isReplyBusy(conv)) return [];
            if (!manual && (!leader || !allowsAutomatic(current, avatar))) return [];
            return proactiveBatchDates(plan, state, current, now, manual);
        }

        async function checkConversation() {
            if (!await conv.refresh({ allowMissing: manual })) return 'deferred';
            const [opened, sending] = await Promise.all([fileIsOpenInTavern(conv), isSendingOutgoing(avatar)]);
            if (opened) return 'open';
            const state = conv.proactiveState();
            if (sending || !datesFor(state, Date.now()).length
                || (attempt && state.ledger.attempt?.id !== attempt.id)) return 'deferred';
            return null;
        }

        async function revalidateSettings() {
            if (signal.aborted || key !== proactiveSettingsKey(await refreshProactiveSettings())) return false;
            const card = getCtx().characters?.find(entry => entry?.avatar === avatar);
            if (!card || card.shallow) return false;
            return !await checkConversation();
        }

        async function beforeCaption() {
            let current = false;
            try {
                current = await revalidateSettings();
                return current;
            } finally {
                if (!current) controller.abort();
            }
        }

        const request = { avatar, key, manual, controller };
        activeRequest = request;
        try {
            const blocked = await checkConversation();
            if (blocked) return blocked;
            if (history.legacySpend) await conv.migrateProactiveSpend();
            const today = Date.now();
            const state = conv.proactiveState();
            if (state?.token !== history.token) return 'deferred';
            if (countProactive(state, historical ? plan.at : today) >= settings.proactivePerDay) return 'limit';
            const character = await loadCharacter(avatar);
            if (!character) return 'card';
            const dates = datesFor(state, Date.now());
            if (!dates.length) return 'deferred';
            attempt = await conv.reserveProactive(history, state => {
                const now = Date.now();
                if (!datesFor(state, now).length) return;
                return { now, day: dayKey(historical ? plan.at : now), limit: settings.proactivePerDay,
                    opportunity: state.opportunity, manual };
            }, { background: !manual });
            if (!attempt || !await revalidateSettings()) return 'deferred';
            const saved = await generateProactive(conv, character, {
                reason: plan.reason, at: historical ? plan.at : today,
                limit: dates.length, snapshot: state.persona, settings, signal,
                beforeCaption,
                beforeRequest: revalidateSettings,
                onRequestStart() {
                    if (requestStarted) return;
                    requestStarted = true;
                    if (historical) missedRanges.delete(avatar);
                },
                async save(conversation, batch, { reconciliationId, choices }) {
                    if (!await revalidateSettings()) return null;
                    return conversation.appendProactive(batch, history.token, attempt.id,
                        state => datesFor(state, Date.now()), reconciliationId, choices);
                },
            });
            if (!saved) return requestStarted ? 'discarded' : 'deferred';
            await deliver(conv, character, saved);
            return 'sent';
        } finally {
            if (attempt && !requestStarted) {
                await conv.releaseProactive(attempt.id).catch(() => warn('не удалось отменить резерв проактивного запроса'));
            }
            if (activeRequest === request) activeRequest = undefined;
        }
    }, { ifAvailable: true, required: true });
}

async function loadProactiveHistory(conv) {
    const history = conv.proactiveState();
    if (!history?.legacySpend) return history;
    await checkProactiveAccount(getCtx());
    await conv.migrateProactiveSpend();
    return conv.proactiveState();
}

async function visit(character, settings) {
    const { avatar } = character;
    const conv = await openConversation(character, { existingOnly: true, background: true });
    if (!conv) {
        missedRanges.delete(avatar);
        return;
    }
    try {
        const history = await loadProactiveHistory(conv);
        if (!history || history.unsaved) return;
        const now = Date.now();
        const key = planningKey(settings);
        if (hasProactiveAttempt(history.ledger, history.opportunity, now)) return;
        const prior = plans.get(avatar);
        const observedAt = prior?.token === history.token ? Math.min(prior.observedAt, now) : now;
        const plan = prior?.token === history.token && prior.observedAt === observedAt && prior.key === key && prior.plan?.wakeAt >= now
            ? prior.plan : planFor(avatar, history, settings, now, observedAt);
        if (!plan) {
            plans.delete(avatar);
            return;
        }
        plans.set(avatar, { key, token: history.token, plan, observedAt });
        if (plan.wakeAt > now) return plan.wakeAt;
        await requestProactive(conv, history, plan, { plannedSettings: settings });
    } finally {
        conv.release();
    }
}

async function scan() {
    if (!leader || suspended) return;
    scanning = true;
    rescan = false;
    let wakeAt = Date.now() + MAX_SLEEP_MS;
    try {
        const settings = getSettings();
        for (const avatar of settings.proactiveChars) {
            if (!leader || !allowsAutomatic(getSettings(), avatar)) break;
            const character = getCtx().characters?.find(entry => entry?.avatar === avatar);
            if (!character) continue;
            try {
                wakeAt = Math.min(wakeAt, await visit(character, settings) ?? Infinity);
            } catch {
                warn('проактивное сообщение не удалось подготовить или сохранить');
            }
        }
    } finally {
        scanning = false;
        schedule(rescan ? 0 : wakeAt - Date.now());
    }
}

async function showFromAnotherTab({ data }) {
    const { avatar, ids } = data ?? {};
    schedule();
    if (!Array.isArray(ids) || !validAvatar(avatar) || !isAvatarVisible(avatar) || !getSettings().enabled) return;
    const character = getCtx().characters?.find(entry => entry?.avatar === avatar);
    if (!character) return;
    const conv = await openConversation(character, { existingOnly: true, background: true });
    if (!conv) return;
    try {
        const wanted = new Set(ids);
        const found = conv.views().filter(view => view.proactive && wanted.has(view.id));
        await showProactiveReply(conv, new Set(found.map(view => view.id)));
    } finally {
        conv.release();
    }
}

function onVisibility() {
    const now = Date.now();
    const settings = getSettings();
    if (document.hidden) {
        hiddenAt ??= now;
    } else {
        if (hiddenAt != null && now - hiddenAt >= settings.silenceHours * HOUR_MS) {
            rememberMissed(settings, { since: hiddenAt, until: now });
            for (const observation of plans.values()) observation.plan = null;
        }
        hiddenAt = undefined;
    }
    reconcile(settings);
}

export function startProactive() {
    const settings = getSettings();
    rememberMissed(settings, { until: Date.now() });
    if (globalThis.BroadcastChannel) {
        channel = new BroadcastChannel(accountKey('svyaz-conversations'));
        channel.onmessage = event => void showFromAnotherTab(event).catch(() => warn('не удалось обновить открытую переписку'));
    }
    onConversationMessage(avatar => {
        schedule();
        channel?.postMessage({ avatar });
    });
    onSettingsChanged(next => {
        const key = proactiveSettingsKey(next);
        if (key === policy) return;
        policy = key;
        reconcile(next);
    });
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', () => {
        suspended = true;
        stopLeading();
        activeRequest?.controller.abort();
    });
    window.addEventListener('pageshow', () => {
        suspended = false;
        onVisibility();
    });
    onVisibility();
}

export async function pokeCurrentCharacter() {
    const ctx = getCtx();
    const character = ctx.characters?.[ctx.characterId];
    if (ctx.groupId || !validAvatar(character?.avatar)) return toast('info', 'Выберите персонажа с существующей перепиской.');
    let conv;
    try {
        conv = await openConversation(character, { existingOnly: true });
        const history = conv?.proactiveState();
        if (!history) return toast('info', 'Сначала начните переписку с персонажем.');
        const result = await requestProactive(conv, history, { reason: 'interval' }, { manual: true });
        if (result === 'sent') return;
        if (result === 'limit') return toast('info', 'Лимит запросов на сегодня исчерпан.');
        if (result === 'disabled') return toast('info', 'Связь выключена в настройках расширения.');
        if (result === 'open') return toast('warning', 'Файл открыт в обычном чате SillyTavern.');
        if (result === 'card') return toast('info', 'Карточка персонажа ещё загружается. Попробуйте позже.');
        if (result === 'discarded') return toast('info', 'Запрос учтён. Ответ в переписку не добавлен.');
        toast('info', 'Запрос отложен: переписка занята, изменилась или обновились настройки.');
    } catch {
        toast('error', 'Не удалось получить или сохранить сообщение.');
    } finally {
        conv?.release();
    }
}
