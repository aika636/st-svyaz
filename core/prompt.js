import { formatTime } from './time.js';
import { DEFAULTS } from './settings.js';

const HOUR_MS = 60 * 60 * 1000;
const HOURS_PER_DAY = 24;
const DATE_OPTIONS = { day: 'numeric', month: 'long', year: 'numeric' };
const MESSENGER_RULES = [
    'Это личная переписка в телефоне. Отвечай только от лица персонажа.',
    'Пиши коротко и разговорно, отправляй 1–4 сообщения подряд. Используй эмодзи, если это в характере персонажа.',
    'Не описывай действия, не пиши ремарки в звёздочках и не ставь имя перед репликой.',
    'Каждое сообщение начинай с новой строки и отделяй от предыдущего пустой строкой.',
].join('\n');

function dayPeriod(date) {
    const hour = date.getHours();
    if (hour < 5) return 'ночь';
    if (hour < 12) return 'утро';
    if (hour < 18) return 'день';
    if (hour < 23) return 'вечер';
    return 'ночь';
}

function dateLabel(ts) {
    return new Date(ts).toLocaleDateString('ru-RU', DATE_OPTIONS);
}

function gapLabel(previous, current) {
    if (previous == null || current == null) return '';
    const hours = Math.floor((current - previous) / HOUR_MS);
    if (hours >= HOURS_PER_DAY) return `[прошло ${Math.floor(hours / HOURS_PER_DAY)} дн]`;
    if (hours >= 1) return `[прошло ${hours} ч]`;
    return '';
}

function field(label, value) {
    const text = typeof value === 'string' ? value.trim() : '';
    return text ? `${label}: ${text}` : '';
}

function orderHistory(history) {
    const outgoing = new Set(history.filter(view => view.isUser).map(view => view.id));
    const replies = new Map();
    const inFileOrder = [];
    for (const view of history) {
        if (view.isUser || view.replyTo == null || !outgoing.has(view.replyTo)) {
            inFileOrder.push(view);
            continue;
        }
        if (!replies.has(view.replyTo)) replies.set(view.replyTo, []);
        replies.get(view.replyTo).push(view);
    }
    // Позднее исходящее должно идти в промпте после ответа на предыдущую реплику.
    return inFileOrder.flatMap(view => view.isUser ? [view, ...(replies.get(view.id) ?? [])] : [view]);
}

export function buildPrompt({ card = {}, userName, persona, history = [], now = Date.now(),
    extra = '', historyLimit = DEFAULTS.historyLength }) {
    const date = new Date(now);
    const today = date.toLocaleDateString('ru-RU', { ...DATE_OPTIONS, weekday: 'long' });
    const system = [
        field('Ты играешь персонажа', card.name),
        field('Описание персонажа', card.description),
        field('Личность', card.personality),
        field('Сценарий', card.scenario),
        field('Примеры диалогов', card.mesExamples),
        field('Имя собеседника', userName),
        field('Описание собеседника', persona),
        MESSENGER_RULES,
        `Сейчас ${today}, ${formatTime(date)} (${dayPeriod(date)}).`,
        extra.trim(),
    ].filter(Boolean).join('\n\n');
    const messages = [{ role: 'system', content: system }];
    const recent = historyLimit > 0 ? orderHistory(history).slice(-historyLimit) : [];
    for (const [index, view] of recent.entries()) {
        const role = view.isUser ? 'user' : 'assistant';
        const text = view.text?.trim() ? view.text : '';
        const body = [view.images?.length ? '[фото]' : '', text].filter(Boolean).join(' ');
        let label = '';
        if (index) label = gapLabel(recent[index - 1].ts, view.ts);
        else if (view.ts != null) label = `[${dateLabel(view.ts)}]`;
        const content = [label, body].filter(Boolean).join('\n');
        if (!content) continue;
        const previous = messages.at(-1);
        if (previous.role === role) previous.content += `\n\n${content}`;
        else messages.push({ role, content });
    }
    return messages;
}
