const DEFAULT_MAX_BUBBLES = 6;
const MIN_READ_MS = 800;
const MAX_READ_MS = 2500;
const MS_PER_CHARACTER = 45;
const MIN_TYPING_MS = 600;
const MAX_TYPING_MS = 6000;
const TYPING_VARIATION = 0.2;
const CLOSING_QUOTES = new Map([['«', '»'], ['“', '”'], ['„', '“'], ['"', '"'], ["'", "'"]]);
const ACTION = /(?<=^|[\s\p{P}])(?<!\*)\*([^\s*](?:[^*\n]*[^\s*])?)\*(?!\*)(?=$|[\s\p{P}])/gu;

function speakerPrefix(name) {
    if (!name?.trim()) return null;
    const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`^(?:\\*\\*${escaped}\\s*:\\*\\*|${escaped}\\s*:|\\*\\*${escaped}\\*\\*\\s*:)\\s*`, 'i');
}

function stripThoughts(text) {
    const withoutThoughts = text.replace(/<think\b[^>]*>[\s\S]*?<\/think\s*>/gi, '').trim();
    return /^<think\b/i.test(withoutThoughts) ? '' : withoutThoughts;
}

function stripFence(text) {
    if (!text.startsWith('```') || !text.endsWith('```')) return text;
    return text.slice(3, -3).replace(/^[\w-]*[ \t]*\n/, '').trim();
}

function unquote(text) {
    const end = CLOSING_QUOTES.get(text[0]);
    return end && text.length > 1 && text.endsWith(end) ? text.slice(1, -1).trim() : text;
}

export function parseReply(text, { charName, userName, maxBubbles = DEFAULT_MAX_BUBBLES } = {}) {
    if (typeof text !== 'string' || maxBubbles < 1) return [];
    const userPrefix = speakerPrefix(userName);
    const charPrefix = speakerPrefix(charName);
    const lines = [];
    const body = stripThoughts(stripFence(stripThoughts(text.replace(/\r\n?/g, '\n'))));
    for (const line of body.split('\n')) {
        const trimmed = line.trim();
        if (userPrefix?.test(trimmed)) break;
        const content = charPrefix ? trimmed.replace(charPrefix, '') : trimmed;
        if (/^<think\b/i.test(content)) break;
        lines.push(content);
    }
    const accepted = lines.join('\n').trim();
    const parts = /\n[ \t]*\n/.test(accepted) ? accepted.split(/\n(?:[ \t]*\n)+/) : lines;
    const originals = parts.map(part => unquote(part.trim())).filter(Boolean);
    let bubbles = originals.map(part => unquote(part.replace(ACTION, '').trim())).filter(Boolean);
    if (!bubbles.length) bubbles = originals.map(part => part.replace(ACTION, '$1').trim()).filter(Boolean);
    if (bubbles.length <= maxBubbles) return bubbles;
    const last = maxBubbles - 1;
    return [...bubbles.slice(0, last), bubbles.slice(last).join('\n\n')];
}

export function typingDelays(bubbles, { random = Math.random } = {}) {
    return {
        readMs: Math.round(MIN_READ_MS + random() * (MAX_READ_MS - MIN_READ_MS)),
        typingMs: bubbles.map(text => {
            const variation = 1 + (2 * random() - 1) * TYPING_VARIATION;
            const duration = Math.round(Array.from(text).length * MS_PER_CHARACTER * variation);
            return Math.min(MAX_TYPING_MS, Math.max(MIN_TYPING_MS, duration));
        }),
    };
}

export function replySchedule(bubbles, now = Date.now()) {
    const { readMs, typingMs } = typingDelays(bubbles);
    const typingAt = now + readMs;
    let time = typingAt;
    const sendDates = typingMs.map(delay => {
        time += delay;
        return time;
    });
    return { typingAt, sendDates };
}
