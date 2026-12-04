import { createMessage, messageId, sameMessageView } from './core/message.js';
import { buildPrompt, recentHistory } from './core/prompt.js';
import { lastUnreadOutgoing, readUpTo } from './core/read.js';
import { parseReplyParts, replySchedule } from './core/reply.js';
import { voiceAttemptActive, VOICE_ATTEMPT_MS } from './core/voice.js';
import { validAvatar } from './core/settings.js';
import { hasBrowserActivity, withBrowserActivity, withOutgoingActivity, withReplyLock } from './st/browser-lock.js';
import { newMessageId, openConversation, uploadImage } from './st/chatstore.js';
import { SVYAZ_CHAT_WARNING } from './st/chat-guard.js';
import { activeSvyazChat, isOpenInTavern, getCtx, getSettings, toast, fail, log } from './st/ctx.js';
import { generateReply, ReplyError } from './st/generate.js';
import { scheduleMemory } from './st/memory.js';
import { replyMood, updateMoodForReply, reconcileConversation } from './st/mood.js';
import { preparePhotos } from './st/photos.js';
import { completePhoto, currentPhotoPromptStyle, isPhotoRunning, photoLimitFor, reservePhoto } from './st/character-photos.js';
import { completeVoice, isVoiceRunningHere, listenVoiceChanges, localVoiceRecovery, localVoiceUrl, notifyVoiceChange,
    uploadUserVoice, voiceAvailable, withVoiceJob } from './st/voice.js';
import { finishReply, isPlayingReply, playReply } from './ui/reply-playback.js';
import { openScreen, getOpenScreen } from './ui/screen.js';
import { openHub, getOpenHub } from './ui/hub.js';
import { touchRecentDialog, markDialogRead, removeRecentDialog } from './ui/recents.js';
import { playUiSound } from './ui/sounds.js';
import { showStoryNotification } from './ui/notify-banner.js';
import {
    getStory, updateStory, sendNpcMessage, triggerStoryNpcEvent,
    deleteStoryNpcMessage, clearStoryNpcMessages, removeStoryNpc,
} from './st/story-engine.js';
import { recordInteraction, relationshipPromptHint } from './st/relationships.js';

const VOICE_REFRESH_MS = 5_000;
const replyQueues = new Map();
const IDENTITY_MACROS = /{{(?:char|user|group|groupNotMuted|charIfNotGroup)}}|<(?:USER|BOT|CHAR|GROUP|CHARIFNOTGROUP)>/gi;
let opening = false;
let visibleConversation;
let pendingMainForward = null;
let pendingNpcForward = null;

function screenFor(conv) {
    if (visibleConversation?.key === conv.key) return visibleConversation.screen;
}

export const isReplyBusy = conv => replyQueues.has(conv.key) || isPlayingReply(screenFor(conv));
export const isConversationVisible = conv => Boolean(screenFor(conv));
export const isAvatarVisible = avatar => visibleConversation?.avatar === avatar;
const screenActivity = ({ avatar, file }) => `svyaz-screen:${JSON.stringify([avatar, file])}`;
export const isConversationOpenInTabs = conv => hasBrowserActivity(screenActivity(conv));
export const avatarThumbnail = avatar => validAvatar(avatar)
    ? `/thumbnail?type=avatar&file=${encodeURIComponent(avatar)}` : '';

function replyIdentity(ctx, character, { userName, persona }) {
    const selected = ctx.characters?.find(ch => ch?.avatar === character.avatar) ?? character;
    const options = { name1Override: userName, name2Override: selected.name, groupOverride: selected.name, replaceCharacterCard: false };
    // Макросы обычного чата могут читать его историю и менять его переменные.
    function substitute(value) {
        if (typeof value !== 'string') return '';
        return value.replace(IDENTITY_MACROS, macro => ctx.substituteParams?.(macro, options) ?? macro);
    }
    const card = {
        name: selected.name,
        description: substitute(selected.description ?? selected.data?.description),
        personality: substitute(selected.personality ?? selected.data?.personality),
        scenario: substitute(selected.scenario ?? selected.data?.scenario),
        mesExamples: substitute(selected.mes_example ?? selected.data?.mes_example),
    };
    return { card, userName, persona: substitute(persona) };
}

function displayView(view) {
    if (view?.photo?.state === 'pending' && !isPhotoRunning(view.id)) {
        return { ...view, photo: { ...view.photo, state: 'failed' } };
    }
    if (!view?.voice || view.voice.state === 'done') return view;
    if (view.voice.state === 'pending'
        && (isVoiceRunningHere(view.id) || (voiceAttemptActive(view.voice) && !localVoiceRecovery(view)))) return view;
    const url = localVoiceUrl(view);
    return { ...view, voice: { ...view.voice, state: 'failed', ...(url && { url, unsaved: true }) } };
}

function showSaved(screen, { views }) {
    const showing = visibleConversation;
    screen.syncMessages(views.map(view => displayView(view)), showing?.hiddenReplyIds);
    if (showing?.screen === screen) showing.scheduleVoiceRefresh?.(views);
    const readIds = readUpTo(views);
    for (const view of views) {
        screen.setState(view.id, view.state);
        if (view.isUser) screen.setRead(view.id, readIds.has(view.id));
    }
    const lastView = views.at(-1);
    if (lastView && showing?.avatar) {
        const snippetText = lastView.text?.trim() || (lastView.voice ? 'Голосовое сообщение' : 'Фото');
        touchRecentDialog(showing.avatar, {
            snippet: snippetText.slice(0, 80),
            ts: lastView.ts || Date.now(),
            lastFromUser: Boolean(lastView.isUser),
            unread: 0,
        });
    }
    return readIds;
}

async function saveReply(conv, messages, { replyTo, positionalTarget, reconciliationId }) {
    try {
        return await conv.append(messages, { retryOnFailure: false, replyTo, positionalTarget, reconciliationId });
    } catch {
        if (isOpenInTavern(conv)) throw new ReplyError('файл открыт в обычном чате SillyTavern');
        // Потерянное подтверждение POST могло оставить весь ответ в файле.
        if (await conv.refresh().catch(() => false)) {
            const views = conv.views();
            const ids = new Set(views.map(view => view.id));
            const textMessages = messages.filter(message => !message.extra.svyazPhoto);
            if (textMessages.every(message => ids.has(messageId(message)))
                && messages.some(message => ids.has(messageId(message)))) return { views };
        }
        throw new ReplyError('не удалось сохранить ответ');
    }
}

function showMediaUpdate(conv) {
    const screen = screenFor(conv);
    if (screen) showSaved(screen, { views: conv.views() });
}

function endPhotoJob(conv, releasePhoto) {
    try {
        releasePhoto?.();
        if (releasePhoto) showMediaUpdate(conv);
    } finally {
        conv.release();
    }
}

async function runPhoto(conv, message, releasePhoto) {
    try {
        await completePhoto(conv, message);
    } finally {
        endPhotoJob(conv, releasePhoto);
    }
}

async function saveReplyWithPhoto(conv, messages, target, signal, save = saveReply) {
    const photo = messages.find(message => message.extra.svyazPhoto);
    if (!photo) return save(conv, messages, target);
    const photoId = messageId(photo);
    const releasePhoto = await reservePhoto(photoId);
    let photoStarted = false;
    try {
        if (signal.aborted) return;
        const batch = releasePhoto ? messages : messages.filter(message => message !== photo);
        if (!batch.length) throw new ReplyError('пустой ответ');
        const saved = await save(conv, batch, target);
        if (releasePhoto && saved?.views.some(view => view.id === photoId && view.photo?.state === 'pending')) {
            const retained = conv.retain();
            photoStarted = true;
            const writtenPhoto = saved.messages?.find(message => messageId(message) === photoId) ?? photo;
            void runPhoto(retained, writtenPhoto, releasePhoto).catch(() => log('не удалось обновить состояние фото'));
        }
        return saved;
    } finally {
        if (!photoStarted) releasePhoto?.();
    }
}

async function retryPhoto(conv, id) {
    if (isPhotoRunning(id)) return;
    const retained = conv.retain();
    let releasePhoto;
    try {
        releasePhoto = await reservePhoto(id);
        if (!releasePhoto) return toast('info', 'Фото уже генерируется.');
        const pending = await retained.retryPhoto(id);
        if (!pending) return toast('info', 'Фото недоступно для повтора или исчерпан лимит на сегодня.');
        showMediaUpdate(retained);
        await completePhoto(retained, pending);
    } catch {
        toast('error', 'Не удалось повторить отправку фото.');
    } finally {
        endPhotoJob(retained, releasePhoto);
    }
}

function watchVoiceChanges(conv, showing) {
    const { screen } = showing;
    let timer;
    function scheduleVoiceRefresh(views) {
        clearTimeout(timer);
        if (document.hidden || screen.signal.aborted) return;
        const now = Date.now();
        const active = views.filter(view => voiceAttemptActive(view.voice, now) && !isVoiceRunningHere(view.id));
        if (!active.length) return;
        const untilExpiry = Math.min(...active.map(view => view.voice.startedAt + VOICE_ATTEMPT_MS - now));
        timer = setTimeout(refreshVoices, Math.min(VOICE_REFRESH_MS, untilExpiry));
    }

    async function refreshVoices() {
        const retained = conv.retain();
        try {
            await retained.refresh();
        } catch {
            log('не удалось обновить состояние голосового');
        } finally {
            if (!screen.signal.aborted) showMediaUpdate(retained);
            retained.release();
        }
    }

    showing.scheduleVoiceRefresh = scheduleVoiceRefresh;
    listenVoiceChanges(avatar => {
        if (avatar === conv.avatar) void refreshVoices();
    }, screen.signal);
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden && conv.views().some(view => view.voice?.state === 'pending')) void refreshVoices();
    }, { signal: screen.signal });
    screen.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
    scheduleVoiceRefresh(conv.views());
}

async function runVoice(conv, id, work) {
    const retained = conv.retain();
    try {
        return await withVoiceJob(id, () => work(retained));
    } catch {
        log('не удалось обновить состояние голосового');
    } finally {
        try {
            showMediaUpdate(retained);
            notifyVoiceChange(conv.avatar);
        } catch {
            log('не удалось показать состояние голосового');
        } finally {
            retained.release();
        }
    }
}

async function saveReplyWithMedia(conv, messages, target, signal, save) {
    const voice = messages.find(message => message.extra.svyazVoice);
    if (voice) Object.assign(voice.extra.svyazVoice, { startedAt: Date.now(), attemptId: newMessageId() });
    const saved = await saveReplyWithPhoto(conv, messages, target, signal, save);
    if (!voice || !saved) return saved;
    const id = messageId(voice);
    if (saved.views.some(view => view.id === id && view.voice?.state === 'pending')) {
        const written = saved.messages?.find(message => messageId(message) === id) ?? voice;
        void runVoice(conv, id, async retained => {
            notifyVoiceChange(conv.avatar);
            await completeVoice(retained, written);
        });
    }
    return saved;
}

function retryVoice(conv, id) {
    if (isVoiceRunningHere(id)) return;
    const view = conv.views().find(view => view.id === id);
    const recovery = view && localVoiceRecovery(view);
    const expected = conv.voiceRetryTarget(id, Boolean(recovery));
    if (!expected) return;
    return runVoice(conv, id, async retained => {
        const pending = await retained.retryVoice(expected, Boolean(recovery));
        if (!pending) return;
        showMediaUpdate(retained);
        notifyVoiceChange(conv.avatar);
        await completeVoice(retained, pending, recovery);
    });
}

async function requestBubbles(conv, character, history, { replyTo, snapshot, signal, proactive, now, maxBubbles,
    beforeRequest, beforeCaption, onRequestStart, settings = getSettings() }) {
    const { card, userName, persona } = replyIdentity(getCtx(), character, snapshot);
    const names = { userName, charName: card.name };
    let historyWindow = recentHistory(history, settings.historyLength, replyTo);
    const preparedPhotos = await preparePhotos(historyWindow, settings, signal, replyTo, { beforeCaption, onRequestStart });
    const { inlineImages, allowsImages, captions } = preparedPhotos;
    if (signal.aborted) return;
    if (captions?.size) {
        void conv.saveCaptions(captions).catch(() => log('не удалось сохранить подписи фото'));
        historyWindow = historyWindow.map(view => captions.has(view.id) ? { ...view, caption: captions.get(view.id).caption } : view);
    }
    const { summary } = conv.memory();
    const characterPhotos = await conv.hasPhotoSlot();
    if (signal.aborted) return;
    let reconciliationId;
    const promptOptions = { card, userName, persona, historyWindow, imageMode: settings.imageMode,
        characterPhotos,
        summary: settings.memoryEnabled && history.some(view => view.id === summary?.upToId) ? summary : undefined,
        extra: settings.extraPrompt, proactive, now };

    function buildRequest() {
        const { hint, reconciliationId: pendingReconciliation } = replyMood(conv);
        reconciliationId = pendingReconciliation;
        refreshVisibleMood(conv);
        const ctx = getCtx();
        const relHint = relationshipPromptHint(conv.avatar);
        const options = { ...promptOptions, mood: hint, relationship: relHint,
            photoStyle: characterPhotos ? currentPhotoPromptStyle(ctx) : undefined,
            characterVoice: voiceAvailable(getSettings(ctx), conv.avatar) };
        return {
            messages: buildPrompt(options),
            photoPrompt: inlineImages?.size ? {
                messages: buildPrompt({ ...options, inlineImages }),
                allowsImages: (...args) => !signal.aborted && allowsImages(...args),
            } : undefined,
        };
    }

    async function prepareRequest() {
        await updateMoodForReply(conv, card, history, userName, signal);
        return !signal.aborted && (!beforeRequest || await beforeRequest());
    }

    const text = await generateReply(buildRequest, {
        ...names, profileId: settings.profileId, maxTokens: settings.maxTokens, conversation: conv,
        signal, beforeRequest: prepareRequest, onRequestStart,
    });
    if (text == null || signal.aborted) return;
    const allowPhoto = Boolean(await photoLimitFor(conv));
    if (signal.aborted) return;
    const options = { ...names, maxBubbles, allowPhoto, allowVoice: voiceAvailable(getSettings(), conv.avatar),
        countMedia: maxBubbles != null };
    let bubbles = parseReplyParts(text, options);
    if (maxBubbles && bubbles.length > maxBubbles) {
        bubbles = parseReplyParts(text, { ...options, allowPhoto: false });
        if (bubbles.length > maxBubbles) bubbles = parseReplyParts(text, { ...options, allowPhoto: false, allowVoice: false });
    }
    if (!bubbles.length) throw new ReplyError('пустой ответ');
    return { bubbles, names, reconciliationId };
}

async function replyOnce(job, history, target) {
    const { conv, character } = job;
    const { replyTo, snapshot } = target;
    job.request = new AbortController();
    const { signal } = job.request;
    const reply = await requestBubbles(conv, character, history, { replyTo, snapshot, signal });
    if (!reply) return;
    const { bubbles, names, reconciliationId } = reply;
    const { typingAt, sendDates } = replySchedule(bubbles);
    const messages = bubbles.map(({ text, photo, voice }, index) => createMessage({
        id: newMessageId(), isUser: false, name: names.charName, text, photo, voice, now: sendDates[index], replyTo,
    }));
    const outgoingBeforeSave = visibleConversation?.lastOutgoing;
    const saved = await saveReplyWithMedia(conv, messages, { ...target, reconciliationId }, signal);
    if (!saved && signal.aborted) return;
    const screen = screenFor(conv);
    if (saved?.photoSkipped) {
        if (screen) showSaved(screen, saved);
        throw new ReplyError('фото недоступно или исчерпан лимит на сегодня');
    }
    if (!saved) {
        log('ответ пропущен: исходящее удалено или уже получило ответ');
        if (screen) showSaved(screen, { views: conv.views() });
        return;
    }
    void scheduleMemory(conv, names);
    if (!screen) {
        const lastMsg = messages.at(-1);
        const snippet = lastMsg?.text?.trim() || (lastMsg?.extra?.svyazVoice ? 'Голосовое сообщение' : 'Фото');
        touchRecentDialog(conv.avatar, { snippet: snippet.slice(0, 80), ts: Date.now(), lastFromUser: false, incUnread: 1 });
        playUiSound(getSettings().uiTheme, 'incoming', getSettings().uiSounds);
        return;
    }
    screen.setRetry();
    if (visibleConversation.lastOutgoing !== outgoingBeforeSave) {
        showSaved(screen, saved);
        return;
    }
    playUiSound(getSettings().uiTheme, 'incoming', getSettings().uiSounds);
    await playSavedReply(conv, screen, saved, new Set(messages.map(messageId)), typingAt);
    const fullCharText = bubbles.map(b => b.text).filter(Boolean).join(' ');
    const relRes = recordInteraction(conv.avatar, fullCharText, false);
    if (relRes?.label) screen.showRelToast?.(relRes.label);
    maybeScheduleMidChatNpcEvent(job.character);
}

let midChatNpcTimer = 0;
function maybeScheduleMidChatNpcEvent(character) {
    if (!character?.avatar) return;
    const st = getStory(character.avatar, character.name);
    if (st.mode !== 'story' || !st.autoNpcEvents) return;
    const nextCount = (st.mainTurnCounter || 0) + 1;
    updateStory(character.avatar, { mainTurnCounter: nextCount }, character.name);
    if (nextCount % 2 !== 0) return;
    clearTimeout(midChatNpcTimer);
    midChatNpcTimer = setTimeout(() => {
        void fireStoryEvent(character, 'mid_chat');
    }, 6500);
}

async function playSavedReply(conv, screen, saved, bubbleIds, typingAt, playbackDates = []) {
    const showing = visibleConversation;
    showing.hiddenReplyIds = bubbleIds;
    const readIds = showSaved(screen, saved);
    const bubblesToShow = saved.views.filter(view => bubbleIds.has(view.id))
        .map((view, index) => playbackDates.length ? { ...view, ts: playbackDates[index] } : view);
    try {
        await playReply(screen, bubblesToShow, {
            readIds, typingAt,
            getView: id => displayView(conv.views().find(view => view.id === id)),
        });
    } finally {
        showing.hiddenReplyIds = undefined;
    }
}

export async function generateProactive(conv, character, { reason, at, limit, snapshot, settings, signal,
    beforeRequest, beforeCaption, onRequestStart, save }) {
    const history = confirmedHistory(conv);
    const reply = await requestBubbles(conv, character, history, {
        snapshot, settings, signal, proactive: reason, now: at, maxBubbles: limit, beforeRequest, beforeCaption, onRequestStart,
    });
    if (!reply) return;
    const { bubbles, names, reconciliationId } = reply;
    const messages = bubbles.map(({ text, photo, voice }) => {
        const message = createMessage({ id: newMessageId(), name: names.charName, text, photo, voice, now: at });
        message.extra.svyazProactive = reason;
        return message;
    });
    const saved = await saveReplyWithMedia(conv, messages, { reconciliationId }, signal, save);
    if (saved) void scheduleMemory(conv, names);
    return saved;
}

export async function showProactiveReply(conv, ids, views = conv.views()) {
    const screen = screenFor(conv);
    if (!screen) return;
    const bubbles = views.filter(view => ids.has(view.id) && !screen.hasMessage(view.id));
    if (isReplyBusy(conv) || !bubbles.length) {
        showSaved(screen, { views });
        return;
    }
    const { typingAt, sendDates } = replySchedule(bubbles);
    await playSavedReply(conv, screen, { views }, new Set(bubbles.map(view => view.id)), typingAt, sendDates);
}

function scheduleReply(job) {
    if (job.running) return;
    clearTimeout(job.timer);
    job.timer = setTimeout(() => runReply(job), Math.max(0, job.dueAt - Date.now()));
}

function releaseReply(job) {
    replyQueues.delete(job.conv.key);
    job.conv.release();
}

function confirmedHistory(conv) {
    return conv.views().filter(view => view.state !== 'failed');
}

function replyTarget(history, outgoing) {
    const readIds = readUpTo(history);
    const unread = history.filter(view => view.isUser && !readIds.has(view.id));
    const latestLocal = unread.findLast(view => outgoing.has(view.id));
    if (!latestLocal) return null;
    const last = unread.at(-1);
    return {
        replyTo: last.id, positionalTarget: typeof last.id === 'number' ? last : undefined,
        snapshot: outgoing.get(latestLocal.id),
    };
}

function personaSnapshot(view) {
    const ctx = getCtx();
    return { userName: view?.name || ctx.name1, persona: ctx.powerUserSettings?.persona_description };
}

export function cancelPendingReplies() {
    for (const job of replyQueues.values()) {
        clearTimeout(job.timer);
        job.dueAt = null;
        job.outgoing.clear();
        job.request?.abort();
        if (!job.running) releaseReply(job);
    }
}

function cancelConversationReply(convKey) {
    const job = replyQueues.get(convKey);
    if (!job) return;
    clearTimeout(job.timer);
    job.dueAt = null;
    job.outgoing.clear();
    job.request?.abort();
    if (!job.running) releaseReply(job);
}

async function runReply(job) {
    const { conv } = job;
    job.running = true;
    let checkingOutgoing;
    let outgoingCount;
    let target;
    try {
        await withReplyLock(conv.avatar, runLockedReply);
    } catch (error) {
        if (job.outgoing === checkingOutgoing && job.outgoing.size === outgoingCount) job.dueAt = null;
        if (!getSettings().enabled || job.request?.signal.aborted) return;
        const screen = screenFor(conv);
        screen?.setTyping(false);
        if (job.dueAt == null) {
            screen?.setRetry(target?.replyTo ?? lastUnreadOutgoing(conv.views())?.id);
        }
        const reason = error instanceof ReplyError ? error.message : 'не удалось подготовить ответ';
        fail('персонаж не ответил', reason);
        if (!screen) toast('error', `Персонаж не ответил: ${reason}`);
    } finally {
        job.running = false;
        job.request = undefined;
        if (job.dueAt != null) {
            scheduleReply(job);
        } else {
            releaseReply(job);
        }
    }

    async function runLockedReply() {
        let writing;
        do {
            writing = conv.flush();
            await writing;
        } while (writing !== conv.flush());
        if (job.dueAt == null || Date.now() < job.dueAt) return;
        if (!getSettings().enabled || isOpenInTavern(conv)) {
            job.dueAt = null;
            return;
        }
        checkingOutgoing = job.outgoing;
        outgoingCount = checkingOutgoing.size;
        target = replyTarget(confirmedHistory(conv), checkingOutgoing);
        if (!target) {
            job.dueAt = null;
            return;
        }
        const fresh = await conv.refresh();
        if (job.dueAt == null || job.outgoing.size !== outgoingCount || Date.now() < job.dueAt) return;
        job.dueAt = null;
        job.outgoing = new Map();
        if (!fresh) throw new ReplyError('не удалось перечитать переписку');
        if (!getSettings().enabled || isOpenInTavern(conv)) return;
        const history = confirmedHistory(conv);
        const addressed = history.find(view => view.isUser && view.id === target.replyTo);
        const shifted = target.positionalTarget && !sameMessageView(target.positionalTarget, addressed);
        if (!addressed || shifted || readUpTo(history).has(target.replyTo)) {
            const screen = screenFor(conv);
            if (screen) showSaved(screen, { views: conv.views() });
            return;
        }
        await replyOnce(job, history, target);
    }
}

function onUserMessage(conv, character, id, sentAt, snapshot, immediate = false) {
    const settings = getSettings();
    if (!settings.enabled) return;
    const dueAt = immediate ? sentAt : sentAt + settings.replyWait;
    let job = replyQueues.get(conv.key);
    if (!job) {
        job = { conv: conv.retain(), character, outgoing: new Map(), dueAt, running: false };
        replyQueues.set(conv.key, job);
    }
    job.outgoing.set(id, snapshot);
    job.dueAt = dueAt;
    scheduleReply(job);
}

export async function resetCurrentMemory() {
    const ctx = getCtx();
    const character = ctx.characters?.[ctx.characterId];
    if (!character || ctx.groupId) return toast('warning', 'Выберите персонажа, чтобы сбросить память.');
    if (activeSvyazChat(ctx)) return toast('warning', SVYAZ_CHAT_WARNING);
    if (!window.confirm('Сбросить память переписки с текущим персонажем? Сообщения сохранятся.')) return;
    let conv;
    try {
        conv = await openConversation(character);
        if (await conv.resetSummary()) toast('success', 'Память переписки сброшена.');
        else toast('info', 'У этой переписки пока нет памяти.');
    } catch {
        toast('error', 'Не удалось сбросить память переписки.');
    } finally {
        conv?.release();
    }
}

export function refreshVisibleMood(conv = visibleConversation?.conversation) {
    if (conv) screenFor(conv)?.setMood(conv.mood(), getSettings());
}

async function makePeace(conv) {
    const retained = conv.retain();
    try {
        if (await reconcileConversation(retained)) {
            refreshVisibleMood(retained);
            toast('success', 'Вы помирились.');
        } else {
            toast('error', 'Не удалось сохранить примирение.');
        }
    } finally {
        retained.release();
    }
}

export async function reconcileCurrentCharacter() {
    const ctx = getCtx();
    const character = ctx.characters?.[ctx.characterId];
    if (!character || ctx.groupId) return toast('warning', 'Выберите персонажа, чтобы помириться.');
    if (activeSvyazChat(ctx)) return toast('warning', SVYAZ_CHAT_WARNING);
    let conv;
    try {
        conv = await openConversation(character);
        await makePeace(conv);
    } catch {
        toast('error', 'Не удалось сохранить примирение.');
    } finally {
        conv?.release();
    }
}

async function fireStoryEvent(character, reason = 'mid_chat') {
    if (!character?.avatar || !getSettings().enabled) return;
    const hub = getOpenHub();
    const active = hub?.getActiveThread?.();
    const activeNpcId = active?.kind === 'npc' && active.avatar === character.avatar ? active.npcId : null;
    const res = await triggerStoryNpcEvent(character, { reason, activeNpcId });
    if (!res?.npc || !res.added?.length) return;

    const lastText = res.added.at(-1)?.text || 'Новое сообщение';
    if (activeNpcId === res.npc.id && getOpenScreen()?.isOpen()) {
        const scr = getOpenScreen();
        for (const msg of res.added) scr.addMessage(msg);
        if (res.npc.choices?.length) scr.setChoices(res.npc.choices);
        playUiSound(getSettings().uiTheme, 'incoming', getSettings().uiSounds);
        return;
    }

    showStoryNotification({
        sender: res.npc.name,
        role: res.npc.role,
        text: lastText,
        onClick: async () => {
            const h = await openMessengerHub(character.avatar);
            h?.openNpcDialog?.(character, res.npc.id);
        },
    });
}

let silenceWatcherTimer = 0;
export function startStoryEventsLoop() {
    clearInterval(silenceWatcherTimer);
    silenceWatcherTimer = setInterval(() => {
        if (!getSettings().enabled) return;
        const ctx = getCtx();
        const ch = !ctx.groupId && ctx.characterId != null ? ctx.characters?.[ctx.characterId] : null;
        if (!ch?.avatar) return;
        const st = getStory(ch.avatar, ch.name);
        if (st.mode !== 'story' || !st.autoNpcEvents || !st.updatedAt) return;
        const silenceMs = (st.autoNpcSilenceMin || 5) * 60_000;
        if (Date.now() - st.updatedAt >= silenceMs) {
            updateStory(ch.avatar, { updatedAt: Date.now() }, ch.name);
            void fireStoryEvent(ch, 'silence');
        }
    }, 45_000);
}

function handleForwardMessage({ ch, view, sourceKind, sourceNpcId = null, sourceName = '', sourceRole = '' }) {
    const hub = getOpenHub();
    if (!hub || !ch || !view) return;
    const fwdText = String(view.text || view.forward?.text || view.caption || '').trim();
    if (!fwdText) return;
    const fwdObj = {
        from: view.isUser ? 'Ты' : (sourceName || ch.name),
        ...(!view.isUser && sourceRole && { role: sourceRole }),
        text: fwdText,
    };
    hub.openForwardModal?.({
        view,
        sourceKind,
        sourceName: sourceName || ch.name,
        sourceNpcId,
        onConfirm: async ({ targetKind, targetNpcId, comment }) => {
            const draft = { text: comment || '', forward: fwdObj };
            if (targetKind === 'main') {
                if (visibleConversation?.avatar === ch.avatar && getOpenScreen()?.isOpen() && visibleConversation.send) {
                    void visibleConversation.send(draft, visibleConversation.screen);
                    return;
                }
                pendingMainForward = { avatar: ch.avatar, draft };
                hub.openMainDialog(ch.avatar);
                return;
            }
            if (targetKind === 'npc' && targetNpcId) {
                pendingNpcForward = { avatar: ch.avatar, npcId: targetNpcId, draft };
                hub.openNpcDialog(ch, targetNpcId);
            }
        },
    });
}

function openNpcConversation(ch, npcId) {
    const hub = getOpenHub();
    const story = getStory(ch.avatar, ch.name);
    const npc = story.npcs.find(n => n.id === npcId);
    if (!npc) return;

    const screen = openScreen({
        name: npc.name,
        avatarColor: npc.color,
        subtitle: npc.role ? `${npc.role} · ${npc.status || 'в сети'}` : (npc.status || 'в сети'),
        views: npc.messages,
        choices: npc.choices,
        container: hub?.isOpen() ? hub.stageEl() : undefined,
        onBack: hub?.isOpen() ? () => hub.toggleSidebar() : undefined,
        onCloseApp: hub?.isOpen() ? () => hub.close() : undefined,
        enterSends: () => getSettings().enterSends,
        onForward: view => handleForwardMessage({
            ch, view, sourceKind: 'npc', sourceNpcId: npcId, sourceName: npc.name, sourceRole: npc.role,
        }),
        onDeleteMessage: (view, scr) => {
            deleteStoryNpcMessage(ch.avatar, npcId, view.id);
            scr.removeMessage(view.id);
        },
        onClearChat: scr => {
            clearStoryNpcMessages(ch.avatar, npcId);
            scr.clearMessages();
            toast('info', `Переписка с ${npc.name} очищена.`);
        },
        onDeleteContact: () => {
            removeStoryNpc(ch.avatar, npcId);
            toast('info', `${npc.name} удалён(а) из контактов.`);
            hub?.openMainDialog(ch.avatar);
        },
        onChoice: (choiceText, scr) => handleNpcSend(choiceText, scr),
        onSend: (draft, scr) => handleNpcSend(draft.voice?.text || draft.text, scr, draft.forward || null),
    });

    async function handleNpcSend(text, scr, forward = null) {
        const clean = String(text || '').trim();
        if (!clean && !forward?.text) return;
        scr.setChoices([]);
        scr.setTyping(true);
        playUiSound(getSettings().uiTheme, 'sent', getSettings().uiSounds);
        try {
            const res = await sendNpcMessage(ch, npcId, clean, {
                forward,
                onDelivered: ({ message }) => {
                    if (message && scr.isOpen()) scr.addMessage(message);
                },
            });
            if (!scr.isOpen()) return;
            scr.setTyping(false);
            if (res?.added?.length) {
                for (const m of res.added) scr.addMessage(m);
                playUiSound(getSettings().uiTheme, 'incoming', getSettings().uiSounds);
            }
            if (res?.npc?.choices?.length) scr.setChoices(res.npc.choices);
        } catch (e) {
            if (scr.isOpen()) scr.setTyping(false);
            toast('error', e?.message || 'НПС не смог ответить. Проверь подключение модели.');
        }
    }

    if (pendingNpcForward?.avatar === ch.avatar && pendingNpcForward?.npcId === npcId) {
        const { draft } = pendingNpcForward;
        pendingNpcForward = null;
        void handleNpcSend(draft.text, screen, draft.forward);
    }
}

const activeProactiveHelpers = new Map();
function onTriggerProactiveHook(avatar, conv, ch) {
    activeProactiveHelpers.set(avatar, { conv, ch });
}

export async function triggerProactiveNow(avatar) {
    const ctx = getCtx();
    const ch = ctx.characters?.find(entry => entry?.avatar === avatar);
    if (!ch) return;
    let conv = activeProactiveHelpers.get(avatar)?.conv?.retain?.();
    if (!conv) conv = await openConversation(ch);
    try {
        const settings = getSettings();
        const snapshot = personaSnapshot();
        const saved = await generateProactive(conv, ch, {
            reason: 'interval',
            at: Date.now(),
            limit: 3,
            snapshot,
            settings,
            signal: new AbortController().signal,
        });
        if (!saved?.views?.length) return;
        const ids = new Set((saved.messages || []).map(messageId));
        if (isConversationVisible(conv)) {
            await showProactiveReply(conv, ids, saved.views);
        } else {
            const last = saved.views.findLast(v => ids.has(v.id)) || saved.views.at(-1);
            touchRecentDialog(avatar, {
                snippet: (last?.text || 'Новое сообщение').slice(0, 80),
                ts: Date.now(),
                lastFromUser: false,
                incUnread: 1,
            });
            showStoryNotification({
                sender: ch.name,
                role: 'Написал(а) первым(ой)',
                text: last?.text || 'Новое сообщение',
                onClick: () => openForAvatar(avatar),
            });
        }
        return saved;
    } finally {
        conv?.release?.();
    }
}

export async function openMessengerHub(targetAvatar = null) {
    const ctx = getCtx();
    if (!getSettings().enabled) return toast('info', 'Связь выключена в настройках расширения.');
    if (activeSvyazChat(ctx)) return toast('warning', SVYAZ_CHAT_WARNING);
    const existing = getOpenHub();
    if (existing) {
        if (targetAvatar) {
            existing.openMainDialog(targetAvatar);
        }
        return existing;
    }
    const ch = !ctx.groupId && ctx.characterId != null ? ctx.characters?.[ctx.characterId] : null;
    const initialAvatar = targetAvatar || (ch && validAvatar(ch.avatar) ? ch.avatar : null);
    let closingFromHub = false;
    const hub = await openHub({
        initialAvatar,
        initialView: targetAvatar ? 'chat' : 'list',
        onOpenMain: avatar => openForAvatar(avatar, { viaHub: true }),
        onOpenNpc: (character, npcId) => openNpcConversation(character, npcId),
        onHideScreen: () => getOpenScreen()?.close(true),
        onTriggerEvent: (character) => fireStoryEvent(character, 'manual'),
        onTriggerProactive: avatar => triggerProactiveNow(avatar),
        onClose: () => {
            if (closingFromHub) return;
            closingFromHub = true;
            getOpenScreen()?.close(true);
        },
    });
    if (!hub.isOpen()) return hub;
    const hostAvatar = hub.getHostAvatar();
    if (hostAvatar && (targetAvatar || hub.isDesktop())) {
        hub.openMainDialog(hostAvatar);
    }
    return hub;
}

export async function openForCurrentCharacter() {
    const ctx = getCtx();
    if (!getSettings().enabled) return toast('info', 'Связь выключена в настройках расширения.');
    if (ctx.groupId) return toast('info', 'Групповые чаты пока не поддерживаются.');
    if (activeSvyazChat(ctx)) return toast('warning', SVYAZ_CHAT_WARNING);
    const characterId = ctx.characterId;
    const ch = characterId == null ? null : ctx.characters?.[characterId];
    if (!ch) return openMessengerHub();
    if (getOpenHub()?.isOpen() && visibleConversation?.avatar === ch.avatar && getOpenScreen()?.isOpen()) return;
    return openMessengerHub(ch.avatar);
}

export function openForAvatar(avatar, opts = {}) {
    if (!opts.viaHub && !getOpenHub()?.isOpen()) {
        return openMessengerHub(avatar);
    }
    const character = getCtx().characters?.find(entry => entry?.avatar === avatar);
    if (character) return openForCharacter(character, undefined, opts);
}

async function openForCharacter(ch, characterId) {
    if (opening || !getSettings().enabled) return;
    const avatar = ch.avatar;
    if (visibleConversation?.avatar === avatar && getOpenScreen()?.isOpen()) {
        if (pendingMainForward?.avatar === avatar && visibleConversation.send) {
            const { draft } = pendingMainForward;
            pendingMainForward = null;
            void visibleConversation.send(draft, visibleConversation.screen);
        }
        return;
    }
    opening = true;
    let conv;
    try {
        conv = await openConversation(ch);
    } catch (e) {
        fail('не удалось открыть переписку', e);
        return toast('error', 'Не удалось открыть переписку, подробности в консоли.');
    } finally {
        opening = false;
    }

    async function send(draft, screen) {
        const id = newMessageId();
        const now = Date.now();
        const sending = conv.retain();
        try {
            const snapshot = personaSnapshot();
            const name = snapshot.userName;
            finishReply(screen);
            visibleConversation.lastOutgoing = id;
            screen.setRetry();
            const isVoice = Boolean(draft.voice);
            const hasFwd = Boolean(draft.forward?.text);
            const msgText = isVoice ? (draft.voice.text || 'Голосовое сообщение') : (draft.text || '');
            screen.addMessage({
                id, isUser: true, name, text: msgText, ts: now,
                images: draft.previewUrl ? [draft.previewUrl] : [],
                ...(hasFwd && { forward: draft.forward }),
                ...(isVoice && { voice: { state: 'done', url: draft.voice.previewUrl || '' } }),
            }, 'pending');
            playUiSound(getSettings().uiTheme, 'sent', getSettings().uiSounds);
            const recentSnippet = isVoice
                ? `🎤 ${msgText.slice(0, 60)}`
                : (msgText?.trim() || (hasFwd ? `↪ ${draft.forward.from}: ${draft.forward.text}` : 'Фото'));
            touchRecentDialog(avatar, {
                snippet: recentSnippet.slice(0, 80),
                ts: now,
                lastFromUser: true,
                unread: 0,
            });
            const relRes = recordInteraction(avatar, msgText || draft.forward?.text || '', true);
            if (relRes?.label) screen.showRelToast?.(relRes.label);

            let uploadedVoice = null;
            if (isVoice && draft.voice.blob) {
                uploadedVoice = await uploadUserVoice(id, draft.voice.blob).catch(() => null);
            }
            const message = createMessage({
                id, isUser: true, name, text: msgText, now,
                ...(hasFwd && { forward: draft.forward }),
                ...(isVoice && {
                    voice: {
                        state: 'done',
                        url: uploadedVoice?.url || '',
                        ext: uploadedVoice?.ext || draft.voice.ext || 'webm',
                    },
                }),
            });
            const saved = await withOutgoingActivity(ch.avatar, () => {
                const saving = sending.append(message, {
                    persona: snapshot, imageFile: draft.file, upload: () => uploadImage(draft.file, ch.name),
                });
                onUserMessage(sending, ch, id, now, snapshot);
                return saving;
            });
            const visible = screenFor(sending);
            if (visible) showSaved(visible, saved);
        } catch (e) {
            fail('отправка не удалась', e);
            screen.setState(id, 'failed');
            toast('error', 'Не удалось сохранить сообщение.');
        } finally {
            sending.release();
        }
    }

    onTriggerProactiveHook(ch.avatar, conv, ch);

    async function retryOutgoing(id, screen) {
        const view = conv.views().find(view => view.id === id && view.isUser);
        if (!view) return;
        const sending = conv.retain();
        try {
            finishReply(screen);
            visibleConversation.lastOutgoing = id;
            screen.setRetry();
            screen.setState(id, 'pending');
            const saved = await withOutgoingActivity(ch.avatar, () => {
                const saving = sending.retry(id);
                onUserMessage(sending, ch, id, Date.now(), personaSnapshot(view));
                return saving;
            });
            const visible = screenFor(sending);
            if (visible) showSaved(visible, saved);
        } catch (error) {
            screenFor(sending)?.setState(id, 'failed');
            fail('повтор отправки не удался', error);
            toast('error', 'Не удалось сохранить сообщение.');
        } finally {
            sending.release();
        }
    }

    try {
        const current = getCtx();
        const currentCharacter = current.characters?.[current.characterId];
        if (!getSettings().enabled || (characterId != null
            && (current.groupId || current.characterId !== characterId || currentCharacter?.avatar !== avatar))) {
            conv.release();
            return;
        }
        if (isOpenInTavern(conv, current) || (characterId != null && activeSvyazChat(current))) {
            conv.release();
            return toast('warning', SVYAZ_CHAT_WARNING);
        }
        const hub = getOpenHub();
        const showing = { key: conv.key, avatar, conversation: conv, send };
        const views = conv.views().map(displayView);
        markDialogRead(avatar);
        const screen = openScreen({
            name: ch.name,
            avatarUrl: avatarThumbnail(avatar),
            views,
            container: hub?.isOpen() ? hub.stageEl() : undefined,
            onBack: hub?.isOpen() ? () => hub.toggleSidebar() : undefined,
            onCloseApp: hub?.isOpen() ? () => hub.close() : undefined,
            enterSends: () => getSettings().enterSends,
            onSend: send,
            onForward: view => handleForwardMessage({ ch, view, sourceKind: 'main', sourceName: ch.name }),
            onDeleteMessage: async (view, scr) => {
                try {
                    const nextViews = await conv.deleteMessage(view.id);
                    scr.removeMessage(view.id);
                    if (!nextViews.length) removeRecentDialog(avatar);
                    else showSaved(scr, { views: nextViews });
                } catch {
                    toast('error', 'Не удалось удалить сообщение.');
                }
            },
            onClearChat: async scr => {
                try {
                    cancelConversationReply(conv.key);
                    await conv.clearMessages();
                    removeRecentDialog(avatar);
                    showing.lastOutgoing = undefined;
                    scr.clearMessages();
                    toast('info', `Переписка с ${ch.name} очищена.`);
                } catch {
                    toast('error', 'Не удалось очистить переписку.');
                }
            },
            onRetry(id, screen) {
                const view = conv.views().find(view => view.id === id && view.isUser && view.state !== 'failed');
                if (!view || replyQueues.has(conv.key) || !getSettings().enabled) return;
                screen.setRetry();
                onUserMessage(conv, ch, id, Date.now(), personaSnapshot(view), true);
            },
            onRetryOutgoing: retryOutgoing,
            onRetryPhoto: id => retryPhoto(conv, id),
            onRetryVoice: id => retryVoice(conv, id),
            async onReconcile() {
                if (!getSettings().enabled || !getSettings().moodStrength) return;
                try {
                    await makePeace(conv);
                } catch {
                    toast('error', 'Не удалось сохранить примирение.');
                }
            },
            onClose() {
                if (visibleConversation?.key === conv.key) visibleConversation = undefined;
                conv.release();
            },
        });
        showing.screen = screen;
        visibleConversation = showing;
        refreshVisibleMood(conv);
        watchVoiceChanges(conv, showing);
        void withBrowserActivity(screenActivity(conv), () => {
            if (screen.signal.aborted) return;
            return new Promise(resolve => screen.signal.addEventListener('abort', resolve, { once: true }));
        }, screen.signal).catch(() => {
            if (!screen.signal.aborted) log('не удалось отметить открытый экран');
        });
        for (const id of readUpTo(views)) screen.setRead(id, true);
        if (!replyQueues.has(conv.key)) screen.setRetry(lastUnreadOutgoing(views)?.id);
        if (pendingMainForward?.avatar === avatar) {
            const { draft } = pendingMainForward;
            pendingMainForward = null;
            void send(draft, screen);
        }
    } catch (e) {
        conv.release();
        fail('не удалось открыть экран', e);
        toast('error', 'Не удалось открыть переписку, подробности в консоли.');
    }
}
