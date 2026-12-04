// Лёгкий локальный кэш последних диалогов и счётчиков непрочитанного (для списка диалогов и плавающей кнопки).

const KEY = 'svz_recent_v1';
const listeners = new Set();

function readMap() {
    try {
        const raw = localStorage.getItem(KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
        return {};
    }
}

function writeMap(map) {
    try { localStorage.setItem(KEY, JSON.stringify(map)); } catch { /* квота или приватный режим */ }
    for (const fn of listeners) {
        try { fn(map); } catch { /* не ломаем подписчиков */ }
    }
}

export function getRecentMap() {
    return readMap();
}

export function getTotalUnread() {
    let sum = 0;
    for (const item of Object.values(readMap())) {
        sum += Number(item?.unread) || 0;
    }
    return sum;
}

export function touchRecentDialog(avatar, patch = {}) {
    if (!avatar) return;
    const map = readMap();
    const prev = map[avatar] && typeof map[avatar] === 'object' ? map[avatar] : {};
    const nextUnread = Object.hasOwn(patch, 'unread')
        ? Math.max(0, Number(patch.unread) || 0)
        : (patch.incUnread ? (Number(prev.unread) || 0) + Number(patch.incUnread) : (Number(prev.unread) || 0));
    map[avatar] = {
        ...prev,
        ...patch,
        unread: nextUnread,
        ts: Math.max(Number(prev.ts) || 0, Number(patch.ts) || Date.now()),
    };
    delete map[avatar].incUnread;
    writeMap(map);
}

export function markDialogRead(avatar) {
    if (!avatar) return;
    const map = readMap();
    if (!map[avatar] || !map[avatar].unread) return;
    map[avatar] = { ...map[avatar], unread: 0 };
    writeMap(map);
}

export function removeRecentDialog(avatar) {
    if (!avatar) return;
    const map = readMap();
    if (!Object.hasOwn(map, avatar)) return;
    delete map[avatar];
    writeMap(map);
}

export function onRecentChanged(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}
