import { getCtx, getEventTypes, getSettings, isOpenInTavern } from './ctx.js';
import { newMessageId } from './chatstore.js';

const EMPTY_REPLY = 'пустой ответ';
const CANCELLED = Symbol('ответ отменён до запроса');
const RAW_MACROS = /[{}]|<(?:USER|BOT|CHAR|GROUP|CHARIFNOTGROUP)>/i;
let rawPreparation = Promise.resolve();

export class ReplyError extends Error {}

function profileService(ctx) {
    if (ctx.extensionSettings?.disabledExtensions?.includes('connection-manager')) return;
    return ctx.ConnectionManagerRequestService;
}

function isChatProfile(ctx, profile) {
    const api = ctx.CONNECT_API_MAP?.[profile.api];
    return api?.selected === 'openai' && Boolean(api.source);
}

export function getReplyProfiles() {
    const ctx = getCtx();
    try {
        return (profileService(ctx)?.getSupportedProfiles?.() ?? []).filter(profile => isChatProfile(ctx, profile));
    } catch {
        return [];
    }
}

async function requestProfile(ctx, profileId, messages, maxTokens, signal) {
    if (signal?.aborted || !getSettings(ctx).enabled) return CANCELLED;
    const service = profileService(ctx);
    if (!service?.getProfile || !service.sendRequest) throw new ReplyError('менеджер подключений недоступен');
    let profile;
    try {
        profile = service.getProfile(profileId);
    } catch {
        throw new ReplyError('профиль не найден');
    }
    if (!profile) throw new ReplyError('профиль не найден');
    if (!isChatProfile(ctx, profile)) throw new ReplyError('профиль должен использовать Chat Completion');
    const response = await service.sendRequest(profileId, messages, maxTokens, { includePreset: false });
    return response?.content;
}

function prepareRawPrompt(ctx, prompt, { api, prepared, charName, userName }) {
    const isChat = api === 'openai';
    const events = getEventTypes(ctx);
    const promptReady = isChat ? events.CHAT_COMPLETION_PROMPT_READY : events.GENERATE_AFTER_COMBINE_PROMPTS;
    const settingsReady = isChat ? events.CHAT_COMPLETION_SETTINGS_READY : events.TEXT_COMPLETION_SETTINGS_READY;
    const source = ctx.eventSource;
    if (!promptReady || !source?.makeFirst || !source.removeListener) {
        if (prompt.some(message => RAW_MACROS.test(message.content))) throw new ReplyError('обработка промпта недоступна');
        return () => {};
    }

    // В ST 1.19 макросы раскрываются до события готовности промпта.
    const prefix = `svz-${newMessageId()}-`;
    const originals = new Map();
    for (const [index, message] of prompt.entries()) {
        if (isChat && !RAW_MACROS.test(message.content)) continue;
        const token = `${prefix}${index}-end`;
        originals.set(token, message.content);
        message.content = token;
    }
    const tokenPattern = new RegExp(`${prefix}\\d+-end`, 'g');
    const restore = text => text.replace(tokenPattern, token => originals.get(token) ?? token);
    let combinedPrompt;
    let preparedTimer;

    function restorePrompt(data) {
        if (isChat) {
            if (data.chat !== prompt) return;
            for (const message of prompt) message.content = restore(message.content);
        } else {
            if (!data.prompt?.includes(prefix)) return;
            combinedPrompt = restore(data.prompt);
            data.prompt = combinedPrompt;
            if (api !== 'textgenerationwebui') preparedTimer = setTimeout(prepared, 0);
        }
        source.removeListener(promptReady, restorePrompt);
    }
    function onSettings(data) {
        const ours = isChat ? data.messages?.includes(prompt[0]) : combinedPrompt != null && data.prompt === combinedPrompt;
        if (!ours) return;
        if (isChat) {
            if (charName) data.char_name = charName;
            if (userName) data.user_name = userName;
            data.group_names = [];
        }
        source.removeListener(settingsReady, onSettings);
        // ST восстанавливает общий лимит токенов в конце подготовки запроса.
        preparedTimer = setTimeout(prepared, 0);
    }
    source.makeFirst(promptReady, restorePrompt);
    if (settingsReady) source.on(settingsReady, onSettings);
    return () => {
        source.removeListener(promptReady, restorePrompt);
        if (settingsReady) source.removeListener(settingsReady, onSettings);
        clearTimeout(preparedTimer);
    };
}

async function sendRaw(messages, maxTokens, { charName, userName, conversation, signal }, prepared) {
    const ctx = getCtx();
    if (signal?.aborted || !getSettings(ctx).enabled) return CANCELLED;
    if (conversation && isOpenInTavern(conversation, ctx)) throw new ReplyError('файл открыт в обычном чате SillyTavern');
    if (!ctx.generateRawData || !ctx.extractMessageFromData) throw new ReplyError('генерация недоступна');
    const api = ctx.mainApi;
    const isChat = api === 'openai';
    const prompt = messages.map(message => {
        const copy = { ...message };
        if (!isChat && copy.role === 'user') copy.name = userName;
        if (!isChat && copy.role === 'assistant') copy.name = charName;
        return copy;
    });
    const unbind = prepareRawPrompt(ctx, prompt, { api, prepared, charName, userName });
    try {
        const data = await ctx.generateRawData({ prompt, api, responseLength: maxTokens, instructOverride: true });
        return data == null ? '' : ctx.extractMessageFromData(data, api);
    } finally {
        unbind();
    }
}

async function requestRaw(messages, maxTokens, options) {
    const previous = rawPreparation;
    let prepared;
    rawPreparation = new Promise(resolve => { prepared = resolve; });
    try {
        await previous;
        return await sendRaw(messages, maxTokens, options, prepared);
    } finally {
        prepared();
    }
}

export async function generateReply(messages, { profileId, maxTokens, charName, userName, conversation, signal }) {
    let text;
    try {
        text = profileId
            ? await requestProfile(getCtx(), profileId, messages, maxTokens, signal)
            : await requestRaw(messages, maxTokens, { charName, userName, conversation, signal });
    } catch (error) {
        if (error instanceof ReplyError) throw error;
        if (error?.message === 'No message generated') throw new ReplyError(EMPTY_REPLY);
        throw new ReplyError('ошибка подключения к модели');
    }
    if (text === CANCELLED) return null;
    if (typeof text !== 'string' || !text.trim() || text.trim() === 'No message generated') {
        throw new ReplyError(EMPTY_REPLY);
    }
    return text;
}
