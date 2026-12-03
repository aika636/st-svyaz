import { openScreen } from '../ui/screen.js';
import { finishReply, playReply } from '../ui/reply-playback.js';
import { replySchedule } from '../core/reply.js';
import { showProactiveToast } from '../ui/proactive-notice.js';
import { DEFAULTS } from '../core/settings.js';
import { mountSettingsPanel } from '../ui/settings-panel.js';

const REPLY = ['Хорошо, я уже у моста', 'Заняла место у воды 🌿', 'Жду тебя!'];
const moodPreview = new URLSearchParams(location.search).get('mood');

const THEMES = {
    dark: {
        BlurTintColor: 'rgba(27, 30, 34, .86)',
        BodyColor: '#e5e9ef',
        BotMesBlurTintColor: '#30353c',
        UserMesBlurTintColor: '#2a3d50',
        QuoteColor: '#8bbdfb',
        BorderColor: '#4b535e',
    },
    light: {
        BlurTintColor: 'rgba(247, 248, 250, .85)',
        BodyColor: '#252d37',
        BotMesBlurTintColor: '#e7eaee',
        UserMesBlurTintColor: '#dce9f7',
        QuoteColor: '#275c90',
        BorderColor: '#b8c2ce',
    },
};

function svgUrl(width, height, viewBox, shapes) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${viewBox}">${shapes}</svg>`;
    return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const AVATAR = svgUrl(64, 64, '0 0 64 64', `
    <rect width="64" height="64" fill="#758f9e"/>
    <circle cx="32" cy="25" r="13" fill="#ecddd2"/>
    <ellipse cx="32" cy="59" rx="23" ry="17" fill="#ecddd2"/>
`);

const LANDSCAPE = svgUrl(160, 72, '0 0 320 144', `
    <rect width="320" height="144" fill="#c6d9db"/>
    <circle cx="236" cy="43" r="20" fill="#fff1cd"/>
    <path d="M0 113 65 54 115 108 176 69 238 124 290 90 320 109V144H0Z" fill="#769697"/>
    <path d="M0 125Q55 99 118 126T251 130Q286 119 320 120V144H0Z" fill="#4a7177"/>
`);

function dateAt(daysAgo, hour, minute) {
    const date = new Date();
    date.setDate(date.getDate() - daysAgo);
    date.setHours(hour, minute, 0, 0);
    return date.getTime();
}

function makeToneWavUrl(seconds = 3.2) {
    const sr = 16000;
    const len = Math.floor(sr * seconds);
    const buf = new ArrayBuffer(44 + len * 2);
    const view = new DataView(buf);
    const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + len * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sr, true);
    view.setUint32(28, sr * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, len * 2, true);
    for (let i = 0; i < len; i++) {
        const t = i / sr;
        const env = Math.min(1, t * 8) * Math.min(1, (seconds - t) * 8);
        const s = (Math.sin(2 * Math.PI * 220 * t) * 0.25 + Math.sin(2 * Math.PI * 330 * t) * 0.15) * env;
        view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 32767, true);
    }
    return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

const SAMPLE_VOICE_URL = makeToneWavUrl(4.0);

function sampleMessages() {
    return [
        { id: 'walk', ts: dateAt(2, 16, 20), text: 'Привет! Ты уже гуляла по новой набережной? Я прошла её от моста до старой пристани. У воды тихо, а рядом с библиотекой сделали широкие ступени. Там можно сесть с термосом и смотреть, как плывут утки. Если будет солнечно, давай встретимся там в субботу.' },
        { id: 'address', ts: dateAt(2, 16, 21), text: 'Маршрут\nhttps://example.test/park/verhnayanaberezhnaya-bez-probelov-i-s-neskolkimi-orientirami-po-puti' },
        { id: 'photo-caption', ts: dateAt(1, 12, 8), text: 'Вид с моста', images: [LANDSCAPE] },
        { id: 'photo', ts: dateAt(1, 12, 10), images: [LANDSCAPE] },
        { id: 'emoji', ts: dateAt(1, 12, 11), isUser: true, text: '🌿☀️' },
        { id: 'voice-in', ts: dateAt(0, 9, 40), text: 'Ой, я забыла сказать — у входа в парк сегодня ярмарка, там продают горячий сбитень!', voice: { state: 'done', url: SAMPLE_VOICE_URL } },
        { id: 'weather', ts: dateAt(0, 9, 41), text: 'Утром обещали солнце.' },
        { id: 'meeting', ts: dateAt(0, 9, 42), text: 'Встретимся у моста?' },
        { id: 'time', ts: dateAt(0, 9, 43), text: 'Мне удобно после трёх.' },
        { id: 'agree', ts: dateAt(0, 9, 45), isUser: true, text: 'Да, давай! Возьму чай.' },
        { id: 'where', ts: dateAt(0, 9, 46), isUser: true, text: 'Подожду у ступеней.' },
        { id: 'pending', ts: dateAt(0, 9, 47), isUser: true, text: 'И захвачу плед.' },
        { id: 'failed', ts: dateAt(0, 9, 48), isUser: true, text: 'Если что, напиши.' },
        { id: 'reply', ts: dateAt(0, 9, 49), text: 'Договорились ☀️' },
    ];
}

function samplePhotos() {
    return [
        { id: 'photos-text', ts: dateAt(0, 9, 45), isUser: true, text: 'Покажешь вид с моста?' },
        { id: 'photo-pending', ts: dateAt(0, 9, 46), photo: { state: 'pending' } },
        { id: 'photo-done', ts: dateAt(0, 9, 47), photo: { state: 'done' }, images: [LANDSCAPE] },
        { id: 'photo-failed', ts: dateAt(0, 9, 48), photo: { state: 'failed' } },
    ];
}

const uiTheme = document.getElementById('svz-preview-ui-theme');
const theme = document.getElementById('svz-preview-theme');
const anim = document.getElementById('svz-preview-anim');
const empty = document.getElementById('svz-preview-empty');
const photos = document.getElementById('svz-preview-photos');
const typing = document.getElementById('svz-preview-typing');
const reopenButton = document.getElementById('svz-preview-reopen');
const replyButton = document.getElementById('svz-preview-reply');
const unreadIds = new Set();
let screen;
let reopening = false;
let nextId = 0;
let attachment;

const previewToaster = {
    info(text, title, { onclick }) {
        const toast = document.createElement('div');
        toast.className = 'svz-preview-toast';
        const heading = document.createElement('strong');
        heading.textContent = title;
        const message = document.createElement('div');
        message.className = 'toast-message';
        message.textContent = text;
        toast.setAttribute('role', 'status');
        toast.append(heading, message);
        toast.addEventListener('click', () => {
            toast.remove();
            onclick();
        });
        document.body.append(toast);
        return [toast];
    },
};

function showTyping() {
    screen?.setTyping(typing.checked, 'Аня печатает…');
}

function openChat() {
    for (const [name, value] of Object.entries(THEMES[theme.value])) {
        document.documentElement.style.setProperty(`--SmartTheme${name}`, value);
    }
    let views = [];
    if (photos.checked) views = samplePhotos();
    else if (!empty.checked) views = sampleMessages();
    unreadIds.clear();
    screen = openScreen({
        name: 'Аня',
        avatarUrl: AVATAR,
        views,
        themeId: uiTheme?.value || 'telegram',
        colorMode: theme.value,
        animations: anim ? anim.checked : true,
        enterSends: () => true,
        onSend(draft, chat) {
            finishReply(chat);
            chat.setRetry();
            const id = `out-${++nextId}`;
            const images = draft.previewUrl ? [draft.previewUrl] : [];
            chat.addMessage({ id, isUser: true, text: draft.text, images, ts: Date.now() });
            unreadIds.add(id);
        },
        onRetry(id, chat) {
            chat.setRetry();
            void showReply();
        },
        onRetryOutgoing(id, chat) {
            chat.setState(id);
        },
        onRetryPhoto(id, chat) {
            function changePhoto(state, images = []) {
                views = views.map(view => view.id === id ? { ...view, photo: { state }, images } : view);
                chat.syncMessages(views);
            }
            changePhoto('pending');
            setTimeout(() => {
                if (chat.isOpen()) changePhoto('done', [LANDSCAPE]);
            }, 1200);
        },
        onReconcile: moodPreview === 'chat' ? chat => chat.setMood(undefined, DEFAULTS) : undefined,
        onClose() {
            screen = undefined;
            reopenButton.hidden = false;
            if (reopening) {
                reopening = false;
                openChat();
            }
        },
    });
    screen.setState('pending', 'pending');
    screen.setState('failed', 'failed');
    screen.setRead('emoji', true);
    screen.setRead('photos-text', true);
    screen.setRead('agree', true);
    if (moodPreview === 'chat') screen.setMood({ mood: -1, jealousy: 1, updatedAt: Date.now() }, DEFAULTS);
    reopenButton.hidden = true;
    showTyping();
}

function resetChat() {
    if (!screen) {
        openChat();
        return;
    }
    reopening = true;
    screen.close();
}

async function landscapeFile() {
    const image = new Image();
    image.src = LANDSCAPE;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 144;
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    return new File([blob], 'набережная.png', { type: 'image/png' });
}

async function showAttachment() {
    if (!screen) return;
    const chat = screen;
    attachment ??= await landscapeFile();
    if (!chat.isOpen()) return;
    const file = chat.el.querySelector('.svz-file');
    const transfer = new DataTransfer();
    transfer.items.add(attachment);
    file.files = transfer.files;
    file.dispatchEvent(new Event('change'));
}

async function showReply() {
    if (!screen) return;
    const chat = screen;
    replyButton.disabled = true;
    typing.checked = false;
    showTyping();
    if (!unreadIds.size) {
        const id = `out-${++nextId}`;
        chat.addMessage({ id, isUser: true, text: 'Уже выхожу!', ts: Date.now() });
        unreadIds.add(id);
    }
    const readIds = new Set(unreadIds);
    unreadIds.clear();
    const { typingAt, sendDates } = replySchedule(REPLY);
    const views = REPLY.map((text, index) => ({ id: `in-${++nextId}`, text, ts: sendDates[index] }));
    try {
        await playReply(chat, views, { readIds, typingAt });
    } finally {
        replyButton.disabled = false;
    }
}

uiTheme?.addEventListener('change', resetChat);
theme.addEventListener('change', resetChat);
anim?.addEventListener('change', () => {
    if (screen) screen.el.dataset.svzAnim = anim.checked ? 'on' : 'off';
});
empty.addEventListener('change', resetChat);
photos.addEventListener('change', () => {
    if (photos.checked) typing.checked = false;
    resetChat();
});
typing.addEventListener('change', showTyping);
reopenButton.addEventListener('click', openChat);
replyButton.addEventListener('click', showReply);
document.getElementById('svz-preview-retry').addEventListener('click', () => {
    if (!screen) return;
    const id = `out-${++nextId}`;
    screen.addMessage({ id, isUser: true, text: 'Уже выхожу!', ts: Date.now() });
    unreadIds.add(id);
    screen.setRetry(id);
    typing.checked = false;
    showTyping();
});
document.getElementById('svz-preview-emoji').addEventListener('click', () => {
    screen?.el.querySelector('.svz-emoji-btn').click();
});
document.getElementById('svz-preview-attach').addEventListener('click', showAttachment);
document.getElementById('svz-preview-incoming').addEventListener('click', () => {
    screen?.addMessage({ id: `in-${++nextId}`, text: 'Тогда до встречи!', ts: Date.now() });
});
document.getElementById('svz-preview-proactive').addEventListener('click', () => {
    screen?.close();
    document.querySelector('.svz-preview').open = false;
    document.querySelector('.svz-preview-toast')?.remove();
    showProactiveToast('Аня', 'На набережной сегодня пахнет сиренью.', openChat, previewToaster);
});

if (moodPreview === 'settings') {
    const host = document.getElementById('extensions_settings');
    const context = {
        extensionSettings: {},
        characters: [{ name: 'Аня', avatar: 'anya.png' }],
        characterId: 0,
        saveSettingsDebounced() {},
    };
    const feedback = document.createElement('p');
    feedback.setAttribute('role', 'status');
    window.SillyTavern = { getContext: () => context };
    document.querySelector('.svz-preview').hidden = true;
    await mountSettingsPanel(() => {}, () => {}, () => { feedback.textContent = 'Вы помирились.'; });
    host.append(feedback);
    host.hidden = false;
} else {
    if (moodPreview === 'chat') document.querySelector('.svz-preview').hidden = true;
    openChat();
}
