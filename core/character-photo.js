import { dayKey, parseSendDate } from './time.js';

export function photoOf(message) {
    const photo = message?.extra?.svyazPhoto;
    if (!photo) return;
    if (message.is_user || message.is_system || typeof photo?.prompt !== 'string' || !photo.prompt.trim()) return;
    if (!['pending', 'done', 'failed'].includes(photo.state)) return;
    return photo;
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

export function hasPhotoSlot(messages, limit, activeIds, now = Date.now()) {
    const today = dayKey(now);
    const used = messages.filter(message => {
        const photo = photoOf(message);
        if (photo?.state === 'pending') return isEmptyPhotoMessage(message) && activeIds.has(message.extra.svyazId);
        if (photo?.state !== 'done') return false;
        const generatedAt = parseSendDate(photo.generatedAt) ?? parseSendDate(message.send_date);
        return dayKey(generatedAt) === today;
    }).length;
    return used < limit;
}
