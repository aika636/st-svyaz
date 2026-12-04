// Движок голосовых звонков: логика ответа с задержкой гудков, TTS / SpeechSynthesis и ИИ-реплики.
import { voiceConfig, voiceRequest, cleanVoiceText } from '../core/voice.js';
import { buildCharacterDigest, buildCallTurnPrompt, parseCallPacket } from '../core/story.js';
import { synthesizeSpeech } from './voice.js';
import { getCtx, getSettings, warn } from './ctx.js';
import { generateReply } from './generate.js';

function randInt(min, max) {
    return Math.floor(min + Math.random() * (max - min + 1));
}

/**
 * Решает, ответит ли собеседник на звонок и сколько будут идти гудки.
 * Никогда не соединяет мгновенно — всегда есть живые гудки перед ответом или отбоем.
 */
export function decideCallPickup({ npc = null, isMain = false, attempt = 1 } = {}) {
    if (npc?.state === 'dead') {
        return { outcome: 'unavailable', ringMs: 4200, reason: 'Абонент вне зоны действия сети' };
    }
    if (npc?.state === 'blocked') {
        return { outcome: 'declined', ringMs: 1900, reason: 'Вызов сброшен · Вы в чёрном списке' };
    }
    if (isMain) {
        return { outcome: 'answer', ringMs: randInt(2300, 4100), reason: '' };
    }

    const baseByWill = {
        eager: 0.92,
        normal: 0.80,
        reluctant: 0.52,
        hostile: 0.38,
    };
    let chance = baseByWill[npc?.willingness || 'normal'] ?? 0.80;
    if (npc?.state === 'restricted') chance = Math.min(chance, 0.45);
    if (npc?.lastIgnored) chance = Math.min(0.95, chance + 0.22);
    if (attempt > 1) chance = Math.min(0.96, chance + (attempt - 1) * 0.25);

    if (Math.random() <= chance) {
        const ringMs = (npc?.willingness === 'reluctant' || npc?.state === 'restricted')
            ? randInt(3600, 5600)
            : randInt(2400, 4600);
        return { outcome: 'answer', ringMs, reason: '' };
    }

    if (npc?.willingness === 'hostile') {
        return { outcome: 'declined', ringMs: randInt(2200, 3400), reason: `${npc.name} сбросил(а) вызов` };
    }
    return { outcome: 'no_answer', ringMs: randInt(4800, 6400), reason: 'Абонент не берёт трубку' };
}

function speakWithBrowserSpeech(cleanText) {
    const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
    const Utterance = typeof window !== 'undefined' ? window.SpeechSynthesisUtterance : null;
    if (!synth || !Utterance || !cleanText) return null;

    let cancelled = false;
    let fallbackTimer = 0;
    let doneResolve;
    const done = new Promise(resolve => { doneResolve = resolve; });
    const finish = () => {
        clearTimeout(fallbackTimer);
        doneResolve?.();
        doneResolve = null;
    };

    try {
        try { synth.cancel(); } catch { /* ignore */ }
        const utter = new Utterance(cleanText);
        utter.lang = 'ru-RU';
        utter.rate = 1.04;
        const voices = synth.getVoices?.() || [];
        const ruVoice = voices.find(v => /^ru/i.test(v.lang));
        if (ruVoice) utter.voice = ruVoice;
        utter.onend = finish;
        utter.onerror = finish;
        const maxWait = Math.min(12000, Math.max(1800, cleanText.length * 85));
        fallbackTimer = setTimeout(() => {
            if (!cancelled) finish();
        }, maxWait);
        synth.speak(utter);
    } catch {
        finish();
    }

    return {
        mode: 'browser',
        done,
        stop: () => {
            cancelled = true;
            try { synth.cancel(); } catch { /* ignore */ }
            finish();
        },
    };
}

/**
 * Озвучивает реплику персонажа в звонке:
 * 1) через настроенную TTS-модель; 2) через SpeechSynthesis браузера; 3) тихий таймер.
 */
export async function speakCallLine({ avatar = '', text = '', emo = 'neutral', soundEnabled = true } = {}) {
    const clean = cleanVoiceText(String(text || '').trim()) || String(text || '').trim();
    const estMs = Math.min(4800, Math.max(1200, clean.length * 46));

    const silentPlayback = () => {
        let timer = 0;
        let resolveFn;
        const done = new Promise(resolve => {
            resolveFn = resolve;
            timer = setTimeout(resolve, estMs);
        });
        return {
            mode: 'silent',
            done,
            stop: () => { clearTimeout(timer); resolveFn?.(); },
        };
    };

    if (!soundEnabled || !clean) return silentPlayback();

    const settings = getSettings();
    const cfg = avatar ? voiceConfig(settings, avatar) : null;
    if (cfg && typeof Audio !== 'undefined') {
        try {
            const req = voiceRequest(cfg.model, clean, emo, cfg.profile);
            if (req) {
                const blob = await synthesizeSpeech(cfg, req);
                const url = URL.createObjectURL(blob);
                const audio = new Audio(url);
                let stopped = false;
                let doneResolve;
                let safetyTimer = 0;
                const cleanup = () => {
                    clearTimeout(safetyTimer);
                    try { audio.pause(); } catch { /* ignore */ }
                    URL.revokeObjectURL(url);
                    doneResolve?.();
                    doneResolve = null;
                };
                const done = new Promise(resolve => {
                    doneResolve = resolve;
                    audio.addEventListener('ended', cleanup, { once: true });
                    audio.addEventListener('error', cleanup, { once: true });
                    safetyTimer = setTimeout(cleanup, 30000);
                });
                await audio.play().catch(() => { if (!stopped) cleanup(); });
                return {
                    mode: 'tts',
                    done,
                    stop: () => {
                        stopped = true;
                        cleanup();
                    },
                };
            }
        } catch (e) {
            warn('TTS в звонке недоступен, переключаюсь на голос браузера:', e?.message || e);
        }
    }

    const browser = speakWithBrowserSpeech(clean);
    if (browser) return browser;
    return silentPlayback();
}

/** Запрашивает одну живую устную реплику персонажа или НПС во время телефонного звонка. */
export async function requestCallTurn({
    character,
    npc = null,
    story = null,
    mainViews = [],
    callHistory = [],
    userLine = '',
    isOpening = false,
    wasIgnoringSms = false,
}) {
    const ctx = getCtx();
    const settings = getSettings();
    const digest = buildCharacterDigest(ctx, character, mainViews);
    const messages = buildCallTurnPrompt({
        character,
        npc,
        story,
        digest,
        callHistory,
        userLine,
        isOpening,
        wasIgnoringSms,
    });
    const raw = await generateReply(messages, {
        profileId: settings.profileId,
        maxTokens: 1200,
        lowReasoning: true,
        charName: npc?.name || character?.name || 'Собеседник',
        userName: digest.userName,
    });
    return parseCallPacket(raw, npc?.name || character?.name || '');
}
