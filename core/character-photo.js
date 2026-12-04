import { dayKey, parseSendDate } from './time.js';

export const PHOTO_ATTEMPT_MS = 4 * 60_000;
export const PHOTO_RESERVE_MAX_MS = 15 * 60_000;

const NATURAL_PHOTO_MODELS = [
    /\b(?:gemini|imagen|imagegeneration|nano-banana)\b/i,
    /\b(?:(?:chat)?gpt-image|dall-?e|grok|flux[12]?)\b/i,
    /\b(?:seedream|ideogram|recraft|qwen-image|glm-image|cogview)\b/i,
];

export function photoPromptStyle(source, model) {
    if (source === 'novel') return 'tags-danbooru';
    if (source === 'openai' || source === 'google') return 'natural';
    const modelName = typeof model === 'string' ? model.replaceAll('_', '-') : '';
    return NATURAL_PHOTO_MODELS.some(family => family.test(modelName)) ? 'natural' : 'tags';
}

export function photoOf(message) {
    const photo = message?.extra?.svyazPhoto;
    if (!photo) return;
    if (message.is_user || message.is_system || typeof photo?.prompt !== 'string' || !photo.prompt.trim()) return;
    if (!['pending', 'done', 'failed'].includes(photo.state)) return;
    return photo;
}

function hasTimedPhotoAttempt(photo) {
    return typeof photo.attemptId === 'string' && Boolean(photo.attemptId) && Number.isFinite(photo.startedAt);
}

export function photoAttemptActive(photo, now = Date.now()) {
    return photo?.state === 'pending' && hasTimedPhotoAttempt(photo) && now < photo.startedAt + PHOTO_ATTEMPT_MS;
}

export function isEmptyPhotoMessage(message) {
    const { mes, extra } = message;
    if (typeof mes !== 'string' || mes.trim() || extra?.image || hasFileAttachments(message)) return false;
    return extra?.media == null || (Array.isArray(extra.media) && extra.media.length === 0);
}

export function hasFileAttachments(message) {
    const files = message.extra?.files;
    return Array.isArray(files) ? files.length > 0 : files != null;
}

export function hasPhotoSlot(messages, limit, activeIds, now = Date.now(), ownPhotoId) {
    const today = dayKey(now);
    const used = messages.filter(message => {
        const photo = photoOf(message);
        if (photo?.state === 'pending') {
            const id = message.extra.svyazId;
            const ownReservation = ownPhotoId != null && id === ownPhotoId;
            if (ownReservation || !isEmptyPhotoMessage(message)) return false;
            return hasTimedPhotoAttempt(photo) ? now < photo.startedAt + PHOTO_RESERVE_MAX_MS : activeIds.has(id);
        }
        if (photo?.state !== 'done') return false;
        const generatedAt = parseSendDate(photo.generatedAt) ?? parseSendDate(message.send_date);
        return dayKey(generatedAt) === today;
    }).length;
    return used < limit;
}
