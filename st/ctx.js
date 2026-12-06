import { mergeSettings, validTtsRevision } from '../core/settings.js';
import { normalizeTtsBaseUrl } from '../core/voice.js';
import { isSvyazFileName } from '../core/chatfile.js';
import { accountKey, checkProactiveAccount } from './account.js';

export const MODULE = 'Svyaz';
const MOOD_SETTINGS = ['moodStrength', 'moodDecayHours'];
const BRIDGE_SETTINGS = ['mainChatBridge', 'mainChatBridgeDepth', 'mainChatBridgeMessages'];
const SHARED_SETTINGS = ['enabled', 'proactiveEnabled', 'proactiveChars', 'activeFrom', 'activeTo', 'gapMin',
    'gapMax', 'silenceHours', 'proactivePerDay', 'maxUnanswered', 'catchUp', 'notifications', 'profileId', 'imageMode',
    'historyLength', 'maxTokens', 'memoryEnabled', 'summaryEvery', 'characterPhotos', 'photosPerDay', ...MOOD_SETTINGS, ...BRIDGE_SETTINGS];
const NON_REQUEST_SETTINGS = ['notifications', ...MOOD_SETTINGS, ...BRIDGE_SETTINGS];
const REQUEST_SETTINGS = [...SHARED_SETTINGS.filter(key => !NON_REQUEST_SETTINGS.includes(key)), 'extraPrompt'];
const PENDING_SETTINGS = [...SHARED_SETTINGS, 'extraPrompt'];
const VOICE_SETTINGS = ['voiceEnabled', 'ttsBaseUrl', 'ttsKey', 'ttsKeyBaseUrl', 'ttsModel', 'sttModel', 'sttLanguage',
    'voicePerDay', 'defaultVoice', 'voices'];
const VOICE_REVISION_KEY = 'svyaz-voice-settings-revision';
const VOICE_SYNC_INTERVAL_MS = 250;
const PENDING_SETTINGS_PREFIX = 'svyaz-pending-settings:';
const SETTINGS_SAVE_GRACE_MS = 30_000;
const settingsListeners = new Set();
const pendingLocally = {};
let settingsChannel;
let signalledVoiceRevision = '';
let voiceSyncTimer;
let voiceSyncUntil = 0;
export const getCtx = () => SillyTavern.getContext();
export const getEventTypes = ctx => ctx?.event_types ?? ctx?.eventTypes ?? {};

export function activeSvyazChat(ctx) {
    if (ctx.groupId) return null;
    const file = ctx.getCurrentChatId?.();
    return isSvyazFileName(file) ? file : null;
}

export function isOpenInTavern({ file, avatar }, ctx = getCtx()) {
    return activeSvyazChat(ctx) === file && ctx.characters?.[ctx.characterId]?.avatar === avatar;
}

export const log = (...a) => console.log('[Svyaz]', ...a);
export const warn = (...a) => console.warn('[Svyaz]', ...a);
export const fail = (...a) => console.error('[Svyaz]', ...a);

export function toast(kind, msg) {
    try {
        const message = globalThis.document?.createTextNode('');
        if (message) message.textContent = msg;
        // Toastr принимает текстовый узел через jQuery.append().
        toastr[kind](message ?? msg, 'Связь', { escapeHtml: !message });
    } catch { warn(kind, msg); }
}

// Настройки: мерж и починка при каждом чтении; в хранилище пишем только если что-то изменилось.
export function getSettings(ctx = getCtx()) {
    const store = ctx.extensionSettings;
    const merged = mergeSettings({ ...store?.[MODULE], ...pendingSettingsPatch() });
    if (!store) return merged;
    if (JSON.stringify(store[MODULE]) !== JSON.stringify(merged)) store[MODULE] = merged;
    return store[MODULE];
}

export function patchSettings(patch) {
    const current = getSettings();
    const voiceEdit = VOICE_SETTINGS.some(key => Object.hasOwn(patch, key));
    const voicePatch = voiceEdit ? prepareVoicePatch(current, patch) : {};
    const settings = mergeSettings({ ...current, ...patch, ...voicePatch });
    if (voiceEdit) signalVoiceRevision(settings.ttsRevision);
    const shared = SHARED_SETTINGS.filter(key => Object.hasOwn(patch, key));
    const expires = activityTime() + SETTINGS_SAVE_GRACE_MS;
    if (Object.hasOwn(patch, 'extraPrompt')) pendingLocally.extraPrompt = { expires, value: settings.extraPrompt };
    if (shared.length) {
        if (shared.includes('gapMin') && !shared.includes('gapMax')) shared.push('gapMax');
        const edits = Object.fromEntries(shared.map(key => [key, { expires, value: settings[key] }]));
        for (const [key, edit] of Object.entries(edits)) {
            pendingLocally[key] = edit;
            try { localStorage.setItem(accountKey(PENDING_SETTINGS_PREFIX + key), JSON.stringify(edit)); } catch { /* BroadcastChannel. */ }
        }
        settingsChannel?.postMessage(edits);
    }
    applySettings(settings);
    getCtx().saveSettingsDebounced();
    return settings;
}

function latestVoiceRevision() {
    try {
        const revision = localStorage.getItem(accountKey(VOICE_REVISION_KEY));
        if (validTtsRevision(revision) && revision > signalledVoiceRevision) return revision;
        return signalledVoiceRevision;
    } catch {
        return signalledVoiceRevision;
    }
}

export function voiceSettingsCurrent(settings) {
    return settings.ttsRevision >= latestVoiceRevision();
}

function signalVoiceRevision(revision) {
    try {
        localStorage.setItem(accountKey(VOICE_REVISION_KEY), revision);
    } catch {
        signalledVoiceRevision = revision;
    }
    settingsChannel?.postMessage({ voiceRevision: revision });
}

function prepareVoicePatch(current, patch) {
    if (!voiceSettingsCurrent(current)) throw new Error('В другой вкладке сохраняются настройки голосовых.');
    const input = Object.hasOwn(patch, 'ttsBaseUrl') ? patch.ttsBaseUrl : current.ttsBaseUrl;
    const base = input === '' ? '' : normalizeTtsBaseUrl(input);
    if (base === undefined) throw new Error('Некорректный адрес API для голосовых.');
    let key = current.ttsKey;
    let keyBase = current.ttsKeyBaseUrl;
    if (Object.hasOwn(patch, 'ttsKey')) {
        key = patch.ttsKey;
        keyBase = base;
    } else if (base && base !== keyBase) {
        key = '';
    }
    const previousTime = Number(current.ttsRevision.split(':')[0]);
    const timestamp = Math.max(Date.now(), previousTime + 1);
    const randomBytes = crypto.getRandomValues(new Uint8Array(16));
    const revisionId = Array.from(randomBytes, byte => byte.toString(16).padStart(2, '0')).join('');
    return { ttsBaseUrl: base, ttsKey: key, ttsKeyBaseUrl: key ? keyBase : '', ttsRevision: `${timestamp}:${revisionId}` };
}

function activityTime() {
    return performance.timeOrigin + performance.now();
}

function needsSettingsSave(key, edit, saved, now) {
    if (!edit || (saved && JSON.stringify(saved[key]) === JSON.stringify(edit.value))) return false;
    if (edit.expires > now) return true;
    if (!REQUEST_SETTINGS.includes(key)) return false;
    // Устаревший снимок настроек не должен вернуть прежнего получателя или режим вложений.
    if (saved) throw new Error('не удалось подтвердить сохранение настроек «Связи»');
    return true;
}

function pendingSetting(key, saved, now) {
    if (key === 'extraPrompt') return pendingMemorySetting(key, saved, now);
    const storageKey = accountKey(PENDING_SETTINGS_PREFIX + key);
    let stored;
    try {
        stored = localStorage.getItem(storageKey);
    } catch {
        return pendingMemorySetting(key, saved, now);
    }
    if (!stored) return;
    let edit;
    try { edit = JSON.parse(stored); } catch { return; }
    if (needsSettingsSave(key, edit, saved, now)) return edit;
    try {
        if (localStorage.getItem(storageKey) === stored) localStorage.removeItem(storageKey);
    } catch { /* Хранилище уже недоступно. */ }
}

function pendingMemorySetting(key, saved, now) {
    const edit = pendingLocally[key];
    if (needsSettingsSave(key, edit, saved, now)) return edit;
    delete pendingLocally[key];
}

function pendingSettingsPatch(saved) {
    const patch = {};
    const now = activityTime();
    for (const key of PENDING_SETTINGS) {
        const edit = pendingSetting(key, saved, now);
        if (edit) patch[key] = edit.value;
    }
    return patch;
}

export const proactiveSettingsKey = settings => JSON.stringify(REQUEST_SETTINGS.map(key => settings[key]));

async function readSavedSettings(signal) {
    const ctx = getCtx();
    await checkProactiveAccount(ctx);
    if (signal?.aborted) throw signal.reason;
    const response = await fetch('/api/settings/get', {
        method: 'POST', headers: ctx.getRequestHeaders(), body: '{}', cache: 'no-store',
        signal: signal ?? AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw new Error('не удалось перечитать настройки «Связи»');
    const { settings } = await response.json();
    return mergeSettings(JSON.parse(settings).extension_settings?.[MODULE]);
}

function savedVoicePatch(saved) {
    if (!voiceSettingsCurrent(saved)) return;
    if (saved.ttsRevision > latestVoiceRevision()) signalVoiceRevision(saved.ttsRevision);
    return Object.fromEntries([...VOICE_SETTINGS, 'ttsRevision'].map(key => [key, saved[key]]));
}

export async function refreshVoiceSettings(signal) {
    const saved = await readSavedSettings(signal);
    if (signal?.aborted) throw signal.reason;
    const patch = savedVoicePatch(saved);
    if (!patch) throw new Error('не удалось подтвердить сохранение настроек голосовых');
    applyChangedSettings(patch);
    return saved;
}

export async function refreshProactiveSettings() {
    const saved = await readSavedSettings();
    const patch = {
        ...Object.fromEntries([...REQUEST_SETTINGS, ...MOOD_SETTINGS, ...BRIDGE_SETTINGS].map(key => [key, saved[key]])),
        ...savedVoicePatch(saved),
        ...pendingSettingsPatch(saved),
    };
    return applyChangedSettings(patch);
}

function applyChangedSettings(patch) {
    const current = getSettings();
    if (Object.entries(patch).every(([key, value]) => JSON.stringify(current[key]) === JSON.stringify(value))) return current;
    return applySettings(patch);
}

function applySettings(patch) {
    const settings = mergeSettings({ ...getSettings(), ...patch });
    getCtx().extensionSettings[MODULE] = settings;
    for (const listener of settingsListeners) listener(settings);
    return settings;
}

export function onSettingsChanged(listener) {
    settingsListeners.add(listener);
}

function syncVoiceSettings() {
    clearTimeout(voiceSyncTimer);
    void refreshVoiceSettings().catch(() => {
        if (activityTime() >= voiceSyncUntil) return;
        clearTimeout(voiceSyncTimer);
        voiceSyncTimer = setTimeout(syncVoiceSettings, VOICE_SYNC_INTERVAL_MS);
    });
}

function voiceSettingsSignalled(revision) {
    const current = latestVoiceRevision();
    if (!validTtsRevision(revision) || revision < current) return;
    if (revision > current) signalledVoiceRevision = revision;
    voiceSyncUntil = activityTime() + SETTINGS_SAVE_GRACE_MS;
    syncVoiceSettings();
}

export function syncSettingsBetweenTabs() {
    const ctx = getCtx();
    const updated = getEventTypes(ctx).SETTINGS_UPDATED;
    if (updated) ctx.eventSource?.on(updated, () => {
        if (Object.keys(pendingSettingsPatch()).length) void refreshProactiveSettings().catch(() => {});
        else syncVoiceSettings();
    });
    globalThis.window?.addEventListener('focus', syncVoiceSettings);
    globalThis.window?.addEventListener('storage', event => {
        if (event.key === accountKey(VOICE_REVISION_KEY)) voiceSettingsSignalled(event.newValue);
    });
    if (!voiceSettingsCurrent(getSettings(ctx))) voiceSettingsSignalled(latestVoiceRevision());
    if (!globalThis.BroadcastChannel) return;
    settingsChannel = new BroadcastChannel(accountKey('svyaz-settings'));
    settingsChannel.onmessage = ({ data }) => {
        if (!data || typeof data !== 'object') return;
        voiceSettingsSignalled(data.voiceRevision);
        const shared = SHARED_SETTINGS.filter(key => data[key]?.expires > activityTime());
        if (!shared.length) return;
        for (const key of shared) {
            if (!(pendingLocally[key]?.expires > data[key].expires)) pendingLocally[key] = data[key];
        }
        applySettings(pendingSettingsPatch());
    };
}
