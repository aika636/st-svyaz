// Полноэкранный оверлей голосового звонка с анимациями вызова, речи бота/пользователя и живой расшифровкой.
import { getSettings } from '../st/ctx.js';
import { formatTime } from '../core/time.js';
import { safeImageUrl } from '../core/image-path.js';
import { effectiveColorMode, themeMeta } from './themes.js';
import { playUiSound, startRingtone, startRingback } from './sounds.js';

function el(tag, cls, attrs = {}) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    for (const [k, v] of Object.entries(attrs)) {
        if (v != null) node.setAttribute(k, v);
    }
    return node;
}

function makeWaveBars(cls) {
    const wrap = el('div', `svz-call-wave ${cls}`, { 'aria-hidden': 'true' });
    for (let i = 0; i < 9; i += 1) {
        const bar = el('i');
        bar.style.setProperty('--svz-call-i', String(i));
        wrap.append(bar);
    }
    return wrap;
}

export function openCallOverlay(opts = {}) {
    const settings = getSettings();
    const themeId = opts.themeId || settings.uiTheme || 'telegram';
    const meta = themeMeta(themeId);
    const mode = effectiveColorMode(meta.id, opts.colorMode || settings.uiColorMode);
    const container = opts.container || document.body;
    const isIncoming = opts.direction === 'incoming';
    const name = String(opts.name || 'Собеседник');
    const role = String(opts.role || '');

    let closed = false;
    let soundOn = opts.soundEnabled !== false && settings.uiSounds !== false;
    let transcriptOpen = true;
    let busy = false;
    let state = isIncoming ? 'ringing' : 'dialing';
    let startedAt = 0;
    let durationTimer = 0;
    let userSpeakPulseTimer = 0;
    let recognition = null;
    let listeningMic = false;
    let stopLoopSound = () => {};
    const transcript = [];

    const root = el('div', 'svz-call-overlay', {
        'data-svz-own': '',
        'data-svz-theme': meta.id,
        'data-svz-mode': mode,
        'data-svz-anim': settings.uiAnimations ? 'on' : 'off',
        'data-call-state': state,
        'data-speaker': 'none',
        role: 'dialog',
        'aria-label': `Звонок: ${name}`,
    });

    const card = el('div', 'svz-call-card');

    // Верхняя строка: тема, таймер, переключатель звука и расшифровки
    const topBar = el('div', 'svz-call-top');
    const topLeft = el('div', 'svz-call-top-left');
    const appLabel = el('span', 'svz-call-badge');
    appLabel.textContent = `${meta.notifyTitle} · Звонок`;
    const timerEl = el('span', 'svz-call-timer');
    timerEl.textContent = isIncoming ? 'Входящий…' : 'Соединение…';
    const voiceBadgeEl = el('span', 'svz-call-voice-badge');
    voiceBadgeEl.hidden = true;
    topLeft.append(appLabel, timerEl, voiceBadgeEl);

    const topRight = el('div', 'svz-call-top-right');
    const soundBtn = el('button', 'svz-call-icon-btn', { type: 'button', title: 'Звук звонка' });
    const renderSoundBtn = () => {
        soundBtn.textContent = soundOn ? '🔊' : '🔇';
        soundBtn.classList.toggle('muted', !soundOn);
    };
    renderSoundBtn();

    const transcriptToggleBtn = el('button', 'svz-call-icon-btn active', {
        type: 'button',
        title: 'Показать/скрыть расшифровку звонка',
    });
    transcriptToggleBtn.textContent = '📝';
    topRight.append(soundBtn, transcriptToggleBtn);
    topBar.append(topLeft, topRight);

    // Центр: аватар с расходящимися кольцами и живыми индикаторами речи
    const hero = el('div', 'svz-call-hero');
    const avStage = el('div', 'svz-call-av-stage');
    const rings = el('div', 'svz-call-rings', { 'aria-hidden': 'true' });
    rings.append(el('span'), el('span'), el('span'));

    const avCircle = el('div', 'svz-call-avatar');
    const avatarUrl = safeImageUrl(opts.avatarUrl, location.origin);
    if (avatarUrl) {
        const img = el('img', '', { src: avatarUrl, alt: name });
        avCircle.append(img);
    } else {
        avCircle.textContent = name.slice(0, 2).toUpperCase();
        if (opts.avatarColor) avCircle.style.backgroundColor = opts.avatarColor;
    }
    avStage.append(rings, avCircle);

    const whoName = el('div', 'svz-call-name');
    whoName.textContent = name;
    const whoRole = el('div', 'svz-call-role');
    whoRole.textContent = role || 'Голосовая связь';
    whoRole.hidden = !role;

    const statusLine = el('div', 'svz-call-status');
    statusLine.textContent = isIncoming ? 'Входящий вызов…' : 'Идут гудки…';

    // Блок визуализации речи собеседника и пользователя
    const wavesBox = el('div', 'svz-call-waves');
    const botSpeakRow = el('div', 'svz-call-speak-row svz-call-speak-row--bot');
    const botWave = makeWaveBars('svz-call-wave--bot');
    const botSpeakLabel = el('span', 'svz-call-speak-lbl');
    botSpeakLabel.textContent = `Говорит ${name}…`;
    botSpeakRow.append(botWave, botSpeakLabel);

    const userSpeakRow = el('div', 'svz-call-speak-row svz-call-speak-row--user');
    const userWave = makeWaveBars('svz-call-wave--user');
    const userSpeakLabel = el('span', 'svz-call-speak-lbl');
    userSpeakLabel.textContent = 'Вы говорите…';
    userSpeakRow.append(userWave, userSpeakLabel);
    wavesBox.append(botSpeakRow, userSpeakRow);

    hero.append(avStage, whoName, whoRole, statusLine, wavesBox);

    // Блок живой расшифровки аудиозвонка
    const transcriptWrap = el('div', 'svz-call-transcript');
    const transcriptHead = el('div', 'svz-call-transcript-head');
    transcriptHead.innerHTML = '<span>📝 Расшифровка разговора</span>';
    const transcriptFeed = el('div', 'svz-call-transcript-feed');
    const interimLine = el('div', 'svz-call-interim');
    interimLine.hidden = true;
    transcriptWrap.append(transcriptHead, transcriptFeed, interimLine);

    // Варианты быстрых ответов
    const choicesBox = el('div', 'svz-call-choices');
    choicesBox.hidden = true;

    // Поле ввода и микрофон для активного разговора
    const talkBar = el('div', 'svz-call-talkbar');
    talkBar.hidden = true;
    const micBtn = el('button', 'svz-call-mic', {
        type: 'button',
        title: 'Сказать голосом (распознавание речи)',
        'aria-label': 'Говорить в микрофон',
    });
    micBtn.textContent = '🎙';
    const talkInput = el('input', 'svz-call-input', {
        type: 'text',
        placeholder: 'Скажи или введи ответ в трубку…',
        'aria-label': 'Реплика в звонке',
    });
    const sendBtn = el('button', 'svz-call-send', { type: 'button' });
    sendBtn.textContent = 'Сказать';
    talkBar.append(micBtn, talkInput, sendBtn);

    // Нижние кнопки действий (зависят от состояния)
    const actionsRow = el('div', 'svz-call-actions');
    const acceptBtn = el('button', 'svz-call-btn svz-call-btn--accept', { type: 'button' });
    acceptBtn.textContent = '📞 Принять';
    const declineBtn = el('button', 'svz-call-btn svz-call-btn--decline', { type: 'button' });
    declineBtn.textContent = isIncoming ? '✕ Отклонить' : '📵 Сбросить';
    const redialBtn = el('button', 'svz-call-btn svz-call-btn--accept', { type: 'button' });
    redialBtn.textContent = '📞 Перезвонить';
    redialBtn.hidden = true;
    const endBtn = el('button', 'svz-call-btn svz-call-btn--decline', { type: 'button' });
    endBtn.textContent = '📵 Завершить';
    endBtn.hidden = true;
    const closeOnlyBtn = el('button', 'svz-call-btn svz-call-btn--ghost', { type: 'button' });
    closeOnlyBtn.textContent = 'Закрыть';
    closeOnlyBtn.hidden = true;
    actionsRow.append(acceptBtn, declineBtn, redialBtn, endBtn, closeOnlyBtn);

    card.append(topBar, hero, transcriptWrap, choicesBox, talkBar, actionsRow);
    root.append(card);
    container.append(root);

    function startSoundForState() {
        stopSounds();
        if (!soundOn || closed) return;
        if (state === 'ringing') stopLoopSound = startRingtone(meta.id, true);
        else if (state === 'dialing') stopLoopSound = startRingback(meta.id, true);
    }

    function stopSounds() {
        try { stopLoopSound?.(); } catch { /* ignore */ }
        stopLoopSound = () => {};
    }

    function getDurationLabel() {
        if (!startedAt) return '0:00';
        const sec = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
        return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    }

    function syncControlsVisibility() {
        root.dataset.callState = state;
        const isRinging = state === 'ringing';
        const isDialing = state === 'dialing';
        const isActive = state === 'active';
        const isNoAnswer = state === 'no_answer' || state === 'declined' || state === 'unavailable';
        const isEnded = state === 'ended';

        acceptBtn.hidden = !isRinging;
        declineBtn.hidden = !(isRinging || isDialing);
        declineBtn.textContent = isRinging ? '✕ Отклонить' : '📵 Сбросить';
        endBtn.hidden = !isActive;
        talkBar.hidden = !isActive;
        choicesBox.hidden = !isActive || !choicesBox.children.length;
        redialBtn.hidden = !isNoAnswer || !opts.onRedial;
        closeOnlyBtn.hidden = !(isNoAnswer || isEnded);
        if (!isActive) setSpeaker('none');
    }

    function setState(nextState, statusMsg = '') {
        if (closed) return;
        state = nextState;
        if (nextState === 'active') {
            stopSounds();
            if (!startedAt) {
                startedAt = Date.now();
                timerEl.textContent = '0:00';
                clearInterval(durationTimer);
                durationTimer = setInterval(() => {
                    timerEl.textContent = getDurationLabel();
                }, 500);
            }
        } else if (nextState === 'ringing' || nextState === 'dialing') {
            startSoundForState();
        } else {
            stopSounds();
            clearInterval(durationTimer);
        }
        if (statusMsg) statusLine.textContent = statusMsg;
        syncControlsVisibility();
    }

    function setStatus(msg) {
        if (closed) return;
        statusLine.textContent = String(msg || '');
    }

    function setSpeaker(who) {
        if (closed) return;
        const val = who === 'bot' || who === 'user' ? who : 'none';
        root.dataset.speaker = val;
        avCircle.classList.toggle('svz-call-avatar--bot-speaking', val === 'bot');
    }

    function setVoiceBadge(modeName) {
        if (closed) return;
        if (!modeName) {
            voiceBadgeEl.hidden = true;
            return;
        }
        voiceBadgeEl.hidden = false;
        if (modeName === 'tts') voiceBadgeEl.textContent = '🔊 Голос TTS';
        else if (modeName === 'browser') voiceBadgeEl.textContent = '🗣 Голос браузера';
        else voiceBadgeEl.textContent = '📝 Текст-режим';
    }

    function addLine(from, text, via = 'text') {
        if (closed) return;
        const clean = String(text || '').trim();
        if (!clean) return;
        const item = { from: from === 'user' ? 'user' : 'bot', text: clean, ts: Date.now(), via };
        transcript.push(item);

        const row = el('div', `svz-call-line ${item.from === 'user' ? 'svz-call-line--user' : 'svz-call-line--bot'}`);
        const head = el('div', 'svz-call-line-head');
        head.textContent = item.from === 'user'
            ? `Вы · ${via === 'mic' ? '🎙 голос' : '💬 ответ'} · ${formatTime(new Date(item.ts))}`
            : `${name} · 🔊 расшифровка · ${formatTime(new Date(item.ts))}`;
        const body = el('div', 'svz-call-line-text');
        body.textContent = clean;
        row.append(head, body);
        transcriptFeed.append(row);
        transcriptFeed.scrollTop = transcriptFeed.scrollHeight;
    }

    function setChoices(list) {
        if (closed) return;
        choicesBox.replaceChildren();
        const arr = Array.isArray(list) ? list.map(c => String(c || '').trim()).filter(Boolean) : [];
        for (const text of arr) {
            const btn = el('button', 'svz-call-choice', { type: 'button' });
            btn.textContent = text;
            btn.disabled = busy;
            btn.addEventListener('click', () => submitUserSpeech(text, 'chip'));
            choicesBox.append(btn);
        }
        choicesBox.hidden = state !== 'active' || !arr.length;
    }

    function setBusy(on, label = '') {
        busy = Boolean(on);
        talkInput.disabled = busy;
        sendBtn.disabled = busy;
        sendBtn.classList.toggle('svz-btn--loading', busy);
        for (const btn of choicesBox.querySelectorAll('button')) btn.disabled = busy;
        if (label) statusLine.textContent = label;
    }

    function pulseUserSpeaking(ms = 1100) {
        clearTimeout(userSpeakPulseTimer);
        setSpeaker('user');
        userSpeakPulseTimer = setTimeout(() => {
            if (!listeningMic && root.dataset.speaker === 'user') setSpeaker('none');
        }, ms);
    }

    async function submitUserSpeech(rawText, via = 'text') {
        if (closed || busy || state !== 'active') return;
        const clean = String(rawText || '').trim();
        if (!clean) return;
        stopMicRecognition(false);
        talkInput.value = '';
        setChoices([]);
        pulseUserSpeaking(1050);
        try {
            await opts.onUserSpeak?.(clean, via, api);
        } catch (e) {
            setStatus(e?.message || 'Помехи на линии…');
        }
    }

    function stopMicRecognition(clearInterim = true) {
        listeningMic = false;
        micBtn.classList.remove('svz-call-mic--live');
        if (clearInterim) {
            interimLine.hidden = true;
            interimLine.textContent = '';
        }
        if (recognition) {
            try { recognition.stop(); } catch { /* ignore */ }
            recognition = null;
        }
        if (root.dataset.speaker === 'user') setSpeaker('none');
    }

    micBtn.addEventListener('click', () => {
        if (closed || busy || state !== 'active') return;
        if (listeningMic) {
            const spoken = talkInput.value.trim();
            stopMicRecognition(true);
            if (spoken) void submitUserSpeech(spoken, 'mic');
            return;
        }
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR) {
            talkInput.focus();
            setStatus('Распознавание речи браузера недоступно — введите фразу в поле ниже');
            return;
        }
        try {
            const sr = new SR();
            sr.lang = 'ru-RU';
            sr.continuous = false;
            sr.interimResults = true;
            listeningMic = true;
            recognition = sr;
            micBtn.classList.add('svz-call-mic--live');
            setSpeaker('user');
            setStatus('Говорите в микрофон… (идёт живая расшифровка)');
            let finalText = '';
            sr.onresult = ev => {
                let interim = '';
                for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
                    const chunk = ev.results[i][0]?.transcript || '';
                    if (ev.results[i].isFinal) finalText += chunk + ' ';
                    else interim += chunk;
                }
                const combined = (finalText + interim).trim();
                talkInput.value = combined;
                interimLine.textContent = combined ? `🎙 Вы (распознано): ${combined}` : '';
                interimLine.hidden = !combined;
            };
            sr.onerror = () => stopMicRecognition(true);
            sr.onend = () => {
                const spoken = talkInput.value.trim();
                stopMicRecognition(true);
                if (spoken && !busy && state === 'active') {
                    void submitUserSpeech(spoken, 'mic');
                }
            };
            sr.start();
        } catch {
            stopMicRecognition(true);
        }
    });

    sendBtn.addEventListener('click', () => void submitUserSpeech(talkInput.value, 'text'));
    talkInput.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            void submitUserSpeech(talkInput.value, 'text');
        }
    });

    soundBtn.addEventListener('click', () => {
        soundOn = !soundOn;
        renderSoundBtn();
        if (!soundOn) stopSounds();
        else if (state === 'ringing' || state === 'dialing') startSoundForState();
        opts.onToggleSound?.(soundOn, api);
    });

    transcriptToggleBtn.addEventListener('click', () => {
        transcriptOpen = !transcriptOpen;
        transcriptWrap.hidden = !transcriptOpen;
        transcriptToggleBtn.classList.toggle('active', transcriptOpen);
    });

    acceptBtn.addEventListener('click', () => {
        if (closed || state !== 'ringing') return;
        stopSounds();
        playUiSound(meta.id, 'call_accept', soundOn);
        setState('active', 'Соединение установлено');
        opts.onAccept?.(api);
    });

    declineBtn.addEventListener('click', () => {
        if (closed) return;
        stopSounds();
        playUiSound(meta.id, 'call_end', soundOn);
        opts.onDecline?.(api);
        close(true);
    });

    redialBtn.addEventListener('click', () => {
        if (closed) return;
        const cb = opts.onRedial;
        close(true);
        cb?.();
    });

    endBtn.addEventListener('click', () => {
        if (closed) return;
        finishCall();
    });

    closeOnlyBtn.addEventListener('click', () => close(true));

    function finishCall() {
        stopSounds();
        stopMicRecognition(true);
        clearInterval(durationTimer);
        playUiSound(meta.id, 'call_end', soundOn);
        const summary = {
            duration: getDurationLabel(),
            transcript: [...transcript],
        };
        close(true);
        opts.onEnd?.(summary);
    }

    function showNoAnswer(reasonText = 'Абонент не берёт трубку', kind = 'no_answer') {
        if (closed) return;
        stopSounds();
        playUiSound(meta.id, kind === 'no_answer' ? 'call_no_answer' : 'call_busy', soundOn);
        timerEl.textContent = kind === 'declined' ? 'Сброс' : 'Нет ответа';
        setState(kind, reasonText);
    }

    function showEnded(reasonText = 'Звонок завершён') {
        if (closed) return;
        stopSounds();
        stopMicRecognition(true);
        playUiSound(meta.id, 'call_end', soundOn);
        setState('ended', reasonText);
    }

    const onKey = e => {
        if (e.key === 'Escape' && !closed) {
            e.stopPropagation();
            if (state === 'active') finishCall();
            else close(true);
        }
    };
    document.addEventListener('keydown', onKey, true);

    function close(silent = false) {
        if (closed) return;
        closed = true;
        stopSounds();
        stopMicRecognition(true);
        clearInterval(durationTimer);
        clearTimeout(userSpeakPulseTimer);
        document.removeEventListener('keydown', onKey, true);
        root.remove();
        if (!silent) {
            opts.onEnd?.({ duration: getDurationLabel(), transcript: [...transcript] });
        }
    }

    const api = {
        el: root,
        setState,
        setStatus,
        setSpeaker,
        setVoiceBadge,
        addLine,
        setChoices,
        setBusy,
        showNoAnswer,
        showEnded,
        stopSounds,
        close,
        isOpen: () => !closed,
        isSoundOn: () => soundOn,
        getDurationLabel,
        getTranscript: () => [...transcript],
    };

    syncControlsVisibility();
    startSoundForState();
    return api;
}
