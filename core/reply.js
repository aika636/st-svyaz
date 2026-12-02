const DEFAULT_MAX_BUBBLES = 6;
const MIN_READ_MS = 800;
const MAX_READ_MS = 2500;
const MS_PER_CHARACTER = 45;
const MIN_TYPING_MS = 600;
const PHOTO_TYPING_MS = 300;
const MAX_TYPING_MS = 6000;
const TYPING_VARIATION = 0.2;
const CLOSING_QUOTES = new Map([['«', '»'], ['“', '”'], ['„', '“'], ['"', '"'], ["'", "'"]]);
const ACTION = /(?<=^|[\s\p{P}])(?<!\*)\*([^\s*](?:[^*\n]*[^\s*])?)\*(?!\*)(?=$|[\s\p{P}])/gu;
const PHOTO_TAG = /<\s*(\/?)[ \t]*photo\s*(\/?)\s*>/gi;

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
    return parseReplyParts(text, { charName, userName, maxBubbles, allowPhoto: false }).map(part => part.text);
}

function joinAroundTag(before, after) {
    if (/[ \t]$/.test(before) && /^[ \t]/.test(after)) {
        return before.replace(/[ \t]+$/, ' ') + after.replace(/^[ \t]+/, '');
    }
    return before + after;
}

function splitPhotoTags(paragraph, takePhoto, splitLines) {
    const tags = [...paragraph.matchAll(PHOTO_TAG)];
    const parts = [];
    let text = '';
    let start = 0;
    for (let index = 0; index < tags.length; index += 1) {
        const tag = tags[index];
        text = joinAroundTag(text, paragraph.slice(start, tag.index));
        start = tag.index + tag[0].length;
        if (tag[1] || tag[2]) continue;
        const nextTag = tags[index + 1];
        const lineEnd = splitLines && !nextTag?.[1] ? paragraph.indexOf('\n', start) : -1;
        let end = nextTag?.index ?? paragraph.length;
        if (lineEnd >= 0) end = Math.min(end, lineEnd);
        const prompt = paragraph.slice(start, end).trim().replace(/\s+/g, ' ');
        start = end;
        if (nextTag?.[1]) {
            start += nextTag[0].length;
            index += 1;
        }
        if (!prompt || !takePhoto()) continue;
        parts.push({ text }, { photo: prompt });
        text = '';
    }
    return [...parts, { text: joinAroundTag(text, paragraph.slice(start)) }];
}

function limitText(parts, limit) {
    if (parts.length <= limit) return parts;
    const last = limit - 1;
    return [...parts.slice(0, last), { text: parts.slice(last).map(part => part.text).join('\n\n') }];
}

export function parseReplyParts(text, { charName, userName, maxBubbles = DEFAULT_MAX_BUBBLES, allowPhoto = true } = {}) {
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
    const paragraphs = accepted.split(/\n(?:[ \t]*\n)+/);
    const splitLines = paragraphs.length === 1;
    let hasPhoto = false;
    function takePhoto() {
        if (!allowPhoto || hasPhoto) return false;
        hasPhoto = true;
        return true;
    }
    const parts = paragraphs.flatMap(paragraph => splitPhotoTags(paragraph, takePhoto, splitLines)).flatMap(part => {
        if (part.photo) return [part];
        const chunks = splitLines ? part.text.split('\n') : [part.text];
        return chunks.map(chunk => ({ text: unquote(chunk.trim()) })).filter(chunk => chunk.text);
    });
    const cleaned = parts.map(part => part.photo ? part : { text: unquote(part.text.replace(ACTION, '').trim()) });
    const bubbles = cleaned.some(part => part.text)
        ? cleaned.filter(part => part.photo || part.text)
        : parts.map(part => part.photo ? part : { text: part.text.replace(ACTION, '$1').trim() });
    const photoIndex = bubbles.findIndex(part => part.photo);
    if (photoIndex < 0) return limitText(bubbles, maxBubbles);
    const after = bubbles.slice(photoIndex + 1);
    const before = limitText(bubbles.slice(0, photoIndex), Math.max(1, maxBubbles - Number(after.length > 0)));
    return [...before, bubbles[photoIndex], ...limitText(after, Math.max(1, maxBubbles - before.length))];
}

export function typingDelays(bubbles, { random = Math.random } = {}) {
    return {
        readMs: Math.round(MIN_READ_MS + random() * (MAX_READ_MS - MIN_READ_MS)),
        typingMs: bubbles.map(bubble => {
            if (bubble.photo) return PHOTO_TYPING_MS;
            const text = typeof bubble === 'string' ? bubble : bubble.text;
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
