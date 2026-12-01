export const DEFAULTS = Object.freeze({
    enabled: true,
    enterSends: true,
});

const bool = (v, d) => (typeof v === 'boolean' ? v : d);

// Возвращает новый объект: известные ключи проверены, битые заменены дефолтами, лишние отброшены.
export function mergeSettings(raw) {
    const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    return {
        enabled: bool(r.enabled, DEFAULTS.enabled),
        enterSends: bool(r.enterSends, DEFAULTS.enterSends),
    };
}
