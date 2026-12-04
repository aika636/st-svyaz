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

export function getReplyProfile(ctx, profileId, service = profileService(ctx)) {
    if (!service?.getProfile || !service.sendRequest) throw new ReplyError('менеджер подключений недоступен');
    let profile;
    try {
        profile = service.getProfile(profileId);
    } catch {
        throw new ReplyError('профиль не найден');
    }
    if (!profile) throw new ReplyError('профиль не найден');
    if (!isChatProfile(ctx, profile)) throw new ReplyError('профиль должен использовать Chat Completion');
    return profile;
}

async function requestProfile(profileId, buildRequest, maxTokens, { signal, beforeRequest, onRequestStart }) {
    if (beforeRequest && !await beforeRequest()) return CANCELLED;
    const ctx = getCtx();
    if (signal?.aborted || !getSettings(ctx).enabled) return CANCELLED;
    const service = profileService(ctx);
    const profile = getReplyProfile(ctx, profileId, service);
    let { messages, photoPrompt } = buildRequest();
    if (photoPrompt?.allowsImages(ctx, profile)) messages = photoPrompt.messages;
    if (onRequestStart?.() === false) return CANCELLED;
    const effectiveMaxTokens = Math.max(Number(maxTokens) || 0, 1800);
    const response = await service.sendRequest(profileId, messages, effectiveMaxTokens, {
        includePreset: false, ...(signal && { signal }),
    });
    return response?.content;
}

function prepareRawPrompt(ctx, prompt, { api, prepared, charName, userName, photoPrompt, minTokens = 0, lowReasoning = false }) {
    const isChat = api === 'openai';
    const events = getEventTypes(ctx);
    const promptReady = isChat ? events.CHAT_COMPLETION_PROMPT_READY : events.GENERATE_AFTER_COMBINE_PROMPTS;
    const settingsReady = isChat ? events.CHAT_COMPLETION_SETTINGS_READY : events.TEXT_COMPLETION_SETTINGS_READY;
    const source = ctx.eventSource;
    if (!promptReady || !source?.makeFirst || !source.removeListener) {
        if (prompt.some(message => Array.isArray(message.content) || RAW_MACROS.test(message.content))) {
            throw new ReplyError('обработка промпта недоступна');
        }
        return () => {};
    }

    // В ST 1.19 макросы раскрываются до события готовности промпта.
    const prefix = `svz-${newMessageId()}-`;
    const originals = new Map();
    const textContents = photoPrompt && prompt.map(message => message.content);
    for (const [index, message] of prompt.entries()) {
        if (isChat && !Array.isArray(message.content) && !RAW_MACROS.test(message.content)) continue;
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
            for (const message of prompt) {
                if (originals.has(message.content)) message.content = originals.get(message.content);
            }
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
            if (minTokens > 0 && typeof data.max_tokens === 'number' && data.max_tokens < minTokens) {
                data.max_tokens = minTokens;
            }
            if (lowReasoning && data.reasoning_effort && data.reasoning_effort !== 'none' && data.reasoning_effort !== 'minimal') {
                data.reasoning_effort = 'low';
            }
            // К этому событию ST уже выбрала модель и собрала адрес назначения.
            if (photoPrompt?.allowsImages(getCtx(), undefined, data)) {
                for (const [index, message] of prompt.entries()) {
                    const inline = photoPrompt.messages[index];
                    if (Array.isArray(inline?.content) && message.role === 'user'
                        && message.content === textContents[index] && data.messages.includes(message)) {
                        message.content = inline.content;
                    }
                }
            }
        }
        source.removeListener(settingsReady, onSettings);
        // ST восстанавливает общий лимит токенов в конце подготовки запроса.
        preparedTimer = setTimeout(prepared, 0);
    }
    source.makeFirst(promptReady, restorePrompt);
    if (settingsReady) {
        if (photoPrompt && source.makeLast) source.makeLast(settingsReady, onSettings);
        else source.on(settingsReady, onSettings);
    }
    return () => {
        source.removeListener(promptReady, restorePrompt);
        if (settingsReady) source.removeListener(settingsReady, onSettings);
        clearTimeout(preparedTimer);
    };
}

async function sendRaw(buildRequest, maxTokens, { charName, userName, conversation, signal, quiet,
    beforeRequest, onRequestStart, lowReasoning = true }, prepared) {
    if (beforeRequest && !await beforeRequest()) return CANCELLED;
    const ctx = getCtx();
    const settings = getSettings(ctx);
    if (signal?.aborted || !settings.enabled || (quiet && !settings.memoryEnabled)) return CANCELLED;
    if (conversation && isOpenInTavern(conversation, ctx)) throw new ReplyError('файл открыт в обычном чате SillyTavern');
    if (!ctx.generateRawData || !ctx.extractMessageFromData) throw new ReplyError('генерация недоступна');
    const api = ctx.mainApi;
    const isChat = api === 'openai';
    const effectiveMaxTokens = Math.max(Number(maxTokens) || 0, 1800);
    const { messages, photoPrompt } = buildRequest();
    const prompt = messages.map(message => {
        const copy = { ...message };
        if (Array.isArray(copy.content)) {
            copy.content = isChat ? structuredClone(copy.content)
                : copy.content.filter(block => block.type === 'text').map(block => block.text).join('');
        }
        if (!isChat && copy.role === 'user') copy.name = userName;
        if (!isChat && copy.role === 'assistant') copy.name = charName;
        return copy;
    });
    const unbind = prepareRawPrompt(ctx, prompt, {
        api, prepared, charName, userName, photoPrompt, minTokens: effectiveMaxTokens, lowReasoning,
    });
    try {
        if (onRequestStart?.() === false) return CANCELLED;
        const data = await ctx.generateRawData({ prompt, api, responseLength: effectiveMaxTokens, instructOverride: true });
        return data == null ? '' : ctx.extractMessageFromData(data, api);
    } finally {
        unbind();
    }
}

async function requestRaw(buildRequest, maxTokens, options) {
    const previous = rawPreparation;
    let prepared;
    rawPreparation = new Promise(resolve => { prepared = resolve; });
    try {
        await previous;
        return await sendRaw(buildRequest, maxTokens, options, prepared);
    } finally {
        prepared();
    }
}

async function requestQuietChat(messages, maxTokens, { charName, userName, conversation }) {
    const api = await import('/scripts/openai.js');
    const ctx = getCtx();
    const current = getSettings(ctx);
    if (!current.enabled || !current.memoryEnabled) return CANCELLED;
    if (conversation && isOpenInTavern(conversation, ctx)) return CANCELLED;
    const settings = { ...api.oai_settings, openai_max_tokens: maxTokens, request_images: false, enable_web_search: false };
    const model = api.getChatCompletionModel(settings);
    const { generate_data: payload } = await api.createGenerationParameters(settings, model, 'quiet', messages);
    const response = await ctx.ChatCompletionService.sendRequest({
        ...payload, char_name: charName, user_name: userName, group_names: [],
    });
    return response?.content;
}

export async function generateReply(prompt, { profileId, maxTokens, charName, userName, conversation,
    signal, quiet = false, photoPrompt, beforeRequest, onRequestStart, lowReasoning = true }) {
    let text;
    try {
        const ctx = getCtx();
        const options = { charName, userName, conversation, signal, quiet, beforeRequest, onRequestStart, lowReasoning };
        const buildRequest = typeof prompt === 'function' ? prompt : () => ({ messages: prompt, photoPrompt });
        if (quiet && !getSettings(ctx).memoryEnabled) return null;
        if (conversation && isOpenInTavern(conversation, ctx)) throw new ReplyError('файл открыт в обычном чате SillyTavern');
        if (profileId) text = await requestProfile(profileId, buildRequest, maxTokens, options);
        else if (quiet && ctx.mainApi === 'openai') text = await requestQuietChat(buildRequest().messages, maxTokens, options);
        else text = await requestRaw(buildRequest, maxTokens, options);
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
