import { createMessage } from './core/message.js';
import { newMessageId, openConversation, uploadImage } from './st/chatstore.js';
import { SVYAZ_CHAT_WARNING } from './st/chat-guard.js';
import { activeSvyazChat, getCtx, getSettings, toast, fail } from './st/ctx.js';
import { openScreen, getOpenScreen } from './ui/screen.js';

let opening = false;

// Запускает ответ персонажа после того, как сообщение пользователя показано и сохранено.
export function onUserMessage(msg, ctrl) { /* ответ персонажа — пока не реализован */ }

export async function openForCurrentCharacter() {
    if (opening) return;
    const ctx = getCtx();
    if (!getSettings().enabled) return toast('info', 'Связь выключена в настройках расширения.');
    if (ctx.groupId) return toast('info', 'Групповые чаты пока не поддерживаются.');
    if (activeSvyazChat(ctx)) return toast('warning', SVYAZ_CHAT_WARNING);
    const characterId = ctx.characterId;
    const ch = characterId == null ? null : ctx.characters?.[characterId];
    if (!ch) return toast('warning', 'Выберите персонажа, чтобы открыть переписку.');
    if (getOpenScreen()?.isOpen()) return;
    const avatar = ch.avatar;

    opening = true;
    let conv;
    try {
        conv = await openConversation(ch);
    } catch (e) {
        fail('не удалось открыть переписку', e);
        return toast('error', 'Не удалось открыть переписку, подробности в консоли.');
    } finally {
        opening = false;
    }

    async function send(draft, screen) {
        const id = newMessageId();
        const now = Date.now();
        let saved;
        try {
            const name = getCtx().name1;
            screen.addMessage({
                id, isUser: true, name, text: draft.text, ts: now,
                images: draft.previewUrl ? [draft.previewUrl] : [],
            }, 'pending');
            saved = await conv.append(async () => {
                const url = draft.file ? await uploadImage(draft.file, ch.name) : null;
                return createMessage({ id, isUser: true, name, text: draft.text, images: url ? [url] : [], now });
            });
        } catch (e) {
            fail('отправка не удалась', e);
            screen.setState(id, 'failed');
            toast('error', 'Не удалось сохранить сообщение.');
            return;
        }
        for (const confirmedId of saved.confirmedIds) screen.setState(confirmedId, 'ok');
        onUserMessage(saved.message, screen);
    }

    try {
        const current = getCtx();
        const currentCharacter = current.characters?.[current.characterId];
        if (current.groupId || current.characterId !== characterId || !currentCharacter || currentCharacter.avatar !== avatar) {
            conv.release();
            return;
        }
        if (activeSvyazChat(current)) {
            conv.release();
            return toast('warning', SVYAZ_CHAT_WARNING);
        }
        openScreen({
            name: ch.name,
            avatarUrl: avatar ? `/thumbnail?type=avatar&file=${encodeURIComponent(avatar)}` : '',
            views: conv.views(),
            enterSends: () => getSettings().enterSends,
            onSend: send,
            onClose: conv.release,
        });
    } catch (e) {
        conv.release();
        fail('не удалось открыть экран', e);
        toast('error', 'Не удалось открыть переписку, подробности в консоли.');
    }
}
