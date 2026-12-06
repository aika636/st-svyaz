import { normalizeTtsBaseUrl, voiceProfile } from './voice.js';

export const LIMITS = Object.freeze({
    historyLength: { min: 4, max: 200 },
    summaryEvery: { min: 5, max: 200 },
    mainChatBridgeDepth: { min: 0, max: 20 },
    mainChatBridgeMessages: { min: 0, max: 40 },
    maxTokens: { min: 32, max: 4096 },
    photosPerDay: { min: 0, max: 50 },
    voicePerDay: { min: 0, max: 200 },
    sttModel: 200,
    sttLanguage: 64,
    replyWait: { min: 0, max: 15000 },
    gapMin: { min: 15, max: 1440 },
    gapMax: { min: 15, max: 2880 },
    silenceHours: { min: 1, max: 72 },
    moodStrength: { min: 0, max: 3 },
    moodDecayHours: { min: 1, max: 72 },
    proactivePerDay: { min: 0, max: 30 },
    maxUnanswered: { min: 1, max: 5 },
    extraPrompt: 4000,
});

export const UI_THEMES = Object.freeze([
    'telegram', 'vk', 'cyberpunk', 'f2f', 'duskwood', 'silenthill', 'novella', 'bunker', 'tlou', 'metro', 'medieval', 'mystic', 'tavern',
]);
export const UI_COLOR_MODES = Object.freeze(['dark', 'light']);

export const DEFAULTS = Object.freeze({
    enabled: true,
    enterSends: true,
    profileId: '',
    historyLength: 40,
    memoryEnabled: true,
    summaryEvery: 20,
    mainChatBridge: false,
    mainChatBridgeDepth: 4,
    mainChatBridgeMessages: 12,
    imageMode: 'inline',
    characterPhotos: true,
    photosPerDay: 5,
    voiceEnabled: false,
    ttsBaseUrl: '',
    ttsKey: '',
    ttsKeyBaseUrl: '',
    ttsRevision: '',
    ttsModel: '',
    sttModel: '',
    sttLanguage: '',
    voicePerDay: 20,
    defaultVoice: null,
    voices: Object.freeze({}),
    maxTokens: 1000,
    replyWait: 2500,
    extraPrompt: '',
    proactiveEnabled: false,
    proactiveChars: Object.freeze([]),
    activeFrom: '09:00',
    activeTo: '23:00',
    gapMin: 90,
    gapMax: 300,
    silenceHours: 8,
    moodStrength: 1,
    moodDecayHours: 6,
    proactivePerDay: 3,
    maxUnanswered: 2,
    catchUp: true,
    notifications: false,
    uiTheme: 'telegram',
    uiColorMode: 'dark',
    uiAnimations: true,
    uiSplash: true,
    uiFab: true,
    uiSounds: true,
});

const bool = (v, d) => (typeof v === 'boolean' ? v : d);

function numberSetting(value, key) {
    if (!Number.isFinite(value)) return DEFAULTS[key];
    const { min, max } = LIMITS[key];
    return Math.min(max, Math.max(min, Math.round(value)));
}

export const validTtsRevision = value => typeof value === 'string' && /^\d{13}:[a-f\d]{32}$/i.test(value);

export function validAvatar(value) {
    return typeof value === 'string' && value.trim() === value && value !== '' && value !== '.' && value !== '..'
        && !/[/\\\u0000-\u001f\u007f\p{Surrogate}]/u.test(value);
}

function voiceProfiles(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw).flatMap(([avatar, value]) => {
        const profile = voiceProfile(value);
        return validAvatar(avatar) && profile ? [[avatar, profile]] : [];
    }));
}

function timeSetting(value, key) {
    return typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : DEFAULTS[key];
}

function boundedTextSetting(value, key) {
    return typeof value === 'string' ? value.trim().slice(0, LIMITS[key]).trimEnd() : DEFAULTS[key];
}

// Возвращает новый объект: известные ключи проверены, битые заменены дефолтами, лишние отброшены.
export function mergeSettings(raw) {
    const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const storedBase = typeof r.ttsBaseUrl === 'string' ? normalizeTtsBaseUrl(r.ttsBaseUrl.trim()) : undefined;
    // У старой записи ключ можно связать только с явно сохранённым валидным адресом.
    const keyBase = Object.hasOwn(r, 'ttsKeyBaseUrl') ? normalizeTtsBaseUrl(r.ttsKeyBaseUrl) : storedBase;
    const ttsKey = keyBase && (keyBase === storedBase || r.ttsBaseUrl === '')
        && typeof r.ttsKey === 'string' && !/[\r\n]/.test(r.ttsKey)
        ? r.ttsKey.trim() : '';
    const gapMin = numberSetting(r.gapMin, 'gapMin');
    return {
        enabled: bool(r.enabled, DEFAULTS.enabled),
        enterSends: bool(r.enterSends, DEFAULTS.enterSends),
        profileId: typeof r.profileId === 'string' ? r.profileId.trim() : DEFAULTS.profileId,
        historyLength: numberSetting(r.historyLength, 'historyLength'),
        memoryEnabled: bool(r.memoryEnabled, DEFAULTS.memoryEnabled),
        summaryEvery: numberSetting(r.summaryEvery, 'summaryEvery'),
        mainChatBridge: bool(r.mainChatBridge, DEFAULTS.mainChatBridge),
        mainChatBridgeDepth: numberSetting(r.mainChatBridgeDepth, 'mainChatBridgeDepth'),
        mainChatBridgeMessages: numberSetting(r.mainChatBridgeMessages, 'mainChatBridgeMessages'),
        imageMode: ['off', 'inline', 'caption'].includes(r.imageMode) ? r.imageMode : DEFAULTS.imageMode,
        characterPhotos: bool(r.characterPhotos, DEFAULTS.characterPhotos),
        photosPerDay: numberSetting(r.photosPerDay, 'photosPerDay'),
        voiceEnabled: bool(r.voiceEnabled, DEFAULTS.voiceEnabled),
        ttsBaseUrl: storedBase ?? DEFAULTS.ttsBaseUrl,
        ttsKey,
        ttsKeyBaseUrl: ttsKey ? keyBase : '',
        ttsRevision: validTtsRevision(r.ttsRevision) ? r.ttsRevision : DEFAULTS.ttsRevision,
        ttsModel: (typeof r.ttsModel === 'string' && r.ttsModel.trim()) || DEFAULTS.ttsModel,
        sttModel: boundedTextSetting(r.sttModel, 'sttModel'),
        sttLanguage: boundedTextSetting(r.sttLanguage, 'sttLanguage'),
        voicePerDay: numberSetting(r.voicePerDay, 'voicePerDay'),
        defaultVoice: voiceProfile(r.defaultVoice) ?? DEFAULTS.defaultVoice,
        voices: voiceProfiles(r.voices),
        maxTokens: numberSetting(r.maxTokens, 'maxTokens'),
        replyWait: numberSetting(r.replyWait, 'replyWait'),
        extraPrompt: typeof r.extraPrompt === 'string' ? r.extraPrompt.slice(0, LIMITS.extraPrompt) : DEFAULTS.extraPrompt,
        proactiveEnabled: bool(r.proactiveEnabled, DEFAULTS.proactiveEnabled),
        proactiveChars: [...new Set((Array.isArray(r.proactiveChars) ? r.proactiveChars : []).filter(validAvatar))],
        activeFrom: timeSetting(r.activeFrom, 'activeFrom'),
        activeTo: timeSetting(r.activeTo, 'activeTo'),
        gapMin,
        gapMax: Math.max(gapMin, numberSetting(r.gapMax, 'gapMax')),
        silenceHours: numberSetting(r.silenceHours, 'silenceHours'),
        moodStrength: numberSetting(r.moodStrength, 'moodStrength'),
        moodDecayHours: numberSetting(r.moodDecayHours, 'moodDecayHours'),
        proactivePerDay: numberSetting(r.proactivePerDay, 'proactivePerDay'),
        maxUnanswered: numberSetting(r.maxUnanswered, 'maxUnanswered'),
        catchUp: bool(r.catchUp, DEFAULTS.catchUp),
        notifications: bool(r.notifications, DEFAULTS.notifications),
        uiTheme: UI_THEMES.includes(r.uiTheme) ? r.uiTheme : DEFAULTS.uiTheme,
        uiColorMode: UI_COLOR_MODES.includes(r.uiColorMode) ? r.uiColorMode : DEFAULTS.uiColorMode,
        uiAnimations: bool(r.uiAnimations, DEFAULTS.uiAnimations),
        uiSplash: bool(r.uiSplash, DEFAULTS.uiSplash),
        uiFab: bool(r.uiFab, DEFAULTS.uiFab),
        uiSounds: bool(r.uiSounds, DEFAULTS.uiSounds),
    };
}
