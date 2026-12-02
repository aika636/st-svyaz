import { openScreen } from '../ui/screen.js';
import { mountSettingsPanel } from '../ui/settings-panel.js';
import { requestVoice } from '../st/voice.js';

const MOCK_SPEECH_PATH = '/mock/audio/speech';
const AVATAR = 'anya.png';
const SAMPLE_SECONDS = 7;
const AVATAR_URL = 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#758f9e"/><circle cx="32" cy="24" r="13" fill="#ecddd2"/><ellipse cx="32" cy="59" rx="23" ry="17" fill="#ecddd2"/></svg>',
);

function sampleAudio() {
    const sampleRate = 8000;
    const bytesPerSample = 2;
    const headerSize = 44;
    const sampleCount = sampleRate * SAMPLE_SECONDS;
    const buffer = new ArrayBuffer(headerSize + sampleCount * bytesPerSample);
    const data = new DataView(buffer);
    data.setUint32(0, 0x52494646);
    data.setUint32(4, buffer.byteLength - 8, true);
    data.setUint32(8, 0x57415645);
    data.setUint32(12, 0x666d7420);
    data.setUint32(16, 16, true);
    data.setUint16(20, 1, true);
    data.setUint16(22, 1, true);
    data.setUint32(24, sampleRate, true);
    data.setUint32(28, sampleRate * bytesPerSample, true);
    data.setUint16(32, bytesPerSample, true);
    data.setUint16(34, bytesPerSample * 8, true);
    data.setUint32(36, 0x64617461);
    data.setUint32(40, sampleCount * bytesPerSample, true);
    for (let index = 0; index < sampleCount; index += 1) {
        const time = index / sampleRate;
        const tone = Math.sin(time * 2 * Math.PI * 330);
        const envelope = Math.max(0, Math.sin(time * Math.PI * 2)) ** 2;
        data.setInt16(headerSize + index * bytesPerSample, Math.round(1200 * tone * envelope), true);
    }
    return new Blob([buffer], { type: 'audio/wav' });
}

const context = {
    extensionSettings: {
        Svyaz: {
            voiceEnabled: true,
            ttsBaseUrl: new URL('../mock', location.href).href,
            ttsModel: 'sample/model',
            voices: { [AVATAR]: { voice: 'sample-voice', speed: 1.05 } },
        },
    },
    characters: [{ name: 'Аня', avatar: AVATAR }],
    characterId: 0,
    getRequestHeaders: () => ({}),
    saveSettingsDebounced() {},
};

const sample = sampleAudio();
const sampleUrl = URL.createObjectURL(sample);
const originalFetch = window.fetch;
window.SillyTavern = { getContext: () => context };
window.fetch = (input, options) => {
    const url = new URL(input, location.href);
    if (url.origin === location.origin && url.pathname === MOCK_SPEECH_PATH) {
        return new Promise(resolve => setTimeout(() => resolve(new Response(sample)), 700));
    }
    if (url.origin === location.origin && url.pathname === '/api/settings/get') {
        return Promise.resolve(Response.json({ settings: JSON.stringify({ extension_settings: context.extensionSettings }) }));
    }
    if (url.origin === location.origin && url.pathname === '/settings.html') return originalFetch(input, options);
    throw new Error('В предпросмотре доступны только локальные моки.');
};

function openChat() {
    const now = Date.now();
    const text = 'Я уже у моста. Тут тихо, слышно только воду. Приходи, как освободишься.';
    let views = [
        { id: 'out', isUser: true, ts: now, text: 'Ты на месте?' },
        { id: 'done', ts: now, text, voice: { state: 'done', url: sampleUrl } },
        { id: 'done-short', ts: now, text: 'Я принесла чай.', voice: { state: 'done', url: sampleUrl } },
        { id: 'pending', ts: now, text: 'Заняла скамейку у воды.', voice: { state: 'pending' } },
        { id: 'failed', ts: now, text: 'Увидишь ступени — спускайся к воде.', voice: { state: 'failed' } },
    ];
    const screen = openScreen({
        name: 'Аня',
        avatarUrl: AVATAR_URL,
        views,
        onRetryVoice: async id => {
            const item = views.find(view => view.id === id);
            const setVoice = voice => {
                views = views.map(view => view.id === id ? { ...view, voice } : view);
                screen.syncMessages(views);
            };
            setVoice({ state: 'pending' });
            try {
                const blob = await requestVoice(AVATAR, item.text);
                if (!screen.isOpen()) return;
                const url = URL.createObjectURL(blob);
                screen.signal.addEventListener('abort', () => URL.revokeObjectURL(url), { once: true });
                setVoice({ state: 'done', url });
            } catch {
                if (screen.isOpen()) setVoice({ state: 'failed' });
            }
        },
    });
    screen.setRead('out', true);
}

if (new URLSearchParams(location.search).has('settings')) {
    await mountSettingsPanel(() => {}, () => {});
} else openChat();
