// Уведомления о проактивных сообщениях всегда показываем через верхний тематический баннер «Связи».
import { showStoryNotification } from './notify-banner.js';

export function showProactiveToast(name, snippet, open) {
    showStoryNotification({
        sender: String(name || 'Собеседник'),
        role: 'Новое сообщение',
        text: String(snippet || ''),
        onClick: open,
    });
}
