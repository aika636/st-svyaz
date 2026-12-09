import { createMessage, messageId, sameMessageView } from './core/message.js';
import { buildPrompt, recentHistory } from './core/prompt.js';
import { lastUnreadOutgoing, readUpTo } from './core/read.js';
import { parseReplyParts, replySchedule } from './core/reply.js';
import { npcMessageBlockReason, parseMainStoryReply, matchesCallStory } from './core/story.js';
import { photoAttemptActive, PHOTO_ATTEMPT_MS } from './core/character-photo.js';
import { generatedPhotoUrl } from './core/image-path.js';
import { voiceAttemptActive, voiceConfig, VOICE_ATTEMPT_MS } from './core/voice.js';
import { validAvatar } from './core/settings.js';
import { hasBrowserActivity, withBrowserActivity, withOutgoingActivity, withReplyLock } from './st/browser-lock.js';
import { newMessageId, openConversation, uploadImage } from './st/chatstore.js';
import { SVYAZ_CHAT_WARNING } from './st/chat-guard.js';
import { activeSvyazChat, isOpenInTavern, getCtx, getSettings, toast, fail, log, voiceSettingsCurrent } from './st/ctx.js';
import { generateReply, ReplyError } from './st/generate.js';
import { scheduleMemory } from './st/memory.js';
import { replyMood, updateMoodForReply, reconcileConversation } from './st/mood.js';
import { preparePhotos } from './st/photos.js';
import { completePhoto, currentPhotoPromptStyle, isPhotoRunning, mediaChannel, photoLimitFor, reservePhoto } from './st/character-photos.js';
import { completeVoice, isVoiceRunningHere, localVoiceRecovery, localVoiceUrl, speakMessage, uploadUserVoice,
    voiceAvailable, VoiceError, withVoiceJob } from './st/voice.js';
import { finishReply, isPlayingReply, playReply } from './ui/reply-playback.js';
import { openScreen, getOpenScreen } from './ui/screen.js';
import { openHub, getOpenHub } from './ui/hub.js';
import { touchRecentDialog, markDialogRead, removeRecentDialog } from './ui/recents.js';
import { playUiSound } from './ui/sounds.js';
import { showStoryNotification } from './ui/notify-banner.js';
import { openCallOverlay } from './ui/call.js';
import { decideCallPickup } from './core/call.js';
import { speakCallLine, requestCallTurn } from './st/call-engine.js';
import {
    getStory, updateStory, onStoryChanged, sendNpcMessage, triggerStoryNpcEvent,
    deleteStoryNpcMessage, clearStoryNpcMessages, removeStoryNpc, retryStoryNpcPhoto,
    appendNpcCallLog, applyCallOutcomeToStory,
} from './st/story-engine.js';
import { recordInteraction, relationshipPromptHint } from './st/relationships.js';

const MEDIA_REFRESH_MS = 5_000;
const EXPIRED_PHOTO_REFRESH_MS = 30_000;
const MAX_TIMER_DELAY_MS = 2 ** 31 - 1;
const replyQueues = new Map();
const IDENTITY_MACROS = /{{(?:char|user|group|groupNotMuted|charIfNotGroup)}}|<(?:USER|BOT|CHAR|GROUP|CHARIFNOTGROUP)>/gi;
let conversationOpenRequest = 0;
let visibleConversation;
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
    if (view?.photo?.state === 'pending' && !isPhotoRunning(view.id) && !photoAttemptActive(view.photo)) {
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
    if (showing?.screen === screen) showing.scheduleMediaRefresh?.(views);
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

async function saveReply(conv, messages, { replyTo, positionalTarget, reconciliationId, choices }) {
    try {
        return await conv.append(messages, { retryOnFailure: false, replyTo, positionalTarget, reconciliationId, choices });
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
        if (releasePhoto) {
            showMediaUpdate(conv);
            mediaChannel()?.postMessage(conv.avatar);
        }
    } finally {
        conv.release();
    }
}

async function runPhoto(conv, message, releasePhoto) {
    try {
        await completePhoto(conv, message, () => mediaChannel()?.postMessage(conv.avatar));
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
        if (releasePhoto) Object.assign(photo.extra.svyazPhoto, { startedAt: Date.now(), attemptId: newMessageId() });
        const saved = await save(conv, batch, target);
        if (releasePhoto && saved?.views.some(view => view.id === photoId && view.photo?.state === 'pending')) {
            const retained = conv.retain();
            photoStarted = true;
            const writtenPhoto = saved.messages?.find(message => messageId(message) === photoId) ?? photo;
            void runPhoto(retained, writtenPhoto, releasePhoto).catch(() => log('не удалось обновить состояние фото'));
            mediaChannel()?.postMessage(conv.avatar);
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
        mediaChannel()?.postMessage(conv.avatar);
        await completePhoto(retained, pending, () => mediaChannel()?.postMessage(retained.avatar));
    } catch {
        toast('error', 'Не удалось повторить отправку фото.');
    } finally {
        endPhotoJob(retained, releasePhoto);
    }
}

function watchMediaChanges(conv, showing) {
    const { screen } = showing;
    let redrawTimer;
    let refreshTimer;
    let refreshing = 0;

    function clearTimers() {
        clearTimeout(redrawTimer);
        clearTimeout(refreshTimer);
    }

    function scheduleMediaRefresh(views) {
        clearTimers();
        if (document.hidden || screen.signal.aborted) return;
        const now = Date.now();
        let expiry = Infinity;
        let pendingPhoto = false;
        for (const { id, photo, voice } of views) {
            if (photo?.state === 'pending' && photo.attemptId && !isPhotoRunning(id)) {
                pendingPhoto = true;
                if (photoAttemptActive(photo, now)) expiry = Math.min(expiry, photo.startedAt + PHOTO_ATTEMPT_MS);
            }
            if (voiceAttemptActive(voice, now) && !isVoiceRunningHere(id)) {
                expiry = Math.min(expiry, voice.startedAt + VOICE_ATTEMPT_MS);
            }
        }
        const untilExpiry = expiry - now;
        if (untilExpiry <= MAX_TIMER_DELAY_MS) {
            redrawTimer = setTimeout(() => {
                showMediaUpdate(conv);
                if (!refreshing) void refreshMedia();
            }, untilExpiry);
        }
        if (refreshing || (!pendingPhoto && expiry === Infinity)) return;
        refreshTimer = setTimeout(refreshMedia, expiry < Infinity ? MEDIA_REFRESH_MS : EXPIRED_PHOTO_REFRESH_MS);
    }

    async function refreshMedia() {
        clearTimeout(refreshTimer);
        const retained = conv.retain();
        refreshing += 1;
        try {
            await retained.refresh();
        } catch {
            log('не удалось обновить состояние фото или голосового');
        } finally {
            refreshing -= 1;
            try {
                if (!screen.signal.aborted) showMediaUpdate(retained);
            } finally {
                retained.release();
            }
        }
    }

    showing.scheduleMediaRefresh = scheduleMediaRefresh;
    mediaChannel()?.addEventListener('message', ({ data }) => {
        if (data === conv.avatar) void refreshMedia();
    }, { signal: screen.signal });
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden && conv.views().some(view => view.photo?.state === 'pending' || view.voice?.state === 'pending')) {
            showMediaUpdate(conv);
            void refreshMedia();
        }
    }, { signal: screen.signal });
    screen.signal.addEventListener('abort', clearTimers, { once: true });
    scheduleMediaRefresh(conv.views());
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
            mediaChannel()?.postMessage(conv.avatar);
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
            mediaChannel()?.postMessage(conv.avatar);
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
        mediaChannel()?.postMessage(conv.avatar);
        await completeVoice(retained, pending, recovery);
    });
}

function speakConfigured(settings, avatar) {
    return voiceSettingsCurrent(settings) && Boolean(voiceConfig(settings, avatar));
}

export function refreshVisibleSpeak(settings) {
    const showing = visibleConversation;
    if (showing?.screen) showing.screen.setSpeakAvailable(speakConfigured(settings, showing.avatar));
}

async function speak(conv, view) {
    const retained = conv.retain();
    try {
        return await speakMessage(retained, view);
    } finally {
        try {
            showMediaUpdate(retained);
        } catch {
            log('не удалось обновить ленту после озвучивания');
        } finally {
            retained.release();
        }
    }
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
    let storyReply = false;
    let suggestReplies = false;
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
        const story = getStory(character.avatar, character.name);
        storyReply = story.mode === 'story' && !story.playerDead && !story.ending;
        suggestReplies = storyReplyChoicesEnabled(story);
        const options = { ...promptOptions, mood: hint, relationship: relHint,
            suggestReplies,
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
    const packet = storyReply ? parseMainStoryReply(text) : { text };
    const options = { ...names, maxBubbles, allowPhoto, allowVoice: voiceAvailable(getSettings(), conv.avatar),
        countMedia: maxBubbles != null };
    let bubbles = parseReplyParts(packet.text, options);
    if (maxBubbles && bubbles.length > maxBubbles) {
        bubbles = parseReplyParts(packet.text, { ...options, allowPhoto: false });
        if (bubbles.length > maxBubbles) bubbles = parseReplyParts(packet.text, { ...options, allowPhoto: false, allowVoice: false });
    }
    if (!bubbles.length) throw new ReplyError('пустой ответ');
    const choices = suggestReplies && storyReplyChoicesEnabled(getStory(character.avatar, character.name))
        ? packet.choices : undefined;
    return { bubbles, names, reconciliationId, choices };
}

async function replyOnce(job, history, target) {
    const { conv, character } = job;
    const { replyTo, snapshot } = target;
    job.request = new AbortController();
    const { signal } = job.request;
    const reply = await requestBubbles(conv, character, history, { replyTo, snapshot, signal });
    if (!reply) return;
    const { bubbles, names, reconciliationId, choices } = reply;
    const { typingAt, sendDates } = replySchedule(bubbles);
    const messages = bubbles.map(({ text, photo, voice }, index) => createMessage({
        id: newMessageId(), isUser: false, name: names.charName, text, photo, voice, now: sendDates[index], replyTo,
    }));
    const outgoingBeforeSave = visibleConversation?.lastOutgoing;
    const saved = await saveReplyWithMedia(conv, messages, { ...target, reconciliationId, choices }, signal);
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
    void maybeScheduleMidChatNpcEvent(job.character);
}

let midChatNpcTimer = 0;
async function maybeScheduleMidChatNpcEvent(character) {
    if (!character?.avatar) return;
    const st = getStory(character.avatar, character.name);
    if (st.mode !== 'story' || !st.autoNpcEvents) return;
    const updated = await updateStory(character.avatar, current => {
        if (current.restorationId !== st.restorationId || !current.autoNpcEvents) return null;
        return { ...current, mainTurnCounter: current.mainTurnCounter + 1 };
    }, character.name);
    if (!updated || updated.mainTurnCounter % 2 !== 0) return;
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
    const { bubbles, names, reconciliationId, choices } = reply;
    const messages = bubbles.map(({ text, photo, voice }) => {
        const message = createMessage({ id: newMessageId(), name: names.charName, text, photo, voice, now: at });
        message.extra.svyazProactive = reason;
        return message;
    });
    const saved = await saveReplyWithMedia(conv, messages, { reconciliationId, choices }, signal, save);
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

const sleepMs = ms => new Promise(resolve => setTimeout(resolve, ms));
let activeCallOverlay = null;

function npcBannerAndLock(npc, ch) {
    if (!npc) return { banner: null, lockedReason: '' };
    if (npc.state === 'dead') {
        return {
            banner: {
                tone: 'danger',
                text: npc.stateReason || `${npc.name}: абонент недоступен (нет сигнала)`,
            },
            lockedReason: `Связь с ${npc.name} навсегда оборвалась.`,
        };
    }
    if (npc.state === 'blocked') {
        return {
            banner: {
                tone: 'danger',
                text: npc.stateReason || `${npc.name} заблокировал(а) ваш контакт.`,
            },
            lockedReason: `Вы в чёрном списке у ${npc.name}. Перешлите улику другим контактам или откройте Сюжет.`,
        };
    }
    if (npc.state === 'restricted') {
        return {
            banner: {
                tone: 'warn',
                text: npc.stateReason || `${npc.name} насторожен(а) и может не брать трубку.`,
                actionLabel: '📞 Позвонить',
                onAction: () => startPhoneCall({ ch, npc, direction: 'outgoing' }),
            },
            lockedReason: '',
        };
    }
    if (npc.lastIgnored) {
        return {
            banner: {
                tone: 'info',
                text: `👁 ${npc.ignoredReason || `${npc.name} прочитал(а) сообщение и молчит`}`,
                actionLabel: '📞 Позвонить',
                onAction: () => startPhoneCall({ ch, npc, direction: 'outgoing' }),
            },
            lockedReason: '',
        };
    }
    return { banner: null, lockedReason: '' };
}

function storyReplyChoicesEnabled(story) {
    return story.mode === 'story' && story.suggestReplies && !story.playerDead && !story.ending;
}

function watchReplyChoices(screen, character, npcId = null) {
    const unsubscribe = onStoryChanged(story => {
        if (story.avatar !== character.avatar) return;
        const npc = npcId && story.npcs.find(contact => contact.id === npcId);
        const canReply = !npcId || Boolean(npc && npc.state !== 'dead' && npc.state !== 'blocked');
        const savedMessage = npcId ? npc?.messages.at(-1) ?? null : undefined;
        screen.setChoicesEnabled(storyReplyChoicesEnabled(story) && canReply, savedMessage);
        if (npcId && story.graph && (story.ending || story.playerDead)) {
            screen.setInputLocked(npcMessageBlockReason(story, npc));
        }
    });
    screen.signal.addEventListener('abort', unsubscribe, { once: true });
}

const NPC_BURST_DELAY_MS = 520;

function activeNpcThread(avatar) {
    const hub = getOpenHub();
    const screen = getOpenScreen();
    const thread = screen?.thread;
    const active = hub?.getActiveThread();
    if (hub?.isOpen() && thread?.kind === 'npc' && thread.avatar === avatar
        && active?.kind === 'npc' && active.avatar === avatar && active.npcId === thread.npcId
        && screen.isOpen() && hub.stageEl().contains(screen.el)) {
        return { npcId: thread.npcId, screen };
    }
}

function npcMessageView(message) {
    if (!message.photo) return message;
    const { url, ...photo } = message.photo;
    if (photo.state !== 'ready') return displayView({ ...message, photo });
    const image = generatedPhotoUrl(url, location.origin);
    photo.state = image ? 'done' : 'failed';
    return { ...message, photo, images: image ? [image] : [] };
}

function watchNpcPhotos(screen, character, npcId, initialStory) {
    let timer;
    function refresh(story, includeNewMessages = false) {
        if (story.avatar !== character.avatar) return;
        clearTimeout(timer);
        const npc = story.npcs.find(contact => contact.id === npcId);
        const messages = (npc?.messages || []).filter(message => includeNewMessages || screen.hasMessage(message.id));
        screen.syncMessages(messages.map(npcMessageView), undefined, { photosOnly: true });
        const now = Date.now();
        const expiresAt = messages.reduce((earliest, { id, photo }) => {
            if (isPhotoRunning(id) || !photoAttemptActive(photo, now)) return earliest;
            return Math.min(earliest, photo.startedAt + PHOTO_ATTEMPT_MS);
        }, Infinity);
        if (expiresAt - now <= MAX_TIMER_DELAY_MS) {
            timer = setTimeout(() => refresh(getStory(character.avatar, character.name)), expiresAt - now);
        }
    }

    const unsubscribe = onStoryChanged(refresh);
    mediaChannel()?.addEventListener('message', ({ data }) => {
        if (data?.npcPhotoAvatar !== character.avatar || data.npcId !== npcId) return;
        const story = getStory(character.avatar, character.name);
        const npc = story.npcs.find(contact => contact.id === npcId);
        const canReply = npc && npc.state !== 'dead' && npc.state !== 'blocked';
        screen.setChoicesEnabled(storyReplyChoicesEnabled(story) && Boolean(canReply), npc?.messages.at(-1) ?? null);
        refresh(story, true);
    }, { signal: screen.signal });
    screen.signal.addEventListener('abort', () => {
        unsubscribe();
        clearTimeout(timer);
    }, { once: true });
    refresh(initialStory);
}

async function deliverNpcBurst(scr, added, character, npcId) {
    const s = getSettings();
    for (let i = 0; i < added.length; i += 1) {
        if (i > 0) {
            scr.setTyping(true);
            await sleepMs(NPC_BURST_DELAY_MS);
            if (!scr.isOpen()) return;
            scr.setTyping(false);
        }
        const thread = activeNpcThread(character.avatar);
        if (thread?.npcId !== npcId || thread.screen !== scr) return;
        const npc = getStory(character.avatar, character.name).npcs.find(contact => contact.id === npcId);
        const message = npc?.messages.find(entry => entry.id === added[i].id);
        if (!message) continue;
        if (scr.hasMessage(message.id)) continue;
        scr.addMessage(npcMessageView(message));
        playUiSound(s.uiTheme, 'incoming', s.uiSounds);
    }
}

async function startPhoneCall({ ch, npc = null, direction = 'outgoing', openingLine = '', attempt = 1 } = {}) {
    if (!ch?.avatar) return;
    if (activeCallOverlay?.isOpen()) return;

    const storySnap = getStory(ch.avatar, ch.name);
    if (storySnap.playerDead || storySnap.ending) return;
    if (npc) {
        npc = storySnap.npcs.find(contact => contact.id === npc.id);
        if (!npc || (direction === 'incoming' && (npc.state === 'dead' || npc.state === 'blocked'))) return;
    }

    const hub = getOpenHub();
    const container = hub?.isOpen() ? hub.el : document.body;
    const settings = getSettings();
    const name = npc ? npc.name : ch.name;
    const role = npc ? npc.role : '';
    const avatarUrl = npc ? '' : avatarThumbnail(ch.avatar);
    const avatarColor = npc?.color || '';
    const callHistory = [];
    let currentSpeech = null;
    let endedHandled = false;

    const mainViewsSnap = visibleConversation?.avatar === ch.avatar
        ? visibleConversation.conversation.views()
        : [];

    const callStory = { restorationId: storySnap.restorationId, sceneId: storySnap.sceneId, chapter: storySnap.chapter };

    function currentCallStory() {
        const story = getStory(ch.avatar, ch.name);
        if (story.playerDead || story.ending || !matchesCallStory(story, callStory)) return null;
        return story;
    }

    async function speakPacket(overlay, packet) {
        if (!overlay.isOpen()) return;
        if (!packet) {
            overlay.close(true);
            return;
        }
        if (!packet.reply) return;
        const updatedStory = await applyCallOutcomeToStory(ch.avatar, npc?.id || null, packet, ch.name, {
            ...callStory,
            privateReply: npc?.knowsMainChat,
        });
        if (!overlay.isOpen()) return;
        if (!updatedStory) {
            overlay.close(true);
            return;
        }
        callHistory.push({ from: 'bot', text: packet.reply });
        overlay.addLine('bot', packet.reply, 'tts');

        currentSpeech?.stop?.();
        overlay.setSpeaker('bot');
        overlay.setStatus(`Говорит ${name}…`);
        const sp = await speakCallLine({
            avatar: ch.avatar,
            text: packet.reply,
            emo: packet.emotion,
            soundEnabled: overlay.isSoundOn(),
        });
        currentSpeech = sp;
        if (overlay.isOpen()) overlay.setVoiceBadge(sp.mode);
        await sp.done;
        if (!overlay.isOpen()) return;
        overlay.setSpeaker('none');
        overlay.setStatus('На связи');

        if (packet.choices?.length) overlay.setChoices(packet.choices);
        if (updatedStory.playerDead) {
            playUiSound(getSettings().uiTheme, 'death', getSettings().uiSounds);
            await sleepMs(900);
            overlay.close(true);
            return;
        }
        if (packet.endCall) {
            await sleepMs(700);
            if (overlay.isOpen()) overlay.showEnded(`${name} завершил(а) звонок`);
        }
    }

    const overlay = openCallOverlay({
        container,
        themeId: settings.uiTheme,
        colorMode: settings.uiColorMode,
        soundEnabled: settings.uiSounds,
        name,
        role,
        avatarUrl,
        avatarColor,
        direction,
        onRedial: () => void startPhoneCall({ ch, npc, direction: 'outgoing', attempt: attempt + 1 }),
        onAccept: async ov => {
            const story = currentCallStory();
            if (!story) {
                ov.close(true);
                return;
            }
            try {
                if (openingLine) {
                    await speakPacket(ov, {
                        reply: openingLine,
                        emotion: 'nervous',
                        choices: ['Алло, слушаю!', 'Что случилось?', 'Откуда ты звонишь?'],
                    });
                    return;
                }
                ov.setBusy(true, `${name} на линии…`);
                const packet = await requestCallTurn({
                    character: ch,
                    npc,
                    story,
                    mainViews: mainViewsSnap,
                    callHistory,
                    isOpening: true,
                    wasIgnoringSms: Boolean(npc?.lastIgnored),
                });
                ov.setBusy(false, 'На связи');
                await speakPacket(ov, packet);
            } catch (e) {
                ov.setBusy(false, e?.message || 'Плохая связь…');
            }
        },
        onUserSpeak: async (userText, via, ov) => {
            const story = currentCallStory();
            if (!story) {
                ov.close(true);
                return;
            }
            currentSpeech?.stop?.();
            callHistory.push({ from: 'user', text: userText });
            ov.addLine('user', userText, via === 'mic' ? 'mic' : 'text');
            ov.setBusy(true, `${name} слушает…`);
            try {
                const packet = await requestCallTurn({
                    character: ch,
                    npc,
                    story,
                    mainViews: mainViewsSnap,
                    callHistory,
                    userLine: userText,
                    isOpening: false,
                    wasIgnoringSms: Boolean(npc?.lastIgnored),
                });
                ov.setBusy(false, 'На связи');
                await speakPacket(ov, packet);
            } catch (e) {
                ov.setBusy(false, e?.message || 'Помехи на линии — повтори');
            }
        },
        onEnd: async ({ duration, transcript }) => {
            if (endedHandled) return;
            endedHandled = true;
            currentSpeech?.stop?.();
            if (activeCallOverlay === overlay) activeCallOverlay = null;
            if (!transcript?.length) return;

            const lines = transcript.slice(-6).map(t => `${t.from === 'user' ? 'Вы' : name}: ${t.text}`);
            const logText = `📞 Звонок (${duration || '0:01'})\n${lines.join('\n')}`;

            if (npc) {
                const saved = await appendNpcCallLog(ch.avatar, npc.id, logText, ch.name, callStory);
                if (!saved) return;
                const active = activeNpcThread(ch.avatar);
                if (active?.npcId !== npc.id) return;
                const current = getStory(ch.avatar, ch.name);
                if (!matchesCallStory(current, callStory)) return;
                const log = saved.npcs.find(contact => contact.id === npc.id)?.messages.at(-1);
                const message = current.npcs.find(contact => contact.id === npc.id)?.messages.find(entry => entry.id === log?.id);
                if (message) active.screen.addMessage(message);
            } else if (visibleConversation?.avatar === ch.avatar) {
                if (storySnap.graph && !matchesCallStory(getStory(ch.avatar, ch.name), callStory)) return;
                const conv = visibleConversation.conversation;
                const scr = visibleConversation.screen;
                try {
                    const msg = createMessage({
                        id: newMessageId(),
                        isUser: false,
                        name: ch.name,
                        text: logText,
                        now: Date.now(),
                    });
                    const saved = await conv.append(msg);
                    if (scr?.isOpen()) showSaved(scr, saved);
                } catch {
                    // если запись не сохранилась, звонок уже завершён
                }
            }
        },
    });
    activeCallOverlay = overlay;

    if (direction === 'outgoing') {
        const decision = decideCallPickup({ npc, isMain: !npc, attempt });
        const ringDelay = sleepMs(decision.ringMs);
        const firstTurnPromise = decision.outcome === 'answer'
            ? requestCallTurn({
                character: ch,
                npc,
                story: storySnap,
                mainViews: mainViewsSnap,
                callHistory,
                isOpening: true,
                wasIgnoringSms: Boolean(npc?.lastIgnored),
            }).catch(() => ({
                reply: `Алло? ${npc?.lastIgnored ? 'Чего звонишь?' : 'Слушаю тебя.'}`,
                emotion: 'neutral',
                choices: ['Нужно срочно поговорить', 'Ты где сейчас?', 'Сбросить'],
            }))
            : null;

        await ringDelay;
        if (!overlay.isOpen()) return;
        if (decision.outcome !== 'answer') {
            overlay.showNoAnswer(decision.reason, decision.outcome);
            return;
        }
        playUiSound(getSettings().uiTheme, 'call_accept', overlay.isSoundOn());
        overlay.setState('active', 'Соединение установлено');
        const packet = await firstTurnPromise;
        await speakPacket(overlay, packet);
    }
}

async function fireStoryEvent(character, reason = 'mid_chat') {
    if (!character?.avatar || !getSettings().enabled) return;
    const res = await triggerStoryNpcEvent(character, {
        reason,
        getActiveNpcId: () => activeNpcThread(character.avatar)?.npcId,
    });
    if (!res?.npc) return;

    const s = getSettings();
    if (res.taskCompleted) playUiSound(s.uiTheme, 'task_done', s.uiSounds);
    if (res.story?.playerDead) playUiSound(s.uiTheme, 'death', s.uiSounds);

    if (res.added?.length) {
        const lastMessage = res.added.at(-1);
        const lastText = lastMessage.text || (lastMessage.photo ? 'Фото' : 'Новое сообщение');
        const currentThread = activeNpcThread(character.avatar);
        if (currentThread?.npcId === res.npc.id) {
            await deliverNpcBurst(currentThread.screen, res.added, character, res.npc.id);
        } else {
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
    }

    if (res.packet?.triggerCall && !res.story?.playerDead && res.npc.state !== 'dead' && res.npc.state !== 'blocked') {
        setTimeout(() => {
            void startPhoneCall({
                ch: character,
                npc: res.npc,
                direction: 'incoming',
                openingLine: res.packet.callOpening,
            });
        }, 900);
    }
}

let silenceWatcherTimer = 0;
export function startStoryEventsLoop() {
    clearInterval(silenceWatcherTimer);
    silenceWatcherTimer = setInterval(() => {
        if (document.hidden || !getSettings().enabled) return;
        const ctx = getCtx();
        const ch = !ctx.groupId && ctx.characterId != null ? ctx.characters?.[ctx.characterId] : null;
        if (!ch?.avatar) return;
        void fireStoryEvent(ch, 'silence');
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
                if (visibleConversation?.avatar !== ch.avatar) void hub.openMainDialog(ch.avatar);
                return sendMainForward(ch, draft);
            }
            if (targetKind === 'npc' && targetNpcId) {
                pendingNpcForward = { avatar: ch.avatar, npcId: targetNpcId, draft };
                hub.openNpcDialog(ch, targetNpcId);
            }
        },
    });
}

function openNpcConversation(ch, npcId) {
    conversationOpenRequest += 1;
    const hub = getOpenHub();
    const story = getStory(ch.avatar, ch.name);
    const npc = story.npcs.find(n => n.id === npcId);
    if (!npc) return;

    const initialMeta = npcBannerAndLock(npc, ch);
    const screen = openScreen({
        thread: { kind: 'npc', avatar: ch.avatar, npcId },
        name: npc.name,
        roleBadge: npc.role || '',
        avatarColor: npc.color,
        subtitle: npc.status || 'в сети',
        views: npc.messages.map(npcMessageView),
        choicesEnabled: storyReplyChoicesEnabled(story),
        savedChoiceMessage: npc.messages.at(-1) ?? null,
        contactBanner: initialMeta.banner,
        inputLockedReason: story.ending ? npcMessageBlockReason(story, npc) : initialMeta.lockedReason,
        container: hub?.isOpen() ? hub.stageEl() : undefined,
        onBack: hub?.isOpen() ? () => hub.toggleSidebar() : undefined,
        onCloseApp: hub?.isOpen() ? () => hub.close() : undefined,
        enterSends: () => getSettings().enterSends,
        onCall: () => void startPhoneCall({ ch, npc: getStory(ch.avatar, ch.name).npcs.find(n => n.id === npcId) || npc, direction: 'outgoing' }),
        onRetryPhoto: async id => {
            if (!await retryStoryNpcPhoto(ch, npcId, id)) {
                toast('info', 'Фото недоступно для повтора или исчерпан лимит на сегодня.');
            }
        },
        onForward: view => handleForwardMessage({
            ch, view, sourceKind: 'npc', sourceNpcId: npcId, sourceName: npc.name, sourceRole: npc.role,
        }),
        onDeleteMessage: async (view, scr) => {
            await deleteStoryNpcMessage(ch.avatar, npcId, view.id);
            scr.removeMessage(view.id);
        },
        onClearChat: async scr => {
            await clearStoryNpcMessages(ch.avatar, npcId);
            scr.clearMessages();
            toast('info', `Переписка с ${npc.name} очищена.`);
        },
        onDeleteContact: async () => {
            await removeStoryNpc(ch.avatar, npcId);
            toast('info', `${npc.name} удалён(а) из контактов.`);
            hub?.openMainDialog(ch.avatar);
        },
        onSend: (draft, scr) => handleNpcSend(draft.voice?.text || draft.text, scr, draft.forward || null, draft.voice || null),
    });
    watchReplyChoices(screen, ch, npcId);
    watchNpcPhotos(screen, ch, npcId, story);

    for (const m of npc.messages) {
        if (m.isUser) screen.setRead(m.id, true);
    }

    async function handleNpcSend(text, scr, forward = null, voice = null) {
        const clean = String(text || '').trim();
        if (!clean && !forward?.text && !voice) return;
        scr.setTyping(true);
        playUiSound(getSettings().uiTheme, 'sent', getSettings().uiSounds);
        let sentMsgId = null;
        try {
            const res = await sendNpcMessage(ch, npcId, clean, {
                forward,
                voice,
                onDelivered: ({ message }) => {
                    if (message && scr.isOpen()) {
                        sentMsgId = message.id;
                        scr.addMessage(message);
                        scr.setRead(message.id, false);
                    }
                },
            });
            if (!scr.isOpen()) return;
            scr.setTyping(false);
            if (sentMsgId) scr.setRead(sentMsgId, true);

            const curNpc = res?.npc;
            if (curNpc) {
                scr.setStatus(curNpc.status || 'в сети');
                const meta = npcBannerAndLock(curNpc, ch);
                scr.setContactBanner?.(meta.banner);
                scr.setInputLocked?.(res.story?.ending ? npcMessageBlockReason(res.story, curNpc) : meta.lockedReason);
            }
            if (res?.taskCompleted || res?.counterChanges?.length) playUiSound(getSettings().uiTheme, 'task_done', getSettings().uiSounds);
            if (res?.story?.playerDead || res?.story?.ending?.death) playUiSound(getSettings().uiTheme, 'death', getSettings().uiSounds);

            if (res?.added?.length) {
                await deliverNpcBurst(scr, res.added, ch, npcId);
            } else if (res?.noReply) {
                toast('info', `${curNpc?.name || npc.name}: прочитано, без ответа.`);
            }

            if (res?.packet?.triggerCall && !res?.story?.graph && !res?.story?.playerDead && curNpc?.state !== 'dead' && curNpc?.state !== 'blocked') {
                setTimeout(() => {
                    void startPhoneCall({
                        ch,
                        npc: curNpc,
                        direction: 'incoming',
                        openingLine: res.packet.callOpening,
                    });
                }, 850);
            }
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
    let conv = null;
    try {
        conv = activeProactiveHelpers.get(avatar)?.conv?.retain?.() || null;
    } catch {
        activeProactiveHelpers.delete(avatar);
        conv = null;
    }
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
    const request = ++conversationOpenRequest;
    const hub = await openHub({
        initialAvatar,
        initialView: targetAvatar ? 'chat' : 'list',
        onOpenMain: (avatar, characterId) => {
            const character = getCtx().characters?.find(entry => entry?.avatar === avatar);
            if (character) return openForCharacter(character, characterId);
        },
        onOpenNpc: (character, npcId) => openNpcConversation(character, npcId),
        onHideScreen: hideConversationScreen,
        onTriggerEvent: (character) => fireStoryEvent(character, 'manual'),
        onTriggerProactive: avatar => triggerProactiveNow(avatar),
        onSimulateIncomingCall: character => startPhoneCall({ ch: character, direction: 'incoming' }),
        onCallContact: (character, npc) => startPhoneCall({ ch: character, npc, direction: 'outgoing' }),
        onClose: hideConversationScreen,
    });
    if (!hub.isOpen()) return hub;
    const hostAvatar = hub.getHostAvatar();
    if (request === conversationOpenRequest && hostAvatar && (targetAvatar || hub.isDesktop())) {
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
    const hub = getOpenHub();
    if (hub?.isOpen()) return hub.openMainDialog(ch.avatar, characterId);
    return openForCharacter(ch, characterId);
}

export function openForAvatar(avatar) {
    const hub = getOpenHub();
    if (hub?.isOpen()) return hub.openMainDialog(avatar);
    return openMessengerHub(avatar);
}

function hideConversationScreen() {
    conversationOpenRequest += 1;
    getOpenScreen()?.close(true);
}

async function sendMainMessage(conv, ch, draft) {
    const { avatar } = ch;
    const id = newMessageId();
    const now = Date.now();
    const sending = conv.retain();
    try {
        const snapshot = personaSnapshot();
        const name = snapshot.userName;
        const screen = screenFor(sending);
        if (screen) {
            finishReply(screen);
            visibleConversation.lastOutgoing = id;
            screen.setRetry();
        }
        const isVoice = Boolean(draft.voice);
        const hasFwd = Boolean(draft.forward?.text);
        const msgText = isVoice ? (draft.voice.text || 'Голосовое сообщение') : (draft.text || '');
        screen?.addMessage({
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
        if (relRes?.label) screen?.showRelToast?.(relRes.label);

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
        screenFor(sending)?.setState(id, 'failed');
        toast('error', 'Не удалось сохранить сообщение.');
    } finally {
        sending.release();
    }
}

export async function sendMainForward(character, draft) {
    const showing = visibleConversation;
    if (showing?.avatar === character.avatar) return sendMainMessage(showing.conversation, character, draft);

    let conv;
    try {
        conv = await openConversation(character);
        if (isOpenInTavern(conv)) return toast('warning', SVYAZ_CHAT_WARNING);
        await sendMainMessage(conv, character, draft);
    } catch (error) {
        fail('не удалось загрузить переписку для пересылки', error);
        toast('error', 'Не удалось загрузить переписку для пересылки.');
    } finally {
        conv?.release();
    }
}

async function openForCharacter(ch, characterId) {
    if (!getSettings().enabled) return;
    const request = ++conversationOpenRequest;
    const hub = getOpenHub();
    const avatar = ch.avatar;
    function isCurrentRequest() {
        if (request !== conversationOpenRequest || hub !== getOpenHub()) return false;
        const active = hub?.getActiveThread();
        return !hub || (active?.kind === 'main' && active.avatar === avatar);
    }

    const currentScreen = getOpenScreen();
    if (currentScreen?.isOpen() && visibleConversation?.screen === currentScreen
        && visibleConversation.avatar === avatar && (!hub || hub.stageEl().contains(currentScreen.el))) return;
    let conv;
    try {
        conv = await openConversation(ch);
    } catch (e) {
        if (!isCurrentRequest()) return;
        fail('не удалось открыть переписку', e);
        return toast('error', 'Не удалось загрузить переписку. Попробуйте открыть её снова.');
    }
    if (!isCurrentRequest()) {
        conv.release();
        return;
    }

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
        const settings = getSettings();
        const currentCharacter = current.characters?.[current.characterId];
        if (!settings.enabled || (characterId != null
            && (current.groupId || current.characterId !== characterId || currentCharacter?.avatar !== avatar))) {
            conv.release();
            return;
        }
        if (isOpenInTavern(conv, current) || (characterId != null && activeSvyazChat(current))) {
            conv.release();
            return toast('warning', SVYAZ_CHAT_WARNING);
        }
        onTriggerProactiveHook(ch.avatar, conv, ch);
        const showing = { key: conv.key, avatar, conversation: conv };
        const views = conv.views().map(displayView);
        const story = getStory(ch.avatar, ch.name);
        markDialogRead(avatar);
        const screen = openScreen({
            thread: { kind: 'main', avatar },
            name: ch.name,
            roleBadge: story.mode === 'story' ? 'Главный' : '',
            choicesEnabled: storyReplyChoicesEnabled(story),
            avatarUrl: avatarThumbnail(avatar),
            views,
            themeId: settings.uiTheme,
            colorMode: settings.uiColorMode,
            animations: settings.uiAnimations,
            container: hub?.isOpen() ? hub.stageEl() : undefined,
            onBack: hub?.isOpen() ? () => hub.toggleSidebar() : undefined,
            onCloseApp: hub?.isOpen() ? () => hub.close() : undefined,
            enterSends: () => getSettings().enterSends,
            onCall: () => void startPhoneCall({ ch, direction: 'outgoing' }),
            onSend: draft => sendMainMessage(conv, ch, draft),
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
            speakAvailable: speakConfigured(settings, conv.avatar),
            onSpeak: view => speak(conv, view),
            onSpeakError(error, message = 'Не удалось сохранить озвучку.') {
                toast('error', error instanceof VoiceError ? error.message : message);
            },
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
        watchReplyChoices(screen, ch);
        refreshVisibleMood(conv);
        watchMediaChanges(conv, showing);
        void withBrowserActivity(screenActivity(conv), () => {
            if (screen.signal.aborted) return;
            return new Promise(resolve => screen.signal.addEventListener('abort', resolve, { once: true }));
        }, screen.signal).catch(() => {
            if (!screen.signal.aborted) log('не удалось отметить открытый экран');
        });
        for (const id of readUpTo(views)) screen.setRead(id, true);
        if (!replyQueues.has(conv.key)) screen.setRetry(lastUnreadOutgoing(views)?.id);
    } catch (e) {
        conv.release();
        fail('не удалось открыть экран', e);
        toast('error', 'Не удалось открыть переписку, подробности в консоли.');
    }
}
