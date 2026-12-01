import { createMessage } from './core/message.js';
import { openConversation, uploadImage } from './st/chatstore.js';
import { getCtx, getSettings, toast, fail } from './st/ctx.js';
import { openScreen, getOpenScreen } from './ui/screen.js';

let opening = false;
let seq = 0;

// Точка входа этапа 2: сообщение пользователя уже сохранено и показано.
// Здесь запускается ответ персонажа (typing -> генерация -> запись).
export function onUserMessage(msg, ctrl) { /* ответ персонажа — пока не реализован */ }

export async function openForCurrentCharacter() {
    if (opening) return;
    const ctx = getCtx();
    if (!getSettings().enabled) return toast('info', 'Связь выключена в настройках расширения.');
    if (ctx.groupId) return toast('info', 'Групповые чаты пока не поддерживаются.');
    const ch = ctx.characterId == null ? null : ctx.characters?.[ctx.characterId];
    if (!ch) return toast('warning', 'Выберите персонажа, чтобы открыть переписку.');
    if (getOpenScreen()?.isOpen()) return;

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

    let chain = Promise.resolve();
    const send = (draft, screen) => {
        const id = `n${++seq}`;
        const now = Date.now();
        const name = getCtx().name1;
        screen.addMessage({
            id, isUser: true, name, text: draft.text, ts: now,
            images: draft.previewUrl ? [draft.previewUrl] : [],
        }, 'pending');
        chain = chain.then(async () => {
            try {
                const url = draft.file ? await uploadImage(draft.file, ch.name) : null;
                const msg = createMessage({ isUser: true, name, text: draft.text, images: url ? [url] : [], now });
                await conv.append(msg);
                screen.setState(id, 'ok');
                onUserMessage(msg, screen);
            } catch (e) {
                fail('отправка не удалась', e);
                screen.setState(id, 'failed');
                toast('error', 'Не удалось сохранить сообщение.');
            }
        });
    };

    openScreen({
        name: ch.name,
        avatarUrl: ch.avatar ? `/thumbnail?type=avatar&file=${encodeURIComponent(ch.avatar)}` : '',
        views: conv.views(),
        enterSends: () => getSettings().enterSends,
        onSend: send,
    });
}
