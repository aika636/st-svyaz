export const LIMITS = Object.freeze({
    historyLength: { min: 4, max: 200 },
    summaryEvery: { min: 5, max: 200 },
    maxTokens: { min: 32, max: 2000 },
    photosPerDay: { min: 0, max: 50 },
    replyWait: { min: 0, max: 15000 },
    extraPrompt: 4000,
});

export const DEFAULTS = Object.freeze({
    enabled: true,
    enterSends: true,
    profileId: '',
    historyLength: 40,
    memoryEnabled: true,
    summaryEvery: 20,
    imageMode: 'inline',
    characterPhotos: true,
    photosPerDay: 5,
    maxTokens: 300,
    replyWait: 2500,
    extraPrompt: '',
});

const bool = (v, d) => (typeof v === 'boolean' ? v : d);

function numberSetting(value, key) {
    if (!Number.isFinite(value)) return DEFAULTS[key];
    const { min, max } = LIMITS[key];
    return Math.min(max, Math.max(min, Math.round(value)));
}

// Возвращает новый объект: известные ключи проверены, битые заменены дефолтами, лишние отброшены.
export function mergeSettings(raw) {
    const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    return {
        enabled: bool(r.enabled, DEFAULTS.enabled),
        enterSends: bool(r.enterSends, DEFAULTS.enterSends),
        profileId: typeof r.profileId === 'string' ? r.profileId.trim() : DEFAULTS.profileId,
        historyLength: numberSetting(r.historyLength, 'historyLength'),
        memoryEnabled: bool(r.memoryEnabled, DEFAULTS.memoryEnabled),
        summaryEvery: numberSetting(r.summaryEvery, 'summaryEvery'),
        imageMode: ['off', 'inline', 'caption'].includes(r.imageMode) ? r.imageMode : DEFAULTS.imageMode,
        characterPhotos: bool(r.characterPhotos, DEFAULTS.characterPhotos),
        photosPerDay: numberSetting(r.photosPerDay, 'photosPerDay'),
        maxTokens: numberSetting(r.maxTokens, 'maxTokens'),
        replyWait: numberSetting(r.replyWait, 'replyWait'),
        extraPrompt: typeof r.extraPrompt === 'string' ? r.extraPrompt.slice(0, LIMITS.extraPrompt) : DEFAULTS.extraPrompt,
    };
}
