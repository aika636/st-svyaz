import { accountKey } from './account.js';

const databases = new Map();

function openDatabase(name) {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(name, 1);
        request.onupgradeneeded = () => {
            request.result.createObjectStore('lock');
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

function withTransactionLock(database, work) {
    return new Promise((resolve, reject) => {
        const transaction = database.transaction('lock', 'readwrite');
        const store = transaction.objectStore('lock');
        let task;
        let finished = false;
        transaction.oncomplete = () => resolve(task);
        transaction.onabort = () => reject(transaction.error);
        function hold() {
            if (finished) return;
            // Запрос удерживает транзакцию открытой между чтением и сетевой записью.
            store.get('lock').onsuccess = () => {
                if (!task) {
                    task = Promise.resolve().then(work);
                    const done = () => { finished = true; };
                    task.then(done, done);
                }
                hold();
            };
        }
        hold();
    });
}

export function withBrowserLock(name, lane, work, { ifAvailable = false, required = false, accountScoped = true } = {}) {
    const locks = globalThis.navigator?.locks;
    if (locks) return locks.request(accountScoped ? accountKey(name) : name, { ifAvailable }, lock => lock ? work() : null);
    if (globalThis.indexedDB) {
        // Долгие запросы отдельно входят в очередь записи.
        const baseName = `svyaz-locks-${lane}`;
        const databaseName = accountScoped ? accountKey(baseName) : baseName;
        if (!databases.has(databaseName)) databases.set(databaseName, openDatabase(databaseName));
        return databases.get(databaseName).then(database => withTransactionLock(database, work), () => required ? null : work());
    }
    if (required) return null;
    return work();
}

export function withReplyLock(avatar, work, options) {
    return withBrowserLock(`svyaz-reply:${avatar}`, 'replies', work, options);
}

const activityPrefix = name => accountKey(`svyaz-activity:${JSON.stringify(name)}:`);

export async function withBrowserActivity(name, work, signal) {
    const locks = globalThis.navigator?.locks;
    if (locks?.query) return locks.request(accountKey(name), { mode: 'shared', signal }, work);

    let release;
    try {
        const key = activityPrefix(name) + crypto.getRandomValues(new Uint32Array(4)).join('-');
        localStorage.setItem(key, '1');
        release = () => {
            try { localStorage.removeItem(key); } catch { /* Хранилище уже недоступно. */ }
            globalThis.window?.removeEventListener('pagehide', release);
        };
        globalThis.window?.addEventListener('pagehide', release, { once: true });
    } catch { /* Обычная отправка доступна и без общей отметки. */ }
    try {
        return await work();
    } finally {
        release?.();
    }
}

export async function hasBrowserActivity(name, { required = false } = {}) {
    const locks = globalThis.navigator?.locks;
    if (locks?.query) {
        const { held, pending } = await locks.query();
        const scoped = accountKey(name);
        return [...held, ...pending].some(lock => lock.name === scoped);
    }
    try {
        const prefix = activityPrefix(name);
        return Object.keys(localStorage).some(key => key.startsWith(prefix));
    } catch {
        return required;
    }
}

const outgoingActivity = avatar => `svyaz-sending:${avatar}`;

export const withOutgoingActivity = (avatar, work) => withBrowserActivity(outgoingActivity(avatar), work);
export const isSendingOutgoing = avatar => hasBrowserActivity(outgoingActivity(avatar), { required: true });
