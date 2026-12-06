import { dayKey } from './time.js';
import { hasFileAttachments } from './character-photo.js';

export const VOICE_SPEED = Object.freeze({ min: 0.25, max: 4 });
export const SPEECH_PCM_SAMPLE_RATE = 24_000;
const WAV_HEADER_BYTES = 44;
const PCM_SAMPLE_BYTES = 2;
const SPEECH_FILE_EXTENSIONS = ['mp3', 'wav'];
const VOICE_NOTE_EXTENSIONS = ['webm', 'ogg', 'm4a', ...SPEECH_FILE_EXTENSIONS];
const MAX_INPUT_CHARS = 500;
const MAX_TRANSCRIPT_CHARS = 4000;
const MAX_EMOTION_CHARS = 48;
const FISH = /^fish-audio\//i;
const ELEVEN_TAGS = /^elevenlabs\/eleven-v[34](?:-|:|$)/i;
const INSTRUCTIONS_FAMILIES = [
    /^google\/gemini-.*-tts(?:-|:|$)/i,
    /^qwen\/qwen-audio-.*-tts(?:-|:|$)/i,
    /^bytedance-seed\/seed-tts-/i,
];
// Возможности моделей отличаются даже у одного провайдера.
const SPEED_RANGES = [
    [/^elevenlabs\/eleven-(?:v3|flash-v2|turbo-v2|multilingual-v2)/i, 0.7, 1.2],
    [/^deepgram\/flux-tts/i, 0.5, 1.5],
    [/^(?:deepgram\/aura-|x-ai\/grok-voice-tts-)/i, 0.7, 1.5],
    [/^(?:sesame\/csm-|canopylabs\/orpheus-|hexgrad\/kokoro-)/i, VOICE_SPEED.min, VOICE_SPEED.max],
    [/^(?:fish-audio\/|bytedance-seed\/seed-(?:tts|audio)-|microsoft\/mai-voice-|speechify\/simba-)/i, 0.5, 2],
];
const PCM_ONLY_MODELS = new Set([
    'google/gemini-2.5-flash-tts',
    'google/gemini-2.5-pro-tts',
    'google/gemini-3.1-flash-tts-preview',
    'google/gemini-3.8-flash-tts',
    'google/gemini-3.8-flash-lite-tts',
    'heygen/heygen-voice-1',
    'heygen/heygen-voice-1-turbo',
]);
export const VOICE_ATTEMPT_MS = 3 * 60_000;
const VOICE_STATES = ['pending', 'done', 'failed'];

const trimmed = value => typeof value === 'string' ? value.trim() : '';

export function voiceSpeed(value, { min, max } = VOICE_SPEED) {
    if (Number.isFinite(value)) return Math.max(min, Math.min(max, value));
}

export function voiceProfile(raw) {
    const voice = trimmed(raw?.voice);
    if (!voice) return;
    const model = trimmed(raw.model);
    const style = trimmed(raw.style);
    const speed = voiceSpeed(raw.speed);
    return { voice, ...(model && { model }), ...(speed != null && { speed }), ...(style && { style }) };
}

export function normalizeTtsBaseUrl(baseUrl) {
    if (typeof baseUrl !== 'string' || !/^https?:\/\/[^/]/i.test(baseUrl) || /[\\\s\u0000-\u001f?#]/u.test(baseUrl)) return;
    try {
        const url = new URL(baseUrl);
        if (url.username || url.password || /^https?:\/\/[^/]*@/i.test(baseUrl)) return;
        const localHttp = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/i.test(baseUrl);
        if (url.protocol !== 'https:' && !localHttp) return;
        return url.href.replace(/\/+$/, '');
    } catch { /* Некорректный адрес. */ }
}

export function speechEndpoint(baseUrl) {
    const normalized = normalizeTtsBaseUrl(baseUrl);
    if (normalized) return normalized + '/audio/speech';
}

export function transcriptionEndpoint(baseUrl) {
    const normalized = normalizeTtsBaseUrl(baseUrl);
    if (normalized) return normalized + '/audio/transcriptions';
}

export function normalizeSpeechLanguage(language) {
    try {
        const locale = new Intl.Locale(trimmed(language).replace(/_/g, '-'));
        if (!/^[a-z]{2,3}$/.test(locale.language)) return;
        const code = locale.language.length === 2 ? locale.language : undefined;
        return { tag: locale.baseName, code };
    } catch { /* Некорректный языковой тег. */ }
}

export function transcriptionText(json) {
    const text = trimmed(json?.text).replace(/[\s\p{Cc}]+/gu, ' ').trim();
    return text.slice(0, MAX_TRANSCRIPT_CHARS).replace(/\p{Surrogate}$/u, '').trimEnd() || undefined;
}

export function voiceModel(settings, avatar) {
    const profile = Object.hasOwn(settings.voices, avatar) ? settings.voices[avatar] : settings.defaultVoice;
    return profile?.model || settings.ttsModel;
}

export const supportsVoiceMp3 = model => !PCM_ONLY_MODELS.has(trimmed(model).toLowerCase().split(/[:@]/)[0]);

export function voiceSpeedRange(model) {
    const range = SPEED_RANGES.find(([family]) => family.test(model));
    if (range) return { min: range[1], max: range[2] };
}

export function voiceAttemptActive(voice, now = Date.now()) {
    return voice?.state === 'pending' && typeof voice.attemptId === 'string' && Boolean(voice.attemptId)
        && Number.isFinite(voice.startedAt) && now < voice.startedAt + VOICE_ATTEMPT_MS;
}

export function voiceConfig(settings, avatar) {
    if (!settings.enabled || !settings.voiceEnabled || !settings.voicePerDay) return;
    const profile = Object.hasOwn(settings.voices, avatar) ? settings.voices[avatar] : settings.defaultVoice;
    const endpoint = speechEndpoint(settings.ttsBaseUrl);
    const model = profile?.model || settings.ttsModel;
    const config = profile && voiceApiConfig(settings, endpoint, model);
    if (config) return { ...config, profile, limit: settings.voicePerDay };
}

export function sttConfig(settings) {
    if (!settings.enabled) return;
    return voiceApiConfig(settings, transcriptionEndpoint(settings.ttsBaseUrl), trimmed(settings.sttModel));
}

function voiceApiConfig(settings, endpoint, model) {
    if (!endpoint || !model) return;
    const key = (settings.ttsKeyBaseUrl === normalizeTtsBaseUrl(settings.ttsBaseUrl) && settings.ttsKey) || '';
    // Пустой ключ разрешён для пользовательского API. У OpenRouter авторизация обязательна.
    if (!key && new URL(endpoint).hostname === 'openrouter.ai') return;
    return { endpoint, model, key };
}

function limitVoiceText(text) {
    return Array.from(text).slice(0, MAX_INPUT_CHARS).join('').trimEnd();
}

export function cleanVoiceText(text) {
    const cleaned = text.replace(/\p{RGI_Emoji}|\p{Extended_Pictographic}/gv, '')
        .replace(/!?(?:\[(?:[^\]]*)\])\([^\n)]*\)/g, match => match.startsWith('!') ? '' : match.slice(1, match.indexOf(']')))
        .replace(/<[^>]*>/g, ' ')
        .replace(/^[\t ]{0,3}(?:#{1,6}\s+|[-+>]\s+|\d+\.\s+|([-*_])(?:[ \t]*\1){2,}[ \t]*$)/gm, '')
        .replace(/\*|_|\x60|~|[\u200d\ufe0e\ufe0f]/gu, '')
        .replace(/\s+/gu, ' ').trim();
    return limitVoiceText(cleaned);
}

export function voiceEmotion(value) {
    const emotion = trimmed(value).match(/[\p{L}\p{M}-]+/gu)?.slice(0, 2).join(' ') ?? '';
    return emotion.slice(0, MAX_EMOTION_CHARS).trim();
}

export function voiceRequest(model, text, emo, profile) {
    const input = cleanVoiceText(text);
    if (!input) return;
    const request = { model, input, voice: profile.voice, response_format: supportsVoiceMp3(model) ? 'mp3' : 'pcm' };
    const emotion = voiceEmotion(emo);
    if (emotion && FISH.test(model)) request.input = limitVoiceText(`(${emotion}) ${input}`);
    else if (emotion && ELEVEN_TAGS.test(model)) request.input = limitVoiceText(`[${emotion}] ${input}`);
    else if (INSTRUCTIONS_FAMILIES.some(family => family.test(model))) {
        const instructions = [emotion && `Говори ${emotion}`, profile.style].filter(Boolean).join('. ');
        if (instructions) request.instructions = instructions;
    }
    const range = voiceSpeedRange(model);
    const speed = range && voiceSpeed(profile.speed, range);
    if (speed != null) request.speed = speed;
    return request;
}

export function pcmToWav(bytes, sampleRate = SPEECH_PCM_SAMPLE_RATE) {
    const dataBytes = bytes.length - bytes.length % PCM_SAMPLE_BYTES;
    const wav = new Uint8Array(WAV_HEADER_BYTES + dataBytes);
    const header = new DataView(wav.buffer);
    header.setUint32(0, 0x52494646); // RIFF
    header.setUint32(4, wav.length - 8, true);
    header.setUint32(8, 0x57415645); // WAVE
    header.setUint32(12, 0x666d7420); // fmt
    header.setUint32(16, 16, true);
    header.setUint16(20, 1, true); // PCM
    header.setUint16(22, 1, true); // моно
    header.setUint32(24, sampleRate, true);
    header.setUint32(28, sampleRate * PCM_SAMPLE_BYTES, true);
    header.setUint16(32, PCM_SAMPLE_BYTES, true);
    header.setUint16(34, PCM_SAMPLE_BYTES * 8, true);
    header.setUint32(36, 0x64617461); // data
    header.setUint32(40, dataBytes, true);
    wav.set(bytes.subarray(0, dataBytes), WAV_HEADER_BYTES);
    return wav;
}

function audioFileName(id, extension, textHash) {
    if (typeof id !== 'string' || !id || /[^a-z\d_-]/i.test(id)) return;
    if (textHash === undefined) return `svyaz-${id}.${extension}`;
    if (typeof textHash === 'string' && textHash.length === 16 && !/[^a-f\d]/.test(textHash)) {
        return `svyaz-${id}-speak-${textHash}.${extension}`;
    }
}

export function voiceFileName(id, extension = 'mp3', textHash) {
    if (SPEECH_FILE_EXTENSIONS.includes(extension)) return audioFileName(id, extension, textHash);
}

export function voiceNoteFileName(id, extension) {
    if (VOICE_NOTE_EXTENSIONS.includes(extension)) return audioFileName(id, extension);
}

export function speechAudioExtension(type) {
    const mime = type.split(';')[0].trim().toLowerCase();
    if (['audio/mpeg', 'audio/x-mpeg', 'audio/mp3', 'audio/x-mp3'].includes(mime)) return 'mp3';
    if (['audio/wav', 'audio/wave', 'audio/x-wav', 'audio/vnd.wave'].includes(mime)) return 'wav';
}

export function voiceNoteExtension(type) {
    const mime = type.split(';')[0].trim().toLowerCase();
    if (['audio/mp4', 'audio/m4a', 'audio/x-m4a', 'video/mp4'].includes(mime)) return 'm4a';
    if (mime.endsWith('/ogg')) return 'ogg';
    return speechAudioExtension(mime) ?? 'webm';
}

function matchingAudioUrl(value, id, origin, extensions, textHash) {
    if (!origin) return;
    for (const extension of extensions) {
        const name = audioFileName(id, extension, textHash);
        if (!name) return;
        const path = `/user/files/${name}`;
        if (value === path || value === origin + path) return origin + path;
    }
}

export function voiceFileUrl(value, id, origin, textHash) {
    return matchingAudioUrl(value, id, origin, SPEECH_FILE_EXTENSIONS, textHash);
}

export function storedVoiceUrl(value, origin) {
    if (typeof value !== 'string' || value.trim() !== value || !origin) return;
    const path = value.startsWith(origin + '/') ? value.slice(origin.length) : value;
    if (/^\/user\/files\/svyaz-[a-z\d_-]+\.(?:mp3|webm|ogg|wav|m4a)$/i.test(path)) return origin + path;
}

export function isSpeakableText(message) {
    const extra = message?.extra;
    if (!message || message.is_user || message.is_system || typeof message.mes !== 'string'
        || extra?.image || hasFileAttachments(message)) return false;
    const media = extra?.media;
    return (media == null || (Array.isArray(media) && !media.length)) && !voiceOf(message) && Boolean(cleanVoiceText(message.mes));
}

export function speakTextHash(text) {
    // FNV-1a по UTF-16 даёт одинаковый ключ кэша на HTTP и HTTPS.
    let hash = 0xcbf29ce484222325n;
    for (let index = 0; index < text.length; index += 1) {
        hash = BigInt.asUintN(64, (hash ^ BigInt(text.charCodeAt(index))) * 0x100000001b3n);
    }
    return hash.toString(16).padStart(16, '0');
}

export function voiceOf(message, origin) {
    const extra = message?.extra;
    const voice = extra?.svyazVoice;
    if (!voice || message.is_system || !VOICE_STATES.includes(voice.state)
        || typeof voice.text !== 'string' || !voice.text.trim()
        || (!message.is_user && voice.text !== message.mes)
        || extra.image || (Array.isArray(extra.files) ? extra.files.length : extra.files != null)) return;
    const media = extra.media;
    if (voice.state !== 'done') {
        if (media == null || (Array.isArray(media) && !media.length)) return voice;
        return;
    }
    if (message.is_user && (media == null || (Array.isArray(media) && !media.length))) {
        return { ...voice };
    }
    if (!Array.isArray(media) || media.length !== 1 || media[0]?.type !== 'audio') return;
    if (message.is_user ? media[0].source !== 'upload' && media[0].source !== 'generated' : media[0].source !== 'generated') return;
    const url = message.is_user
        ? matchingAudioUrl(media[0].url, extra.svyazId, origin, VOICE_NOTE_EXTENSIONS)
        : voiceFileUrl(media[0].url, extra.svyazId, origin);
    if (url) return { ...voice, url };
}

export function voiceHistoryText(view) {
    return view.voice ? `[голосовое: ${view.text}]` : view.text;
}

export function debitVoice(spend, limit, now = Date.now()) {
    const day = dayKey(now);
    const count = spend?.day === day && Number.isSafeInteger(spend.count) && spend.count >= 0 ? spend.count : 0;
    if (count < limit) return { day, count: count + 1 };
}
