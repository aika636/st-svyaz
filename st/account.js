const ACCOUNT_LOOKUP_TIMEOUT_MS = 5_000;
let accountHandle;

export function accountKey(key, handle = accountHandle) {
    return handle ? `svyaz-account:${JSON.stringify(handle)}:${key}` : key;
}

async function readAccountHandle(ctx) {
    try {
        const response = await fetch('/api/users/me', {
            headers: ctx.getRequestHeaders(), cache: 'no-store', signal: AbortSignal.timeout(ACCOUNT_LOOKUP_TIMEOUT_MS),
        });
        if (!response.ok) return;
        const { handle } = await response.json();
        if (typeof handle === 'string' && handle.trim()) return handle;
    } catch { /* ST может работать без доступного дескриптора. */ }
}

export async function initAccount(ctx) {
    accountHandle = await readAccountHandle(ctx);
}

export async function checkProactiveAccount(ctx) {
    if (accountHandle && (await readAccountHandle(ctx)) !== accountHandle) {
        throw new Error('аккаунт SillyTavern изменился или недоступен');
    }
}
