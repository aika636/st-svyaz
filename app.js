import { createMessage, messageId, sameMessageView } from './core/message.js';
import { buildPrompt, recentHistory } from './core/prompt.js';
import { lastUnreadOutgoing, readUpTo } from './core/read.js';
import { parseReply, replySchedule } from './core/reply.js';
import { newMessageId, openConversation, uploadImage } from './st/chatstore.js';
import { SVYAZ_CHAT_WARNING } from './st/chat-guard.js';
import { activeSvyazChat, isOpenInTavern, getCtx, getSettings, toast, fail, log } from './st/ctx.js';
import { generateReply, ReplyError } from './st/generate.js';
import { scheduleMemory } from './st/memory.js';
import { preparePhotos } from './st/photos.js';
import { finishReply, playReply } from './ui/reply-playback.js';
import { openScreen, getOpenScreen } from './ui/screen.js';

const replyQueues = new Map();
const IDENTITY_MACROS = /{{(?:char|user|group|groupNotMuted|charIfNotGroup)}}|<(?:USER|BOT|CHAR|GROUP|CHARIFNOTGROUP)>/gi;
let opening = false;
let visibleConversation;

function screenFor(conv) {
    if (visibleConversation?.key === conv.key) return visibleConversation.screen;
}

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

function showSaved(screen, { views }, hiddenIds) {
    screen.syncMessages(views, hiddenIds);
    const readIds = readUpTo(views);
    for (const view of views) {
        screen.setState(view.id, view.state);
        if (view.isUser) screen.setRead(view.id, readIds.has(view.id));
    }
    return readIds;
}

async function saveReply(conv, messages, { replyTo, positionalTarget }) {
    try {
        return await conv.append(messages, { retryOnFailure: false, replyTo, positionalTarget });
    } catch {
        if (isOpenInTavern(conv)) throw new ReplyError('файл открыт в обычном чате SillyTavern');
        // Потерянное подтверждение POST могло оставить весь ответ в файле.
        if (await conv.refresh().catch(() => false)) {
            const views = conv.views();
            const ids = new Set(views.map(view => view.id));
            if (messages.every(message => ids.has(messageId(message)))) return { views };
        }
        throw new ReplyError('не удалось сохранить ответ');
    }
}

async function replyOnce(job, history, target) {
    const { conv, character } = job;
    const { replyTo, snapshot } = target;
    const settings = { ...getSettings() };
    const { card, userName, persona } = replyIdentity(getCtx(), character, snapshot);
    const names = { userName, charName: card.name };
    job.request = new AbortController();
    const { signal } = job.request;
    let historyWindow = recentHistory(history, settings.historyLength, replyTo);
    const { inlineImages, allowsImages, captions } = await preparePhotos(historyWindow, settings, signal, replyTo);
    if (signal.aborted) return;
    if (captions?.size) {
        void conv.saveCaptions(captions).catch(() => log('не удалось сохранить подписи фото'));
        historyWindow = historyWindow.map(view => captions.has(view.id) ? { ...view, caption: captions.get(view.id).caption } : view);
    }
    const { summary } = conv.memory();
    const promptOptions = { card, userName, persona, historyWindow, imageMode: settings.imageMode,
        summary: settings.memoryEnabled && history.some(view => view.id === summary?.upToId) ? summary : undefined,
        extra: settings.extraPrompt };
    const prompt = buildPrompt(promptOptions);
    const photoPrompt = inlineImages?.size ? {
        messages: buildPrompt({ ...promptOptions, inlineImages }),
        allowsImages: (...args) => !signal.aborted && allowsImages(...args),
    } : undefined;
    const text = await generateReply(prompt, {
        ...names, profileId: settings.profileId, maxTokens: settings.maxTokens, conversation: conv,
        signal, photoPrompt,
    });
    if (text == null || signal.aborted) return;
    const bubbles = parseReply(text, names);
    if (!bubbles.length) throw new ReplyError('пустой ответ');
    const { typingAt, sendDates } = replySchedule(bubbles);
    const messages = bubbles.map((text, index) => createMessage({
        id: newMessageId(), isUser: false, name: card.name, text, now: sendDates[index], replyTo,
    }));
    const outgoingBeforeSave = visibleConversation?.lastOutgoing;
    const saved = await saveReply(conv, messages, target);
    const screen = screenFor(conv);
    if (!saved) {
        log('ответ пропущен: исходящее удалено или уже получило ответ');
        if (screen) showSaved(screen, { views: conv.views() });
        return;
    }
    void scheduleMemory(conv, names);
    if (!screen) return;
    screen.setRetry();
    if (visibleConversation.lastOutgoing !== outgoingBeforeSave) {
        showSaved(screen, saved);
        return;
    }
    const bubbleIds = new Set(messages.map(messageId));
    const readIds = showSaved(screen, saved, bubbleIds);
    const bubblesToShow = saved.views.filter(view => bubbleIds.has(view.id));
    await playReply(screen, bubblesToShow, { readIds, typingAt });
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

async function runReply(job) {
    const { conv } = job;
    job.running = true;
    let checkingOutgoing;
    let outgoingCount;
    let target;
    try {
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

export async function openForCurrentCharacter() {
    if (opening) return;
    const ctx = getCtx();
    if (!getSettings().enabled) return toast('info', 'Связь выключена в настройках расширения.');
    if (ctx.groupId) return toast('info', 'Групповые чаты пока не поддерживаются.');
    if (activeSvyazChat(ctx)) return toast('warning', SVYAZ_CHAT_WARNING);
    const characterId = ctx.characterId;
    const ch = characterId == null ? null : ctx.characters?.[characterId];
    if (!ch) return toast('warning', 'Выберите персонажа, чтобы открыть переписку.');
    if (getOpenScreen()?.isOpen()) return;
    const avatar = ch.avatar;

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
            screen.addMessage({
                id, isUser: true, name, text: draft.text, ts: now,
                images: draft.previewUrl ? [draft.previewUrl] : [],
            }, 'pending');
            const message = createMessage({ id, isUser: true, name, text: draft.text, now });
            const saving = sending.append(message, {
                imageFile: draft.file, upload: () => uploadImage(draft.file, ch.name),
            });
            onUserMessage(sending, ch, id, now, snapshot);
            const saved = await saving;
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

    async function retryOutgoing(id, screen) {
        const view = conv.views().find(view => view.id === id && view.isUser);
        if (!view) return;
        const sending = conv.retain();
        try {
            finishReply(screen);
            visibleConversation.lastOutgoing = id;
            screen.setRetry();
            screen.setState(id, 'pending');
            const saving = sending.retry(id);
            onUserMessage(sending, ch, id, Date.now(), personaSnapshot(view));
            const saved = await saving;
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
        if (current.groupId || current.characterId !== characterId || !currentCharacter || currentCharacter.avatar !== avatar) {
            conv.release();
            return;
        }
        if (activeSvyazChat(current)) {
            conv.release();
            return toast('warning', SVYAZ_CHAT_WARNING);
        }
        const views = conv.views();
        const screen = openScreen({
            name: ch.name,
            avatarUrl: avatar ? `/thumbnail?type=avatar&file=${encodeURIComponent(avatar)}` : '',
            views,
            enterSends: () => getSettings().enterSends,
            onSend: send,
            onRetry(id, screen) {
                const view = conv.views().find(view => view.id === id && view.isUser && view.state !== 'failed');
                if (!view || replyQueues.has(conv.key) || !getSettings().enabled) return;
                screen.setRetry();
                onUserMessage(conv, ch, id, Date.now(), personaSnapshot(view), true);
            },
            onRetryOutgoing: retryOutgoing,
            onClose() {
                if (visibleConversation?.key === conv.key) visibleConversation = undefined;
                conv.release();
            },
        });
        visibleConversation = { key: conv.key, screen };
        for (const id of readUpTo(views)) screen.setRead(id, true);
        if (!replyQueues.has(conv.key)) screen.setRetry(lastUnreadOutgoing(views)?.id);
    } catch (e) {
        conv.release();
        fail('не удалось открыть экран', e);
        toast('error', 'Не удалось открыть переписку, подробности в консоли.');
    }
}
