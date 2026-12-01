import { activeSvyazChat, getCtx, toast, warn } from './ctx.js';

export const SVYAZ_CHAT_WARNING = 'Это переписка „Связи“. Чтобы продолжить её, откройте другой чат персонажа и нажмите „Связь“';
let warnedVisit = null;

export function protectActiveChat() {
    try {
        const ctx = getCtx();
        const file = activeSvyazChat(ctx);
        if (!file) {
            warnedVisit = null;
            return;
        }
        const avatar = ctx.characters?.[ctx.characterId]?.avatar;
        if (warnedVisit?.file === file && warnedVisit.avatar === avatar) return;

        warnedVisit = { file, avatar };
        toast('warning', SVYAZ_CHAT_WARNING);
    } catch (error) {
        warn('не удалось проверить активный чат', error);
    }
}
