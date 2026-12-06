import { formatTime, dayLabel, dayKey } from '../core/time.js';
import { EMOJI } from '../core/emoji.js';
import { messageSeries } from '../core/series.js';
import { colorScheme } from '../core/color.js';
import { safeImageUrl } from '../core/image-path.js';
import { photoUpdateView, sameMessageView } from '../core/message.js';
import { decayMood } from '../core/mood.js';
import { normalizeSpeechLanguage, storedVoiceUrl, sttConfig, voiceNoteExtension } from '../core/voice.js';

import { formatAudioDuration, playVoiceAudio, stopVoiceAudio } from './voice-player.js';
import { formatThemePresence, themeMeta } from './themes.js';
import { deviceStatusBarMarkup, themeDecorMarkup } from './theme-decor.js';
import { getSettings, onSettingsChanged } from '../st/ctx.js';
import { MAX_TRANSCRIPTION_BYTES, requestTranscription } from '../st/voice.js';

const OWN = 'data-svz-own';
function isLocalBlobUrl(url) {
    return typeof url === 'string' && url.startsWith(`blob:${location.origin}/`);
}

function safeThemeId(explicit) {
    if (explicit) return explicit;
    try { return getSettings()?.uiTheme || 'telegram'; } catch { return 'telegram'; }
}

function readGlyphs(themeId) {
    switch (themeId) {
    case 'medieval': return { pending: '⏳', unread: '✉', read: '✒' };
    case 'mystic': return { pending: '✧', unread: '☽', read: '✦✦' };
    case 'novella': return { pending: '♡', unread: '♡', read: '♥' };
    case 'cyberpunk': return { pending: '◌', unread: '▸', read: '▸▸' };
    case 'duskwood': return { pending: '◌', unread: '○', read: '●✓' };
    case 'silenthill': return { pending: '…', unread: '〰', read: '✦' };
    case 'bunker': return { pending: '·', unread: '▪', read: '▪▪' };
    case 'tlou': return { pending: '·', unread: '◇', read: '◆' };
    case 'metro': return { pending: '·', unread: '⚡', read: '⚡⚡' };
    default: return { pending: '◔', unread: '✓', read: '✓✓' };
    }
}

function applyReadIndicator(readEl, themeId, stateName, animate = false) {
    if (!readEl) return;
    const prev = readEl.dataset.readState;
    const next = stateName === 'pending' ? 'pending' : (stateName === 'read' ? 'read' : 'unread');
    const glyphs = readGlyphs(themeId);
    readEl.hidden = false;
    readEl.dataset.readState = next;
    readEl.textContent = glyphs[next];
    const label = next === 'pending'
        ? 'Отправляется…'
        : (next === 'read' ? 'Прочитано' : 'Доставлено · не прочитано');
    readEl.setAttribute('aria-label', label);
    readEl.title = label;
    if (animate && prev !== 'read' && next === 'read') {
        readEl.classList.remove('svz-read--just-read');
        void readEl.offsetWidth;
        readEl.classList.add('svz-read--just-read');
    }
}
const FOLLOW_END_PX = 80;
const VOICE_WAVE_HEIGHTS = [7, 13, 19, 10, 16, 24, 18, 8, 14, 21, 11, 17, 23, 12];
const VOICE_WAVE_BARS = 28;
const VOICE_SPEEDS = [1, 1.5, 2];
const SPEAK_PLAYBACK_ERROR = 'Не удалось воспроизвести озвучку.';
const MOOD_REFRESH_MS = 60_000;
const MAX_RECORDING_MS = 3 * 60_000;
const RECORDING_TICK_MS = 500;
const RECORDING_NOTICE_MS = 4_000;
const SPEECH_END_TIMEOUT_MS = 1_500;

function el(tag, cls, attrs) {
    const n = document.createElement(tag);
    n.setAttribute(OWN, '');
    if (cls) n.className = cls;
    if (attrs) for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    return n;
}
function button(cls, label, text) {
    const control = el('button', cls, { type: 'button', 'aria-label': label, title: label });
    if (text) control.textContent = text;
    else control.append(el('span', 'svz-icon', { 'aria-hidden': 'true' }));
    return control;
}

function screenScheme(root) {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d');
    if (!context) return 'dark';
    // Браузер приводит вычисленный CSS-цвет (включая color() и oklch()) к sRGB.
    context.fillStyle = getComputedStyle(root).backgroundColor;
    context.fillRect(0, 0, 1, 1);
    context.fillStyle = getComputedStyle(root, '::before').backgroundColor;
    context.fillRect(0, 0, 1, 1);
    try {
        return colorScheme(context.getImageData(0, 0, 1, 1).data);
    } catch {
        return 'dark';
    }
}

let current = null;
let pendingHistoryBack = null;

function goBack() {
    let finish;
    pendingHistoryBack = new Promise(resolve => { finish = resolve; });
    function onBack() {
        window.removeEventListener('popstate', onBack);
        pendingHistoryBack = null;
        finish();
    }
    window.addEventListener('popstate', onBack);
    try { history.back(); } catch { onBack(); }
}

// opts: { thread, name, avatarUrl, views, enterSends, container, themeId, colorMode, animations, onBack(), onCloseApp(), onSend(draft, api), onRetry(id, api), onRetryOutgoing(id, api), onRetryPhoto(id, api), onRetryVoice(id, api), onClose() }
// onSpeak(view) возвращает проверенный URL аудио. onSpeakError(error, message) показывает ошибку.
// draft: { text, file }. Возвращает api экрана; повторный вызов закрывает предыдущий экран.
export function openScreen(opts) {
    current?.close(true);

    const embedded = Boolean(opts.container);
    const root = el('div', `svz-screen${embedded ? ' svz-screen--embedded' : ''}`, embedded
        ? { 'aria-label': opts.name }
        : { role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.name });
    const isNpcThread = opts.thread?.kind === 'npc';
    if (isNpcThread) root.dataset.svzThread = 'npc';

    if (!embedded) {
        if (opts.themeId) root.dataset.svzTheme = opts.themeId;
        if (opts.colorMode) root.dataset.svzMode = opts.colorMode;
        if (opts.animations !== undefined) root.dataset.svzAnim = opts.animations ? 'on' : 'off';
    }

    const deviceSlot = el('div', 'svz-device-slot', { 'aria-hidden': 'true' });

    const header = el('header', 'svz-header');
    const back = button('svz-back', opts.onBack ? 'К списку диалогов' : 'Назад');
    const avWrap = el('div', 'svz-header-av-wrap');
    const avFallback = el('span', 'svz-header-av-fallback');
    avFallback.textContent = String(opts.name || '?').trim().slice(0, 1).toUpperCase();
    if (opts.avatarColor) avFallback.style.backgroundColor = opts.avatarColor;
    const avatar = el('img', 'svz-avatar', { alt: '' });
    const avatarUrl = safeImageUrl(opts.avatarUrl, location.origin);
    if (avatarUrl) {
        avatar.src = avatarUrl;
        avatar.addEventListener('error', () => { avatar.hidden = true; });
    } else {
        avatar.hidden = true;
    }
    const onlineDot = el('span', 'svz-header-online');
    onlineDot.hidden = true;
    avWrap.append(avFallback, avatar, onlineDot);

    const title = el('div', 'svz-title');
    const nameRow = el('div', 'svz-name-row');
    const nameEl = el('div', 'svz-name'); nameEl.textContent = opts.name;
    nameRow.append(nameEl);
    if (opts.roleBadge) {
        const rolePill = el('span', 'svz-header-role-pill');
        rolePill.textContent = String(opts.roleBadge).trim();
        rolePill.title = rolePill.textContent;
        nameRow.append(rolePill);
    }
    const hudChip = el('span', 'svz-hud-chip');
    nameRow.append(hudChip);
    const statusEl = el('div', 'svz-status svz-presence');
    const statusText = el('span', 'svz-status-text');
    const moodIndicator = el('span', 'svz-mood-indicator', { role: 'img' });
    moodIndicator.hidden = true;
    const reconcile = button('svz-reconcile', 'Помириться', 'Помириться');
    reconcile.hidden = true;
    reconcile.addEventListener('click', async () => {
        reconcile.disabled = true;
        try {
            await opts.onReconcile?.(api);
        } finally {
            reconcile.disabled = false;
        }
    });
    statusEl.append(statusText, moodIndicator);
    title.append(nameRow, statusEl);
    header.append(back, avWrap, title, reconcile);
    if (opts.onCall) {
        const callBtn = button('svz-call-btn', 'Позвонить', '📞');
        callBtn.addEventListener('click', () => opts.onCall?.(api));
        header.append(callBtn);
    }
    let chatMenu = null;
    let menuBtnRef = null;
    let menuWrapRef = null;
    if (opts.onClearChat || opts.onDeleteContact || opts.onCall) {
        const menuWrap = el('div', 'svz-chat-menu-wrap');
        const menuBtn = button('svz-chat-menu-btn', 'Действия чата', '⋮');
        menuBtn.setAttribute('aria-expanded', 'false');
        chatMenu = el('div', 'svz-chat-menu');
        chatMenu.hidden = true;
        menuBtnRef = menuBtn;
        menuWrapRef = menuWrap;

        function closeMenu() {
            if (!chatMenu || chatMenu.hidden) return;
            chatMenu.hidden = true;
            menuBtn.setAttribute('aria-expanded', 'false');
        }

        function addDirectMenuItem(cls, label, onRun) {
            const item = el('button', `svz-chat-menu-item ${cls || ''}`, { type: 'button' });
            item.textContent = label;
            item.addEventListener('click', e => {
                e.stopPropagation();
                closeMenu();
                onRun?.(api);
            });
            chatMenu.append(item);
        }

        function addConfirmMenuItem(cls, label, confirmLabel, onConfirm) {
            const item = el('button', `svz-chat-menu-item ${cls || ''}`, { type: 'button' });
            item.textContent = label;
            let armed = false;
            let timer = 0;
            item.addEventListener('click', e => {
                e.stopPropagation();
                if (!armed) {
                    armed = true;
                    item.textContent = confirmLabel;
                    item.classList.add('armed');
                    timer = setTimeout(() => { armed = false; item.textContent = label; item.classList.remove('armed'); }, 3200);
                    return;
                }
                clearTimeout(timer);
                armed = false;
                item.textContent = label;
                item.classList.remove('armed');
                closeMenu();
                onConfirm?.(api);
            });
            chatMenu.append(item);
        }

        if (opts.onCall) {
            addDirectMenuItem('', '📞 Позвонить', opts.onCall);
        }
        if (opts.onClearChat) {
            addConfirmMenuItem('', '🗑 Очистить переписку', '⚠ Нажми ещё раз для очистки', opts.onClearChat);
        }
        if (opts.onDeleteContact) {
            addConfirmMenuItem('danger', '✖ Удалить контакт НПС', '⚠ Точно удалить контакт?', opts.onDeleteContact);
        }

        menuBtn.addEventListener('click', e => {
            e.stopPropagation();
            const open = chatMenu.hidden;
            chatMenu.hidden = !open;
            menuBtn.setAttribute('aria-expanded', String(open));
        });
        menuWrap.append(menuBtn, chatMenu);
        header.append(menuWrap);
    }
    root.addEventListener('click', e => {
        if (chatMenu && !chatMenu.hidden && menuWrapRef && !menuWrapRef.contains(e.target)) {
            chatMenu.hidden = true;
            menuBtnRef?.setAttribute('aria-expanded', 'false');
        }
    });
    if (opts.onCloseApp) {
        const closeAppBtn = button('svz-header-close', 'Закрыть Связь');
        closeAppBtn.addEventListener('click', () => opts.onCloseApp());
        header.append(closeAppBtn);
    }

    const contactBanner = el('div', 'svz-contact-banner');
    contactBanner.hidden = true;

    const fxLayer = el('div', 'svz-fx-layer', { 'aria-hidden': 'true' });

    const feed = el('main', 'svz-feed');
    const empty = el('div', 'svz-empty'); empty.textContent = 'Сообщений пока нет — напишите первым!';
    const retry = el('div', 'svz-retry');
    const retryText = el('span', 'svz-retry-text', { role: 'status' });
    retryText.textContent = 'Не удалось получить ответ';
    const retryButton = button('svz-retry-button', 'Повторить', 'Повторить');
    retry.append(retryText, retryButton);
    let retryAfter;
    retryButton.addEventListener('click', () => opts.onRetry?.(retryAfter, api));
    const typing = el('div', 'svz-typing'); typing.hidden = true;
    const typingDots = el('span', 'svz-typing-dots', { 'aria-hidden': 'true' });
    typingDots.append(el('i'), el('i'), el('i'));
    const typingText = el('span', 'svz-typing-text');
    typing.append(typingDots, typingText);
    const jump = button('svz-jump', 'Вниз'); jump.hidden = true;

    const emojiPanel = el('div', 'svz-emoji-panel'); emojiPanel.hidden = true;
    for (const emoji of EMOJI) emojiPanel.append(button('svz-emoji', emoji, emoji));

    const choicesBar = el('div', 'svz-choices-bar', { role: 'group', 'aria-label': 'Варианты ответа' });

    const composer = el('footer', 'svz-composer');
    const preview = el('div', 'svz-attach-preview'); preview.hidden = true;
    const previewImg = el('img', 'svz-attach-img', { alt: '' });
    const previewClear = button('svz-attach-clear', 'Убрать фото');
    preview.append(previewImg, previewClear);
    const row = el('div', 'svz-composer-row');
    const attachBtn = button('svz-attach', 'Прикрепить фото');
    const file = el('input', 'svz-file', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp' }); file.hidden = true;
    const input = el('textarea', 'svz-input', { rows: '1', placeholder: 'Сообщение', enterkeyhint: 'enter', 'aria-label': 'Сообщение' });
    const emojiBtn = button('svz-emoji-btn', 'Эмодзи');
    const micBtn = el('button', 'svz-mic', { type: 'button', 'aria-label': 'Записать голосовое', title: 'Записать голосовое' });
    micBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/></svg>`;
    const sendBtn = button('svz-send', 'Отправить');
    row.append(attachBtn, input, emojiBtn, micBtn, sendBtn);

    const recBar = el('div', 'svz-voice-rec-bar');
    recBar.hidden = true;
    const recStatus = el('div', 'svz-voice-rec-status', { role: 'status' });
    const recClock = el('div', 'svz-voice-rec-clock');
    const recDot = el('span', 'svz-voice-rec-dot', { 'aria-hidden': 'true' });
    const recTimerEl = el('span', 'svz-voice-rec-timer');
    recTimerEl.textContent = '0:00';
    recClock.append(recDot, recTimerEl);
    const recTextInp = el('input', 'svz-voice-rec-text', {
        type: 'text',
        placeholder: 'Расшифровка',
        'aria-label': 'Текст голосового сообщения',
    });
    const recCancelBtn = button('svz-voice-rec-cancel', 'Отменить запись', '✕');
    const recSendBtn = button('svz-voice-rec-send', 'Отправить голосовое');
    recBar.append(recStatus, recClock, recTextInp, recCancelBtn, recSendBtn);
    const recNotice = el('div', 'svz-voice-rec-notice', { role: 'status' });

    const lockedBar = el('div', 'svz-composer-locked');
    lockedBar.hidden = true;

    composer.append(preview, emojiPanel, recBar, recNotice, row, lockedBar, file);

    const photoViewer = el('dialog', 'svz-photo-viewer', { 'aria-label': 'Фото' });
    const fullPhoto = el('img', 'svz-photo-full', { alt: 'Фото из переписки' });
    const closePhoto = button('svz-photo-close', 'Закрыть фото');
    closePhoto.addEventListener('click', () => photoViewer.close());
    photoViewer.addEventListener('close', () => fullPhoto.removeAttribute('src'));
    photoViewer.append(fullPhoto, closePhoto);

    const body = el('div', 'svz-body');
    body.append(fxLayer, feed, jump);
    root.append(deviceSlot, header, contactBanner, body, typing, composer, photoViewer);
    feed.append(empty);

    let customStatus = opts.subtitle ? String(opts.subtitle).trim() : null;
    let themeUpdateSeq = false;
    function applyThemeDetails(themeId) {
        const meta = themeMeta(themeId);
        hudChip.textContent = meta.hudTag;
        hudChip.hidden = !meta.showHudChip;
        deviceSlot.innerHTML = deviceStatusBarMarkup(meta.id);
        fxLayer.innerHTML = themeDecorMarkup(meta.id);
        input.placeholder = meta.inputPlaceholder;
        if (!typing.hidden) typingText.textContent = meta.typingLabel;
        for (const r of displayed) {
            const read = r.element.querySelector('.svz-read');
            if (read) applyReadIndicator(read, meta.id, read.dataset.readState || 'unread', false);
        }
        if (themeUpdateSeq) updatePresence(meta.id);
    }

    let choicesEnabled = Boolean(opts.choicesEnabled);
    let savedChoiceMessage = opts.savedChoiceMessage;
    function refreshChoices() {
        const last = displayed.at(-1);
        const saved = savedChoiceMessage === undefined ? last?.view : savedChoiceMessage;
        const choices = choicesEnabled && lockedBar.hidden && last && !last.view.isUser && saved?.id === last.view.id
            ? saved.choices : null;
        if (!choices?.length) {
            choicesBar.remove();
            return;
        }
        if (choicesBar.previousElementSibling === last.element && choices.length === choicesBar.children.length
            && choices.every((text, index) => text === choicesBar.children[index].textContent)) return;
        choicesBar.replaceChildren();
        for (const text of choices) {
            const btn = button('svz-choice-chip', text, text);
            btn.addEventListener('click', () => sendDraft({ text }));
            choicesBar.append(btn);
        }
        last.element.after(choicesBar);
    }

    function setChoicesEnabled(enabled, savedMessage) {
        if (choicesEnabled === enabled && savedChoiceMessage === savedMessage) return;
        choicesEnabled = enabled;
        savedChoiceMessage = savedMessage;
        refreshChoices();
        keepFeedPosition();
    }
    const byId = new Map();
    let displayed = [];
    const lifetime = new AbortController();
    let lastKey = null;
    let lastMessage = null;
    let attached = null;
    let attachedUrl = null;
    const blobUrls = [];
    let closed = false;
    let speakAvailable = opts.speakAvailable;
    let followsEnd = true;
    let previousScroll;
    let presenceTimer;
    let moodTimer;
    let replyPlaying = false;
    const voiceMetadata = globalThis.IntersectionObserver ? new IntersectionObserver(entries => {
        for (const { target, isIntersecting } of entries) {
            if (!isIntersecting) continue;
            voiceMetadata.unobserve(target);
            const audio = target.querySelector('audio');
            if (audio) {
                audio.preload = 'metadata';
                if (audio.paused && audio.readyState === 0) audio.load();
            }
        }
    }, { root: feed }) : null;

    function setMood(state, settings) {
        clearTimeout(moodTimer);
        const { moodStrength, moodDecayHours, enabled } = settings;
        const { mood, jealousy } = decayMood(state, Date.now(), moodDecayHours, enabled ? moodStrength : 0);
        reconcile.hidden = !opts.onReconcile || (mood >= 0 && !jealousy);
        moodIndicator.hidden = !mood && !jealousy;
        statusEl.hidden = statusText.hidden && moodIndicator.hidden;
        if (moodIndicator.hidden) {
            moodIndicator.textContent = '';
            return;
        }
        if (jealousy) {
            moodIndicator.textContent = '😒';
            moodIndicator.setAttribute('aria-label', 'Персонаж ревнует');
        } else if (mood < 0) {
            moodIndicator.textContent = '🙁';
            moodIndicator.setAttribute('aria-label', 'Персонаж обиделся');
        } else {
            moodIndicator.textContent = '🙂';
            moodIndicator.setAttribute('aria-label', 'Персонаж в хорошем настроении');
        }
        moodTimer = setTimeout(() => setMood(state, settings), MOOD_REFRESH_MS);
    }

    function updatePresence(forcedThemeId) {
        clearTimeout(presenceTimer);
        const now = Date.now();
        const lastCharAt = displayed.reduce((latest, { view }) =>
            !view.isUser && view.ts != null ? Math.max(latest ?? view.ts, view.ts) : latest, null);
        const playing = replyPlaying || !typing.hidden;
        if (customStatus && !playing) {
            onlineDot.hidden = false;
            statusEl.classList.add('svz-status--online');
            statusText.textContent = customStatus;
            statusText.hidden = false;
            statusEl.hidden = false;
            return;
        }
        const themeId = forcedThemeId || safeThemeId(opts.themeId);
        const { text, online } = formatThemePresence(themeId, lastCharAt, { now, playing });
        onlineDot.hidden = !online;
        statusEl.classList.toggle('svz-status--online', online);
        statusText.textContent = text;
        statusText.hidden = !text;
        statusEl.hidden = statusText.hidden && moodIndicator.hidden;
        if (playing || lastCharAt == null) return;
        const midnight = new Date(now).setHours(24, 0, 0, 0);
        const offlineAt = lastCharAt + 5 * 60_000;
        presenceTimer = setTimeout(() => updatePresence(), Math.min(offlineAt > now ? offlineAt : midnight, midnight) - now);
    }

    function setStatus(text) {
        customStatus = text ? String(text).trim() : null;
        updatePresence();
    }

    function showRelToast(label) {
        if (!label || !root.isConnected) return;
        const pill = el('div', 'svz-rel-toast', { role: 'status' });
        pill.textContent = `💖 ${label}`;
        body.append(pill);
        setTimeout(() => pill.classList.add('svz-rel-toast--out'), 2000);
        setTimeout(() => pill.remove(), 2400);
    }

    function measureScroll() {
        return { top: feed.scrollTop, contentHeight: feed.scrollHeight, height: feed.clientHeight };
    }

    function rememberScroll(scroll) {
        previousScroll = scroll;
        jump.hidden = followsEnd;
    }

    function keepFeedPosition() {
        if (followsEnd) feed.scrollTop = feed.scrollHeight;
        rememberScroll(measureScroll());
    }

    function scrollToEnd() {
        followsEnd = true;
        keepFeedPosition();
    }

    function onScroll() {
        const scroll = measureScroll();
        if (!previousScroll || scroll.height !== previousScroll.height
            || scroll.contentHeight !== previousScroll.contentHeight) {
            keepFeedPosition();
            return;
        }
        if (scroll.top !== previousScroll.top) {
            const nearEnd = scroll.contentHeight - scroll.top - scroll.height < FOLLOW_END_PX;
            followsEnd = nearEnd && (followsEnd || scroll.top > previousScroll.top);
        }
        rememberScroll(scroll);
    }

    function appendRow(row) {
        const { view, element } = row;
        const key = dayKey(view.ts);
        if (key !== lastKey) {
            if (view.ts != null) {
                const day = el('div', 'svz-day');
                day.textContent = dayLabel(view.ts);
                feed.append(day);
            }
            lastKey = key;
        }
        const series = messageSeries(lastMessage?.view, view);
        element.classList.toggle('svz-msg--first', series.first);
        element.classList.toggle('svz-msg--last', series.last);
        if (!series.first) lastMessage.element.classList.remove('svz-msg--last');
        lastMessage = row;
        feed.append(element);
    }

    function photoThumbnail(url) {
        const control = el('button', 'svz-photo-thumb', { type: 'button', 'aria-label': 'Открыть фото' });
        const img = el('img', 'svz-img', { src: url, alt: '', loading: 'lazy' });
        img.addEventListener('load', keepFeedPosition);
        control.append(img);
        control.addEventListener('click', () => {
            fullPhoto.src = url;
            photoViewer.showModal();
        });
        return control;
    }

    function photoFrame(view, images) {
        const frame = el('div', 'svz-photo-frame');
        if (view.photo.state === 'done' && images.length) {
            frame.append(photoThumbnail(images[0]));
            return frame;
        }
        const status = el('span', 'svz-photo-status', { role: 'status' });
        const pending = view.photo.state === 'pending';
        const failureText = isNpcThread ? 'Фото не получилось' : 'Фото не загрузилось';
        status.textContent = pending ? 'отправляет фото…' : failureText;
        frame.append(status);
        if (!pending && opts.onRetryPhoto && view.photo.state === 'failed') {
            const retry = button('svz-retry-photo', 'Повторить отправку фото', 'Повторить');
            retry.addEventListener('click', () => opts.onRetryPhoto(view.id, api));
            frame.append(retry);
        }
        return frame;
    }

    function createWaveform(seedText) {
        const wave = el('span', 'svz-voice-wave', { 'aria-hidden': 'true' });
        const bars = [];
        const offset = String(seedText || '').length % VOICE_WAVE_HEIGHTS.length;
        for (let index = 0; index < VOICE_WAVE_BARS; index += 1) {
            const bar = el('i');
            const height = VOICE_WAVE_HEIGHTS[(index + offset) % VOICE_WAVE_HEIGHTS.length];
            bar.style.height = `${height}px`;
            bar.style.setProperty('--svz-bar-i', String(index % 7));
            wave.append(bar);
            bars.push(bar);
        }
        return { wave, bars };
    }

    function voiceControls(view, bubble) {
        const { state, url: inputUrl, unsaved } = view.voice;
        const url = isLocalBlobUrl(inputUrl) ? inputUrl : storedVoiceUrl(inputUrl, location.origin);
        const frame = el('div', 'svz-voice-frame');
        const transcriptBtn = button('svz-voice-transcript-btn', 'Показать/скрыть расшифровку аудио', 'Аа');
        const hasTranscriptText = Boolean(String(view.text || '').trim()) && String(view.text || '').trim() !== 'Голосовое сообщение';
        const showInitially = Boolean(String(view.text || '').trim());
        transcriptBtn.setAttribute('aria-expanded', String(showInitially));
        transcriptBtn.classList.toggle('active', showInitially);
        const transcript = el('div', 'svz-voice-transcript');
        transcript.hidden = !showInitially;
        const trLbl = el('span', 'svz-voice-transcript-lbl');
        trLbl.textContent = hasTranscriptText ? 'Расшифровка: ' : 'Аудио: ';
        const trBody = el('span');
        trBody.textContent = String(view.text || '').trim();
        transcript.append(trLbl, trBody);

        const toggleTranscript = () => {
            transcript.hidden = !transcript.hidden;
            transcriptBtn.setAttribute('aria-expanded', String(!transcript.hidden));
            transcriptBtn.classList.toggle('active', !transcript.hidden);
            keepFeedPosition();
        };
        transcriptBtn.addEventListener('click', toggleTranscript);
        bubble.addEventListener('click', event => {
            if (event.target.closest('button, .svz-voice-wave') || String(getSelection())) return;
            toggleTranscript();
        });

        const status = el('span', 'svz-voice-status', { role: 'status' });
        if (state === 'pending') status.textContent = 'записывает голосовое…';
        if (state === 'failed') status.textContent = unsaved ? 'Голосовое не сохранено' : 'Голосовое не записалось';
        let retry;
        if (state === 'failed' && opts.onRetryVoice) {
            retry = button('svz-retry-voice', 'Повторить запись голосового', 'Повторить');
            retry.addEventListener('click', () => opts.onRetryVoice(view.id, api));
        }

        let dispose;
        if (url) {
            const audio = el('audio', 'svz-voice-audio', { preload: 'none' });
            audio.src = url;
            const play = button('svz-voice-play', 'Воспроизвести голосовое');
            const bodyCol = el('div', 'svz-voice-body');
            const { wave, bars } = createWaveform(view.text);
            wave.setAttribute('role', 'slider');
            wave.setAttribute('aria-label', 'Перемотка голосового');

            const metaRow = el('div', 'svz-voice-meta');
            const duration = el('span', 'svz-voice-duration');
            duration.textContent = formatAudioDuration(audio.duration);
            let speedIdx = 0;
            const speedBtn = button('svz-voice-speed', 'Скорость воспроизведения', '1×');
            metaRow.append(duration, speedBtn, transcriptBtn);
            bodyCol.append(wave, metaRow);

            const updateProgress = () => {
                const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
                const cur = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
                const ratio = dur > 0 ? Math.max(0, Math.min(1, cur / dur)) : 0;
                const activeIdx = dur > 0 && !audio.paused ? Math.min(bars.length - 1, Math.floor(ratio * bars.length)) : -1;
                frame.style.setProperty('--svz-voice-progress', `${(ratio * 100).toFixed(1)}%`);
                for (let i = 0; i < bars.length; i += 1) {
                    const played = dur > 0 && (i + 0.5) / bars.length <= ratio;
                    bars[i].classList.toggle('svz-voice-bar--played', played);
                    bars[i].classList.toggle('svz-voice-bar--active', i === activeIdx);
                }
                if (!audio.paused && dur > 0) {
                    duration.textContent = `${formatAudioDuration(cur)} / ${formatAudioDuration(dur)}`;
                } else {
                    duration.textContent = formatAudioDuration(dur || audio.duration);
                }
            };

            const updatePlayButton = () => {
                const playing = !audio.paused && !audio.ended;
                const label = playing ? 'Приостановить голосовое' : 'Воспроизвести голосовое';
                play.classList.toggle('svz-voice-play--playing', playing);
                frame.classList.toggle('svz-voice--playing', playing);
                play.setAttribute('aria-label', label);
                play.title = label;
                updateProgress();
            };

            const seekAt = clientX => {
                const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
                if (!dur) return;
                const rect = wave.getBoundingClientRect();
                if (!rect.width) return;
                const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
                audio.currentTime = ratio * dur;
                updateProgress();
            };

            let scrubbing = false;
            wave.addEventListener('pointerdown', e => {
                scrubbing = true;
                wave.setPointerCapture?.(e.pointerId);
                seekAt(e.clientX);
            });
            wave.addEventListener('pointermove', e => {
                if (scrubbing) seekAt(e.clientX);
            });
            wave.addEventListener('pointerup', () => { scrubbing = false; });

            speedBtn.addEventListener('click', () => {
                speedIdx = (speedIdx + 1) % VOICE_SPEEDS.length;
                const rate = VOICE_SPEEDS[speedIdx];
                audio.playbackRate = rate;
                speedBtn.textContent = `${rate}×`;
            });

            audio.addEventListener('durationchange', updateProgress);
            audio.addEventListener('timeupdate', updateProgress);
            audio.addEventListener('ended', () => {
                audio.currentTime = 0;
                updatePlayButton();
            });
            for (const event of ['play', 'pause']) audio.addEventListener(event, updatePlayButton);

            const playbackStatus = el('span', 'svz-voice-status svz-voice-playback-status', { role: 'status' });
            playbackStatus.hidden = true;
            audio.addEventListener('error', () => {
                playbackStatus.textContent = 'Не удалось воспроизвести голосовое';
                playbackStatus.hidden = false;
            });
            play.addEventListener('click', async () => {
                if (!audio.paused) return stopVoiceAudio(audio);
                playbackStatus.hidden = true;
                if (audio.error) audio.load();
                try {
                    audio.playbackRate = VOICE_SPEEDS[speedIdx];
                    await playVoiceAudio(audio);
                } catch (error) {
                    if (error.name === 'AbortError' || !bubble.isConnected) return;
                    playbackStatus.textContent = 'Не удалось воспроизвести голосовое';
                    playbackStatus.hidden = false;
                }
            });
            frame.append(play, bodyCol, playbackStatus, audio);
            dispose = () => {
                stopVoiceAudio(audio);
                audio.pause();
                audio.removeAttribute('src');
            };
        } else {
            const { wave } = createWaveform(view.text);
            if (state === 'pending') wave.classList.add('svz-voice-wave--pending');
            else if (state === 'done') {
                transcript.hidden = false;
                transcriptBtn.setAttribute('aria-expanded', 'true');
                transcriptBtn.classList.add('active');
            }
            const bodyCol = el('div', 'svz-voice-body');
            bodyCol.append(wave, status);
            frame.append(bodyCol, transcriptBtn);
        }
        if (unsaved) frame.append(status);
        if (retry) frame.append(retry);
        bubble.append(frame, transcript);
        return dispose;
    }

    function speakControls(row) {
        const control = button('svz-speak', 'Озвучить');
        control.hidden = !speakAvailable;
        let waiting = false;
        let disposed = false;
        let starting = false;
        let needsGesture = false;
        let playbackVersion = 0;
        let audio;

        function update() {
            const playing = Boolean(audio && !audio.paused && !audio.ended);
            let label = 'Озвучить';
            if (waiting) label = 'Озвучивание…';
            else if (playing) label = 'Приостановить озвучку';
            else if (needsGesture) label = 'Воспроизвести озвучку';
            control.disabled = waiting;
            control.setAttribute('aria-busy', String(waiting));
            control.setAttribute('aria-label', label);
            control.title = label;
            control.classList.toggle('svz-speak--playing', playing);
            control.classList.toggle('svz-speak--ready', needsGesture);
        }

        function playbackError() {
            if (!disposed && !control.hidden) opts.onSpeakError?.(undefined, SPEAK_PLAYBACK_ERROR);
        }

        function canPlay(version) {
            return !disposed && !control.hidden && version === playbackVersion;
        }

        function stopPlayback() {
            needsGesture = false;
            if (audio) stopVoiceAudio(audio);
            update();
        }

        async function play(version) {
            needsGesture = false;
            starting = true;
            try {
                await playVoiceAudio(audio);
            } catch (error) {
                if (!canPlay(version)) return;
                if (error.name === 'NotAllowedError') {
                    needsGesture = true;
                    opts.onSpeakError?.(undefined, 'Нажмите ещё раз, чтобы воспроизвести озвучку.');
                } else if (error.name !== 'AbortError') playbackError();
            } finally {
                starting = false;
                update();
            }
        }

        control.addEventListener('click', async () => {
            const version = playbackVersion;
            if (waiting || !canPlay(version)) return;
            if (audio && !audio.paused) return stopVoiceAudio(audio);
            if (needsGesture) return play(version);
            waiting = true;
            update();
            let url;
            try {
                url = storedVoiceUrl(await opts.onSpeak(row.view), location.origin);
            } catch (error) {
                if (!closed && version === playbackVersion) opts.onSpeakError?.(error);
            } finally {
                waiting = false;
                update();
            }
            if (!url || !canPlay(version)) return;
            if (!audio) {
                audio = new Audio();
                for (const event of ['play', 'pause', 'ended']) audio.addEventListener(event, update);
                audio.addEventListener('error', () => { if (!starting) playbackError(); });
            }
            if (audio.src !== url) audio.src = url;
            else if (audio.error) audio.load();
            await play(version);
        });
        return {
            control,
            setAvailable(available) {
                control.hidden = !available;
                if (!available) {
                    playbackVersion += 1;
                    stopPlayback();
                }
            },
            dispose() {
                disposed = true;
                stopPlayback();
                if (!audio) return;
                audio.removeAttribute('src');
                audio.load();
            },
        };
    }

    function setSpeakAvailable(available) {
        if (speakAvailable === available) return;
        speakAvailable = available;
        for (const row of displayed) row.speak?.setAvailable(available);
    }

    function messageRow(view) {
        const element = el('div', `svz-msg ${view.isUser ? 'svz-msg--out' : 'svz-msg--in'}`);
        const id = String(view.id);
        element.dataset.svzId = id;

        const bubble = el('div', 'svz-bubble');
        const images = (view.images ?? [])
            .map(url => isLocalBlobUrl(url) ? url : safeImageUrl(url, location.origin))
            .filter(Boolean);
        if (view.previewFile) {
            const url = URL.createObjectURL(view.previewFile);
            blobUrls.push(url);
            images.push(url);
        }
        const hasPhoto = Boolean(view.photo) || images.length > 0;
        element.classList.toggle('svz-msg--has-image', hasPhoto);
        element.classList.toggle('svz-msg--only-image', hasPhoto && !view.text?.trim() && !view.fileNames?.length && !view.forward?.text);
        if (view.forward?.text) {
            const fwd = el('div', 'svz-fwd');
            const fwdFrom = el('div', 'svz-fwd-from');
            fwdFrom.textContent = `↪ Переслано от ${view.forward.from}${view.forward.role ? ` (${view.forward.role})` : ''}`;
            const fwdText = el('div', 'svz-fwd-text');
            fwdText.textContent = view.forward.text;
            fwd.append(fwdFrom, fwdText);
            bubble.append(fwd);
        }
        let disposeVoice;
        if (view.voice) {
            element.classList.add('svz-msg--has-voice', `svz-voice--${view.voice.state}`);
            disposeVoice = voiceControls(view, bubble);
        } else if (view.photo) {
            element.classList.add(`svz-photo--${view.photo.state}`);
            bubble.append(photoFrame(view, images));
        } else {
            for (const url of images) bubble.append(photoThumbnail(url));
        }
        if (view.text && !view.voice) {
            const text = el('div', 'svz-text');
            text.textContent = view.text;
            bubble.append(text);
        }
        for (const name of view.fileNames ?? []) {
            const fileName = el('div', 'svz-file-name');
            fileName.textContent = name;
            bubble.append(fileName);
        }
        const time = el('span', 'svz-time');
        time.textContent = formatTime(view.ts);
        let retryOutgoing;
        if (view.isUser) {
            const read = el('span', 'svz-read', { role: 'img' });
            applyReadIndicator(read, safeThemeId(opts.themeId), 'unread', false);
            time.append(read);
            if (opts.onRetryOutgoing) {
                retryOutgoing = button('svz-retry-send', 'Повторить отправку', 'Повторить отправку');
                retryOutgoing.addEventListener('click', () => opts.onRetryOutgoing(view.id, api));
                time.prepend(retryOutgoing);
            }
        }
        bubble.append(time);
        element.append(bubble);

        const row = { view, element, retryOutgoing, disposeVoice };
        if (opts.onSpeak && view.canSpeak && !view.isUser && !hasPhoto && !view.voice) {
            row.speak = speakControls(row);
            row.disposeVoice = row.speak.dispose;
            element.append(row.speak.control);
        }

        const msgContentText = String(view.text || view.forward?.text || view.caption || '').trim();
        if (opts.onForward || opts.onDeleteMessage || msgContentText) {
            const actions = el('div', 'svz-msg-actions');
            if (opts.onForward && msgContentText) {
                const fwdBtn = button('svz-msg-act-btn', 'Переслать сообщение', '↪');
                fwdBtn.addEventListener('click', e => {
                    e.stopPropagation();
                    element.classList.remove('svz-msg--selected');
                    opts.onForward?.(view, api);
                });
                actions.append(fwdBtn);
            }
            if (msgContentText) {
                const copyBtn = button('svz-msg-act-btn', 'Копировать текст', '📋');
                copyBtn.addEventListener('click', async e => {
                    e.stopPropagation();
                    try { await navigator.clipboard?.writeText(msgContentText); } catch { /* ignore */ }
                    copyBtn.textContent = '✓';
                    setTimeout(() => { copyBtn.textContent = '📋'; }, 1200);
                });
                actions.append(copyBtn);
            }
            if (opts.onDeleteMessage) {
                const delBtn = button('svz-msg-act-btn svz-msg-act-btn--del', 'Удалить сообщение', '🗑');
                let armed = false;
                let timer = 0;
                delBtn.addEventListener('click', e => {
                    e.stopPropagation();
                    if (!armed) {
                        armed = true;
                        delBtn.classList.add('armed');
                        delBtn.textContent = '?';
                        delBtn.title = 'Нажми ещё раз, чтобы удалить';
                        timer = setTimeout(() => {
                            armed = false;
                            delBtn.classList.remove('armed');
                            delBtn.textContent = '🗑';
                            delBtn.title = 'Удалить сообщение';
                        }, 3000);
                        return;
                    }
                    clearTimeout(timer);
                    element.classList.remove('svz-msg--selected');
                    opts.onDeleteMessage?.(view, api);
                });
                actions.append(delBtn);
            }
            element.append(actions);

            bubble.addEventListener('click', e => {
                if (e.target.closest('button, a, audio, .svz-voice-wave') || String(getSelection())) return;
                const wasSelected = element.classList.contains('svz-msg--selected');
                for (const rowEl of feed.querySelectorAll('.svz-msg--selected')) rowEl.classList.remove('svz-msg--selected');
                if (!wasSelected) element.classList.add('svz-msg--selected');
            });
        }

        byId.set(id, row);
        return row;
    }

    function addMessage(view, state) {
        const live = root.isConnected;
        if (live) onScroll();
        empty.hidden = true;
        const row = messageRow(view);
        if (live) row.element.classList.add('svz-msg--fresh');
        displayed.push(row);
        appendRow(row);
        setState(view.id, state);
        refreshChoices();
        if (live) {
            keepFeedPosition();
            if (!view.isUser) updatePresence();
        }
        return row.element;
    }

    function syncMessages(views, hiddenIds, { photosOnly = false } = {}) {
        const ordered = [];
        for (const incoming of views) {
            if (!hasMessage(incoming.id)) {
                if (hiddenIds?.has(incoming.id)) continue;
                addMessage(incoming, incoming.state);
            }
            const row = byId.get(String(incoming.id));
            const view = photosOnly ? photoUpdateView(row.view, incoming) : incoming;
            const hasMediaState = view.voice || row.view.voice || view.photo || row.view.photo || view.canSpeak || row.view.canSpeak
                || view.fileNames?.length || row.view.fileNames?.length;
            if (hasMediaState && !sameMessageView(row.view, view)) ordered.push(messageRow(view));
            else {
                row.view = view;
                ordered.push(row);
            }
        }
        const inFile = new Set(ordered);
        for (const row of displayed) {
            if (inFile.has(row)) continue;
            row.disposeVoice?.();
            if (row !== byId.get(String(row.view.id))) continue;
            if (row.state === 'pending' || row.state === 'failed') ordered.push(row);
            else byId.delete(String(row.view.id));
        }
        if (ordered.length === displayed.length && ordered.every((row, index) => row === displayed[index])) {
            refreshChoices();
            return;
        }

        const scrollTop = feed.scrollTop;
        displayed = ordered;
        lastKey = null;
        lastMessage = null;
        feed.replaceChildren(empty);
        empty.hidden = displayed.length > 0;
        for (const row of displayed) appendRow(row);
        placeRetry();
        refreshChoices();
        if (!followsEnd) feed.scrollTop = scrollTop;
        keepFeedPosition();
        updatePresence();
    }

    function setState(id, state) {
        const row = byId.get(String(id));
        if (!row) return;
        const changed = row.state !== state;
        row.state = state;
        row.element.classList.toggle('svz-msg--pending', state === 'pending');
        row.element.classList.toggle('svz-msg--failed', state === 'failed');
        if (row.retryOutgoing) row.retryOutgoing.hidden = state !== 'failed';
        const read = row.element.querySelector('.svz-read');
        if (read && read.dataset.readState !== 'read') {
            applyReadIndicator(read, safeThemeId(opts.themeId), state === 'pending' ? 'pending' : 'unread', false);
        }
        if (changed && root.isConnected) keepFeedPosition();
    }

    function placeRetry() {
        const anchor = retryAfter == null ? null : byId.get(String(retryAfter))?.element;
        if (anchor) anchor.after(retry);
        else retry.remove();
    }

    function setRetry(id) {
        if (retryAfter === id) return;
        if (root.isConnected) onScroll();
        retryAfter = id;
        placeRetry();
        if (root.isConnected) keepFeedPosition();
    }

    function setRead(id, on) {
        const read = byId.get(String(id))?.element.querySelector('.svz-read');
        if (read) applyReadIndicator(read, safeThemeId(opts.themeId), on ? 'read' : 'unread', Boolean(on));
    }

    function setReplyPlaying(playing) {
        replyPlaying = playing;
        updatePresence();
    }
    const setTyping = (on, label) => {
        const curTheme = safeThemeId(opts.themeId);
        typingText.textContent = label || themeMeta(curTheme).typingLabel;
        typing.hidden = !on;
        updatePresence();
        keepFeedPosition();
    };

    function fit() {
        input.style.height = 'auto';
        input.style.height = `${input.scrollHeight}px`;
    }
    function clearAttach() {
        attached = null; attachedUrl = null; file.value = '';
        previewImg.removeAttribute('src'); preview.hidden = true;
    }
    function sendDraft(draft) {
        choicesBar.remove();
        try { opts.onSend?.(draft, api); } catch (e) { console.error('[Svyaz]', e); }
    }

    function submit() {
        const text = input.value.trim();
        if (!text && !attached) return;
        const draft = { text, file: attached, previewUrl: attachedUrl };
        input.value = ''; fit(); clearAttach(); emojiPanel.hidden = true;
        sendDraft(draft);
        input.focus({ preventScroll: true });
    }
    const coarse = () => { try { return matchMedia('(pointer: coarse)').matches; } catch { return false; } };

    input.addEventListener('input', fit);
    input.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && opts.enterSends?.() && !coarse()) {
            e.preventDefault(); submit();
        }
    });
    sendBtn.addEventListener('click', submit);

    let recording;
    let recNoticeTimer;

    function recordingSettings() {
        try { return getSettings(); } catch { return {}; }
    }

    function showRecordingNotice(text) {
        clearTimeout(recNoticeTimer);
        recNotice.textContent = text;
        if (text) recNoticeTimer = setTimeout(() => { recNotice.textContent = ''; }, RECORDING_NOTICE_MS);
    }

    function stopTracks(stream) {
        stream?.getTracks().forEach(track => track.stop());
    }

    function stopAudioCapture(session) {
        const stream = session.stream;
        session.stream = undefined;
        try {
            if (session.recorder && session.recorder.state !== 'inactive') session.recorder.stop();
        } catch {
            session.audioFailed = true;
            session.finishAudio?.();
        }
        stopTracks(stream);
    }

    function abortBrowserRecognition(session) {
        const recognition = session.recognition;
        session.recognition = undefined;
        try { recognition?.abort(); } catch { /* Уже остановлено браузером. */ }
        session.finishSpeech?.();
    }

    function stopBrowserRecognition(session) {
        if (!session.recognition || session.speechFinished) return;
        session.speechFinished = new Promise(resolve => {
            const timeout = setTimeout(() => abortBrowserRecognition(session), SPEECH_END_TIMEOUT_MS);
            session.finishSpeech = () => {
                clearTimeout(timeout);
                session.finishSpeech = undefined;
                resolve();
            };
        });
        try { session.recognition.stop(); } catch { abortBrowserRecognition(session); }
    }

    function stopRecording(session) {
        clearInterval(session.tick);
        clearTimeout(session.limit);
        recBar.classList.remove('svz-voice-rec-bar--recording');
        stopBrowserRecognition(session);
        stopAudioCapture(session);
    }

    function cancelRecording() {
        const session = recording;
        if (!session) return;
        recording = undefined;
        session.controller.abort();
        abortBrowserRecognition(session);
        stopRecording(session);
        recBar.hidden = true;
        row.hidden = !lockedBar.hidden;
        recTextInp.value = '';
    }

    function startBrowserRecognition(session) {
        const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!Recognition) return;
        try {
            const recognition = new Recognition();
            if (session.language) recognition.lang = session.language.tag;
            recognition.continuous = true;
            recognition.interimResults = true;
            recognition.onresult = event => {
                if (recording !== session || session.recognition !== recognition || session.edited) return;
                const text = Array.from(event.results, result => result[0]?.transcript ?? '').join(' ').trim();
                if (text) recTextInp.value = text;
            };
            recognition.onend = () => {
                session.recognition = undefined;
                session.finishSpeech?.();
            };
            session.recognition = recognition;
            recognition.start();
        } catch { session.recognition = undefined; }
    }

    function recordingErrorMessage(blob) {
        return blob ? 'Запись прервалась, сохранён фрагмент.' : 'Запись прервалась, звук не сохранился.';
    }

    function captureAudio(session, stream) {
        session.stream = stream;
        const recorder = new MediaRecorder(stream);
        session.recorder = recorder;
        recorder.start();
        const chunks = [];
        session.audio = new Promise(resolve => {
            session.finishAudio = () => {
                session.finishAudio = undefined;
                const type = recorder.mimeType || chunks[0]?.type || 'audio/webm';
                const blob = chunks.length ? new Blob(chunks, { type }) : undefined;
                chunks.length = 0;
                resolve(blob);
                return blob;
            };
        });
        recorder.ondataavailable = event => {
            if (recording === session && event.data.size) chunks.push(event.data);
        };
        recorder.onerror = () => { session.audioFailed = true; };
        recorder.onstop = () => {
            const blob = session.finishAudio?.();
            if (recording !== session) return;
            stopRecording(session);
            if (session.sending) return;
            if (session.audioFailed) recStatus.textContent = recordingErrorMessage(blob);
            else if (!session.atLimit) recStatus.textContent = 'Запись остановлена.';
        };
    }

    function startRecordingTimer(session) {
        clearInterval(session.tick);
        clearTimeout(session.limit);
        const startedAt = performance.now();
        session.tick = setInterval(() => {
            const elapsed = Math.min(performance.now() - startedAt, MAX_RECORDING_MS);
            recTimerEl.textContent = formatAudioDuration(elapsed / 1000);
        }, RECORDING_TICK_MS);
        session.limit = setTimeout(() => {
            session.atLimit = true;
            recTimerEl.textContent = formatAudioDuration(MAX_RECORDING_MS / 1000);
            recStatus.textContent = 'Достигнут предел записи (3:00).';
            stopRecording(session);
        }, MAX_RECORDING_MS);
    }

    micBtn.addEventListener('click', async () => {
        if (recording || closed || !lockedBar.hidden) return;
        const language = normalizeSpeechLanguage(recordingSettings().sttLanguage)
            ?? normalizeSpeechLanguage(navigator.language) ?? normalizeSpeechLanguage(document.documentElement.lang);
        const session = { controller: new AbortController(), language };
        recording = session;
        showRecordingNotice('');
        emojiPanel.hidden = true;
        row.hidden = true;
        recBar.hidden = false;
        recTextInp.readOnly = false;
        recSendBtn.disabled = false;
        recTimerEl.textContent = '0:00';
        startBrowserRecognition(session);
        if (session.recognition) startRecordingTimer(session);
        if (!globalThis.MediaRecorder || !navigator.mediaDevices?.getUserMedia) {
            recStatus.textContent = session.recognition ? 'Диктовка без записи звука.' : 'Запись звука недоступна. Можно ввести текст.';
            return;
        }
        recStatus.textContent = 'Ожидаю доступ к микрофону…';
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            if (recording !== session || session.sending || session.atLimit) {
                stopTracks(stream);
                return;
            }
            captureAudio(session, stream);
            startRecordingTimer(session);
            recBar.classList.add('svz-voice-rec-bar--recording');
            recStatus.textContent = '';
        } catch {
            if (recording !== session || session.sending || session.atLimit) return;
            stopAudioCapture(session);
            recStatus.textContent = session.recognition ? 'Диктовка без записи звука.' : 'Микрофон недоступен. Можно отправить текст.';
        }
    });

    recTextInp.addEventListener('input', event => {
        if (event.isTrusted && recording) recording.edited = true;
    });
    recCancelBtn.addEventListener('click', () => {
        cancelRecording();
        micBtn.focus({ preventScroll: true });
    });
    lifetime.signal.addEventListener('abort', () => {
        cancelRecording();
        clearTimeout(recNoticeTimer);
    }, { once: true });

    recSendBtn.addEventListener('click', async () => {
        const session = recording;
        if (!session || session.sending) return;
        session.sending = true;
        recSendBtn.disabled = true;
        recTextInp.readOnly = true;
        const config = session.edited ? undefined : sttConfig(recordingSettings());
        recStatus.textContent = 'Завершаю запись…';
        stopRecording(session);
        const blob = session.audio ? await session.audio : undefined;
        if (recording !== session) return;
        let transcript;
        const notices = [];
        if (session.audioFailed) notices.push(recordingErrorMessage(blob));
        if (config && blob) {
            if (blob.size > MAX_TRANSCRIPTION_BYTES) {
                notices.push('Запись слишком большая для распознавания по API.');
            } else {
                recStatus.textContent = 'Расшифровываю…';
                transcript = await requestTranscription(blob, session.language?.code, config, session.controller.signal);
                if (recording !== session) return;
                if (!transcript) notices.push('Не удалось расшифровать запись по API.');
            }
        }
        if (!transcript && !session.edited && session.speechFinished) {
            await session.speechFinished;
            if (recording !== session) return;
        }
        const text = transcript || recTextInp.value.trim();
        cancelRecording();
        if (!blob && !notices.length) notices.push(text ? 'Звук не записан. Отправлен только текст.' : 'Звук не записан.');
        if (notices.length) showRecordingNotice(notices.join(' '));
        if (!blob && !text) return;
        const voiceText = text || 'Голосовое сообщение';
        const previewUrl = blob ? URL.createObjectURL(blob) : undefined;
        if (previewUrl) blobUrls.push(previewUrl);
        sendDraft({
            text: voiceText,
            voice: { text: voiceText, blob, previewUrl, ext: blob ? voiceNoteExtension(blob.type) : undefined },
        });
    });
    emojiBtn.addEventListener('click', () => { emojiPanel.hidden = !emojiPanel.hidden; });
    emojiPanel.addEventListener('click', e => {
        const b = e.target.closest('.svz-emoji'); if (!b) return;
        const s = input.selectionStart ?? input.value.length, t = input.selectionEnd ?? s;
        input.setRangeText(b.textContent, s, t, 'end'); fit();
    });
    attachBtn.addEventListener('click', () => file.click());
    file.addEventListener('change', () => {
        const f = file.files?.[0]; if (!f) return;
        if (attachedUrl) URL.revokeObjectURL(attachedUrl);
        attached = f; attachedUrl = URL.createObjectURL(f); blobUrls.push(attachedUrl);
        previewImg.src = attachedUrl; preview.hidden = false;
    });
    previewClear.addEventListener('click', clearAttach);
    feed.addEventListener('scroll', onScroll, { passive: true });
    jump.addEventListener('click', scrollToEnd);
    back.addEventListener('click', () => {
        if (opts.onBack) opts.onBack();
        else close();
    });

    const vv = window.visualViewport;
    const onVv = () => {
        if (!vv || embedded) return;
        onScroll();
        root.style.setProperty('--svz-vh', `${vv.height}px`);
        root.style.setProperty('--svz-vtop', `${vv.offsetTop}px`);
        keepFeedPosition();
    };
    vv?.addEventListener('resize', onVv);
    vv?.addEventListener('scroll', onVv);
    const feedResize = new ResizeObserver(keepFeedPosition);

    const onKey = e => {
        if (e.key !== 'Escape') return;
        if (photoViewer.open) {
            e.stopPropagation();
            e.preventDefault();
            photoViewer.close();
            return;
        }
        if (!emojiPanel.hidden) {
            e.stopPropagation();
            emojiPanel.hidden = true;
            return;
        }
        if (chatMenu && !chatMenu.hidden) {
            e.stopPropagation();
            chatMenu.hidden = true;
            menuBtnRef?.setAttribute('aria-expanded', 'false');
            return;
        }
        if (!embedded) {
            e.stopPropagation();
            close();
        }
    };
    document.addEventListener('keydown', onKey, true);

    let pushed = false;
    function attachHistory() {
        if (closed || embedded) return;
        if (!history.state?.svz) {
            try { history.pushState({ svz: 1 }, ''); } catch { /* без истории — закрытие кнопкой */ }
        }
        pushed = Boolean(history.state?.svz);
        window.addEventListener('popstate', destroy);
    }

    function destroy() {
        if (closed) return;
        closed = true;
        lifetime.abort();
        clearTimeout(presenceTimer);
        clearTimeout(moodTimer);
        feedResize.disconnect();
        voiceMetadata?.disconnect();
        for (const row of displayed) row.disposeVoice?.();
        window.removeEventListener('popstate', destroy);
        document.removeEventListener('keydown', onKey, true);
        vv?.removeEventListener('resize', onVv);
        vv?.removeEventListener('scroll', onVv);
        if (!embedded) document.documentElement.classList.remove('svz-lock');
        blobUrls.forEach(u => URL.revokeObjectURL(u));
        root.remove();
        if (current === api) current = null;
        try { opts.onClose?.(); } catch (e) { console.error('[Svyaz]', e); }
    }

    function close(silent) {
        if (closed) return;
        if (pushed && !silent && history.state?.svz) goBack();
        destroy();
    }

    function removeMessage(id) {
        const row = byId.get(String(id));
        if (!row) return;
        row.disposeVoice?.();
        byId.delete(String(id));
        displayed = displayed.filter(item => item !== row);
        row.element.remove();
        empty.hidden = displayed.length > 0;
        if (retryAfter === id) setRetry();
        refreshChoices();
        keepFeedPosition();
    }

    function clearMessages() {
        for (const row of displayed) row.disposeVoice?.();
        byId.clear();
        displayed = [];
        lastKey = null;
        lastMessage = null;
        retryAfter = undefined;
        feed.replaceChildren(empty);
        empty.hidden = false;
        setRetry();
        updatePresence();
    }

    function setContactBanner(banner) {
        contactBanner.replaceChildren();
        if (!banner || !banner.text) {
            contactBanner.hidden = true;
            contactBanner.removeAttribute('data-tone');
            keepFeedPosition();
            return;
        }
        contactBanner.hidden = false;
        contactBanner.dataset.tone = banner.tone || 'info';
        const txt = el('span', 'svz-contact-banner-text');
        txt.textContent = String(banner.text);
        contactBanner.append(txt);
        if (banner.actionLabel && banner.onAction) {
            const act = el('button', 'svz-contact-banner-btn', { type: 'button' });
            act.textContent = banner.actionLabel;
            act.addEventListener('click', () => banner.onAction?.(api));
            contactBanner.append(act);
        }
        keepFeedPosition();
    }

    function setInputLocked(reason) {
        const msg = String(reason || '').trim();
        if (!msg) {
            lockedBar.hidden = true;
            lockedBar.textContent = '';
            row.hidden = !recBar.hidden;
            refreshChoices();
            return;
        }
        cancelRecording();
        row.hidden = true;
        lockedBar.textContent = msg;
        lockedBar.hidden = false;
        refreshChoices();
        keepFeedPosition();
    }

    const hasMessage = id => byId.has(String(id));
    const api = {
        el: root, thread: opts.thread, addMessage, hasMessage, syncMessages, removeMessage, clearMessages,
        setState, setRead, setReplyPlaying, setTyping, setRetry,
        setChoicesEnabled, setStatus, setContactBanner, setInputLocked, showRelToast, scrollToEnd, close, setMood, setSpeakAvailable,
        cancelRecording,
        signal: lifetime.signal, isOpen: () => !closed,
    };
    current = api;
    for (const view of opts.views ?? []) addMessage(view, view.state);
    if (opts.contactBanner) setContactBanner(opts.contactBanner);
    if (opts.inputLockedReason) setInputLocked(opts.inputLockedReason);
    themeUpdateSeq = true;
    applyThemeDetails(safeThemeId(opts.themeId));
    try {
        onSettingsChanged(s => {
            if (closed) return;
            if (!embedded) {
                root.dataset.svzTheme = s.uiTheme;
                root.dataset.svzMode = s.uiColorMode;
                root.dataset.svzAnim = s.uiAnimations ? 'on' : 'off';
            }
            applyThemeDetails(s.uiTheme);
        });
    } catch { /* в автономном preview getSettings может быть заглушкой */ }
    updatePresence();
    document.addEventListener('visibilitychange', updatePresence, { signal: lifetime.signal });
    root.addEventListener('click', e => {
        if (chatMenu && !chatMenu.hidden && !e.target.closest('.svz-chat-menu-wrap')) {
            chatMenu.hidden = true;
            root.querySelector('.svz-chat-menu-btn')?.setAttribute('aria-expanded', 'false');
        }
        if (!e.target.closest('.svz-msg')) {
            for (const rowEl of feed.querySelectorAll('.svz-msg--selected')) rowEl.classList.remove('svz-msg--selected');
        }
    }, { signal: lifetime.signal });
    (opts.container || document.body).append(root);
    root.dataset.svzScheme = screenScheme(root);
    if (!embedded) {
        document.documentElement.classList.add('svz-lock');
        onVv();
    }
    scrollToEnd();
    feedResize.observe(feed);
    if (pendingHistoryBack) pendingHistoryBack.then(attachHistory);
    else attachHistory();
    if (!coarse()) input.focus({ preventScroll: true });
    return api;
}

export const getOpenScreen = () => current;
