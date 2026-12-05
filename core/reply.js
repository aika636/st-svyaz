import { voiceEmotion } from './voice.js';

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
const PAREN_ACTION = /^\s*\([^()\n]{2,120}\)\s*$/gmu;
const NARRATIVE_PREFIX = /^(?:(?:среди\s+ночи|поздно\s+ночью|внезапно|вдруг|через\s+минуту|на\s+телефон[^:\n]*|новое\s+)?(?:сообщение|смс|sms|письмо|весть|ответ)\s+(?:от|для|на)\s+[^:\n]{1,50}\s*:\s*|[^:\n]{1,36}\s+(?:пишет|написал[аи]?|отвечает|печатает|отправил[аи]?|прислал[аи]?)\s*:\s*)/iu;
const MEDIA_TAG = /<\s*(?<closing>\/?)[ \t]*(?:(?<photo>photo)\s*|(?<voice>voice)\b(?<attrs>(?:[^>"'“”„‘’‚«»]|"[^"]*"|'[^']*'|“[^”]*”|„[^“]*“|‘[^’]*’|‚[^‘]*‘|«[^»]*»)*?))(?<selfClosing>\/?)\s*>/gi;
const VOICE_EMOTION = /(?:^|\s)emo\s*=\s*(?:"([^"]*)"|'([^']*)'|“([^”]*)”|„([^“]*)“|‘([^’]*)’|‚([^‘]*)‘|«([^»]*)»|([^\s/]+(?:[ \t]+(?![\w:-]+[ \t]*=)[^\s/]+)?))/i;
const DANGLING_VOICE_TAG = /<\s*\/?\s*voice\b[^>\n]*(?:>|$)/gim;
const PUNCTUATION_ONLY = /^[\p{P}\s]+$/u;
const LIST_BULLET = /^\s*(?:[-•]\s+|\*\s{2,}|\d+\.\s+)/u;

function speakerPrefix(name) {
    if (!name?.trim()) return null;
    const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`^(?:\\*\\*${escaped}\\s*:\\*\\*|${escaped}\\s*:|\\*\\*${escaped}\\*\\*\\s*:)\\s*`, 'i');
}

export function stripServiceBlocks(text) {
    const body = text.replace(/<(think|thought|reasoning|ooc)\b[^>]*(?:>|$)[\s\S]*?(?:<\/\s*\1\s*>|$)/gi, '');
    return stripBracketOoc(body)
        .replace(/^(?:Thinking\s+Process|Thoughts?)\s*:[\s\S]*?(?:\n{2,}|$)/i, '')
        .trim();
}

function stripBracketOoc(text) {
    const marker = /\[OOC:/gi;
    let clean = '';
    let cursor = 0;
    let opening;
    while ((opening = marker.exec(text)) !== null) {
        clean += text.slice(cursor, opening.index);
        let depth = 1;
        const content = /"(?:[^"\\]|\\.)*"|[\[\]]/g;
        content.lastIndex = marker.lastIndex;
        let token;
        while (depth && (token = content.exec(text)) !== null) {
            if (token[0] === '[') depth += 1;
            if (token[0] === ']') depth -= 1;
        }
        cursor = depth ? text.length : content.lastIndex;
        marker.lastIndex = cursor;
    }
    return clean + text.slice(cursor);
}

function stripNarrativeWrappers(text, charPrefix) {
    let out = String(text || '').trim().replace(LIST_BULLET, '').trim();
    if (charPrefix) out = out.replace(charPrefix, '').trim();
    out = out.replace(NARRATIVE_PREFIX, '').trim();
    if (charPrefix) out = out.replace(charPrefix, '').trim();
    out = out.replace(LIST_BULLET, '').trim();
    return out;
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
    return parseReplyParts(text, { charName, userName, maxBubbles, allowPhoto: false, allowVoice: false }).map(part => part.text);
}

function joinAroundTag(before, after) {
    if (/[ \t]$/.test(before) && /^[ \t]/.test(after)) {
        return before.replace(/[ \t]+$/, ' ') + after.replace(/^[ \t]+/, '');
    }
    return before + after;
}

function closingTagIndex(tags, openingIndex) {
    const opening = tags[openingIndex];
    if (opening.groups.photo) {
        const nextTag = tags[openingIndex + 1];
        return nextTag?.groups.closing && nextTag.groups.photo ? openingIndex + 1 : -1;
    }
    for (let index = openingIndex + 1; index < tags.length; index += 1) {
        const { closing, selfClosing, voice } = tags[index].groups;
        if (voice && !selfClosing) return closing ? index : -1;
    }
    return -1;
}

function mediaTags(text, photoOnly) {
    const tags = [...text.matchAll(MEDIA_TAG)];
    return photoOnly ? tags.filter(tag => tag.groups.photo) : tags;
}

function splitParagraphs(text, photoOnly = false) {
    const tags = mediaTags(text, photoOnly);
    const paired = [];
    for (let index = 0; index < tags.length; index += 1) {
        const opening = tags[index];
        if (opening.groups.closing || opening.groups.selfClosing) continue;
        const closingIndex = closingTagIndex(tags, index);
        if (closingIndex < 0) continue;
        const closing = tags[closingIndex];
        paired.push({ start: opening.index, end: closing.index + closing[0].length });
        index = closingIndex;
    }
    const paragraphs = [];
    let start = 0;
    let pairIndex = 0;
    for (const boundary of text.matchAll(/\n(?:[ \t]*\n)+/g)) {
        while (paired[pairIndex]?.end <= boundary.index) pairIndex += 1;
        if (paired[pairIndex]?.start <= boundary.index) continue;
        paragraphs.push(text.slice(start, boundary.index));
        start = boundary.index + boundary[0].length;
    }
    return [...paragraphs, text.slice(start)];
}

const NESTED_PHOTO = /[ \t]*<\s*photo\s*>[\s\S]*?<\s*\/\s*photo\s*>[ \t]*/gi;

function splitMediaTags(paragraph, takeMedia, splitLines, tags = mediaTags(paragraph)) {
    const parts = [];
    let text = '';
    let start = 0;
    for (let index = 0; index < tags.length; index += 1) {
        const tag = tags[index];
        text = joinAroundTag(text, paragraph.slice(start, tag.index));
        start = tag.index + tag[0].length;
        if (tag.groups.closing || tag.groups.selfClosing) continue;
        if (tag.groups.voice) {
            const closingIndex = closingTagIndex(tags, index);
            const closing = tags[closingIndex];
            const content = paragraph.slice(start, closing?.index)
                .replace(NESTED_PHOTO, ' ').replace(MEDIA_TAG, '').replace(DANGLING_VOICE_TAG, '');
            const transcript = content.trim();
            start = closing ? closing.index + closing[0].length : paragraph.length;
            index = closing ? closingIndex : tags.length;
            if (transcript && takeMedia('voice')) {
                const emotion = tag.groups.attrs.match(VOICE_EMOTION)?.slice(1).find(value => value != null);
                parts.push({ text }, { text: transcript, voice: { emo: voiceEmotion(emotion) } });
                text = '';
            } else {
                text = joinAroundTag(text, content);
            }
            continue;
        }
        const nextTag = tags[index + 1];
        const closesPhoto = nextTag?.groups.closing && nextTag.groups.photo;
        const lineEnd = splitLines && !closesPhoto ? paragraph.indexOf('\n', start) : -1;
        let end = nextTag?.index ?? paragraph.length;
        if (lineEnd >= 0) end = Math.min(end, lineEnd);
        const prompt = paragraph.slice(start, end).replace(DANGLING_VOICE_TAG, '').trim().replace(/\s+/g, ' ');
        start = end;
        if (closesPhoto) {
            start += nextTag[0].length;
            index += 1;
        }
        if (!prompt || !takeMedia('photo')) continue;
        parts.push({ text }, { photo: prompt });
        text = '';
    }
    return [...parts, { text: joinAroundTag(text, paragraph.slice(start)) }];
}

export function photoParagraphs(text) {
    return splitParagraphs(text.replace(/\r\n?/g, '\n'), true);
}

export function splitPhotoTag(text) {
    const paragraphs = photoParagraphs(text);
    let prompt;
    let tagged = false;
    const plain = paragraphs.map(paragraph => {
        const tags = mediaTags(paragraph, true);
        if (!tags.length) return paragraph;
        tagged = true;
        let available = !prompt;
        const parts = splitMediaTags(paragraph, () => {
            if (!available) return false;
            available = false;
            return true;
        }, paragraphs.length === 1, tags);
        prompt ??= parts.find(part => part.photo)?.photo;
        return parts.reduce((before, part) => joinAroundTag(before, part.text ?? ''), '');
    });
    return { text: plain.join('\n\n'), prompt, tagged };
}

const isMedia = part => part.photo || part.voice;
const isPunctuationBubble = part => part && !isMedia(part) && PUNCTUATION_ONLY.test(part.text);

function dropPunctuationAroundMedia(parts) {
    const bubbles = [];
    for (const part of parts) {
        if (isMedia(part)) {
            while (isPunctuationBubble(bubbles.at(-1))) bubbles.pop();
        } else if (isPunctuationBubble(part) && bubbles.length && isMedia(bubbles.at(-1))) {
            continue;
        }
        bubbles.push(part);
    }
    return bubbles;
}

function limitBubbles(parts, maxBubbles, countMedia) {
    const groups = [[]];
    const media = [];
    for (const part of parts) {
        if (isMedia(part)) {
            media.push(part);
            groups.push([]);
        } else groups.at(-1).push(part);
    }
    let textBudget = maxBubbles - (countMedia && media.some(part => part.voice) ? media.length : 0);
    let remainingGroups = groups.filter(group => group.length).length;
    return groups.flatMap((group, index) => {
        if (group.length) remainingGroups -= 1;
        const text = limitText(group, Math.max(1, textBudget - remainingGroups));
        textBudget -= text.length;
        return media[index] ? [...text, media[index]] : text;
    });
}

function limitText(parts, limit) {
    if (parts.length <= limit) return parts;
    const last = limit - 1;
    return [...parts.slice(0, last), { text: parts.slice(last).map(part => part.text).join('\n\n') }];
}

export function parseReplyParts(text, { charName, userName, maxBubbles = DEFAULT_MAX_BUBBLES, allowPhoto = true, allowVoice = true, countMedia = false } = {}) {
    if (typeof text !== 'string' || maxBubbles < 1) return [];
    const userPrefix = speakerPrefix(userName);
    const charPrefix = speakerPrefix(charName);
    const lines = [];
    const body = stripServiceBlocks(stripFence(stripServiceBlocks(text.replace(/\r\n?/g, '\n'))));
    for (const line of body.split('\n')) {
        const trimmed = line.trim();
        if (userPrefix?.test(trimmed)) break;
        const content = stripNarrativeWrappers(trimmed, charPrefix);
        if (/^<(?:think|thought|reasoning)\b/i.test(content)) break;
        lines.push(content);
    }
    const accepted = lines.join('\n').trim();
    const paragraphs = splitParagraphs(accepted);
    const splitLines = paragraphs.length === 1;
    const remaining = new Set([allowPhoto && 'photo', allowVoice && 'voice']);
    const parts = paragraphs.flatMap(paragraph => splitMediaTags(paragraph, kind => remaining.delete(kind), splitLines))
        .flatMap(part => {
            if (isMedia(part)) return [part];
            const plain = part.text.replace(DANGLING_VOICE_TAG, '');
            const chunks = splitLines ? plain.split('\n') : [plain];
            return chunks.map(chunk => ({ text: unquote(stripNarrativeWrappers(chunk, charPrefix)) })).filter(chunk => chunk.text);
        });
    const cleaned = parts.map(part => isMedia(part) ? part : {
        text: unquote(part.text.replace(PAREN_ACTION, '').replace(ACTION, '').replace(LIST_BULLET, '').trim()),
    });
    const validCleaned = cleaned.filter(part => isMedia(part) || (part.text && !isPunctuationBubble(part)));
    const bubbles = validCleaned.length
        ? validCleaned
        : parts
            .map(part => isMedia(part) ? part : { text: part.text.replace(ACTION, '$1').replace(LIST_BULLET, '').trim() })
            .filter(part => isMedia(part) || (part.text && !isPunctuationBubble(part)));
    return limitBubbles(dropPunctuationAroundMedia(bubbles), maxBubbles, countMedia);
}

export function typingDelays(bubbles, { random = Math.random } = {}) {
    return {
        readMs: Math.round(MIN_READ_MS + random() * (MAX_READ_MS - MIN_READ_MS)),
        typingMs: bubbles.map(bubble => {
            if (bubble.photo || bubble.voice) return PHOTO_TYPING_MS;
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
