import { createMessage, messageId } from './core/message.js';
import { buildPrompt } from './core/prompt.js';
import { readUpTo } from './core/read.js';
import { parseReply, replySchedule } from './core/reply.js';
import { newMessageId, openConversation, uploadImage } from './st/chatstore.js';
import { SVYAZ_CHAT_WARNING } from './st/chat-guard.js';
import { activeSvyazChat, isOpenInTavern, getCtx, getSettings, toast, fail, log } from './st/ctx.js';
import { generateReply, ReplyError } from './st/generate.js';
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

async function saveReply(conv, messages, replyTo) {
    try {
        return await conv.append(messages, { retryOnFailure: false, replyTo });
    } catch {
        if (isOpenInTavern(conv)) throw new ReplyError('файл открыт в обычном чате SillyTavern');
        throw new ReplyError('не удалось сохранить ответ');
    }
}

async function replyOnce(job, history, replyTo, snapshot) {
    const { conv, character } = job;
    const settings = getSettings();
    const { card, userName, persona } = replyIdentity(getCtx(), character, snapshot);
    const prompt = buildPrompt({ card, userName, persona, history,
        extra: settings.extraPrompt, historyLimit: settings.historyLength });
    const names = { userName, charName: card.name };
    job.request = new AbortController();
    const text = await generateReply(prompt, {
        ...names, profileId: settings.profileId, maxTokens: settings.maxTokens, conversation: conv,
        signal: job.request.signal,
    });
    if (text == null) return;
    const bubbles = parseReply(text, names);
    if (!bubbles.length) throw new ReplyError('пустой ответ');
    const { typingAt, sendDates } = replySchedule(bubbles);
    const messages = bubbles.map((text, index) => createMessage({
        id: newMessageId(), isUser: false, name: card.name, text, now: sendDates[index], replyTo,
    }));
    const outgoingBeforeSave = visibleConversation?.lastOutgoing;
    const saved = await saveReply(conv, messages, replyTo);
    if (!saved) {
        log('ответ пропущен: исходящее отсутствует в файле');
        return;
    }
    const screen = screenFor(conv);
    if (!screen) return;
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
    const lastId = unread.at(-1).id;
    const replyTo = typeof lastId === 'string' ? lastId : latestLocal.id;
    return { replyTo, snapshot: outgoing.get(latestLocal.id) };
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
        const target = replyTarget(confirmedHistory(conv), checkingOutgoing);
        const fresh = await conv.refresh();
        if (job.dueAt == null || job.outgoing.size !== outgoingCount || Date.now() < job.dueAt) return;
        job.dueAt = null;
        job.outgoing = new Map();
        if (!fresh || !target || !getSettings().enabled || isOpenInTavern(conv)) return;
        const history = confirmedHistory(conv);
        if (!history.some(view => view.isUser && view.id === target.replyTo)) return;
        if (readUpTo(history).has(target.replyTo)) return;
        await replyOnce(job, history, target.replyTo, target.snapshot);
    } catch (error) {
        if (job.outgoing === checkingOutgoing && job.outgoing.size === outgoingCount) job.dueAt = null;
        screenFor(conv)?.setTyping(false);
        const reason = error instanceof ReplyError ? error.message : 'не удалось подготовить ответ';
        fail('персонаж не ответил', reason);
        toast('error', `Персонаж не ответил: ${reason}`);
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

function onUserMessage(conv, character, id, sentAt, snapshot) {
    const settings = getSettings();
    if (!settings.enabled) return;
    const dueAt = sentAt + settings.replyWait;
    let job = replyQueues.get(conv.key);
    if (!job) {
        job = { conv: conv.retain(), character, outgoing: new Map(), dueAt, running: false };
        replyQueues.set(conv.key, job);
    }
    job.outgoing.set(id, snapshot);
    job.dueAt = dueAt;
    scheduleReply(job);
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
            const ctx = getCtx();
            const snapshot = { userName: ctx.name1, persona: ctx.powerUserSettings?.persona_description };
            const name = snapshot.userName;
            finishReply(screen);
            visibleConversation.lastOutgoing = id;
            screen.addMessage({
                id, isUser: true, name, text: draft.text, ts: now,
                images: draft.previewUrl ? [draft.previewUrl] : [],
            }, 'pending');
            const saving = sending.append(async () => {
                if (isOpenInTavern(sending)) throw new Error('файл переписки открыт в обычном чате SillyTavern');
                const url = draft.file ? await uploadImage(draft.file, ch.name) : null;
                return createMessage({ id, isUser: true, name, text: draft.text, images: url ? [url] : [], now });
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
            onClose() {
                if (visibleConversation?.key === conv.key) visibleConversation = undefined;
                conv.release();
            },
        });
        visibleConversation = { key: conv.key, screen };
        for (const id of readUpTo(views)) screen.setRead(id, true);
    } catch (e) {
        conv.release();
        fail('не удалось открыть экран', e);
        toast('error', 'Не удалось открыть переписку, подробности в консоли.');
    }
}
