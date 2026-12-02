import { activeSvyazChat, getCtx, isOpenInTavern, toast, warn } from './ctx.js';
import { hasBrowserActivity, withBrowserActivity } from './browser-lock.js';

export const SVYAZ_CHAT_WARNING = 'Это переписка „Связи“. Чтобы продолжить её, откройте другой чат персонажа и нажмите „Связь“';
let warnedVisit = null;
let watchedChat;

const activeLockName = (avatar, file) => `svyaz-active-chat:${JSON.stringify([avatar, file])}`;

export async function fileIsOpenInTavern(conv) {
    const elsewhere = await hasBrowserActivity(activeLockName(conv.avatar, conv.file));
    return elsewhere || isOpenInTavern(conv);
}

function watchActiveChat(file, avatar) {
    const name = file && avatar ? activeLockName(avatar, file) : null;
    if (watchedChat?.name === name) return;
    watchedChat?.stop.abort();
    watchedChat = null;
    if (!name) return;
    const stop = new AbortController();
    watchedChat = { name, stop };
    void withBrowserActivity(name, () => {
        if (stop.signal.aborted) return;
        return new Promise(resolve => stop.signal.addEventListener('abort', resolve, { once: true }));
    }, stop.signal).catch(() => {
        if (!stop.signal.aborted) warn('не удалось отметить активный чат');
    });
}

export function stopWatchingActiveChat() {
    watchActiveChat();
}

export function protectActiveChat() {
    try {
        const ctx = getCtx();
        const file = activeSvyazChat(ctx);
        const avatar = ctx.characters?.[ctx.characterId]?.avatar;
        watchActiveChat(file, avatar);
        if (!file) {
            warnedVisit = null;
            return;
        }
        if (warnedVisit?.file === file && warnedVisit.avatar === avatar) return;

        warnedVisit = { file, avatar };
        toast('warning', SVYAZ_CHAT_WARNING);
    } catch (error) {
        warn('не удалось проверить активный чат', error);
    }
}
