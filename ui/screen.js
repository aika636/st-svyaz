import { formatTime, dayLabel, dayKey, ONLINE_AFTER_MESSAGE_MS, presenceStatus } from '../core/time.js';
import { EMOJI } from '../core/emoji.js';
import { messageSeries } from '../core/series.js';
import { colorScheme } from '../core/color.js';
import { sameMessageView } from '../core/message.js';
import { decayMood } from '../core/mood.js';

import { formatAudioDuration, playVoiceAudio, stopVoiceAudio } from './voice-player.js';

const OWN = 'data-svz-own';
const FOLLOW_END_PX = 80;
const VOICE_WAVE_HEIGHTS = [9, 15, 21, 12, 17, 26, 19, 9, 13];
const VOICE_WAVE_BARS = 18;
const SPEAK_PLAYBACK_ERROR = 'Не удалось воспроизвести озвучку.';
const MOOD_REFRESH_MS = 60_000;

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

// onSpeak(view) возвращает проверенный URL аудио. onSpeakError(error, message) показывает ошибку.
// draft: { text, file }. Возвращает api экрана; повторный вызов закрывает предыдущий экран.
export function openScreen(opts) {
    current?.close(true);

    const root = el('div', 'svz-screen', { role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.name });
    const header = el('header', 'svz-header');
    const back = button('svz-back', 'Назад');
    const avatar = el('img', 'svz-avatar', { alt: '' });
    if (opts.avatarUrl) avatar.src = opts.avatarUrl;
    const title = el('div', 'svz-title');
    const nameEl = el('div', 'svz-name'); nameEl.textContent = opts.name;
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
    title.append(nameEl, statusEl);
    header.append(back, avatar, title, reconcile);

    const feed = el('main', 'svz-feed');
    const empty = el('div', 'svz-empty'); empty.textContent = 'Сообщений пока нет';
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
    const sendBtn = button('svz-send', 'Отправить');
    row.append(attachBtn, input, emojiBtn, sendBtn);
    composer.append(preview, emojiPanel, row, file);

    const photoViewer = el('dialog', 'svz-photo-viewer', { 'aria-label': 'Фото' });
    const fullPhoto = el('img', 'svz-photo-full', { alt: 'Фото из переписки' });
    const closePhoto = button('svz-photo-close', 'Закрыть фото');
    closePhoto.addEventListener('click', () => photoViewer.close());
    photoViewer.addEventListener('close', () => fullPhoto.removeAttribute('src'));
    photoViewer.append(fullPhoto, closePhoto);

    const body = el('div', 'svz-body');
    body.append(feed, jump);
    root.append(header, body, typing, composer, photoViewer);
    feed.append(empty);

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
            audio.preload = 'metadata';
            if (audio.paused && audio.readyState === 0) audio.load();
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

    function updatePresence() {
        clearTimeout(presenceTimer);
        const now = Date.now();
        const lastCharAt = displayed.reduce((latest, { view }) =>
            !view.isUser && view.ts != null ? Math.max(latest ?? view.ts, view.ts) : latest, null);
        const playing = replyPlaying || !typing.hidden;
        const status = presenceStatus(lastCharAt, { now, playing });
        statusText.textContent = status;
        statusText.hidden = !status;
        statusEl.hidden = statusText.hidden && moodIndicator.hidden;
        if (playing || lastCharAt == null) return;
        const midnight = new Date(now).setHours(24, 0, 0, 0);
        const offlineAt = lastCharAt + ONLINE_AFTER_MESSAGE_MS;
        presenceTimer = setTimeout(updatePresence, Math.min(offlineAt > now ? offlineAt : midnight, midnight) - now);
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
        // При изменении размера браузер сам может сдвинуть scrollTop.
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
        status.textContent = pending ? 'отправляет фото…' : 'Фото не загрузилось';
        frame.append(status);
        if (!pending && opts.onRetryPhoto && view.photo.state === 'failed') {
            const retry = button('svz-retry-photo', 'Повторить отправку фото', 'Повторить');
            retry.addEventListener('click', () => opts.onRetryPhoto(view.id, api));
            frame.append(retry);
        }
        return frame;
    }

    function voiceControls(view, bubble) {
        const { state, url, unsaved } = view.voice;
        const frame = el('div', 'svz-voice-frame');
        const details = el('button', 'svz-voice-details', { type: 'button', 'aria-expanded': 'false',
            'aria-label': 'Расшифровка голосового' });
        const transcript = el('div', 'svz-voice-transcript');
        transcript.hidden = true;
        transcript.textContent = view.text;
        details.addEventListener('click', () => {
            transcript.hidden = !transcript.hidden;
            details.setAttribute('aria-expanded', String(!transcript.hidden));
            keepFeedPosition();
        });
        bubble.addEventListener('click', event => {
            if (event.target.closest('button') || String(getSelection())) return;
            details.click();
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
            const audio = el('audio', 'svz-voice-audio', { preload: voiceMetadata ? 'none' : 'metadata' });
            audio.src = url;
            const play = button('svz-voice-play', 'Воспроизвести голосовое');
            const wave = el('span', 'svz-voice-wave', { 'aria-hidden': 'true' });
            const offset = view.text.length % VOICE_WAVE_HEIGHTS.length;
            for (let index = 0; index < VOICE_WAVE_BARS; index += 1) {
                const bar = el('i');
                const height = VOICE_WAVE_HEIGHTS[(index + offset) % VOICE_WAVE_HEIGHTS.length];
                bar.style.height = `${height}px`;
                wave.append(bar);
            }
            const duration = el('span', 'svz-voice-duration');
            duration.textContent = formatAudioDuration(audio.duration);
            details.append(wave, duration);
            function updatePlayButton() {
                const playing = !audio.paused && !audio.ended;
                const label = playing ? 'Приостановить голосовое' : 'Воспроизвести голосовое';
                play.classList.toggle('svz-voice-play--playing', playing);
                play.setAttribute('aria-label', label);
                play.title = label;
            }
            audio.addEventListener('durationchange', () => {
                duration.textContent = formatAudioDuration(audio.duration);
            });
            for (const event of ['play', 'pause', 'ended']) audio.addEventListener(event, updatePlayButton);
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
                    await playVoiceAudio(audio);
                } catch (error) {
                    if (error.name === 'AbortError' || !bubble.isConnected) return;
                    playbackStatus.textContent = 'Не удалось воспроизвести голосовое';
                    playbackStatus.hidden = false;
                }
            });
            frame.append(play, details, playbackStatus, audio);
            voiceMetadata?.observe(frame);
            dispose = () => {
                voiceMetadata?.unobserve(frame);
                stopVoiceAudio(audio);
                audio.removeAttribute('src');
                audio.load();
            };
        } else {
            details.append(status);
            frame.append(details);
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
                url = await opts.onSpeak(row.view);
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
        const images = [...(view.images ?? [])];
        if (view.previewFile) {
            const url = URL.createObjectURL(view.previewFile);
            blobUrls.push(url);
            images.push(url);
        }
        const hasPhoto = Boolean(view.photo) || images.length > 0;
        element.classList.toggle('svz-msg--has-image', hasPhoto);
        element.classList.toggle('svz-msg--only-image', hasPhoto && !view.text?.trim() && !view.fileNames?.length);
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
            const read = el('span', 'svz-read', { role: 'img', 'aria-label': 'Прочитано', title: 'Прочитано' });
            read.textContent = '✓✓';
            read.hidden = true;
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
        byId.set(id, row);
        return row;
    }

    function addMessage(view, state) {
        if (root.isConnected) onScroll();
        empty.hidden = true;
        const row = messageRow(view);
        displayed.push(row);
        appendRow(row);
        setState(view.id, state);
        if (root.isConnected) {
            keepFeedPosition();
            if (!view.isUser) updatePresence();
        }
        return row.element;
    }

    function syncMessages(views, hiddenIds) {
        const ordered = [];
        for (const view of views) {
            if (!hasMessage(view.id)) {
                if (hiddenIds?.has(view.id)) continue;
                addMessage(view, view.state);
            }
            const row = byId.get(String(view.id));
            const hasMediaState = view.voice || row.view.voice || view.photo || row.view.photo || view.canSpeak || row.view.canSpeak
                || view.fileNames?.length || row.view.fileNames?.length;
            if (hasMediaState && !sameMessageView(row.view, view)) ordered.push(messageRow(view));
            else {
                if (row.speak) row.view = view;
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
        if (ordered.length === displayed.length && ordered.every((row, index) => row === displayed[index])) return;

        const scrollTop = feed.scrollTop;
        displayed = ordered;
        lastKey = null;
        lastMessage = null;
        feed.replaceChildren(empty);
        empty.hidden = displayed.length > 0;
        for (const row of displayed) appendRow(row);
        placeRetry();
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
        if (read) read.hidden = !on;
    }

    function setReplyPlaying(playing) {
        replyPlaying = playing;
        updatePresence();
    }
    const setTyping = (on, label = 'печатает…') => {
        typingText.textContent = label;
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
    function submit() {
        const text = input.value.trim();
        if (!text && !attached) return;
        const draft = { text, file: attached, previewUrl: attachedUrl };
        input.value = ''; fit(); clearAttach(); emojiPanel.hidden = true;
        try { opts.onSend?.(draft, api); } catch (e) { console.error('[Svyaz]', e); }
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
    back.addEventListener('click', () => close());

    // Клавиатура на телефоне: подгоняем высоту под видимую область.
    const vv = window.visualViewport;
    const onVv = () => {
        if (!vv) return;
        // scrollTop мог измениться раньше, чем браузер доставил событие scroll.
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
        e.stopPropagation();
        if (photoViewer.open) {
            e.preventDefault();
            photoViewer.close();
            return;
        }
        if (!emojiPanel.hidden) emojiPanel.hidden = true; else close();
    };
    document.addEventListener('keydown', onKey, true);

    // Системная «назад» на Android: свой шаг в истории, снимаем его по popstate.
    let pushed = false;
    function attachHistory() {
        if (closed) return;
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
        document.documentElement.classList.remove('svz-lock');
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

    const hasMessage = id => byId.has(String(id));
    const api = {
        el: root, addMessage, hasMessage, syncMessages, setState, setRead, setReplyPlaying, setTyping, setRetry,
        scrollToEnd, close, setMood, setSpeakAvailable, signal: lifetime.signal, isOpen: () => !closed,
    };
    current = api;
    for (const view of opts.views ?? []) addMessage(view, view.state);
    updatePresence();
    document.addEventListener('visibilitychange', updatePresence, { signal: lifetime.signal });
    document.body.append(root);
    root.dataset.svzScheme = screenScheme(root);
    document.documentElement.classList.add('svz-lock');
    onVv();
    scrollToEnd();
    feedResize.observe(feed);
    if (pendingHistoryBack) pendingHistoryBack.then(attachHistory);
    else attachHistory();
    if (!coarse()) input.focus({ preventScroll: true });
    return api;
}

export const getOpenScreen = () => current;
