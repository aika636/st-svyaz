import { groupByDays, formatTime, dayLabel, dayKey } from '../core/time.js';
import { EMOJI } from '../core/emoji.js';

const OWN = 'data-svz-own';

function el(tag, cls, attrs) {
    const n = document.createElement(tag);
    n.setAttribute(OWN, '');
    if (cls) n.className = cls;
    if (attrs) for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    return n;
}
const btn = (cls, label, text) => { const b = el('button', cls, { type: 'button', 'aria-label': label, title: label }); b.textContent = text; return b; };

let current = null;

// opts: { name, avatarUrl, views, enterSends, status, onSend(draft, api), onClose() }
// draft: { text, file }. Возвращает api экрана; повторный вызов закрывает предыдущий экран.
export function openScreen(opts) {
    current?.close(true);

    const root = el('div', 'svz-screen', { role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.name });
    const header = el('header', 'svz-header');
    const back = btn('svz-back', 'Назад', '‹');
    const avatar = el('img', 'svz-avatar', { alt: '' });
    if (opts.avatarUrl) avatar.src = opts.avatarUrl;
    const title = el('div', 'svz-title');
    const nameEl = el('div', 'svz-name'); nameEl.textContent = opts.name;
    const statusEl = el('div', 'svz-status'); statusEl.textContent = opts.status ?? 'в сети';
    title.append(nameEl, statusEl);
    header.append(back, avatar, title);

    const feed = el('main', 'svz-feed');
    const empty = el('div', 'svz-empty'); empty.textContent = 'Сообщений пока нет';
    const typing = el('div', 'svz-typing'); typing.hidden = true;
    const typingText = el('span', 'svz-typing-text'); typing.append(typingText);
    const jump = btn('svz-jump', 'Вниз', '↓'); jump.hidden = true;

    const emojiPanel = el('div', 'svz-emoji-panel'); emojiPanel.hidden = true;
    for (const e of EMOJI) { const b = btn('svz-emoji', e, e); emojiPanel.append(b); }

    const composer = el('footer', 'svz-composer');
    const preview = el('div', 'svz-attach-preview'); preview.hidden = true;
    const previewImg = el('img', 'svz-attach-img', { alt: '' });
    const previewClear = btn('svz-attach-clear', 'Убрать фото', '×');
    preview.append(previewImg, previewClear);
    const row = el('div', 'svz-composer-row');
    const attachBtn = btn('svz-attach', 'Прикрепить фото', '📎');
    const file = el('input', 'svz-file', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp' }); file.hidden = true;
    const input = el('textarea', 'svz-input', { rows: '1', placeholder: 'Сообщение', enterkeyhint: 'enter', 'aria-label': 'Сообщение' });
    const emojiBtn = btn('svz-emoji-btn', 'Эмодзи', '☺');
    const sendBtn = btn('svz-send', 'Отправить', '➤');
    row.append(attachBtn, input, emojiBtn, sendBtn);
    composer.append(preview, emojiPanel, row, file);

    const body = el('div', 'svz-body');
    body.append(feed, jump);
    root.append(header, body, typing, composer);
    feed.append(empty);

    const byId = new Map();
    let lastKey = null;
    let attached = null;
    let attachedUrl = null;
    const blobUrls = [];
    let closed = false;

    const distance = () => feed.scrollHeight - feed.scrollTop - feed.clientHeight;
    const scrollToEnd = () => { feed.scrollTop = feed.scrollHeight; };

    function addMessage(v, state) {
        empty.hidden = true;
        const stick = v.isUser || distance() < 80;
        const key = dayKey(v.ts);
        if (key !== lastKey) {
            const d = el('div', 'svz-day'); d.textContent = dayLabel(v.ts);
            if (v.ts != null) feed.append(d);
            lastKey = key;
        }
        const m = el('div', `svz-msg ${v.isUser ? 'svz-msg--out' : 'svz-msg--in'}`);
        m.dataset.svzId = String(v.id);
        const bubble = el('div', 'svz-bubble');
        for (const u of v.images ?? []) {
            const img = el('img', 'svz-img', { src: u, alt: '', loading: 'lazy' });
            img.addEventListener('load', () => { if (stick) scrollToEnd(); });
            bubble.append(img);
        }
        if (v.text) { const t = el('div', 'svz-text'); t.textContent = v.text; bubble.append(t); }
        const time = el('span', 'svz-time'); time.textContent = formatTime(v.ts);
        bubble.append(time);
        m.append(bubble);
        feed.append(m);
        byId.set(v.id, m);
        setState(v.id, state);
        if (stick) scrollToEnd();
        return m;
    }

    function setState(id, state) {
        const m = byId.get(id);
        if (!m) return;
        m.classList.toggle('svz-msg--pending', state === 'pending');
        m.classList.toggle('svz-msg--failed', state === 'failed');
    }

    function renderAll(views) {
        for (const g of groupByDays(views)) for (const v of g.items) addMessage(v);
        scrollToEnd();
    }

    const setStatus = t => { statusEl.textContent = t; };
    const setTyping = (on, label = 'печатает…') => {
        typingText.textContent = label;
        typing.hidden = !on;
        if (on && distance() < 120) scrollToEnd();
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
    feed.addEventListener('scroll', () => { jump.hidden = distance() < 200; }, { passive: true });
    jump.addEventListener('click', () => { scrollToEnd(); jump.hidden = true; });
    back.addEventListener('click', () => close());

    // Клавиатура на телефоне: подгоняем высоту под видимую область.
    const vv = window.visualViewport;
    const onVv = () => {
        if (!vv) return;
        root.style.setProperty('--svz-vh', `${vv.height}px`);
        root.style.setProperty('--svz-vtop', `${vv.offsetTop}px`);
        if (distance() < 120) scrollToEnd();
    };
    vv?.addEventListener('resize', onVv);
    vv?.addEventListener('scroll', onVv);
    onVv();

    const onKey = e => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        if (!emojiPanel.hidden) emojiPanel.hidden = true; else close();
    };
    document.addEventListener('keydown', onKey, true);

    // Системная «назад» на Android: свой шаг в истории, снимаем его по popstate.
    let pushed = false;
    try { history.pushState({ svz: 1 }, ''); pushed = true; } catch { /* без истории — закрытие только кнопкой */ }
    const onPop = () => { pushed = false; destroy(); };
    window.addEventListener('popstate', onPop);

    function destroy() {
        if (closed) return;
        closed = true;
        window.removeEventListener('popstate', onPop);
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
        if (pushed && !silent && history.state?.svz) {
            history.back();
            setTimeout(destroy, 400); // если popstate не пришёл
        } else destroy();
    }

    const api = { el: root, addMessage, setState, setStatus, setTyping, scrollToEnd, close, isOpen: () => !closed };
    current = api;
    document.body.append(root);
    document.documentElement.classList.add('svz-lock');
    renderAll(opts.views ?? []);
    if (!coarse()) input.focus({ preventScroll: true });
    return api;
}

export const getOpenScreen = () => current;
