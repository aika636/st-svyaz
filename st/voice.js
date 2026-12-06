import { debitVoice, pcmToWav, speechAudioExtension, sttConfig, transcriptionText, voiceConfig, voiceFileName, voiceFileUrl,
    voiceNoteExtension, voiceNoteFileName, voiceRequest } from '../core/voice.js';
import { accountKey, checkProactiveAccount } from './account.js';
import { withBrowserLock } from './browser-lock.js';
import { newMessageId } from './chatstore.js';
import { getCtx, getSettings, refreshVoiceSettings, voiceSettingsCurrent, log } from './ctx.js';

const SPEECH_TIMEOUT_MS = 60_000;
const TRANSCRIPTION_TIMEOUT_MS = 30_000;
export const MAX_TRANSCRIPTION_BYTES = 24 * 1024 * 1024;
const UPLOAD_TIMEOUT_MS = 20_000;
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const BASE64_CHUNK_BYTES = 8192;
const MAX_LOCAL_VOICES = 8;
const activeVoices = new Set();
const localVoices = new Map();
const localSpeeches = new Map();
export const isVoiceRunningHere = id => activeVoices.has(id);

export async function withVoiceJob(id, work) {
    if (activeVoices.has(id)) return null;
    activeVoices.add(id);
    try {
        return await withBrowserLock(`svyaz-voice:${id}`, 'voices', work, { ifAvailable: true, required: true });
    } finally {
        activeVoices.delete(id);
    }
}

function readSpend(storageKey) {
    const raw = localStorage.getItem(storageKey);
    try {
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

export function voiceAvailable(settings, avatar) {
    if (!voiceSettingsCurrent(settings)) return false;
    const config = voiceConfig(settings, avatar);
    if (!config) return false;
    try {
        return Boolean(debitVoice(readSpend(accountKey('svyaz-voice-spend')), config.limit));
    } catch {
        return false;
    }
}

export async function synthesizeSpeech(config, request) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SPEECH_TIMEOUT_MS);
    try {
        const headers = { 'Content-Type': 'application/json' };
        if (config.key) headers.Authorization = `Bearer ${config.key}`;
        const response = await fetch(config.endpoint, {
            method: 'POST', headers, body: JSON.stringify(request), signal: controller.signal,
            redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
        });
        if (!response.ok) throw new VoiceError(`API вернул HTTP ${response.status}.`);
        const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
        const extension = speechAudioExtension(type);
        const rawPcm = !extension && request.response_format === 'pcm'
            && ['', 'audio/pcm', 'audio/x-pcm', 'audio/raw', 'application/octet-stream'].includes(type);
        if (!extension && !rawPcm) {
            throw new VoiceError('В ответе API нет аудио.');
        }
        if (Number(response.headers.get('content-length')) > MAX_AUDIO_BYTES) {
            throw new VoiceError('Неподходящий размер аудио.');
        }
        const blob = await response.blob();
        if (!blob.size || blob.size > MAX_AUDIO_BYTES) throw new VoiceError('Неподходящий размер аудио.');
        if (extension) return blob;
        if (blob.size < 2) throw new VoiceError('Неподходящий размер аудио.');
        return new Blob([pcmToWav(new Uint8Array(await blob.arrayBuffer()))], { type: 'audio/wav' });
    } catch (error) {
        if (controller.signal.aborted) throw new VoiceError('Истекло время ожидания аудио.');
        // Произвольные ошибки fetch и тело ответа могут содержать ключ или текст сообщения.
        if (error instanceof VoiceError) throw error;
        throw new VoiceError('Не удалось получить аудио от API.');
    } finally {
        clearTimeout(timer);
    }
}

export async function requestTranscription(blob, language, expected, signal) {
    if (signal.aborted) return;
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, TRANSCRIPTION_TIMEOUT_MS);
    const requestSignal = controller.signal;
    try {
        const saved = await refreshVoiceSettings(requestSignal);
        const config = sttConfig(saved);
        if (!config || !getSettings().enabled || !voiceSettingsCurrent(saved)
            || config.endpoint !== expected.endpoint || config.key !== expected.key || config.model !== expected.model) return;
        const body = new FormData();
        body.append('file', blob, 'voice.' + voiceNoteExtension(blob.type));
        body.append('model', config.model);
        if (language) body.append('language', language);
        const headers = config.key ? { Authorization: `Bearer ${config.key}` } : {};
        if (requestSignal.aborted) return;
        const response = await fetch(config.endpoint, {
            method: 'POST', headers, body, signal: requestSignal,
            redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
        });
        if (!response.ok) return;
        const text = transcriptionText(await response.json());
        if (!requestSignal.aborted) return text;
    } catch { /* Пользователю показывается короткое сообщение без ответа сервера. */ }
    finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
    }
}

export class VoiceError extends Error {}

async function reserveVoice(avatar, text, emotion, checkMessage) {
    let reserving;
    try {
        reserving = await withBrowserLock('svyaz-voice-spend', 'voice-spend', async () => {
            const settings = await refreshVoiceSettings().catch(() => {
                throw new VoiceError('Не удалось подтвердить актуальные настройки голосовых.');
            });
            const config = voiceConfig(settings, avatar);
            if (!config) throw new VoiceError('Проверьте настройки голосовых и лимит.');
            const request = voiceRequest(config.model, text, emotion, config.profile);
            if (!request) throw new VoiceError('В сообщении нет текста для озвучивания.');
            const target = checkMessage ? await checkMessage() : true;
            if (!target) throw new VoiceError('Сообщение изменилось или удалено.');
            if (target.url) return { target };
            if (!voiceSettingsCurrent(settings)) throw new VoiceError('Настройки голосовых изменились.');
            const storageKey = accountKey('svyaz-voice-spend');
            const next = debitVoice(readSpend(storageKey), config.limit);
            if (!next) return;
            localStorage.setItem(storageKey, JSON.stringify(next));
            const audio = synthesizeSpeech(config, request);
            // Учет окончен, блокировка освобождается до получения звука.
            void audio.catch(() => {});
            return { audio, target };
        }, { required: true });
    } catch (error) {
        if (error instanceof VoiceError) throw error;
        throw new VoiceError('Не удалось подготовить синтез голосового.');
    }
    if (!reserving) throw new VoiceError('Лимит голосовых на сегодня исчерпан или учёт недоступен.');
    return reserving;
}

export async function requestVoice(avatar, text, emotion, canStart) {
    const { audio } = await reserveVoice(avatar, text, emotion, canStart);
    return audio;
}

async function audioBase64(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const chunks = [];
    for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK_BYTES) {
        chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + BASE64_CHUNK_BYTES)));
    }
    return btoa(chunks.join(''));
}

export async function uploadVoice(id, blob, textHash) {
    const extension = speechAudioExtension(blob.type);
    if (!extension) return;
    return uploadAudio(voiceFileName(id, extension, textHash), blob);
}

export async function uploadUserVoice(id, blob) {
    if (!blob) return null;
    const ext = voiceNoteExtension(blob.type);
    const url = await uploadAudio(voiceNoteFileName(id, ext), blob);
    return url ? { url, ext } : null;
}

async function uploadAudio(name, blob) {
    if (!name) return;
    await checkProactiveAccount(getCtx());
    const response = await fetch('/api/files/upload', {
        method: 'POST', headers: getCtx().getRequestHeaders(),
        body: JSON.stringify({ name, data: await audioBase64(blob) }),
        signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS), redirect: 'error', mode: 'same-origin',
    });
    if (!response.ok) return;
    const { path } = await response.json();
    const expected = `/user/files/${name}`;
    if (path === expected || path === location.origin + expected) return expected;
}

export async function speakMessage(conv, view) {
    const jobId = view.speakId ?? JSON.stringify([conv.key, view.id]);
    const job = await withVoiceJob(jobId, async () => {
        const target = await conv.readSpeak(view);
        if (!target) throw new VoiceError('Сообщение изменилось или удалено.');
        const { textHash } = target;
        const cacheKey = accountKey(JSON.stringify([conv.key, jobId, view.speakSendDate, textHash]));
        if (target.url) {
            localSpeeches.delete(cacheKey);
            return target.url;
        }
        let audio = localSpeeches.get(cacheKey);
        if (!audio) {
            const reserved = await reserveVoice(conv.avatar, view.text, '', () => conv.readSpeak(view));
            if (reserved.target.url) return reserved.target.url;
            audio = { fileId: newMessageId(), blob: await reserved.audio };
            if (localSpeeches.size >= MAX_LOCAL_VOICES) localSpeeches.delete(localSpeeches.keys().next().value);
            localSpeeches.set(cacheKey, audio);
        }
        if (!audio.path) {
            const current = await conv.readSpeak(view);
            if (!current) throw new VoiceError('Сообщение изменилось или удалено.');
            if (current.url) {
                localSpeeches.delete(cacheKey);
                return current.url;
            }
            audio.path = await uploadVoice(audio.fileId, audio.blob, textHash).catch(() => undefined);
            if (!audio.path) throw new VoiceError('Не удалось загрузить озвучку в файлы SillyTavern.');
        }
        const url = await conv.saveSpeak(view, audio.fileId, audio.path);
        if (!url) throw new VoiceError('Сообщение изменилось или удалено.');
        localSpeeches.delete(cacheKey);
        return url;
    });
    if (!job) throw new VoiceError('Озвучивание уже выполняется или блокировка недоступна.');
    return job;
}

function forgetLocalVoice(id) {
    const previous = localVoices.get(id);
    if (!previous) return;
    if (previous.url) URL.revokeObjectURL(previous.url);
    localVoices.delete(id);
}

function keepLocalVoice(id, voice, { blob, path }) {
    forgetLocalVoice(id);
    if (localVoices.size >= MAX_LOCAL_VOICES) forgetLocalVoice(localVoices.keys().next().value);
    const url = blob ? URL.createObjectURL(blob) : undefined;
    localVoices.set(id, { text: voice.text, emo: voice.emo, attemptId: voice.attemptId, blob, path, url });
}

export function localVoiceRecovery(view) {
    const local = localVoices.get(view.id);
    if (local && view.text === local.text && view.voice?.emo === local.emo
        && view.voice?.attemptId === local.attemptId) return local;
}

export function localVoiceUrl(view) {
    const local = localVoiceRecovery(view);
    if (local) return local.url || voiceFileUrl(local.path, view.id, location.origin);
}

export async function completeVoice(conv, message, recovery) {
    const { svyazId: id, svyazVoice: voice } = message.extra;
    const canStart = () => conv.canStartVoice(message);
    let { blob, path } = recovery ?? {};
    try {
        if (!await canStart()) return;
        if (!blob && !path) blob = await requestVoice(conv.avatar, voice.text, voice.emo, canStart);
        if (!path) {
            if (!await canStart()) return;
            path = await uploadVoice(id, blob);
        }
    } catch {
        if (!blob && !path) log('синтез голосового завершился ошибкой');
    }
    if (blob && !path) log('голосовое не сохранено в файлы SillyTavern');
    try {
        const wrote = await conv.finishVoice(message, path);
        if (!wrote) return;
        if (path) forgetLocalVoice(id);
        else if (blob) keepLocalVoice(id, voice, { blob });
    } catch {
        const refreshed = await conv.refresh().catch(() => false);
        const view = refreshed && conv.views().find(view => view.id === id);
        if (path && view?.voice?.url === voiceFileUrl(path, id, location.origin)) {
            forgetLocalVoice(id);
            return;
        }
        // Даже при недоступном ST держим результат только для снимка этой попытки.
        keepLocalVoice(id, voice, { blob, path });
        log('результат голосового не записан в переписку');
    }
}
