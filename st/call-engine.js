// Движок голосовых звонков: логика ответа с задержкой гудков, TTS / SpeechSynthesis и ИИ-реплики.
import { voiceConfig, voiceRequest, cleanVoiceText } from '../core/voice.js';
import { buildCharacterDigest, buildCallTurnPrompt, parseCallPacket, matchesCallStory } from '../core/story.js';
import { synthesizeSpeech } from './voice.js';
import { getCtx, getSettings, warn } from './ctx.js';
import { generateReply } from './generate.js';
import { getStory } from './story-storage.js';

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
        onRequestStart: () => {
            if (!character?.avatar || !story) return true;
            const current = getStory(character.avatar, character.name);
            return matchesCallStory(current, story) && !current.playerDead && !current.ending;
        },
    });
    if (raw === null) return null;
    return parseCallPacket(raw, npc?.name || character?.name || '');
}
