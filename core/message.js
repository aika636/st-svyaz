import { isSpeakableText, voiceOf } from './voice.js';
import { parseSendDate } from './time.js';
import { generatedPhotoUrl, userImageUrl } from './image-path.js';
import { hasFileAttachments, isEmptyPhotoMessage, photoOf } from './character-photo.js';
import { normalizeReplyChoices } from './reply-choices.js';

export function messageId(message) {
    const id = message?.extra?.svyazId;
    return typeof id === 'string' && id ? id : null;
}

// Сообщение в формате чата ST (is_user, name, mes, send_date, extra).
export function createMessage({ id, isUser, name, text = '', images = [], now = Date.now(), replyTo, photo, voice, forward }) {
    const extra = {};
    if (id) extra.svyazId = id;
    if (replyTo != null) extra.svyazReplyTo = replyTo;
    if (forward?.text) {
        extra.svyazForward = {
            from: String(forward.from || 'Контакт'),
            ...(forward.role && { role: String(forward.role) }),
            text: String(forward.text),
        };
    }
    if (voice) {
        const { emo, startedAt, attemptId, url, ext, state } = voice;
        if (isUser) {
            extra.svyazVoice = { text: String(text || 'Голосовое сообщение'), state: state || 'done', ...(ext && { ext }) };
            if (url) extra.media = [{ url, type: 'audio', source: 'upload' }];
        } else {
            extra.svyazVoice = { text, emo, state: 'pending', ...(attemptId && { startedAt, attemptId }) };
        }
    }
    if (!isUser && photo) extra.svyazPhoto = { prompt: photo, state: 'pending' };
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

function displayedPhoto(message, origin) {
    const photo = photoOf(message);
    if (!photo) return;
    if (photo.state !== 'done') return isEmptyPhotoMessage(message) ? photo : undefined;
    const media = message.extra.media;
    if (!hasFileAttachments(message) && typeof message.mes === 'string' && !message.mes.trim()
        && Array.isArray(media) && media.length === 1
        && media[0]?.source === 'generated' && media[0].type === 'image' && generatedPhotoUrl(media[0].url, origin)) return photo;
}

function fileNamesOf(message) {
    const files = message.extra?.files;
    if (!Array.isArray(files)) return [];
    return files.map(file => {
        const name = typeof file?.name === 'string' ? file.name.trim() : '';
        return name || 'Вложение';
    });
}

// Сообщение ST -> вид для экрана. Служебные (is_system) и не-объекты -> null.
export function toView(m, id, origin) {
    if (!m || typeof m !== 'object' || m.is_system) return null;
    const replyTo = m.extra?.svyazReplyTo;
    const caption = m.extra?.svyazCaption;
    const proactive = !m.is_user && m.extra?.svyazProactive;
    const forward = m.extra?.svyazForward;
    const photo = displayedPhoto(m, origin);
    const voice = voiceOf(m, origin);
    const fileNames = fileNamesOf(m);
    const storedId = messageId(m);
    const choices = !m.is_user && normalizeReplyChoices(m.extra?.svyazChoices);
    return {
        id: storedId ?? id,
        isUser: !!m.is_user,
        name: typeof m.name === 'string' ? m.name : '',
        text: typeof m.mes === 'string' ? m.mes : '',
        images: imagesOf(m, origin),
        ts: parseSendDate(m.send_date),
        ...(isSpeakableText(m) && { canSpeak: true, speakId: storedId, speakPosition: id, speakSendDate: m.send_date }),
        ...((typeof replyTo === 'string' || Number.isInteger(replyTo)) && { replyTo }),
        ...(typeof caption === 'string' && caption.trim() && { caption: caption.trim() }),
        ...(forward?.text && {
            forward: {
                from: String(forward.from || 'Контакт'),
                ...(forward.role && { role: String(forward.role) }),
                text: String(forward.text),
            },
        }),
        ...(photo && { photo: { prompt: photo.prompt, state: photo.state,
            ...(photo.attemptId && { startedAt: photo.startedAt, attemptId: photo.attemptId }) } }),
        ...(voice && { voice: { state: voice.state, emo: voice.emo, startedAt: voice.startedAt,
            attemptId: voice.attemptId, ...(voice.url && { url: voice.url }) } }),
        ...(proactive && { proactive }),
        ...(fileNames.length && { fileNames }),
        ...(choices?.length && { choices }),
    };
}

export function toViews(msgs, origin) {
    if (!Array.isArray(msgs)) return [];
    const views = [];
    const ids = new Set();
    for (const [index, message] of msgs.entries()) {
        const view = toView(message, index, origin);
        if (!view) continue;
        // Редактор ST может скопировать сообщение вместе с extra.svyazId.
        if (ids.has(view.id)) view.id = index;
        ids.add(view.id);
        views.push(view);
    }
    return views;
}

export function sameMessageView(view, other) {
    return !!other && other.id === view.id && other.isUser === view.isUser && other.name === view.name
        && other.text === view.text && other.ts === view.ts && other.replyTo === view.replyTo && other.canSpeak === view.canSpeak
        && JSON.stringify(other.images) === JSON.stringify(view.images)
        && JSON.stringify(other.fileNames) === JSON.stringify(view.fileNames)
        && JSON.stringify(other.forward) === JSON.stringify(view.forward)
        && other.voice?.state === view.voice?.state && other.voice?.url === view.voice?.url
        && other.voice?.attemptId === view.voice?.attemptId
        && other.voice?.unsaved === view.voice?.unsaved && other.voice?.emo === view.voice?.emo
        && other.photo?.state === view.photo?.state && other.photo?.prompt === view.photo?.prompt
        && other.photo?.startedAt === view.photo?.startedAt && other.photo?.attemptId === view.photo?.attemptId;
}

export function photoUpdateView(displayed, incoming) {
    return !displayed.photo && !incoming.photo ? displayed : incoming;
}
