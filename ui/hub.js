// Полноэкранный хаб «Связи»: мир текущего персонажа, его НПС-диалоги, настройка сюжета и галерея 9 тем.
import { formatTime, ONLINE_AFTER_MESSAGE_MS } from '../core/time.js';
import { validAvatar } from '../core/settings.js';
import { STORY_GENRES, genreMeta, totalStoryUnread } from '../core/story.js';
import { getCtx, getSettings, onSettingsChanged, patchSettings, toast } from '../st/ctx.js';
import {
    getStory, saveStory, resetStory, removeStoryClue, markNpcRead,
    onStoryChanged, startCharacterStory, isStoryBusy,
} from '../st/story-engine.js';
import { effectiveColorMode, THEME_IDS, THEMES, themeMeta } from './themes.js';
import { themeDecorMarkup, sidebarDecorMarkup } from './theme-decor.js';
import { getRecentMap, markDialogRead, onRecentChanged } from './recents.js';
import { showSplash } from './splash.js';
import { playUiSound } from './sounds.js';
import { showStoryNotification } from './notify-banner.js';

const OWN = 'data-svz-own';
const DESKTOP_BP = 860;

const ICONS = {
    palette: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="13.5" cy="6.5" r=".8" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".8" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".8" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".8" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.9 0 1.6-.7 1.6-1.6 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.6 1.6-1.6H16c3.3 0 6-2.7 6-6 0-4.9-4.5-8.6-10-8.6z"/></svg>`,
    spark: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/></svg>`,
    close: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
    chat: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`,
    plot: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>`,
    soundOn: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.8 5.2a9.5 9.5 0 0 1 0 13.6"/></svg>`,
    soundOff: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>`,
    bolt: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`,
    back: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>`,
};

function el(tag, cls, attrs) {
    const n = document.createElement(tag);
    n.setAttribute(OWN, '');
    if (cls) n.className = cls;
    if (attrs) for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    return n;
}

function iconBtn(cls, label, svg) {
    const b = el('button', `svz-hub-ibtn ${cls || ''}`, { type: 'button', 'aria-label': label, title: label });
    b.innerHTML = svg;
    return b;
}

let activeHub = null;

export function getOpenHub() {
    return activeHub;
}

export async function openHub(opts = {}) {
    if (activeHub) {
        activeHub.bringToFront?.();
        return activeHub;
    }

    const s0 = getSettings();
    const ctx0 = getCtx();
    const allChars = (Array.isArray(ctx0.characters) ? ctx0.characters : []).filter(c => c && validAvatar(c.avatar));
    const currentStChar = !ctx0.groupId && ctx0.characterId != null ? ctx0.characters?.[ctx0.characterId] : null;
    let hostAvatar = opts.initialAvatar
        || (currentStChar && validAvatar(currentStChar.avatar) ? currentStChar.avatar : null)
        || allChars[0]?.avatar
        || null;

    const root = el('div', 'svz-app', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Мессенджер Связь' });

    const sidebar = el('aside', 'svz-sidebar');
    const sbFx = el('div', 'svz-sb-fx', { 'aria-hidden': 'true' });
    const sbHead = el('header', 'svz-sb-head');
    const brand = el('div', 'svz-sb-brand');
    const brandIcon = el('span', 'svz-sb-emblem', { 'aria-hidden': 'true' });
    const brandTitles = el('div', 'svz-sb-titles');
    const brandTitle = el('div', 'svz-sb-title');
    const brandSub = el('div', 'svz-sb-sub');
    brandTitles.append(brandTitle, brandSub);
    brand.append(brandIcon, brandTitles);

    const headActions = el('div', 'svz-sb-actions');
    const soundBtn = iconBtn('svz-sound-btn', 'Звуки', ICONS.soundOn);
    const animBtn = iconBtn('svz-anim-btn', 'Анимации', ICONS.spark);
    const closeBtn = iconBtn('svz-hub-close', 'Закрыть Связь (Esc)', ICONS.close);
    headActions.append(soundBtn, animBtn, closeBtn);
    sbHead.append(brand, headActions);

    // Переключатель персонажа (если хочется заглянуть в мир другого бота)
    const charBar = el('div', 'svz-char-bar');
    const charSelect = el('select', 'svz-char-select', { 'aria-label': 'Выбор персонажа' });
    for (const ch of allChars) {
        const opt = new Option(ch.name, ch.avatar);
        if (ch.avatar === hostAvatar) opt.selected = true;
        charSelect.append(opt);
    }
    charBar.append(charSelect);

    // 3 вкладки сайдбара: Диалоги / Сюжет / Темы
    const navTabs = el('div', 'svz-sb-tabs');
    const tabMap = new Map();
    let sidebarTab = 'dialogs';
    for (const [id, label, iconSvg] of [
        ['dialogs', 'Диалоги', ICONS.chat],
        ['story', 'Сюжет', ICONS.plot],
        ['themes', 'Темы', ICONS.palette],
    ]) {
        const b = el('button', `svz-sb-tab ${id === 'dialogs' ? 'active' : ''}`, { type: 'button', 'data-tab': id });
        b.innerHTML = `<span class="svz-sb-tab-ico">${iconSvg}</span><span>${label}</span>`;
        b.addEventListener('click', () => switchSidebarTab(id));
        tabMap.set(id, b);
        navTabs.append(b);
    }

    const sbBody = el('div', 'svz-sb-body');
    sidebar.append(sbFx, sbHead, charBar, navTabs, sbBody);

    // Правая область активного диалога или настройки сюжета
    const stage = el('section', 'svz-stage');
    const stageFx = el('div', 'svz-stage-fx', { 'aria-hidden': 'true' });
    const stageContent = el('div', 'svz-stage-content');
    const setupPane = el('div', 'svz-setup-pane');
    setupPane.hidden = true;
    const placeholder = el('div', 'svz-stage-empty');
    const phEmblem = el('div', 'svz-stage-emblem', { 'aria-hidden': 'true' });
    const phTitle = el('h2', 'svz-stage-title');
    phTitle.textContent = 'Связь готова';
    const phSub = el('p', 'svz-stage-sub');
    phSub.textContent = 'Откройте диалог с персонажем, настройте хоррор/выживание/средневековье с НПС или выберите тему оформления.';
    const phOpenMain = el('button', 'svz-stage-cta', { type: 'button' });
    phOpenMain.textContent = 'Открыть основной диалог';
    const phSetupBtn = el('button', 'svz-stage-ghost', { type: 'button' });
    phSetupBtn.textContent = '🎬 Настроить сюжет и НПС';
    placeholder.append(phEmblem, phTitle, phSub, phOpenMain, phSetupBtn);

    stageContent.append(placeholder, setupPane);
    stage.append(stageFx, stageContent);
    root.append(sidebar, stage);

    let closed = false;
    let activeThread = null; // { kind: 'main' | 'npc', avatar, npcId? }
    let sidebarCollapsed = false;
    let setupGenre = 'horror';
    let setupSource = 'fresh';
    let setupAutoTheme = true;
    let setupHook = '';

    function getHostChar() {
        const c = getCtx();
        return (Array.isArray(c.characters) ? c.characters : []).find(ch => ch?.avatar === hostAvatar) || null;
    }

    function applyThemeAttrs(settings = getSettings()) {
        const meta = themeMeta(settings.uiTheme);
        const mode = effectiveColorMode(meta.id, settings.uiColorMode);
        root.dataset.svzTheme = meta.id;
        root.dataset.svzMode = mode;
        root.dataset.svzAnim = settings.uiAnimations ? 'on' : 'off';
        root.dataset.svzSidebar = sidebarCollapsed ? 'collapsed' : 'open';

        brandIcon.innerHTML = meta.emblem;
        stageFx.innerHTML = themeDecorMarkup(meta.id);
        sbFx.innerHTML = sidebarDecorMarkup(meta.id);
        const ch = getHostChar();
        const st = hostAvatar ? getStory(hostAvatar, ch?.name) : null;
        brandTitle.textContent = st?.mode === 'story' && st.title ? st.title : (ch?.name || meta.name);
        brandSub.textContent = meta.sidebarSub || meta.hudTag;
        phEmblem.innerHTML = meta.emblem;

        animBtn.classList.toggle('active', settings.uiAnimations);
        animBtn.title = settings.uiAnimations ? 'Анимации: ВКЛ (нажмите, чтобы выключить)' : 'Анимации: ВЫКЛ';
        soundBtn.innerHTML = settings.uiSounds ? ICONS.soundOn : ICONS.soundOff;
        soundBtn.classList.toggle('active', settings.uiSounds);
    }

    function switchSidebarTab(id) {
        sidebarTab = id;
        for (const [k, b] of tabMap) b.classList.toggle('active', k === id);
        renderSidebarBody();
    }

    function renderDialogsTab() {
        const ch = getHostChar();
        if (!ch) {
            const empty = el('div', 'svz-list-empty');
            empty.textContent = 'Выберите персонажа сверху, чтобы начать.';
            sbBody.append(empty);
            return;
        }
        const recent = getRecentMap()[ch.avatar];
        const story = getStory(ch.avatar, ch.name);
        const now = Date.now();
        const mainOnline = Boolean(recent?.ts && !recent?.lastFromUser && now - recent.ts < ONLINE_AFTER_MESSAGE_MS);

        const list = el('div', 'svz-dialog-list', { role: 'list' });

        // 1. Главный персонаж
        const mainCard = buildThreadCard({
            title: ch.name,
            badge: story.mode === 'story' ? 'Главный' : 'Чат',
            avatarUrl: `/thumbnail?type=avatar&file=${encodeURIComponent(ch.avatar)}`,
            snippet: recent?.snippet || 'Нажмите, чтобы написать персонажу',
            ts: recent?.ts,
            unread: Number(recent?.unread) || 0,
            online: mainOnline,
            active: activeThread?.kind === 'main' && activeThread.avatar === ch.avatar && setupPane.hidden,
            onClick: () => openMainDialog(ch.avatar),
        });
        list.append(mainCard);

        // 2. НПС текущего сюжета
        if (story.mode === 'story') {
            const sec = el('div', 'svz-list-section');
            sec.textContent = `Персонажи сюжета · ${genreMeta(story.genre).name}`;
            list.append(sec);

            if (!story.npcs.length) {
                const hint = el('div', 'svz-list-hint');
                hint.textContent = 'НПС ещё не написали — нажмите «Событие НПС» ниже или продолжайте диалог.';
                list.append(hint);
            }
            for (const npc of story.npcs) {
                const lastMsg = npc.messages.at(-1);
                const npcCard = buildThreadCard({
                    title: npc.name,
                    badge: npc.role,
                    color: npc.color,
                    snippet: lastMsg?.text || 'Новый контакт в сюжете',
                    ts: lastMsg?.ts,
                    unread: npc.unread,
                    online: true,
                    active: activeThread?.kind === 'npc' && activeThread.npcId === npc.id && setupPane.hidden,
                    onClick: () => openNpcDialog(ch, npc.id),
                });
                list.append(npcCard);
            }
        }

        // Кнопки управления сюжетом внизу списка диалогов
        const foot = el('div', 'svz-dialogs-actions');
        const setupBtn = el('button', 'svz-act-btn svz-act-btn--primary', { type: 'button' });
        setupBtn.textContent = story.mode === 'story' ? '🎬 Параметры сюжета' : '🎬 Запустить сюжет и НПС';
        setupBtn.addEventListener('click', () => openStorySetup());
        foot.append(setupBtn);

        if (story.mode === 'story') {
            const eventBtn = el('button', 'svz-act-btn', { type: 'button' });
            eventBtn.innerHTML = `${ICONS.bolt}<span>${isStoryBusy(ch.avatar) ? 'НПС пишет…' : 'Событие НПС'}</span>`;
            eventBtn.disabled = isStoryBusy(ch.avatar);
            eventBtn.addEventListener('click', () => opts.onTriggerEvent?.(ch, activeThread?.npcId));
            foot.append(eventBtn);
        }

        sbBody.append(list, foot);
    }

    function buildThreadCard({ title, badge, avatarUrl, color, snippet, ts, unread, online, active, onClick }) {
        const item = el('button', `svz-dialog-item ${active ? 'active' : ''}`, { type: 'button', role: 'listitem' });
        const avWrap = el('div', 'svz-dialog-av-wrap');
        const fallback = el('span', 'svz-dialog-av-fallback');
        fallback.textContent = String(title || '?').trim().slice(0, 1).toUpperCase();
        if (color) fallback.style.background = color;
        avWrap.append(fallback);
        if (avatarUrl) {
            const img = el('img', 'svz-dialog-av', { src: avatarUrl, alt: '', loading: 'lazy' });
            img.addEventListener('error', () => { img.hidden = true; });
            avWrap.append(img);
        }
        if (online) avWrap.append(el('span', 'svz-dialog-online', { title: 'В сети' }));

        const info = el('div', 'svz-dialog-info');
        const top = el('div', 'svz-dialog-top');
        const nameEl = el('span', 'svz-dialog-name');
        nameEl.textContent = title;
        if (badge) {
            const pin = el('span', 'svz-dialog-pin');
            pin.textContent = badge;
            nameEl.append(pin);
        }
        const timeEl = el('span', 'svz-dialog-time');
        timeEl.textContent = ts ? formatTime(ts) : '';
        top.append(nameEl, timeEl);

        const bottom = el('div', 'svz-dialog-bottom');
        const snip = el('span', 'svz-dialog-snippet');
        snip.textContent = snippet;
        bottom.append(snip);
        if (unread > 0) {
            const b = el('span', 'svz-dialog-unread');
            b.textContent = unread > 99 ? '99+' : String(unread);
            bottom.append(b);
        }
        info.append(top, bottom);
        item.append(avWrap, info);
        item.addEventListener('click', onClick);
        return item;
    }

    function renderStoryTab() {
        const ch = getHostChar();
        if (!ch) return;
        const st = getStory(ch.avatar, ch.name);
        const panel = el('div', 'svz-side-panel');

        if (st.mode !== 'story') {
            const box = el('div', 'svz-side-card');
            box.innerHTML = `<h3>Сюжет не запущен</h3><p class="svz-side-muted">Сейчас включена обычная переписка с <b>${ch.name}</b>. Нажмите кнопку ниже, чтобы выбрать жанр (хоррор, выживание, бункер, киберпанк, средневековье…) и подключить живых НПС с уведомлениями.</p>`;
            const go = el('button', 'svz-act-btn svz-act-btn--primary', { type: 'button' });
            go.textContent = '🎬 Настроить сюжет';
            go.addEventListener('click', () => openStorySetup());
            box.append(go);
            panel.append(box);
            sbBody.append(panel);
            return;
        }

        const g = genreMeta(st.genre);
        const card = el('div', 'svz-side-card');
        card.innerHTML = `
            <div class="svz-side-row"><strong>${st.title || ch.name}</strong><span class="svz-dialog-pin">${g.name}</span></div>
            ${st.hook ? `<p class="svz-side-muted">${st.hook}</p>` : ''}
            <div class="svz-side-row" style="font-size:12px;"><span>Глава ${st.chapter}</span><span>Напряжение: <b>${st.tension}%</b></span></div>
            <div class="svz-tension-bar"><span style="width:${st.tension}%"></span></div>`;
        panel.append(card);

        // Настройки проактивности НПС
        const autoCard = el('div', 'svz-side-card');
        const autoLbl = el('label', 'svz-drawer-toggle');
        const autoChk = el('input', '', { type: 'checkbox' });
        autoChk.checked = st.autoNpcEvents;
        autoChk.addEventListener('change', () => {
            saveStory({ ...getStory(ch.avatar, ch.name), autoNpcEvents: autoChk.checked });
        });
        const autoTxt = el('span');
        autoTxt.textContent = 'НПС пишут по ходу чата и при тишине';
        autoLbl.append(autoChk, autoTxt);

        const minRow = el('div', 'svz-side-row');
        const minLbl = el('span', 'svz-side-muted');
        minLbl.textContent = 'Таймер тишины (мин):';
        const minInp = el('input', 'svz-mini-num', { type: 'number', min: '1', max: '180' });
        minInp.value = String(st.autoNpcSilenceMin);
        minInp.addEventListener('change', () => {
            saveStory({ ...getStory(ch.avatar, ch.name), autoNpcSilenceMin: Number(minInp.value) || 5 });
        });
        minRow.append(minLbl, minInp);
        autoCard.append(autoLbl, minRow);
        panel.append(autoCard);

        // Улики
        const cluesCard = el('div', 'svz-side-card');
        const cHead = el('strong');
        cHead.textContent = `Улики и зацепки (${st.clues.length})`;
        cluesCard.append(cHead);
        if (!st.clues.length) {
            const none = el('div', 'svz-side-muted');
            none.textContent = 'Пока пусто.';
            cluesCard.append(none);
        } else {
            for (const c of st.clues) {
                const row = el('div', 'svz-clue-row');
                const txt = el('span');
                txt.textContent = `• ${c.text}`;
                const del = el('button', 'svz-clue-del', { type: 'button', title: 'Убрать' });
                del.textContent = '×';
                del.addEventListener('click', () => removeStoryClue(ch.avatar, c.id));
                row.append(txt, del);
                cluesCard.append(row);
            }
        }
        panel.append(cluesCard);

        // Действия
        const btns = el('div', 'svz-side-actions');
        const evBtn = el('button', 'svz-act-btn svz-act-btn--primary', { type: 'button' });
        evBtn.textContent = isStoryBusy(ch.avatar) ? 'НПС пишет…' : '⚡ Вызвать событие НПС';
        evBtn.disabled = isStoryBusy(ch.avatar);
        evBtn.addEventListener('click', () => opts.onTriggerEvent?.(ch, activeThread?.npcId));

        const reBtn = el('button', 'svz-act-btn', { type: 'button' });
        reBtn.textContent = '🎬 Изменить / Новый сюжет';
        reBtn.addEventListener('click', () => openStorySetup());

        const rstBtn = el('button', 'svz-act-btn svz-act-btn--danger', { type: 'button' });
        rstBtn.textContent = 'Выключить сюжет (обычный чат)';
        rstBtn.addEventListener('click', () => {
            resetStory(ch.avatar, ch.name);
            openMainDialog(ch.avatar);
        });
        btns.append(evBtn, reBtn, rstBtn);
        panel.append(btns);

        sbBody.append(panel);
    }

    function renderThemesTab() {
        const s = getSettings();
        const meta = themeMeta(s.uiTheme);
        const panel = el('div', 'svz-side-panel');

        // Светлая / Тёмная
        const modeRow = el('div', 'svz-drawer-modes');
        for (const [m, label] of [['dark', '🌙 Тёмная'], ['light', '☀️ Светлая']]) {
            const btn = el('button', `svz-mode-chip ${s.uiColorMode === m ? 'active' : ''}`, { type: 'button' });
            btn.textContent = label;
            btn.disabled = !meta.supportsLight && m === 'light';
            if (!meta.supportsLight && m === 'light') btn.title = 'Светлая палитра доступна для Telegram и ВКонтакте';
            btn.addEventListener('click', () => patchSettings({ uiColorMode: m }));
            modeRow.append(btn);
        }
        panel.append(modeRow);

        // Галерея 9 тем с мини-превью
        const grid = el('div', 'svz-theme-gallery');
        for (const id of THEME_IDS) {
            const t = THEMES[id];
            const sw = (s.uiColorMode === 'light' && t.supportsLight) ? t.swatchLight : t.swatchDark;
            const card = el('button', `svz-tg-card ${s.uiTheme === id ? 'active' : ''}`, {
                type: 'button',
                'data-preview-theme': id,
            });
            card.innerHTML = `
                <div class="svz-tg-preview" style="background:linear-gradient(135deg, ${sw[0]}, ${sw[1]});">
                    <span class="svz-tg-b1" style="background:${sw[0]};border-color:${sw[2]}44"></span>
                    <span class="svz-tg-b2" style="background:${sw[2]};"></span>
                </div>
                <div class="svz-tg-meta">
                    <strong>${t.short}</strong>
                    <span>${t.tagline}</span>
                </div>`;
            card.addEventListener('click', () => {
                patchSettings({ uiTheme: id });
                playUiSound(id, 'tap', getSettings().uiSounds);
            });
            grid.append(card);
        }
        panel.append(grid);

        // Тумблеры анимаций/звуков/кнопки
        const toggles = el('div', 'svz-side-card');
        for (const [key, labelText] of [
            ['uiAnimations', 'Анимации (сообщения, голосовые, споры, заставка)'],
            ['uiSplash', 'Тематический экран загрузки при открытии'],
            ['uiSounds', 'Тематические звуки (рация Метро, киберпанк, ворон…)'],
            ['uiFab', 'Плавающая кнопка поверх таверны'],
        ]) {
            const lbl = el('label', 'svz-drawer-toggle');
            const inp = el('input', '', { type: 'checkbox' });
            inp.checked = Boolean(s[key]);
            inp.addEventListener('change', () => patchSettings({ [key]: inp.checked }));
            const span = el('span');
            span.textContent = labelText;
            lbl.append(inp, span);
            toggles.append(lbl);
        }

        const testNotif = el('button', 'svz-act-btn', { type: 'button' });
        testNotif.textContent = '🔔 Тест уведомления этой темы';
        testNotif.addEventListener('click', () => {
            const ch = getHostChar();
            showStoryNotification({
                sender: ch?.name || 'Неизвестный',
                role: 'Сюжетное событие',
                text: '«Слышишь? В коридоре кто-то есть. Быстро запри дверь и напиши, как доберёшься…»',
                onClick: () => ch?.avatar && openMainDialog(ch.avatar),
            });
        });
        toggles.append(testNotif);
        panel.append(toggles);

        sbBody.append(panel);
    }

    function renderSidebarBody() {
        sbBody.replaceChildren();
        if (sidebarTab === 'story') renderStoryTab();
        else if (sidebarTab === 'themes') renderThemesTab();
        else renderDialogsTab();
    }

    function renderStorySetup() {
        const ch = getHostChar();
        if (!ch) return;
        const st = getStory(ch.avatar, ch.name);
        if (!setupGenre) setupGenre = st.genre || 'horror';

        setupPane.replaceChildren();
        const wrap = el('div', 'svz-setup-card');

        const topBar = el('div', 'svz-setup-top');
        const backBtn = el('button', 'svz-setup-back', { type: 'button' });
        backBtn.innerHTML = `${ICONS.back}<span>Назад</span>`;
        backBtn.addEventListener('click', () => {
            setupPane.hidden = true;
            if (window.innerWidth < DESKTOP_BP) setView('list');
        });
        const h2 = el('h2');
        h2.textContent = `Настройка сюжета · ${ch.name}`;
        topBar.append(backBtn, h2);
        wrap.append(topBar);

        const desc = el('p', 'svz-setup-desc');
        desc.textContent = 'Выберите режим и жанр: в сюжетном режиме вокруг вашей переписки с персонажем оживает мир — появляются НПС-контакты, улики и внезапные уведомления.';
        wrap.append(desc);

        // Жанры
        const gLabel = el('div', 'svz-setup-label');
        gLabel.textContent = 'Жанр и атмосфера';
        const gGrid = el('div', 'svz-genre-grid');
        for (const g of STORY_GENRES) {
            const card = el('button', `svz-genre-card ${setupGenre === g.id ? 'active' : ''}`, { type: 'button' });
            card.innerHTML = `<strong>${g.name}</strong><span>${g.desc}</span>`;
            card.addEventListener('click', () => {
                setupGenre = g.id;
                renderStorySetup();
            });
            gGrid.append(card);
        }
        wrap.append(gLabel, gGrid);

        if (setupGenre !== 'normal') {
            // Откуда брать завязку
            const srcRow = el('div', 'svz-setup-sources');
            for (const [sid, slabel] of [
                ['fresh', '✨ Придумать завязку по карточке'],
                ['from_st', '📜 Продолжить из текущего чата таверны'],
            ]) {
                const sb = el('button', `svz-mode-chip ${setupSource === sid ? 'active' : ''}`, { type: 'button' });
                sb.textContent = slabel;
                sb.addEventListener('click', () => { setupSource = sid; renderStorySetup(); });
                srcRow.append(sb);
            }
            wrap.append(srcRow);

            const hookLbl = el('div', 'svz-setup-label');
            hookLbl.textContent = 'Своя завязка или пожелание (необязательно)';
            const hookArea = el('textarea', 'svz-setup-textarea', {
                rows: '2',
                placeholder: 'Например: пропал наш общий друг в секторе 4, или начни с загадочного письма…',
            });
            hookArea.value = setupHook;
            hookArea.addEventListener('input', () => { setupHook = hookArea.value; });
            wrap.append(hookLbl, hookArea);

            const autoThLbl = el('label', 'svz-drawer-toggle');
            const autoThChk = el('input', '', { type: 'checkbox' });
            autoThChk.checked = setupAutoTheme;
            autoThChk.addEventListener('change', () => { setupAutoTheme = autoThChk.checked; });
            const autoThSpan = el('span');
            const recTheme = genreMeta(setupGenre).theme;
            autoThSpan.textContent = recTheme
                ? `Автоматически включить подходящую тему («${themeMeta(recTheme).name}»)`
                : 'Подобрать подходящую тему под жанр';
            autoThLbl.append(autoThChk, autoThSpan);
            wrap.append(autoThLbl);
        }

        const goBtn = el('button', 'svz-stage-cta svz-setup-go', { type: 'button' });
        const busy = isStoryBusy(ch.avatar);
        goBtn.disabled = busy;
        goBtn.textContent = busy
            ? 'Мастер готовит историю и НПС…'
            : (setupGenre === 'normal' ? 'Переключить в обычную переписку' : '🚀 Запустить сюжет');
        goBtn.addEventListener('click', async () => {
            if (setupGenre === 'normal') {
                resetStory(ch.avatar, ch.name);
                setupPane.hidden = true;
                openMainDialog(ch.avatar);
                return;
            }
            const rec = genreMeta(setupGenre).theme;
            if (setupAutoTheme && rec) patchSettings({ uiTheme: rec });
            goBtn.disabled = true;
            goBtn.textContent = 'Мастер придумывает завязку и первого НПС…';
            try {
                const res = await startCharacterStory(ch, {
                    genre: setupGenre,
                    sourceMode: setupSource,
                    customHook: setupHook,
                });
                setupPane.hidden = true;
                if (res?.npc) {
                    const firstMsg = res.added?.at(-1)?.text || res.story.hook;
                    showStoryNotification({
                        sender: res.npc.name,
                        role: res.npc.role,
                        text: firstMsg,
                        onClick: () => openNpcDialog(ch, res.npc.id),
                    });
                    openNpcDialog(ch, res.npc.id);
                } else {
                    openMainDialog(ch.avatar);
                }
            } catch (e) {
                toast('error', e?.message || 'Не удалось запустить сюжет. Проверь подключение модели в настройках.');
                renderStorySetup();
            }
        });
        wrap.append(goBtn);
        setupPane.append(wrap);
    }

    function openStorySetup() {
        setupPane.hidden = false;
        placeholder.hidden = true;
        // Скрываем активный экран переписки, не уничтожая его, либо закрываем на время настройки
        opts.onHideScreen?.();
        renderStorySetup();
        setView('chat');
    }

    function openMainDialog(avatar) {
        setupPane.hidden = true;
        placeholder.hidden = true;
        activeThread = { kind: 'main', avatar };
        markDialogRead(avatar);
        setView('chat');
        renderSidebarBody();
        opts.onOpenMain?.(avatar);
    }

    function openNpcDialog(ch, npcId) {
        setupPane.hidden = true;
        placeholder.hidden = true;
        activeThread = { kind: 'npc', avatar: ch.avatar, npcId };
        markNpcRead(ch.avatar, npcId);
        setView('chat');
        renderSidebarBody();
        opts.onOpenNpc?.(ch, npcId);
    }

    function setView(view) {
        root.dataset.svzView = view === 'chat' ? 'chat' : 'list';
    }

    function toggleSidebar(force) {
        if (window.innerWidth < DESKTOP_BP) {
            setView('list');
            return;
        }
        sidebarCollapsed = typeof force === 'boolean' ? force : !sidebarCollapsed;
        root.dataset.svzSidebar = sidebarCollapsed ? 'collapsed' : 'open';
    }

    function onResize() {
        const vv = window.visualViewport;
        if (vv) {
            root.style.setProperty('--svz-vh', `${vv.height}px`);
            root.style.setProperty('--svz-vtop', `${vv.offsetTop}px`);
        }
        root.dataset.svzDesktop = window.innerWidth >= DESKTOP_BP ? 'true' : 'false';
    }

    charSelect.addEventListener('change', () => {
        hostAvatar = charSelect.value || null;
        activeThread = null;
        setupPane.hidden = true;
        placeholder.hidden = false;
        opts.onHideScreen?.();
        applyThemeAttrs();
        renderSidebarBody();
        if (hostAvatar && window.innerWidth >= DESKTOP_BP) openMainDialog(hostAvatar);
    });

    animBtn.addEventListener('click', () => patchSettings({ uiAnimations: !getSettings().uiAnimations }));
    soundBtn.addEventListener('click', () => {
        const next = !getSettings().uiSounds;
        patchSettings({ uiSounds: next });
        if (next) playUiSound(getSettings().uiTheme, 'tap', true);
    });
    closeBtn.addEventListener('click', () => close());
    phOpenMain.addEventListener('click', () => { if (hostAvatar) openMainDialog(hostAvatar); });
    phSetupBtn.addEventListener('click', () => openStorySetup());

    const onKey = e => {
        if (e.key !== 'Escape') return;
        if (stage.querySelector('.svz-photo-viewer[open]')) return;
        e.stopPropagation();
        close();
    };
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('scroll', onResize);

    const unsubRecent = onRecentChanged(() => renderSidebarBody());
    const unsubStory = onStoryChanged(() => {
        applyThemeAttrs();
        renderSidebarBody();
    });
    onSettingsChanged(next => {
        applyThemeAttrs(next);
        renderSidebarBody();
    });

    function close() {
        if (closed) return;
        closed = true;
        unsubRecent();
        unsubStory();
        document.removeEventListener('keydown', onKey, true);
        window.removeEventListener('resize', onResize);
        window.visualViewport?.removeEventListener('resize', onResize);
        window.visualViewport?.removeEventListener('scroll', onResize);
        document.documentElement.classList.remove('svz-lock');
        root.remove();
        if (activeHub === api) activeHub = null;
        opts.onClose?.();
    }

    const api = {
        el: root,
        stageEl: () => stageContent,
        getHostAvatar: () => hostAvatar,
        getActiveThread: () => activeThread,
        openMainDialog,
        openNpcDialog,
        openStorySetup,
        setView,
        toggleSidebar,
        isDesktop: () => window.innerWidth >= DESKTOP_BP,
        close,
        isOpen: () => !closed,
        bringToFront() { root.style.display = ''; },
    };

    activeHub = api;
    applyThemeAttrs(s0);
    setView(opts.initialView || 'list');
    onResize();
    renderSidebarBody();
    document.body.append(root);
    document.documentElement.classList.add('svz-lock');

    playUiSound(s0.uiTheme, 'open', s0.uiSounds);
    if (opts.splash !== false) {
        await showSplash(root, {
            themeId: s0.uiTheme,
            colorMode: s0.uiColorMode,
            animations: s0.uiAnimations,
            enabled: s0.uiSplash,
        });
    }

    return api;
}
