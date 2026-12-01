import { parseSendDate } from './time.js';

// Сообщение в формате чата ST (is_user, name, mes, send_date, extra).
export function createMessage({ isUser, name, text = '', images = [], now = Date.now() }) {
    const extra = {};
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

function imagesOf(m) {
    const e = m?.extra;
    if (!e || typeof e !== 'object') return [];
    const out = [];
    if (Array.isArray(e.media)) {
        for (const x of e.media) if (x && typeof x.url === 'string' && (!x.type || x.type === 'image')) out.push(x.url);
    }
    if (!out.length && typeof e.image === 'string' && e.image) out.push(e.image);
    return out;
}

// Сообщение ST -> вид для экрана. Служебные (is_system) и не-объекты -> null.
export function toView(m, id) {
    if (!m || typeof m !== 'object' || m.is_system) return null;
    return {
        id,
        isUser: !!m.is_user,
        name: typeof m.name === 'string' ? m.name : '',
        text: typeof m.mes === 'string' ? m.mes : '',
        images: imagesOf(m),
        ts: parseSendDate(m.send_date),
    };
}

export function toViews(msgs) {
    const out = [];
    (Array.isArray(msgs) ? msgs : []).forEach((m, i) => { const v = toView(m, i); if (v) out.push(v); });
    return out;
}
