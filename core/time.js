const LOCALE = 'ru-RU';
const ST_LEGACY_DATE = /^(\d{4})-(\d{1,2})-(\d{1,2})\s*@\s*(\d{1,2})h\s*(\d{1,2})m\s*(\d{1,2})s(?:\s*(\d{1,3})ms)?$/;
export const ONLINE_AFTER_MESSAGE_MS = 5 * 60_000;

// send_date в чатах ST: число, ISO-строка или «человеческая» строка. Нераспознанное -> null.
export function parseSendDate(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value !== 'string' || !value.trim()) return null;
    let text = value.trim();
    const legacy = ST_LEGACY_DATE.exec(text);
    if (legacy) {
        // timestampToMoment в ST читает старый формат как UTC.
        const [year, month, day, hour, minute, second] = legacy.slice(1, 7).map(part => part.padStart(2, '0'));
        const milliseconds = (legacy[7] ?? '').padStart(3, '0');
        text = `${year}-${month}-${day}T${hour}:${minute}:${second}.${milliseconds}Z`;
    }
    const time = Date.parse(text);
    return Number.isFinite(time) ? time : null;
}

export function formatTime(ts) {
    if (ts == null) return '';
    return new Date(ts).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
}

export function dayKey(ts) {
    if (ts == null) return 'unknown';
    const d = new Date(ts);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function dayLabel(ts, now = Date.now()) {
    if (ts == null) return '';
    const k = dayKey(ts);
    if (k === dayKey(now)) return 'Сегодня';
    const y = new Date(now);
    y.setDate(y.getDate() - 1);
    if (k === dayKey(y.getTime())) return 'Вчера';
    const sameYear = new Date(ts).getFullYear() === new Date(now).getFullYear();
    return new Date(ts).toLocaleDateString(LOCALE, sameYear
        ? { day: 'numeric', month: 'long' }
        : { day: 'numeric', month: 'long', year: 'numeric' });
}

export function presenceStatus(lastCharAt, { now = Date.now(), playing = false } = {}) {
    if (playing) return 'в сети';
    if (lastCharAt == null) return '';
    if (now - lastCharAt < ONLINE_AFTER_MESSAGE_MS) return 'в сети';
    if (dayKey(lastCharAt) === dayKey(now)) return `был(а) в сети в ${formatTime(lastCharAt)}`;
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    if (dayKey(lastCharAt) === dayKey(yesterday)) return `был(а) в сети вчера в ${formatTime(lastCharAt)}`;
    return `был(а) в сети ${dayLabel(lastCharAt, now)}`;
}

// views: [{ts,...}] по порядку -> [{key,label,items}]
export function groupByDays(views, now = Date.now()) {
    const out = [];
    for (const v of views) {
        const key = dayKey(v.ts);
        let g = out[out.length - 1];
        if (!g || g.key !== key) {
            g = { key, label: dayLabel(v.ts, now), items: [] };
            out.push(g);
        }
        g.items.push(v);
    }
    return out;
}
