import { mergeSettings } from '../core/settings.js';
import { isSvyazFileName } from '../core/chatfile.js';

export const MODULE = 'Svyaz';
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
    try { toastr[kind](msg, 'Связь'); } catch { warn(kind, msg); }
}

// Настройки: мерж и починка при каждом чтении; в хранилище пишем только если что-то изменилось.
export function getSettings(ctx = getCtx()) {
    const store = ctx.extensionSettings;
    const merged = mergeSettings(store?.[MODULE]);
    if (!store) return merged;
    if (JSON.stringify(store[MODULE]) !== JSON.stringify(merged)) store[MODULE] = merged;
    return store[MODULE];
}

export function patchSettings(patch) {
    const s = getSettings();
    Object.assign(s, patch);
    getCtx().extensionSettings[MODULE] = mergeSettings(s);
    getCtx().saveSettingsDebounced();
    return getCtx().extensionSettings[MODULE];
}
