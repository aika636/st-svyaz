import { buildMainChatPrompt } from '../core/main-chat-bridge.js';
import { validAvatar } from '../core/settings.js';
import { storyPromptFields } from '../core/story.js';
import { onConversationWritten, readConversationSnapshot } from './chatstore.js';
import { activeSvyazChat, getCtx, getEventTypes, getSettings, onSettingsChanged, warn } from './ctx.js';
import { onStoryChanged } from './story-engine.js';
import { storyStorageKey } from './story-storage.js';

const PROMPT_KEY = 'Svyaz_phone';
const IN_CHAT = 1;
const SYSTEM = 0;
const CHAT_READ_TIMEOUT_MS = 5000;
const GENERATION_READ_TIMEOUT_MS = 750;
const storyFieldsByKey = new Map();
let active;
let enabledInTavern = true;

function setPrompt(ctx, text, depth) {
    ctx.setExtensionPrompt?.(PROMPT_KEY, text, ctx.extension_prompt_types?.IN_CHAT ?? IN_CHAT,
        depth, false, ctx.extension_prompt_roles?.SYSTEM ?? SYSTEM);
}

function syncActive(ctx, settings, { cancelPrevious = true } = {}) {
    const character = ctx.characters?.[ctx.characterId];
    const chat = ctx.getCurrentChatId?.();
    const allowed = enabledInTavern && settings.enabled && settings.mainChatBridge && !ctx.groupId
        && Boolean(chat) && !activeSvyazChat(ctx) && validAvatar(character?.avatar);
    if (allowed && active?.avatar === character.avatar && active.chat === chat) return active;
    const previous = active;
    if (cancelPrevious) previous?.read?.controller.abort();
    active = allowed ? { avatar: character.avatar, chat, snapshot: null } : null;
    if (previous || ctx.extensionPrompts?.[PROMPT_KEY]?.value) setPrompt(ctx, '', settings.mainChatBridgeDepth);
    return active;
}

function publish(ctx, settings, target) {
    const text = target.snapshot ? buildMainChatPrompt({
        ...target.snapshot,
        story: storyFieldsByKey.get(storyStorageKey(target.avatar)),
        origin: globalThis.location?.origin,
        messageLimit: settings.mainChatBridgeMessages,
    }) : '';
    setPrompt(ctx, text, settings.mainChatBridgeDepth);
}

function cacheStoredStory(key) {
    try {
        const raw = localStorage.getItem(key);
        storyFieldsByKey.set(key, storyPromptFields(raw ? JSON.parse(raw) : null));
    } catch {
        storyFieldsByKey.set(key, storyPromptFields(null));
        warn('не удалось прочитать данные сюжета для основного чата');
    }
}

function ensureStoryCached(avatar) {
    const key = storyStorageKey(avatar);
    if (!storyFieldsByKey.has(key)) cacheStoredStory(key);
}

async function readTarget(target, character, read, timeoutMs) {
    const { controller } = read;
    const { signal } = controller;
    let timer;
    try {
        const cancelled = new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
        timer = setTimeout(() => controller.abort(new DOMException('Истекло время чтения', 'TimeoutError')), timeoutMs);
        const previous = target.snapshot;
        const snapshot = await Promise.race([
            readConversationSnapshot(character, signal),
            cancelled,
        ]);
        if (active !== target || signal.aborted) return;
        const current = getCtx();
        const currentSettings = getSettings(current);
        if (syncActive(current, currentSettings) !== target) return;
        // Чтение могло начаться до локальной записи. Более ранний по имени файл имеет приоритет.
        if (previous !== target.snapshot && (!snapshot || snapshot.file >= target.snapshot.file)) return;
        if (snapshot) ensureStoryCached(target.avatar);
        target.snapshot = snapshot;
        publish(current, currentSettings, target);
    } catch (error) {
        if (error?.name !== 'AbortError') warn('не удалось обновить переписку в основном чате', error);
    } finally {
        clearTimeout(timer);
        target.read = undefined;
    }
}

async function waitForRead(promise) {
    let timer;
    try {
        const deadline = new Promise(resolve => { timer = setTimeout(resolve, GENERATION_READ_TIMEOUT_MS); });
        await Promise.race([promise, deadline]);
    } finally {
        clearTimeout(timer);
    }
}

function refresh({ duringGeneration = false, cachedOnly = false } = {}) {
    try {
        const ctx = getCtx();
        const settings = getSettings(ctx);
        const target = syncActive(ctx, settings, { cancelPrevious: !cachedOnly });
        if (!target) return;
        // clearChat() в ST может сбросить инжекты, даже если ID чата остался прежним.
        publish(ctx, settings, target);
        if (cachedOnly) return;
        if (target.read) return duringGeneration ? waitForRead(target.read.promise) : target.read.promise;
        const read = { controller: new AbortController() };
        target.read = read;
        const timeout = duringGeneration ? GENERATION_READ_TIMEOUT_MS : CHAT_READ_TIMEOUT_MS;
        read.promise = readTarget(target, ctx.characters[ctx.characterId], read, timeout);
        return read.promise;
    } catch (error) {
        warn('не удалось обновить переписку в основном чате', error);
    }
}

function updateFromWrite(snapshot) {
    const ctx = getCtx();
    const settings = getSettings(ctx);
    const target = syncActive(ctx, settings);
    if (target?.avatar !== snapshot.avatar || (target.snapshot && target.snapshot.file < snapshot.file)) return;
    ensureStoryCached(target.avatar);
    target.snapshot = snapshot;
    publish(ctx, settings, target);
}

function publishStoryChange(key) {
    try {
        if (!active || (key !== null && key !== storyStorageKey(active.avatar))) return;
        const ctx = getCtx();
        const settings = getSettings(ctx);
        const target = syncActive(ctx, settings);
        if (target && (key === null || key === storyStorageKey(target.avatar))) publish(ctx, settings, target);
    } catch (error) {
        warn('не удалось обновить сюжет в основном чате', error);
    }
}

function updateFromStory(story) {
    const key = storyStorageKey(story.avatar);
    storyFieldsByKey.set(key, storyPromptFields(story));
    publishStoryChange(key);
}

function updateFromStorage({ key, storageArea }) {
    try {
        if (storageArea !== globalThis.localStorage) return;
        if (key === null) storyFieldsByKey.clear();
        else if (storyFieldsByKey.has(key) || (active && key === storyStorageKey(active.avatar))) cacheStoredStory(key);
        else return;
        publishStoryChange(key);
    } catch (error) {
        warn('не удалось обновить сохранённые данные сюжета для основного чата', error);
    }
}

function updateSettings(settings) {
    try {
        const ctx = getCtx();
        settings ??= getSettings(ctx);
        const previous = active;
        const target = syncActive(ctx, settings);
        if (!target) return;
        if (target === previous) publish(ctx, settings, target);
        else void refresh();
    } catch (error) {
        warn('не удалось применить настройки основного чата', error);
    }
}

export function disableMainChatBridge() {
    enabledInTavern = false;
    updateSettings();
}

export function enableMainChatBridge() {
    enabledInTavern = true;
    void refresh();
}

export function startMainChatBridge(ctx) {
    try {
        if (typeof ctx.setExtensionPrompt !== 'function') return;
        const events = getEventTypes(ctx);
        const beforeGeneration = events.GENERATION_AFTER_COMMANDS ?? events.GENERATION_STARTED;
        if (events.CHAT_CHANGED) ctx.eventSource?.on(events.CHAT_CHANGED, () => { void refresh(); });
        if (beforeGeneration) ctx.eventSource?.on(beforeGeneration, (type, _options, dryRun) =>
            refresh({ duringGeneration: true, cachedOnly: dryRun || type === 'quiet' }));
        onConversationWritten(updateFromWrite);
        onStoryChanged(updateFromStory);
        globalThis.window?.addEventListener('storage', updateFromStorage);
        onSettingsChanged(updateSettings);
        void refresh();
    } catch (error) {
        warn('не удалось подключить переписку к основному чату', error);
    }
}
