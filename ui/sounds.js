// Звуковые уведомления и эффекты тем: оригинальные MP3 для Telegram / VK / Cyberpunk / Fears to Fathom + уникальный синтез для остальных 6 тем.

const SAMPLE_URLS = Object.freeze({
    telegram: new URL('../assets/sounds/telegram-notify.mp3', import.meta.url).href,
    vk: new URL('../assets/sounds/vk-notify.mp3', import.meta.url).href,
    cyberpunk: new URL('../assets/sounds/cyberpunk-notify.mp3', import.meta.url).href,
    f2f: new URL('../assets/sounds/f2f-notify.mp3', import.meta.url).href,
});

const audioPool = new Map();
let audioCtx = null;

function ctx() {
    if (typeof window === 'undefined') return null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!audioCtx) {
        try { audioCtx = new AC(); } catch { return null; }
    }
    if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
    }
    return audioCtx;
}

function tone(c, freq, delay, dur, type = 'sine', peak = 0.08, slideTo = null) {
    const t0 = c.currentTime + delay;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(peak, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(c.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
}

function noiseBurst(c, delay = 0, dur = 0.09, peak = 0.045, filterType = 'bandpass', freq = 1600, q = 1.4) {
    const t0 = c.currentTime + delay;
    const len = Math.max(128, Math.floor(c.sampleRate * dur));
    const buf = c.createBuffer(1, len, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i += 1) data[i] = (Math.random() * 2 - 1);
    const src = c.createBufferSource();
    src.buffer = buf;
    const filter = c.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq, t0);
    filter.Q.setValueAtTime(q, t0);
    const gain = c.createGain();
    gain.gain.setValueAtTime(peak, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(c.destination);
    src.start(t0);
}

function synthNotifyFallback(c, themeId, urgent) {
    switch (themeId) {
    case 'cyberpunk':
        tone(c, urgent ? 980 : 780, 0, 0.06, 'sawtooth', 0.035, 1380);
        tone(c, 1560, 0.065, 0.09, 'sine', 0.05);
        break;
    case 'f2f':
        tone(c, 1180, 0, 0.08, 'sine', 0.055);
        tone(c, 880, 0.09, 0.14, 'triangle', 0.05);
        break;
    case 'metro':
        // Пш-ш рации + щелчки Гейгера + военный позывной «Спарты»
        noiseBurst(c, 0, 0.075, 0.045, 'bandpass', 1500, 1.4);
        noiseBurst(c, 0.025, 0.012, 0.055, 'highpass', 2600, 1.0);
        tone(c, 1120, 0.05, 0.07, 'sine', 0.05);
        if (urgent) noiseBurst(c, 0.11, 0.012, 0.05, 'highpass', 2400, 1.0);
        noiseBurst(c, 0.13, 0.06, 0.035, 'bandpass', 1700, 1.5);
        break;
    case 'bunker':
        // Щелчок реле + телеметрия Убежища
        noiseBurst(c, 0, 0.014, 0.04, 'highpass', 2200, 1.0);
        tone(c, 820, 0.02, 0.045, 'square', 0.03);
        tone(c, 1240, 0.075, 0.055, 'square', 0.032);
        if (urgent) tone(c, 820, 0.14, 0.07, 'square', 0.03);
        break;
    case 'tlou':
        // Низкий перебор акустической гитары (D3 -> A3 -> F3)
        tone(c, 146.8, 0, 0.24, 'triangle', 0.07, 145);
        tone(c, 220, 0.09, 0.22, 'sine', 0.055);
        tone(c, 174.6, 0.21, 0.28, 'triangle', 0.065);
        break;
    case 'medieval':
        // Шелест пергамента + латунный колокольчик / лютня
        noiseBurst(c, 0, 0.055, 0.025, 'highpass', 2800, 0.8);
        tone(c, 392, 0.03, 0.16, 'triangle', 0.055);
        tone(c, 784, 0.03, 0.14, 'sine', 0.025);
        tone(c, 493.9, 0.12, 0.18, 'triangle', 0.05);
        if (urgent) tone(c, 587.3, 0.22, 0.24, 'sine', 0.05);
        break;
    case 'mystic':
        // Кристальный арпеджио-перезвон арфы и целесты
        tone(c, 523.25, 0, 0.24, 'sine', 0.045);
        tone(c, 659.25, 0.055, 0.24, 'sine', 0.042);
        tone(c, 783.99, 0.11, 0.26, 'sine', 0.042);
        tone(c, 1046.5, 0.165, 0.30, 'sine', 0.038);
        tone(c, 1567.98, 0.22, 0.32, 'sine', 0.022);
        break;
    case 'duskwood':
        // Зашифрованный цифровой хакерский сигнал + низкий импульс
        tone(c, 680, 0, 0.05, 'triangle', 0.045, 1020);
        tone(c, 1360, 0.07, 0.09, 'sine', 0.045);
        break;
    case 'silenthill':
        // Радиопомехи в тумане + тревожный диссонанс
        noiseBurst(c, 0, 0.12, 0.05, 'bandpass', 1100, 2.2);
        tone(c, 185, 0.02, 0.25, 'sine', 0.04);
        tone(c, 196, 0.02, 0.25, 'sine', 0.035);
        break;
    case 'novella':
        // Нежное романтичное фортепиано / шкатулка
        tone(c, 587.33, 0, 0.18, 'sine', 0.045);
        tone(c, 739.99, 0.07, 0.19, 'sine', 0.045);
        tone(c, 880, 0.14, 0.22, 'sine', 0.042);
        tone(c, 1174.66, 0.21, 0.26, 'sine', 0.03);
        break;
    case 'vk':
        tone(c, 587, 0, 0.07, 'sine', 0.055);
        tone(c, 880, 0.06, 0.12, 'sine', 0.055);
        break;
    case 'tavern':
        // Тёплый деревянный маримба-поп
        tone(c, 440, 0, 0.09, 'triangle', 0.055);
        tone(c, 659.25, 0.06, 0.13, 'sine', 0.05);
        break;
    default:
        tone(c, 660, 0, 0.07, 'sine', 0.055);
        tone(c, 920, 0.06, 0.12, 'sine', 0.055);
        break;
    }
}

function playMp3Notification(themeId, c, urgent) {
    const url = SAMPLE_URLS[themeId];
    if (!url || typeof Audio === 'undefined') return false;
    try {
        let base = audioPool.get(themeId);
        if (!base) {
            base = new Audio(url);
            base.preload = 'auto';
            audioPool.set(themeId, base);
        }
        const player = base.cloneNode(true);
        player.volume = urgent ? 0.8 : 0.65;
        const p = player.play();
        if (p && typeof p.catch === 'function') {
            p.catch(() => { if (c) synthNotifyFallback(c, themeId, urgent); });
        }
        return true;
    } catch {
        return false;
    }
}

export function playUiSound(themeId = 'telegram', kind = 'incoming', enabled = true) {
    if (!enabled) return;
    const c = ctx();
    try {
        if (kind === 'incoming' || kind === 'notify') {
            const urgent = kind === 'notify';
            if (SAMPLE_URLS[themeId] && playMp3Notification(themeId, c, urgent)) return;
            if (c) synthNotifyFallback(c, themeId, urgent);
            return;
        }
        if (!c) return;
        if (kind === 'tap') {
            if (themeId === 'bunker') tone(c, 920, 0, 0.025, 'square', 0.025);
            else if (themeId === 'metro') noiseBurst(c, 0, 0.03, 0.03);
            else if (themeId === 'f2f') tone(c, 320, 0, 0.025, 'sine', 0.03, 220);
            else if (themeId === 'mystic') tone(c, 988, 0, 0.06, 'sine', 0.025);
            else tone(c, 520, 0, 0.03, 'triangle', 0.035);
            return;
        }
        if (kind === 'sent') {
            if (themeId === 'metro') {
                tone(c, 1250, 0, 0.025, 'square', 0.03);
                noiseBurst(c, 0.02, 0.055, 0.035);
            } else if (themeId === 'cyberpunk') {
                tone(c, 740, 0, 0.05, 'sawtooth', 0.028, 1180);
            } else if (themeId === 'f2f') {
                tone(c, 420, 0, 0.04, 'sine', 0.038, 660);
            } else if (themeId === 'medieval') {
                tone(c, 392, 0, 0.09, 'triangle', 0.05, 330);
            } else if (themeId === 'mystic') {
                tone(c, 784, 0, 0.09, 'sine', 0.035);
                tone(c, 1174, 0.04, 0.11, 'sine', 0.025);
            } else if (themeId === 'bunker') {
                tone(c, 1080, 0, 0.04, 'square', 0.03);
            } else {
                tone(c, 640, 0, 0.06, 'sine', 0.05, 780);
            }
            return;
        }
        if (kind === 'open') {
            if (themeId === 'cyberpunk') {
                tone(c, 480, 0, 0.07, 'sawtooth', 0.03, 960);
                tone(c, 1320, 0.07, 0.09, 'sine', 0.04);
            } else if (themeId === 'f2f') {
                tone(c, 98, 0, 0.22, 'sine', 0.05, 72);
                noiseBurst(c, 0.03, 0.08, 0.015, 'lowpass', 700, 0.8);
            } else if (themeId === 'metro') {
                noiseBurst(c, 0, 0.08, 0.04);
                tone(c, 880, 0.06, 0.06, 'sine', 0.04);
            } else if (themeId === 'bunker') {
                tone(c, 620, 0, 0.05, 'square', 0.03);
                tone(c, 930, 0.06, 0.07, 'square', 0.03);
            } else if (themeId === 'medieval') {
                tone(c, 330, 0, 0.14, 'triangle', 0.05);
                tone(c, 495, 0.07, 0.18, 'sine', 0.045);
            } else if (themeId === 'mystic') {
                tone(c, 523, 0, 0.14, 'sine', 0.04);
                tone(c, 784, 0.06, 0.18, 'sine', 0.038);
                tone(c, 1046, 0.12, 0.2, 'sine', 0.03);
            } else {
                tone(c, 460, 0, 0.08, 'sine', 0.045);
                tone(c, 690, 0.055, 0.11, 'sine', 0.045);
            }
        }
    } catch {
        // звук необязателен
    }
}
