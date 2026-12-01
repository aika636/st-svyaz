import { parseSendDate } from './time.js';
import { userImageUrl } from './image-path.js';

export function messageId(message) {
    const id = message?.extra?.svyazId;
    return typeof id === 'string' && id ? id : null;
}

// Сообщение в формате чата ST (is_user, name, mes, send_date, extra).
export function createMessage({ id, isUser, name, text = '', images = [], now = Date.now() }) {
    const extra = {};
    if (id) extra.svyazId = id;
    const urls = images.filter(u => typeof u === 'string' && u);
    if (urls.length) extra.media = urls.map(url => ({ url, type: 'image', source: 'upload' }));
    return {
        name: String(name ?? ''),
        is_user: !!isUser,
        is_system: false,
        send_date: new Date(now).toISOString(),
        mes: String(text ?? ''),
        extra,
    };
}

function imagesOf(message, origin) {
    const media = message.extra?.media;
    if (!Array.isArray(media)) return [];
    const images = [];
    for (const item of media) {
        if (!item || (item.type && item.type !== 'image')) continue;
        const url = userImageUrl(item.url, origin);
        if (url) images.push(url);
    }
    return images;
}

// Сообщение ST -> вид для экрана. Служебные (is_system) и не-объекты -> null.
export function toView(m, id, origin) {
    if (!m || typeof m !== 'object' || m.is_system) return null;
    return {
        id: messageId(m) ?? id,
        isUser: !!m.is_user,
        name: typeof m.name === 'string' ? m.name : '',
        text: typeof m.mes === 'string' ? m.mes : '',
        images: imagesOf(m, origin),
        ts: parseSendDate(m.send_date),
    };
}

export function toViews(msgs, origin) {
    const out = [];
    (Array.isArray(msgs) ? msgs : []).forEach((m, i) => { const v = toView(m, i, origin); if (v) out.push(v); });
    return out;
}
