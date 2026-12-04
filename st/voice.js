import { debitVoice, supportsVoiceMp3, voiceConfig, voiceFileName, voiceFileUrl, voiceModel, voiceRequest,
    VOICE_FORMAT_ERROR } from '../core/voice.js';
import { accountKey, checkProactiveAccount } from './account.js';
import { withBrowserLock } from './browser-lock.js';
import { getCtx, refreshVoiceSettings, voiceSettingsCurrent, log } from './ctx.js';

const SPEECH_TIMEOUT_MS = 60_000;
const UPLOAD_TIMEOUT_MS = 20_000;
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const BASE64_CHUNK_BYTES = 8192;
const MAX_LOCAL_VOICES = 8;
const activeVoices = new Set();
const localVoices = new Map();
let channel;

function voiceChannel() {
    if (globalThis.window && globalThis.BroadcastChannel) channel ??= new BroadcastChannel(accountKey('svyaz-voices'));
    return channel;
}

export function listenVoiceChanges(callback, signal) {
    voiceChannel()?.addEventListener('message', ({ data }) => callback(data), { signal });
}

export function notifyVoiceChange(avatar) {
    voiceChannel()?.postMessage(avatar);
}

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
    if (!voiceSettingsCurrent(settings) || !supportsVoiceMp3(voiceModel(settings, avatar))) return false;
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
        if (!/^audio\//i.test(response.headers.get('content-type') ?? '')) {
            throw new VoiceError('В ответе API нет аудио.');
        }
        if (Number(response.headers.get('content-length')) > MAX_AUDIO_BYTES) {
            throw new VoiceError('Неподходящий размер аудио.');
        }
        const blob = await response.blob();
        if (!blob.size || blob.size > MAX_AUDIO_BYTES) throw new VoiceError('Неподходящий размер аудио.');
        return blob;
    } catch (error) {
        if (controller.signal.aborted) throw new VoiceError('Истекло время ожидания аудио.');
        // Произвольные ошибки fetch и тело ответа могут содержать ключ или текст сообщения.
        if (error instanceof VoiceError) throw error;
        throw new VoiceError('Не удалось получить аудио от API.');
    } finally {
        clearTimeout(timer);
    }
}

export class VoiceError extends Error {}

export async function requestVoice(avatar, text, emotion, canStart) {
    let reserving;
    try {
        reserving = await withBrowserLock('svyaz-voice-spend', 'voice-spend', async () => {
            const settings = await refreshVoiceSettings().catch(() => {
                throw new VoiceError('Не удалось подтвердить актуальные настройки голосовых.');
            });
            if (!supportsVoiceMp3(voiceModel(settings, avatar))) throw new VoiceError(VOICE_FORMAT_ERROR);
            const config = voiceConfig(settings, avatar);
            if (!config) throw new VoiceError('Проверьте настройки голосовых и лимит.');
            const request = voiceRequest(config.model, text, emotion, config.profile);
            if (!request) throw new VoiceError('В сообщении нет текста для озвучивания.');
            if (canStart && !await canStart()) throw new VoiceError('Сообщение изменилось или удалено.');
            if (!voiceSettingsCurrent(settings)) throw new VoiceError('Настройки голосовых изменились.');
            const storageKey = accountKey('svyaz-voice-spend');
            const next = debitVoice(readSpend(storageKey), config.limit);
            if (!next) return;
            localStorage.setItem(storageKey, JSON.stringify(next));
            const audio = synthesizeSpeech(config, request);
            // Учет окончен, блокировка освобождается до получения звука.
            void audio.catch(() => {});
            return { audio };
        }, { required: true });
    } catch (error) {
        if (error instanceof VoiceError) throw error;
        throw new VoiceError('Не удалось подготовить синтез голосового.');
    }
    if (!reserving) throw new VoiceError('Лимит голосовых на сегодня исчерпан или учёт недоступен.');
    return reserving.audio;
}

async function audioBase64(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const chunks = [];
    for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK_BYTES) {
        chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + BASE64_CHUNK_BYTES)));
    }
    return btoa(chunks.join(''));
}

export async function uploadVoice(id, blob, ext = 'mp3') {
    const name = voiceFileName(id, ext);
    if (!name) return;
    await checkProactiveAccount(getCtx());
    const response = await fetch('/api/files/upload', {
        method: 'POST', headers: getCtx().getRequestHeaders(),
        body: JSON.stringify({ name, data: await audioBase64(blob) }),
        signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS), redirect: 'error', mode: 'same-origin',
    });
    if (!response.ok) return;
    const { path } = await response.json();
    if (voiceFileUrl(path, id, location.origin, ext)) return `/user/files/${name}`;
}

export async function uploadUserVoice(id, blob) {
    if (!blob) return null;
    const mime = String(blob.type || '').toLowerCase();
    const ext = mime.includes('ogg') ? 'ogg' : mime.includes('wav') ? 'wav' : mime.includes('mp3') || mime.includes('mpeg') ? 'mp3' : 'webm';
    const url = await uploadVoice(id, blob, ext);
    return url ? { url, ext } : null;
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
