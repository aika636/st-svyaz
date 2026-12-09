// Полноэкранный хаб «Связи»: удобный выбор персонажа, нижняя панель (Чаты/Сюжет/Связь/Темы), один крестик и проактивность.
import { formatTime, ONLINE_AFTER_MESSAGE_MS } from '../core/time.js';
import { validAvatar } from '../core/settings.js';
import { STORY_GENRES, STORY_IDEAS, genreMeta, MAX_CUSTOM_ENDING_LENGTH } from '../core/story.js';
import { createEmptyScenario, exportScenarioJson, validateScenarioByteLength } from '../core/scenarios.js';
import { STORY_GRAPH_VERSION, visibleStoryCounters } from '../core/story-graph.js';
import { RELATIONSHIP_PRESETS, relationshipStage } from '../core/relationships.js';
import { getCtx, getSettings, onSettingsChanged, patchSettings, toast } from '../st/ctx.js';
import {
    getStory, updateStory, resetStory, removeStoryClue, markNpcRead,
    onStoryChanged, onStoryBusyChanged, startCharacterStory, isStoryBusy, removeStoryNpc,
    toggleStoryTask, saveStoryCheckpoint, restoreStoryCheckpoint,
    listScenarios, saveCustomScenario, deleteCustomScenario, deleteDamagedScenario, importCustomScenario, startAuthoredScenario,
} from '../st/story-engine.js';
import {
    getRelationship, setRelationshipPreset, onRelationshipChanged,
} from '../st/relationships.js';
import { effectiveColorMode, THEME_IDS, THEMES, themeMeta } from './themes.js';
import { deviceStatusBarMarkup, themeDecorMarkup, sidebarDecorMarkup } from './theme-decor.js';
import { getRecentMap, markDialogRead, onRecentChanged } from './recents.js';
import { showSplash } from './splash.js';
import { playUiSound } from './sounds.js';
import { showStoryNotification } from './notify-banner.js';
import { getOpenScreen } from './screen.js';

const OWN = 'data-svz-own';
const DESKTOP_BP = 860;
const COUNTER_NOTICE_MS = 3200;
const COUNTER_NOTICE_ROWS = 2;

const ICONS = {
    palette: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="13.5" cy="6.5" r=".8" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".8" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".8" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".8" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.9 0 1.6-.7 1.6-1.6 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.6 1.6-1.6H16c3.3 0 6-2.7 6-6 0-4.9-4.5-8.6-10-8.6z"/></svg>`,
    spark: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/></svg>`,
    close: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
    chat: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`,
    plot: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>`,
    heart: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20.5s-7.5-4.7-7.5-10A4.5 4.5 0 0 1 12 7.2a4.5 4.5 0 0 1 7.5 3.3c0 5.3-7.5 10-7.5 10z"/></svg>`,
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

function textEl(tag, cls, text) {
    const node = el(tag, cls);
    node.textContent = text;
    return node;
}

function contactOptionInfo(name, details) {
    const info = el('div', 'svz-cp-opt-info');
    info.append(textEl('strong', '', name), textEl('span', '', details));
    return info;
}

function iconBtn(cls, label, svg) {
    const b = el('button', `svz-hub-ibtn ${cls || ''}`, { type: 'button', 'aria-label': label, title: label });
    b.innerHTML = svg;
    return b;
}

function avatarSrc(avatar) {
    return validAvatar(avatar) ? `/thumbnail?type=avatar&file=${encodeURIComponent(avatar)}` : '';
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
    const sbDeviceSlot = el('div', 'svz-sb-device-slot', { 'aria-hidden': 'true' });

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
    // Крестик в сайдбаре виден только на мобилке в режиме списка (на ПК один крестик справа)
    const closeBtn = iconBtn('svz-hub-close', 'Закрыть Связь (Esc)', ICONS.close);
    headActions.append(soundBtn, animBtn, closeBtn);
    sbHead.append(brand, headActions);

    // Кастомный красивый переключатель персонажа (вместо стандартного <select>)
    const charBar = el('div', 'svz-char-bar');
    const charPickerBtn = el('button', 'svz-char-picker-btn', { type: 'button', 'aria-expanded': 'false' });
    const cpAv = el('img', 'svz-cp-av', { alt: '' });
    const cpInfo = el('div', 'svz-cp-info');
    const cpName = el('strong', 'svz-cp-name');
    const cpMeta = el('span', 'svz-cp-meta');
    cpInfo.append(cpName, cpMeta);
    const cpArrow = el('span', 'svz-cp-arrow');
    cpArrow.textContent = '▾';
    charPickerBtn.append(cpAv, cpInfo, cpArrow);

    const charSheet = el('div', 'svz-char-sheet');
    charSheet.hidden = true;
    const csHead = el('div', 'svz-cs-head');
    const csTitle = el('strong');
    csTitle.textContent = 'Выбор персонажа';
    const csClose = iconBtn('svz-cs-close', 'Закрыть список', ICONS.close);
    csHead.append(csTitle, csClose);
    const cpSearch = el('input', 'svz-cp-search', { type: 'search', placeholder: 'Найти персонажа…', 'aria-label': 'Поиск персонажа' });
    const cpList = el('div', 'svz-cp-list');
    charSheet.append(csHead, cpSearch, cpList);
    charBar.append(charPickerBtn);

    const sbBody = el('div', 'svz-sb-body');

    // Нижняя панель навигации (Чаты / Сюжет / Связь / Темы)
    const navTabs = el('nav', 'svz-sb-nav-bottom', { 'aria-label': 'Разделы' });
    const tabMap = new Map();
    let sidebarTab = 'dialogs';
    for (const [id, label, iconSvg] of [
        ['dialogs', 'Чаты', ICONS.chat],
        ['story', 'Сюжет', ICONS.plot],
        ['relation', 'Связь', ICONS.heart],
        ['themes', 'Темы', ICONS.palette],
    ]) {
        const b = el('button', `svz-sb-bnav ${id === 'dialogs' ? 'active' : ''}`, { type: 'button', 'data-tab': id });
        const icon = el('span', 'svz-sb-tab-ico');
        icon.innerHTML = iconSvg;
        b.append(icon, textEl('span', '', label));
        b.addEventListener('click', () => switchSidebarTab(id));
        tabMap.set(id, b);
        navTabs.append(b);
    }

    sidebar.append(sbFx, sbDeviceSlot, sbHead, charBar, sbBody, navTabs, charSheet);

    // Правая сцена: один крестик (либо в чате .svz-header-close, либо .svz-stage-close на пустом экране/настройке)
    const stage = el('section', 'svz-stage');
    const stageFx = el('div', 'svz-stage-fx', { 'aria-hidden': 'true' });
    const stageCloseBtn = iconBtn('svz-stage-close', 'Закрыть Связь (Esc)', ICONS.close);
    const stageContent = el('div', 'svz-stage-content');
    const setupPane = el('div', 'svz-setup-pane');
    setupPane.hidden = true;
    const placeholder = el('div', 'svz-stage-empty');
    const phEmblem = el('div', 'svz-stage-emblem', { 'aria-hidden': 'true' });
    const phTitle = el('h2', 'svz-stage-title');
    phTitle.textContent = 'Связь готова';
    const phSub = el('p', 'svz-stage-sub');
    phSub.textContent = 'Откройте диалог с персонажем, настройте сюжет с НПС, отношения или тему мессенджера.';
    const phOpenMain = el('button', 'svz-stage-cta', { type: 'button' });
    phOpenMain.textContent = 'Открыть переписку';
    const phSetupBtn = el('button', 'svz-stage-ghost', { type: 'button' });
    phSetupBtn.textContent = '🎬 Настроить сюжет и НПС';
    placeholder.append(phEmblem, phTitle, phSub, phOpenMain, phSetupBtn);

    const deathOverlay = el('div', 'svz-death-overlay');
    deathOverlay.hidden = true;

    stageContent.append(placeholder, setupPane);
    stage.append(stageFx, stageCloseBtn, stageContent);
    const counterNotice = el('div', 'svz-counter-notice', { role: 'status' });
    let counterNoticeTimer;
    navTabs.append(counterNotice);
    root.append(sidebar, stage, deathOverlay);

    let closed = false;
    let activeThread = null;
    let sidebarCollapsed = false;
    let setupTab = 'ai';
    let setupGenre = 'horror';
    let setupSource = 'fresh';
    let setupAutoTheme = true;
    let setupLethal = true;
    let setupHook = '';
    const setupEndingDrafts = new Map();
    let setupSuggestReplies = true;
    let editingScenario = null;
    let importOpen = false;
    let proactiveSending = false;
    let eventSending = false;
    let callSimulating = false;

    function setActionLoading(btn, loading, loadingLabel = 'Загрузка…') {
        btn.disabled = Boolean(loading);
        btn.classList.toggle('svz-btn--loading', Boolean(loading));
        if (loading) {
            btn.replaceChildren();
            const spin = el('span', 'svz-spin', { 'aria-hidden': 'true' });
            const lbl = el('span');
            lbl.textContent = loadingLabel;
            btn.append(spin, lbl);
        }
    }

    function createBusyBanner(text) {
        const b = el('div', 'svz-busy-banner', { role: 'status' });
        const spin = el('span', 'svz-spin', { 'aria-hidden': 'true' });
        const lbl = el('span');
        lbl.textContent = text;
        b.append(spin, lbl);
        return b;
    }

    function npcStateBadge(npc) {
        if (!npc) return '';
        if (npc.state === 'dead') return '☠ Нет сигнала';
        if (npc.state === 'blocked') return '🚫 Заблокировал';
        if (npc.state === 'restricted') return '⚠ Насторожён';
        if (npc.lastIgnored) return '👁 Игнорит';
        return '';
    }

    function cancelStageRecording() {
        const screen = getOpenScreen();
        if (screen && stageContent.contains(screen.el)) screen.cancelRecording();
    }

    async function openStoryCheckpoint(ch, checkpoint = null) {
        const oldScreen = stageContent.querySelector('.svz-screen');
        const thread = activeThread;
        cancelStageRecording();
        if (oldScreen) oldScreen.hidden = true;
        try {
            const restored = await restoreStoryCheckpoint(ch.avatar, checkpoint?.id, ch.name);
            if (!restored || closed || hostAvatar !== ch.avatar || activeThread !== thread) return;
            clearCounterNotice();
            if (checkpoint) toast('info', `Откат к «${checkpoint.label}».`);
            else toast('success', 'История восстановлена с последнего чекпоинта.');
            const available = checkpoint ? null : restored.npcs.find(npc => npc.state !== 'dead' && npc.state !== 'blocked');
            const target = available ?? restored.npcs[0];
            if (target) openNpcDialog(ch, target.id);
            else openMainDialog(ch.avatar);
        } finally {
            if (oldScreen) oldScreen.hidden = false;
        }
    }

    async function restartStory(ch, story) {
        clearCounterNotice();
        const scenario = story.graph && listScenarios().find(item => item.id === story.scenarioId);
        if (scenario) {
            const result = await startAuthoredScenario(ch, scenario);
            if (closed || hostAvatar !== ch.avatar) return;
            if (result.npc) openNpcDialog(ch, result.npc.id);
            else openMainDialog(ch.avatar);
            return;
        }
        await resetStory(ch.avatar, ch.name);
        if (closed || hostAvatar !== ch.avatar) return;
        if (story.graph) setupTab = 'authored';
        openStorySetup();
    }

    function renderStoryEnding() {
        const ch = getHostChar();
        const story = ch ? getStory(ch.avatar, ch.name) : null;
        const ended = story?.mode === 'story' && Boolean(story.playerDead || story.ending);
        const wasHidden = deathOverlay.hidden;
        if (ended && wasHidden) cancelStageRecording();
        deathOverlay.hidden = !ended;
        sidebar.inert = ended;
        stage.inert = ended;
        if (!ended) {
            deathOverlay.replaceChildren();
            return;
        }

        clearCounterNotice();
        const death = story.playerDead || story.ending?.death;
        deathOverlay.classList.toggle('svz-ending-overlay--neutral', !death);
        const card = el('div', 'svz-death-card', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'svz-ending-title' });
        const badge = textEl('div', 'svz-death-badge', death
            ? `☠ ГЛАВА ${story.chapter} · ${genreMeta(story.genre).name}`
            : 'КОНЦОВКА');
        const title = textEl('h2', 'svz-death-title', story.ending?.title || story.deathTitle || 'ВЫ ПОГИБЛИ');
        title.id = 'svz-ending-title';
        const reason = textEl('p', 'svz-death-reason', story.ending?.text || story.deathReason || 'Роковой шаг оборвал историю.');
        const actions = el('div', 'svz-death-actions');

        if (story.checkpoints.some(checkpoint => !checkpoint.snapshot.ending)) {
            const checkpointButton = textEl('button', 'svz-act-btn svz-act-btn--primary', '↺ Начать с последнего чекпоинта');
            checkpointButton.type = 'button';
            checkpointButton.addEventListener('click', () => void openStoryCheckpoint(ch));
            actions.append(checkpointButton);
        }

        const restartButton = textEl('button', 'svz-act-btn', '🎬 Начать сюжет заново');
        restartButton.type = 'button';
        restartButton.addEventListener('click', () => void restartStory(ch, story));
        const closeButton = textEl('button', 'svz-act-btn', 'Закрыть');
        closeButton.type = 'button';
        closeButton.addEventListener('click', close);
        actions.append(restartButton, closeButton);
        card.append(badge, title, reason, actions);
        const shouldFocus = wasHidden || deathOverlay.contains(document.activeElement);
        deathOverlay.replaceChildren(card);
        if (shouldFocus) actions.firstElementChild.focus({ preventScroll: true });
    }

    function clearCounterNotice() {
        clearTimeout(counterNoticeTimer);
        counterNotice.textContent = '';
    }

    function placeCounterNotice() {
        const chatVisible = window.innerWidth >= DESKTOP_BP || root.dataset.svzView === 'chat';
        const composer = chatVisible && stageContent.querySelector('.svz-screen:not([hidden]) .svz-composer');
        const anchor = composer || navTabs;
        if (counterNotice.parentElement !== anchor) anchor.append(counterNotice);
    }

    function showCounterChanges(changes) {
        clearCounterNotice();
        placeCounterNotice();
        const rows = changes.slice(0, COUNTER_NOTICE_ROWS).map(counter => {
            const row = el('div', 'svz-counter-notice-row');
            const name = textEl('span', 'svz-counter-notice-name', counter.name);
            const sign = counter.delta > 0 ? '+' : '−';
            const delta = Math.abs(counter.delta);
            const value = textEl('span', 'svz-counter-notice-value', `${sign}${delta} → ${counter.value}`);
            row.append(name, ' ', value);
            return row;
        });
        if (changes.length > rows.length) {
            rows.at(-1).append(' ', textEl('span', 'svz-counter-notice-more', `ещё ${changes.length - rows.length}`));
        }
        counterNotice.append(...rows);
        counterNoticeTimer = setTimeout(clearCounterNotice, COUNTER_NOTICE_MS);
    }

    function getChars() {
        const c = getCtx();
        return (Array.isArray(c.characters) ? c.characters : []).filter(ch => ch && validAvatar(ch.avatar));
    }

    function getHostChar() {
        return getChars().find(ch => ch.avatar === hostAvatar) || null;
    }

    function updateStageCloseVisibility() {
        const hasChatScreen = Boolean(stageContent.querySelector('.svz-screen'));
        stageCloseBtn.hidden = hasChatScreen;
        placeCounterNotice();
    }

    function renderCharPickerHeader() {
        const ch = getHostChar();
        if (!ch) {
            cpName.textContent = 'Выберите персонажа';
            cpMeta.textContent = 'Нет персонажей в таверне';
            cpAv.hidden = true;
            return;
        }
        const rel = getRelationship(ch.avatar);
        const stg = relationshipStage(rel);
        cpAv.hidden = false;
        cpAv.src = avatarSrc(ch.avatar);
        cpName.textContent = ch.name;
        cpMeta.textContent = `${stg.emoji} ${stg.label} · ♥ ${rel.affection}`;
    }

    function renderCharPopoverList() {
        const q = cpSearch.value.trim().toLowerCase();
        const s = getSettings();
        const chars = getChars().filter(ch => !q || ch.name.toLowerCase().includes(q));
        cpList.replaceChildren();
        for (const ch of chars) {
            const rel = getRelationship(ch.avatar);
            const stg = relationshipStage(rel);
            const isProactive = s.proactiveEnabled && s.proactiveChars.includes(ch.avatar);
            const row = el('button', `svz-cp-opt ${ch.avatar === hostAvatar ? 'active' : ''}`, { type: 'button' });
            const avatar = el('img', 'svz-cp-opt-av', { src: avatarSrc(ch.avatar), alt: '', loading: 'lazy' });
            const details = `${stg.emoji} ${stg.label} · ♥ ${rel.affection}${isProactive ? ' · ⚡ сам пишет' : ''}`;
            row.append(avatar, contactOptionInfo(ch.name, details));
            row.addEventListener('click', () => selectHostChar(ch.avatar));
            cpList.append(row);
        }
        if (!chars.length) {
            const none = el('div', 'svz-list-hint');
            none.textContent = 'Никто не найден';
            cpList.append(none);
        }
    }

    function toggleCharPopover(force) {
        const next = typeof force === 'boolean' ? force : charSheet.hidden;
        charSheet.hidden = !next;
        charPickerBtn.setAttribute('aria-expanded', String(next));
        if (next) {
            renderCharPopoverList();
            cpSearch.focus();
        }
    }

    function selectHostChar(avatar) {
        cancelStageRecording();
        clearCounterNotice();
        hostAvatar = avatar || null;
        charSheet.hidden = true;
        charPickerBtn.setAttribute('aria-expanded', 'false');
        activeThread = null;
        setupPane.hidden = true;
        placeholder.hidden = false;
        opts.onHideScreen?.();
        applyThemeAttrs();
        renderSidebarBody();
        updateStageCloseVisibility();
        if (hostAvatar && window.innerWidth >= DESKTOP_BP) openMainDialog(hostAvatar);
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
        sbDeviceSlot.innerHTML = deviceStatusBarMarkup(meta.id);
        const ch = getHostChar();
        const st = hostAvatar ? getStory(hostAvatar, ch?.name) : null;
        brandTitle.textContent = st?.mode === 'story' && st.title ? st.title : (ch?.name || meta.name);
        brandSub.textContent = meta.sidebarSub || meta.hudTag;
        phEmblem.innerHTML = meta.emblem;
        renderCharPickerHeader();

        animBtn.classList.toggle('active', settings.uiAnimations);
        animBtn.title = settings.uiAnimations ? 'Анимации: ВКЛ (нажмите, чтобы выключить)' : 'Анимации: ВЫКЛ';
        soundBtn.innerHTML = settings.uiSounds ? ICONS.soundOn : ICONS.soundOff;
        soundBtn.classList.toggle('active', settings.uiSounds);
        renderStoryEnding();
    }

    function switchSidebarTab(id) {
        sidebarTab = id;
        for (const [k, b] of tabMap) b.classList.toggle('active', k === id);
        renderSidebarBody();
    }

    function buildThreadCard({ title, badge, statusTag, dead, avatarUrl, color, snippet, ts, unread, online, active, onClick, onDelete }) {
        const cls = [
            'svz-dialog-item',
            active ? 'active' : '',
            unread > 0 ? 'svz-dialog-item--unread' : '',
            dead ? 'svz-dialog-item--dead' : '',
        ].filter(Boolean).join(' ');
        const item = el('div', cls, { role: 'listitem', tabindex: '0' });
        const avWrap = el('div', 'svz-dialog-av-wrap');
        const fallback = el('span', 'svz-dialog-av-fallback');
        fallback.textContent = String(title || '?').trim().slice(0, 1).toUpperCase();
        if (color) fallback.style.backgroundColor = color;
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
        const nameTxt = el('span', 'svz-dialog-title-text');
        nameTxt.textContent = title;
        nameEl.append(nameTxt);
        const timeEl = el('span', 'svz-dialog-time');
        timeEl.textContent = ts ? formatTime(ts) : '';
        top.append(nameEl, timeEl);

        if (badge || statusTag) {
            const tagsRow = el('div', 'svz-dialog-tags');
            if (badge) {
                const pin = el('span', 'svz-dialog-pin');
                pin.textContent = badge;
                tagsRow.append(pin);
            }
            if (statusTag) {
                const stag = el('span', 'svz-npc-state-pill');
                stag.textContent = statusTag;
                tagsRow.append(stag);
            }
            info.append(top, tagsRow);
        } else {
            info.append(top);
        }

        const bottom = el('div', 'svz-dialog-bottom');
        const snip = el('span', 'svz-dialog-snippet');
        snip.textContent = snippet;
        bottom.append(snip);
        if (unread > 0) {
            const b = el('span', 'svz-dialog-unread');
            b.textContent = unread > 99 ? '99+' : String(unread);
            bottom.append(b);
        }
        if (onDelete) {
            const del = el('button', 'svz-dialog-del', { type: 'button', title: 'Удалить контакт', 'aria-label': 'Удалить контакт' });
            del.textContent = '×';
            let armed = false;
            let timer = 0;
            del.addEventListener('click', e => {
                e.stopPropagation();
                if (!armed) {
                    armed = true;
                    del.classList.add('armed');
                    del.title = 'Нажми ещё раз, чтобы удалить';
                    timer = setTimeout(() => { armed = false; del.classList.remove('armed'); del.title = 'Удалить контакт'; }, 3000);
                    return;
                }
                clearTimeout(timer);
                onDelete();
            });
            bottom.append(del);
        }
        info.append(bottom);
        item.append(avWrap, info);
        item.addEventListener('click', onClick);
        item.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick?.(); }
        });
        return item;
    }

    function renderDialogsTab() {
        const ch = getHostChar();
        if (!ch) {
            const empty = el('div', 'svz-list-empty');
            empty.textContent = 'Выберите персонажа сверху, чтобы начать.';
            sbBody.append(empty);
            return;
        }
        const recentMap = getRecentMap();
        const recent = recentMap[ch.avatar];
        const story = getStory(ch.avatar, ch.name);
        const now = Date.now();
        const mainOnline = Boolean(recent?.ts && !recent?.lastFromUser && now - recent.ts < ONLINE_AFTER_MESSAGE_MS);

        const list = el('div', 'svz-dialog-list', { role: 'list' });

        // 1. Главный выбранный персонаж (строго без посторонних персонажей ST)
        list.append(buildThreadCard({
            title: ch.name,
            badge: story.mode === 'story' ? 'Главный' : 'Чат',
            avatarUrl: avatarSrc(ch.avatar),
            snippet: recent?.snippet || 'Нажмите, чтобы написать персонажу',
            ts: recent?.ts,
            unread: Number(recent?.unread) || 0,
            online: mainOnline,
            active: activeThread?.kind === 'main' && activeThread.avatar === ch.avatar && setupPane.hidden,
            onClick: () => openMainDialog(ch.avatar),
        }));

        // 2. Контакты сюжета ЭТОГО персонажа (или приглашение запустить ролевой сюжет)
        if (story.mode === 'story') {
            if (story.objective || story.hook || story.nextHint) {
                const quest = el('div', 'svz-quest-banner');
                const chapLabel = `🎯 Глава ${story.chapter}${story.chapterTitle ? ` · ${story.chapterTitle}` : ''} · ${genreMeta(story.genre).name}`;
                const qHead = el('div', 'svz-quest-head');
                qHead.textContent = chapLabel;
                const qText = el('div', 'svz-quest-text');
                qText.textContent = story.objective || story.hook;
                quest.append(qHead, qText);
                if (story.nextHint) {
                    const qHint = el('div', 'svz-quest-hint');
                    qHint.textContent = `💡 ${story.nextHint}`;
                    quest.append(qHint);
                }
                list.append(quest);
            }

            const sec = el('div', 'svz-list-section');
            sec.textContent = `Контакты сюжета (${story.npcs.length})`;
            list.append(sec);

            if (!story.npcs.length) {
                const hint = el('div', 'svz-list-hint');
                hint.textContent = story.graph
                    ? 'В истории нет контактов.'
                    : 'Контактов пока нет — нажмите «⚡ Следующий поворот», чтобы появился участник истории.';
                list.append(hint);
            }
            for (const npc of story.npcs) {
                const lastMsg = npc.messages.at(-1);
                const snipText = npc.lastIgnored && npc.ignoredReason
                    ? `👁 ${npc.ignoredReason}`
                    : (lastMsg
                        ? (lastMsg.text || (lastMsg.forward?.text ? `↪ ${lastMsg.forward.text}` : '') || (lastMsg.photo ? 'Фото' : ''))
                        : (npc.bio || 'Новый контакт в сюжете'));
                const isDeadOrBlocked = npc.state === 'dead' || npc.state === 'blocked';
                list.append(buildThreadCard({
                    title: npc.name,
                    badge: npc.role,
                    statusTag: npcStateBadge(npc),
                    dead: isDeadOrBlocked,
                    color: npc.color,
                    snippet: snipText,
                    ts: lastMsg?.ts,
                    unread: npc.unread,
                    online: !isDeadOrBlocked && npc.willingness !== 'reluctant',
                    active: activeThread?.kind === 'npc' && activeThread.npcId === npc.id && setupPane.hidden,
                    onClick: () => openNpcDialog(ch, npc.id),
                    onDelete: async () => {
                        await removeStoryNpc(ch.avatar, npc.id);
                        if (activeThread?.kind === 'npc' && activeThread.npcId === npc.id) openMainDialog(ch.avatar);
                    },
                }));
            }

            sbBody.append(list);
            if (story.graph) return;
            const foot = el('div', 'svz-dialogs-actions');
            const busy = eventSending || isStoryBusy(ch.avatar);
            const eventBtn = el('button', 'svz-act-btn svz-act-btn--primary', { type: 'button' });
            eventBtn.innerHTML = `${ICONS.bolt}<span>Следующий поворот</span>`;
            if (busy) setActionLoading(eventBtn, true, 'Мастер пишет поворот…');
            eventBtn.addEventListener('click', async () => {
                if (eventSending || isStoryBusy(ch.avatar)) return;
                eventSending = true;
                setActionLoading(eventBtn, true, 'Мастер пишет поворот…');
                renderSidebarBody();
                try {
                    await opts.onTriggerEvent?.(ch, activeThread?.npcId);
                } finally {
                    eventSending = false;
                    if (!closed) renderSidebarBody();
                }
            });
            foot.append(eventBtn);
            if (busy) foot.append(createBusyBanner('Готовим сюжетный поворот и сообщения…'));
            sbBody.append(foot);
            return;
        }

        const invite = el('div', 'svz-story-invite');
        invite.append(
            textEl('strong', '', `🎭 Сюжетная история · ${ch.name}`),
            textEl('p', '', `Запустите ролевой сюжет с живыми контактами, целями и пересылкой сообщений внутри мира ${ch.name}.`),
        );
        const startBtn = el('button', 'svz-act-btn svz-act-btn--primary', { type: 'button' });
        startBtn.textContent = '🎬 Выбрать жанр и начать сюжет';
        startBtn.addEventListener('click', () => openStorySetup());
        invite.append(startBtn);
        list.append(invite);

        sbBody.append(list);
    }

    function buildStoryCard(story, characterName) {
        const card = el('div', 'svz-side-card');
        const title = el('div', 'svz-side-row');
        title.append(
            textEl('strong', '', story.title || characterName),
            textEl('span', 'svz-dialog-pin', genreMeta(story.genre).name),
        );
        card.append(title);
        if (story.hook) card.append(textEl('p', 'svz-side-muted', story.hook));
        if (story.customEnding) card.append(textEl('p', 'svz-side-muted svz-story-ending-status', 'Концовка задана'));
        if (story.objective || (story.graph && story.chapterTitle)) {
            const quest = el('div', 'svz-quest-banner svz-quest-banner--inline');
            const chapterTitle = story.chapterTitle ? ` · ${story.chapterTitle}` : '';
            quest.append(textEl('div', 'svz-quest-head', `🎯 Глава ${story.chapter}${chapterTitle}`));
            if (story.objective) quest.append(textEl('div', 'svz-quest-text', story.objective));
            card.append(quest);
        }
        const stats = el('div', 'svz-side-row', { style: 'font-size:12px;' });
        const chapter = textEl('span', '', `Глава ${story.chapter}${story.lethalMode ? ' · 💀 Опасный режим' : ''}`);
        const tensionLabel = textEl('span', '', 'Напряжение: ');
        tensionLabel.append(textEl('b', '', `${story.tension}%`));
        stats.append(chapter, tensionLabel);
        const bar = el('div', 'svz-tension-bar');
        const fill = el('span');
        fill.style.width = `${story.tension}%`;
        bar.append(fill);
        card.append(stats, bar);
        if (story.nextHint) card.append(textEl('div', 'svz-hint-box', `💡 Что делать сейчас: ${story.nextHint}`));
        return card;
    }

    function replyChoicesToggle(checked, onChange) {
        const label = el('label', 'svz-drawer-toggle svz-story-choices-toggle');
        const checkbox = el('input', '', { type: 'checkbox' });
        checkbox.checked = checked;
        checkbox.addEventListener('change', () => onChange(checkbox.checked));
        label.append(checkbox, textEl('span', '', 'Подсказывать варианты ответа'));
        return label;
    }

    function buildCountersCard(counters) {
        const card = el('div', 'svz-side-card svz-counter-card');
        card.append(textEl('strong', '', 'Счётчики'));
        for (const counter of counters) {
            const name = textEl('span', 'svz-counter-name', counter.name);
            const value = textEl('b', '', String(counter.value));
            const row = el('div', 'svz-side-row svz-counter-row');
            row.append(name, value);
            card.append(row);
            if (counter.min === undefined || counter.max === undefined) continue;
            const range = counter.max - counter.min;
            const meter = el('meter', 'svz-counter-meter', {
                min: '0',
                max: String(range || 1),
                value: String(range ? counter.value - counter.min : 1),
                'aria-label': `${counter.name}: ${counter.value} (от ${counter.min} до ${counter.max})`,
            });
            card.append(meter);
        }
        return card;
    }

    function renderStoryTab() {
        const ch = getHostChar();
        if (!ch) return;
        const st = getStory(ch.avatar, ch.name);
        const panel = el('div', 'svz-side-panel');

        if (st.mode !== 'story') {
            const box = el('div', 'svz-side-card');
            const message = textEl('p', 'svz-side-muted', 'Сейчас идёт обычная переписка с ');
            message.append(
                textEl('b', '', ch.name),
                '. Выберите жанр, чтобы появились сюжетные НПС, общая цель и улики — причём каждый знает только свою переписку.',
            );
            box.append(textEl('h3', '', 'Сюжет не запущен'), message);
            const go = el('button', 'svz-act-btn svz-act-btn--primary', { type: 'button' });
            go.textContent = '🎬 Выбрать жанр и начать';
            go.addEventListener('click', () => openStorySetup());
            box.append(go);
            panel.append(box);
            sbBody.append(panel);
            return;
        }

        panel.append(buildStoryCard(st, ch.name));

        // Задания текущей главы
        if (st.tasks?.length) {
            const tasksCard = el('div', 'svz-side-card');
            const tHead = el('strong');
            const doneCount = st.tasks.filter(t => t.done).length;
            tHead.textContent = `Задания (${doneCount}/${st.tasks.length})`;
            const tList = el('div', 'svz-tasks-list');
            for (const task of st.tasks) {
                if (st.graph) {
                    const row = el('div', `svz-task-item svz-task-item--readonly ${task.done ? 'done' : ''}`);
                    const mark = textEl('span', '', task.done ? '✓' : '○');
                    mark.setAttribute('role', 'img');
                    mark.setAttribute('aria-label', task.done ? 'Выполнено' : 'К выполнению');
                    row.append(mark, textEl('span', '', task.text));
                    tList.append(row);
                    continue;
                }
                const lbl = el('label', `svz-task-item ${task.done ? 'done' : ''}`);
                const chk = el('input', '', { type: 'checkbox' });
                chk.checked = Boolean(task.done);
                chk.addEventListener('change', () => {
                    toggleStoryTask(ch.avatar, task.id, ch.name);
                });
                const span = el('span');
                span.textContent = task.text;
                lbl.append(chk, span);
                tList.append(lbl);
            }
            tasksCard.append(tHead, tList);
            panel.append(tasksCard);
        }

        const counters = visibleStoryCounters(st);
        if (counters.length) panel.append(buildCountersCard(counters));

        const npcsCard = el('div', 'svz-side-card');
        const nHead = el('strong');
        nHead.textContent = `Участники истории (${st.npcs.length})`;
        npcsCard.append(nHead);
        if (!st.npcs.length) {
            const none = el('div', 'svz-side-muted');
            none.textContent = 'Пока никто не вышел на связь.';
            npcsCard.append(none);
        } else {
            for (const npc of st.npcs) {
                const row = el('div', 'svz-npc-dossier');
                const openBtn = el('button', 'svz-npc-dossier-main', { type: 'button' });
                const stateTag = npcStateBadge(npc);
                const name = textEl('strong', '', `${npc.name} `);
                name.append(textEl('span', '', `· ${npc.role}${stateTag ? ` · ${stateTag}` : ''}`));
                openBtn.append(name);
                if (npc.bio) openBtn.append(textEl('small', '', npc.bio));
                if (npc.speechStyle) {
                    const speech = textEl('small', '', `Речь: ${npc.speechStyle}`);
                    speech.style.opacity = '0.75';
                    openBtn.append(speech);
                }
                openBtn.addEventListener('click', () => openNpcDialog(ch, npc.id));
                const callNpcBtn = el('button', 'svz-clue-del', { type: 'button', title: 'Позвонить' });
                callNpcBtn.textContent = '📞';
                callNpcBtn.addEventListener('click', () => opts.onCallContact?.(ch, npc));
                const delBtn = el('button', 'svz-clue-del', { type: 'button', title: 'Удалить контакт' });
                delBtn.textContent = '×';
                let armed = false;
                let timer = 0;
                delBtn.addEventListener('click', async () => {
                    if (!armed) {
                        armed = true;
                        delBtn.textContent = '?';
                        timer = setTimeout(() => { armed = false; delBtn.textContent = '×'; }, 3000);
                        return;
                    }
                    clearTimeout(timer);
                    await removeStoryNpc(ch.avatar, npc.id);
                    if (activeThread?.kind === 'npc' && activeThread.npcId === npc.id) openMainDialog(ch.avatar);
                });
                row.append(openBtn, callNpcBtn, delBtn);
                npcsCard.append(row);
            }
        }
        panel.append(npcsCard);

        const cluesCard = el('div', 'svz-side-card');
        const cHead = el('strong');
        cHead.textContent = `Улики и зацепки (${st.clues.length})`;
        cluesCard.append(cHead);
        if (!st.clues.length) {
            const none = el('div', 'svz-side-muted');
            none.textContent = 'Пока пусто. Пересылай (↪) важные сообщения между контактами, чтобы двигать расследование.';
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

        // Чекпоинты
        const cpCard = el('div', 'svz-side-card');
        const cpHeadRow = el('div', 'svz-side-row');
        const cpTitle = el('strong');
        cpTitle.textContent = `Чекпоинты (${st.checkpoints?.length || 0}/5)`;
        const cpSaveBtn = el('button', 'svz-mode-chip', { type: 'button' });
        cpSaveBtn.textContent = '💾 Сохранить';
        cpSaveBtn.addEventListener('click', async () => {
            await saveStoryCheckpoint(ch.avatar, `Глава ${st.chapter} · Ручное сохранение`, ch.name);
            toast('success', 'Чекпоинт сохранён.');
        });
        cpHeadRow.append(cpTitle, cpSaveBtn);
        cpCard.append(cpHeadRow);
        if (!st.checkpoints?.length) {
            const none = el('div', 'svz-side-muted');
            none.textContent = 'Сохранённых точек пока нет.';
            cpCard.append(none);
        } else {
            for (const cp of st.checkpoints) {
                const row = el('div', 'svz-checkpoint-row');
                const lbl = el('span');
                lbl.textContent = `${cp.label} (${formatTime(cp.ts)})`;
                const restBtn = el('button', 'svz-mode-chip', { type: 'button' });
                restBtn.textContent = cp.snapshot.ending ? 'Концовка' : '↺ Откатить';
                restBtn.disabled = Boolean(cp.snapshot.ending);
                restBtn.addEventListener('click', () => void openStoryCheckpoint(ch, cp));
                row.append(lbl, restBtn);
                cpCard.append(row);
            }
        }
        panel.append(cpCard);

        const autoDetails = el('details', 'svz-side-details');
        const autoSum = el('summary');
        autoSum.textContent = st.graph ? '⚙️ Настройки сюжета' : '⚙️ Настройки авто-событий и режима';
        autoDetails.append(autoSum);
        const autoInner = el('div', 'svz-side-details-body');
        const lethalLbl = el('label', 'svz-drawer-toggle');
        const lethalChk = el('input', '', { type: 'checkbox' });
        lethalChk.checked = Boolean(st.lethalMode);
        lethalChk.addEventListener('change', () => {
            void updateStory(ch.avatar, { lethalMode: lethalChk.checked }, ch.name);
        });
        const lethalSpan = el('span');
        lethalSpan.textContent = '💀 Реалистичные последствия (блокировки и риск гибели)';
        lethalLbl.append(lethalChk, lethalSpan);

        const autoLbl = el('label', 'svz-drawer-toggle');
        const autoChk = el('input', '', { type: 'checkbox' });
        autoChk.checked = st.autoNpcEvents;
        autoChk.addEventListener('change', () => {
            void updateStory(ch.avatar, { autoNpcEvents: autoChk.checked }, ch.name);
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
            void updateStory(ch.avatar, { autoNpcSilenceMin: Number(minInp.value) || 5 }, ch.name);
        });
        minRow.append(minLbl, minInp);
        const choicesToggle = replyChoicesToggle(st.suggestReplies, suggestReplies => {
            void updateStory(ch.avatar, { suggestReplies }, ch.name);
        });
        autoInner.append(lethalLbl, choicesToggle);
        if (!st.graph) autoInner.append(autoLbl, minRow);
        autoDetails.append(autoInner);
        panel.append(autoDetails);

        const btns = el('div', 'svz-side-actions');
        const busy = eventSending || isStoryBusy(ch.avatar);
        const evBtn = el('button', 'svz-act-btn svz-act-btn--primary', { type: 'button' });
        evBtn.textContent = '⚡ Следующий поворот';
        if (busy) setActionLoading(evBtn, true, 'Мастер пишет поворот…');
        evBtn.addEventListener('click', async () => {
            if (eventSending || isStoryBusy(ch.avatar)) return;
            eventSending = true;
            setActionLoading(evBtn, true, 'Мастер пишет поворот…');
            renderSidebarBody();
            try {
                await opts.onTriggerEvent?.(ch, activeThread?.npcId);
            } finally {
                eventSending = false;
                if (!closed) renderSidebarBody();
            }
        });

        const reBtn = el('button', 'svz-act-btn', { type: 'button' });
        reBtn.textContent = '🎬 Новый сюжет / Свои истории';
        reBtn.addEventListener('click', () => openStorySetup());

        const rstBtn = el('button', 'svz-act-btn svz-act-btn--danger', { type: 'button' });
        rstBtn.textContent = 'Завершить сюжет';
        rstBtn.addEventListener('click', async () => {
            await resetStory(ch.avatar, ch.name);
            openMainDialog(ch.avatar);
        });
        if (!st.graph) btns.append(evBtn);
        if (busy && !st.graph) btns.append(createBusyBanner('Создаём новую сцену и сообщения НПС…'));
        btns.append(reBtn, rstBtn);
        panel.append(btns);

        sbBody.append(panel);
    }

    function relationshipMeter(label, value, color) {
        const meter = el('div', 'svz-rel-meter');
        const row = el('div', 'svz-side-row', { style: 'font-size:12px;' });
        row.append(textEl('span', '', label), textEl('b', '', `${value}/100`));
        const bar = el('div', 'svz-rel-bar');
        const fill = el('span');
        fill.style.width = `${value}%`;
        fill.style.backgroundColor = color;
        bar.append(fill);
        meter.append(row, bar);
        return meter;
    }

    function renderRelationTab() {
        const ch = getHostChar();
        const panel = el('div', 'svz-side-panel');
        if (!ch) return;

        const rel = getRelationship(ch.avatar);
        const stg = relationshipStage(rel);
        const s = getSettings();
        const isProactive = s.proactiveEnabled && s.proactiveChars.includes(ch.avatar);

        // 1. Карточка отношений и шкалы Близости / Доверия
        const relCard = el('div', 'svz-side-card');
        const header = el('div', 'svz-side-row');
        const name = textEl('span', 'svz-dialog-pin', ch.name);
        name.style.color = stg.color;
        header.append(textEl('strong', '', `${stg.emoji} ${stg.label}`), name);
        relCard.append(
            header,
            relationshipMeter('Близость', rel.affection, '#fb7185'),
            relationshipMeter('Доверие', rel.trust, '#38bdf8'),
        );

        const preRow = el('div', 'svz-rel-presets');
        for (const p of RELATIONSHIP_PRESETS) {
            const b = el('button', 'svz-mode-chip', { type: 'button' });
            b.textContent = p.label;
            b.addEventListener('click', () => {
                setRelationshipPreset(ch.avatar, p.id);
                renderSidebarBody();
                renderCharPickerHeader();
            });
            preRow.append(b);
        }
        relCard.append(preRow);
        panel.append(relCard);

        // 2. Проактивность — персонаж сам пишет первым
        const proCard = el('div', 'svz-side-card');
        const proLbl = el('label', 'svz-drawer-toggle');
        const proChk = el('input', '', { type: 'checkbox' });
        proChk.checked = isProactive;
        proChk.addEventListener('change', () => {
            const cur = getSettings();
            const set = new Set(cur.proactiveChars || []);
            if (proChk.checked) set.add(ch.avatar);
            else set.delete(ch.avatar);
            patchSettings({
                proactiveEnabled: set.size > 0 ? true : cur.proactiveEnabled,
                proactiveChars: [...set],
            });
        });
        const proSpan = el('span');
        proSpan.textContent = `${ch.name} может писать первым(ой) без твоего сообщения`;
        proLbl.append(proChk, proSpan);

        const proBtn = el('button', 'svz-act-btn svz-act-btn--primary', { type: 'button' });
        proBtn.textContent = '⚡ Попросить написать сейчас';
        if (proactiveSending) setActionLoading(proBtn, true, 'Персонаж набирает сообщение…');
        proBtn.addEventListener('click', async () => {
            if (proactiveSending) return;
            proactiveSending = true;
            setActionLoading(proBtn, true, 'Персонаж набирает сообщение…');
            renderSidebarBody();
            try {
                await opts.onTriggerProactive?.(ch.avatar);
            } catch (e) {
                toast('error', e?.message || 'Персонаж не смог написать сейчас.');
            } finally {
                proactiveSending = false;
                if (!closed) renderSidebarBody();
            }
        });
        const callBtn = el('button', 'svz-act-btn', { type: 'button' });
        callBtn.textContent = `📞 Входящий звонок от ${ch.name}`;
        if (callSimulating) setActionLoading(callBtn, true, 'Соединяем вызов…');
        callBtn.addEventListener('click', async () => {
            if (callSimulating) return;
            callSimulating = true;
            setActionLoading(callBtn, true, 'Соединяем вызов…');
            renderSidebarBody();
            try {
                await opts.onSimulateIncomingCall?.(ch);
            } catch (e) {
                toast('error', e?.message || 'Не удалось начать входящий звонок.');
            } finally {
                callSimulating = false;
                if (!closed) renderSidebarBody();
            }
        });
        proCard.append(proLbl, proBtn);
        if (proactiveSending) proCard.append(createBusyBanner(`${ch.name} пишет вам прямо сейчас…`));
        proCard.append(callBtn);
        if (callSimulating) proCard.append(createBusyBanner('Запускаем входящий вызов…'));
        panel.append(proCard);

        // 3. Лента моментов отношений
        const logCard = el('div', 'svz-side-card');
        const lHead = el('strong');
        lHead.textContent = 'Последние моменты';
        logCard.append(lHead);
        if (!rel.events.length) {
            const m = el('div', 'svz-side-muted');
            m.textContent = 'Пока нет зафиксированных событий — общайся с персонажем!';
            logCard.append(m);
        } else {
            for (const ev of [...rel.events].reverse().slice(0, 8)) {
                const row = el('div', 'svz-clue-row');
                const txt = el('span');
                txt.textContent = `• ${ev.label}`;
                const tm = el('span', 'svz-side-muted');
                tm.textContent = formatTime(ev.ts);
                row.append(txt, tm);
                logCard.append(row);
            }
        }
        panel.append(logCard);

        sbBody.append(panel);
    }

    function renderThemesTab() {
        const s = getSettings();
        const meta = themeMeta(s.uiTheme);
        const panel = el('div', 'svz-side-panel');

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

        const grid = el('div', 'svz-theme-gallery');
        for (const id of THEME_IDS) {
            const theme = THEMES[id];
            const [firstColor, secondColor, accent] = (s.uiColorMode === 'light' && theme.supportsLight)
                ? theme.swatchLight : theme.swatchDark;
            const card = el('button', `svz-tg-card ${s.uiTheme === id ? 'active' : ''}`, {
                type: 'button',
                'data-preview-theme': id,
            });
            const preview = el('div', 'svz-tg-preview');
            preview.style.background = `linear-gradient(135deg, ${firstColor}, ${secondColor})`;
            const firstBubble = el('span', 'svz-tg-b1');
            firstBubble.style.backgroundColor = firstColor;
            firstBubble.style.borderColor = `${accent}44`;
            const secondBubble = el('span', 'svz-tg-b2');
            secondBubble.style.backgroundColor = accent;
            preview.append(firstBubble, secondBubble);
            const info = el('div', 'svz-tg-meta');
            info.append(textEl('strong', '', theme.short), textEl('span', '', theme.tagline));
            card.append(preview, info);
            card.addEventListener('click', () => {
                patchSettings({ uiTheme: id });
                playUiSound(id, 'tap', getSettings().uiSounds);
            });
            grid.append(card);
        }
        panel.append(grid);

        const toggles = el('div', 'svz-side-card');
        for (const [key, labelText] of [
            ['uiAnimations', 'Анимации (сообщения, голосовые, частицы, заставка)'],
            ['uiSplash', 'Тематический экран загрузки при открытии'],
            ['uiSounds', 'Оригинальные звуки уведомлений (Telegram, VK, F2F, Cyberpunk…)'],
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
                text: 'Слышишь? В коридоре кто-то есть. Быстро запри дверь и напиши мне…',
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
        else if (sidebarTab === 'relation') renderRelationTab();
        else if (sidebarTab === 'themes') renderThemesTab();
        else renderDialogsTab();
    }

    function renderScenarioEditor(wrap, ch) {
        const sc = editingScenario;
        const form = el('div', 'svz-editor-form');

        const eHead = el('div', 'svz-side-row');
        const eTitle = el('strong');
        eTitle.textContent = sc.builtin ? 'Копия истории в редактор' : 'Редактор своей истории';
        const cancelEditBtn = el('button', 'svz-mode-chip', { type: 'button' });
        cancelEditBtn.textContent = '← К списку историй';
        cancelEditBtn.addEventListener('click', () => {
            editingScenario = null;
            renderStorySetup();
        });
        eHead.append(eTitle, cancelEditBtn);
        form.append(eHead);

        const mkField = (label, val, onChange, placeholderText = '', rows = 0) => {
            const box = el('div', 'svz-editor-field');
            const lbl = el('label', 'svz-setup-label');
            lbl.textContent = label;
            const ctrl = rows > 0
                ? el('textarea', 'svz-setup-textarea', { rows: String(rows), placeholder: placeholderText })
                : el('input', 'svz-editor-input', { type: 'text', placeholder: placeholderText });
            ctrl.value = val || '';
            ctrl.addEventListener('input', () => onChange(ctrl.value));
            box.append(lbl, ctrl);
            return box;
        };

        const isGraph = sc.version === STORY_GRAPH_VERSION;
        if (isGraph) form.append(textEl('p', 'svz-setup-desc', 'Сцены и развилки — в JSON (экспорт/импорт).'));
        const row1 = el('div', 'svz-editor-grid2');
        row1.append(
            mkField('Название истории', sc.title, v => { sc.title = v; }, 'Например: Ночной звонок с трассы'),
            mkField('Автор', sc.author, v => { sc.author = v; }, 'Имя или ник'),
        );
        form.append(row1);

        const genreSelBox = el('div', 'svz-editor-field');
        const gsLbl = el('label', 'svz-setup-label');
        gsLbl.textContent = 'Жанр и атмосфера';
        const gsSel = el('select', 'svz-editor-input');
        for (const g of STORY_GENRES.filter(x => x.id !== 'normal')) {
            const opt = el('option', '', { value: g.id });
            opt.textContent = g.name;
            if (sc.genre === g.id) opt.selected = true;
            gsSel.append(opt);
        }
        gsSel.addEventListener('change', () => {
            sc.genre = gsSel.value;
            sc.theme = genreMeta(gsSel.value).theme || 'duskwood';
        });
        genreSelBox.append(gsLbl, gsSel);
        form.append(genreSelBox);

        const lethalEdLbl = el('label', 'svz-drawer-toggle');
        const lethalEdChk = el('input', '', { type: 'checkbox' });
        lethalEdChk.checked = sc.lethalMode !== false;
        lethalEdChk.addEventListener('change', () => { sc.lethalMode = lethalEdChk.checked; });
        const lethalEdTxt = el('span');
        lethalEdTxt.textContent = '💀 Включить реалистичные последствия (блокировки и риск гибели)';
        lethalEdLbl.append(lethalEdChk, lethalEdTxt);
        form.append(lethalEdLbl);

        form.append(
            mkField(isGraph ? 'Суть истории (для НПС)' : 'Краткое описание (для карточки)', sc.summary, v => { sc.summary = v; }, 'О чём история…', 2),
            mkField('Завязка истории', sc.hook, v => { sc.hook = v; }, 'С чего всё начинается…', 2),
        );
        if (!isGraph) form.append(
            mkField('Цель 1-й главы и подсказка игроку', sc.objective, v => { sc.objective = v; }, 'Что нужно выяснить…'),
            mkField('Наводка (💡 что делать сейчас)', sc.nextHint, v => { sc.nextHint = v; }, 'У кого спросить в первую очередь…'),
            mkField('Задания главы (каждое с новой строки)', (sc.tasks || []).join('\n'), v => { sc.tasks = v.split(/\r?\n/).map(s => s.trim()).filter(Boolean); }, 'Связаться с…\nПроверить…', 2),
        );
        form.append(mkField('Стартовые улики (с новой строки)', (sc.clues || []).join('\n'), v => { sc.clues = v.split(/\r?\n/).map(s => s.trim()).filter(Boolean); }, 'Камера отключилась в 01:14', 2));
        if (!isGraph) form.append(
            mkField('Прописанные повороты сюжета (для ИИ-мастера, с новой строки)', (sc.twists || []).join('\n'), v => { sc.twists = v.split(/\r?\n/).map(s => s.trim()).filter(Boolean); }, 'Сторож видел машину, но молчит за деньги…', 3),
            mkField('Возможные развязки / финалы (с новой строки)', (sc.endings || []).join('\n'), v => { sc.endings = v.split(/\r?\n/).map(s => s.trim()).filter(Boolean); }, 'Спасти героя / Попасть в ловушку', 2),
        );

        const npcSecHead = el('div', 'svz-side-row');
        const npcSecTitle = el('strong');
        npcSecTitle.textContent = `Персонажи истории (${sc.characters.length})`;
        const addNpcBtn = el('button', 'svz-mode-chip', { type: 'button' });
        addNpcBtn.textContent = '➕ Добавить персонажа';
        addNpcBtn.addEventListener('click', () => {
            sc.characters.push({
                id: `npc_${Date.now().toString(36)}`,
                name: '',
                role: '',
                bio: '',
                secret: '',
                speechStyle: 'живо, по-разговорному',
                willingness: 'normal',
                status: 'в сети',
                openingMessages: [''],
                openingChoices: [''],
            });
            renderStorySetup();
        });
        npcSecHead.append(npcSecTitle, addNpcBtn);
        form.append(npcSecHead);

        sc.characters.forEach((npc, idx) => {
            const nCard = el('div', 'svz-npc-editor-card');
            const nTop = el('div', 'svz-side-row');
            const nIdx = el('strong');
            nIdx.textContent = `Персонаж #${idx + 1}${npc.name ? ` · ${npc.name}` : ''}`;
            nTop.append(nIdx);
            if (sc.characters.length > 1) {
                const rmBtn = el('button', 'svz-clue-del', { type: 'button', title: 'Удалить персонажа' });
                rmBtn.textContent = '×';
                rmBtn.addEventListener('click', () => {
                    sc.characters.splice(idx, 1);
                    renderStorySetup();
                });
                nTop.append(rmBtn);
            }
            nCard.append(nTop);

            const nGrid = el('div', 'svz-editor-grid2');
            nGrid.append(
                mkField('Имя / Позывной', npc.name, v => { npc.name = v; }, 'Например: Влад'),
                mkField('Роль в сюжете', npc.role, v => { npc.role = v; }, 'Например: Свидетель / Хакер'),
            );
            nCard.append(nGrid);

            const willBox = el('div', 'svz-editor-field');
            const wLbl = el('label', 'svz-setup-label');
            wLbl.textContent = 'Готовность говорить и брать трубку';
            const wSel = el('select', 'svz-editor-input');
            for (const [wv, wtxt] of [
                ['eager', 'Охотно пишет сам и берёт трубку'],
                ['normal', 'Обычная (отвечает по ситуации)'],
                ['reluctant', 'Нехотя (может игнорить и не брать трубку)'],
                ['hostile', 'Враждебная (грубит, сбрасывает звонки)'],
            ]) {
                const o = el('option', '', { value: wv });
                o.textContent = wtxt;
                if (npc.willingness === wv) o.selected = true;
                wSel.append(o);
            }
            wSel.addEventListener('change', () => { npc.willingness = wSel.value; });
            willBox.append(wLbl, wSel);
            nCard.append(willBox);

            nCard.append(
                mkField('Досье (кто этот персонаж)', npc.bio, v => { npc.bio = v; }, 'Коротко кто он…'),
                mkField('Скрытый мотив / тайна', npc.secret, v => { npc.secret = v; }, 'Что скрывает от игрока…'),
                mkField('Манера письма и речи', npc.speechStyle, v => { npc.speechStyle = v; }, 'Сленг, опечатки от стресса, без смайлов…'),
                mkField('Стартовые сообщения (по строкам)', (npc.openingMessages || []).join('\n'), v => { npc.openingMessages = v.split(/\r?\n/).map(s => s.trim()).filter(Boolean); }, 'Первое сообщение\nВторое сообщение', 2),
                mkField('Варианты ответа игроку (по строкам)', (npc.openingChoices || []).join('\n'), v => { npc.openingChoices = v.split(/\r?\n/).map(s => s.trim()).filter(Boolean); }, 'Вариант 1\nВариант 2', 2),
            );
            form.append(nCard);
        });

        const edBtns = el('div', 'svz-editor-actions');
        const saveBtn = el('button', 'svz-act-btn', { type: 'button' });
        saveBtn.textContent = '💾 Сохранить в библиотеку';
        const saveAndRunBtn = el('button', 'svz-stage-cta', { type: 'button' });
        saveAndRunBtn.textContent = '▶ Сохранить и играть';

        const commitScenario = async (andRun) => {
            if (!String(sc.title || '').trim()) {
                toast('warning', 'Укажи название истории.');
                return;
            }
            if (!sc.characters.some(c => String(c.name || '').trim())) {
                toast('warning', 'Укажи имя хотя бы одного персонажа.');
                return;
            }
            let saved;
            try {
                saved = saveCustomScenario({ ...sc, builtin: false });
            } catch (error) {
                toast('error', error.message);
                return;
            }
            editingScenario = null;
            toast('success', `История «${saved.title}» сохранена.`);
            if (andRun) {
                if (setupAutoTheme && saved.theme) patchSettings({ uiTheme: saved.theme });
                const res = await startAuthoredScenario(ch, saved);
                if (closed || hostAvatar !== ch.avatar) return;
                setupPane.hidden = true;
                if (res.npc) openNpcDialog(ch, res.npc.id);
                else openMainDialog(ch.avatar);
            } else {
                renderStorySetup();
            }
        };
        saveBtn.addEventListener('click', () => commitScenario(false));
        saveAndRunBtn.addEventListener('click', () => commitScenario(true));
        edBtns.append(saveBtn, saveAndRunBtn);
        form.append(edBtns);
        wrap.append(form);
    }

    function downloadScenarioJson(json, filename) {
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast('info', 'Файл .json скачан — им можно поделиться.');
    }

    function buildDamagedScenarioCard(raw) {
        const card = el('div', 'svz-scenario-card svz-scenario-card--damaged');
        card.append(textEl('strong', '', 'Повреждённая история'));
        const title = typeof raw?.title === 'string' ? raw.title.trim().slice(0, 120) : '';
        if (title) card.append(textEl('p', 'svz-scenario-summary', title));

        const actions = el('div', 'svz-scenario-actions');
        const exportButton = textEl('button', 'svz-act-btn', 'Скачать исходный JSON');
        exportButton.type = 'button';
        exportButton.addEventListener('click', () => downloadScenarioJson(JSON.stringify(raw, null, 2), 'damaged-story.json'));
        const deleteButton = textEl('button', 'svz-act-btn svz-act-btn--danger', 'Удалить');
        deleteButton.type = 'button';
        deleteButton.addEventListener('click', () => {
            deleteDamagedScenario(raw);
            renderStorySetup();
        });
        actions.append(exportButton, deleteButton);
        card.append(actions);
        return card;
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
            editingScenario = null;
            if (window.innerWidth < DESKTOP_BP) setView('list');
        });
        const h2 = el('h2');
        h2.textContent = `Режим и сюжет · ${ch.name}`;
        topBar.append(backBtn, h2);
        wrap.append(topBar);

        const modeTabs = el('div', 'svz-setup-tabs');
        for (const [tid, tlabel] of [
            ['ai', '🤖 ИИ-сюжет'],
            ['authored', '📖 Готовые и свои истории'],
            ['normal', '💬 Обычный чат'],
        ]) {
            const tb = el('button', `svz-setup-tab ${setupTab === tid ? 'active' : ''}`, { type: 'button' });
            tb.textContent = tlabel;
            tb.addEventListener('click', () => {
                setupTab = tid;
                if (tid !== 'authored') editingScenario = null;
                renderStorySetup();
            });
            modeTabs.append(tb);
        }
        wrap.append(modeTabs);

        if (setupTab === 'normal') {
            const p = el('p', 'svz-setup-desc');
            p.textContent = `Обычная свободная переписка один на один с ${ch.name} без побочных НПС и глав.`;
            const goNorm = el('button', 'svz-stage-cta svz-setup-go', { type: 'button' });
            goNorm.textContent = '💬 Переключить в обычный чат';
            goNorm.addEventListener('click', async () => {
                await resetStory(ch.avatar, ch.name);
                setupPane.hidden = true;
                openMainDialog(ch.avatar);
            });
            wrap.append(p, goNorm);
            setupPane.append(wrap);
            return;
        }

        if (setupTab === 'authored') {
            if (editingScenario) {
                renderScenarioEditor(wrap, ch);
                setupPane.append(wrap);
                return;
            }
            const descA = el('p', 'svz-setup-desc');
            descA.textContent = 'Выбирайте готовые истории или создавайте свои: прописывайте персонажей, их стиль речи, завязки, повороты, улики и финалы, делитесь ими через JSON.';
            const toolRow = el('div', 'svz-scenario-toolbar');
            const newScBtn = el('button', 'svz-act-btn svz-act-btn--primary', { type: 'button' });
            newScBtn.textContent = '➕ Создать свою историю';
            newScBtn.addEventListener('click', () => {
                editingScenario = createEmptyScenario();
                renderStorySetup();
            });
            const impToggleBtn = el('button', 'svz-act-btn', { type: 'button' });
            impToggleBtn.textContent = importOpen ? 'Скрыть импорт' : '📥 Импорт JSON';
            impToggleBtn.addEventListener('click', () => {
                importOpen = !importOpen;
                renderStorySetup();
            });
            toolRow.append(newScBtn, impToggleBtn);
            wrap.append(descA, toolRow);

            if (importOpen) {
                const impBox = el('div', 'svz-side-card');
                const impArea = el('textarea', 'svz-setup-textarea', {
                    rows: '4',
                    placeholder: 'Вставьте JSON истории или выберите .json файл…',
                });
                const impActions = el('div', 'svz-side-row');
                const fileInp = el('input', '', { type: 'file', accept: 'application/json,.json' });
                fileInp.hidden = true;
                fileInp.addEventListener('change', async () => {
                    const file = fileInp.files?.[0];
                    if (!file) return;
                    fileInp.value = '';
                    try {
                        validateScenarioByteLength(file.size);
                        const sc = importCustomScenario(await file.text());
                        importOpen = false;
                        toast('success', `Импортирована история «${sc.title}»!`);
                        renderStorySetup();
                    } catch (e) {
                        toast('error', e?.message || 'Ошибка импорта.');
                    }
                });
                const pickFileBtn = el('button', 'svz-mode-chip', { type: 'button' });
                pickFileBtn.textContent = '📁 Загрузить файл .json';
                pickFileBtn.addEventListener('click', () => fileInp.click());
                const doImpBtn = el('button', 'svz-mode-chip active', { type: 'button' });
                doImpBtn.textContent = '✔ Импортировать текст';
                doImpBtn.addEventListener('click', () => {
                    try {
                        const sc = importCustomScenario(impArea.value);
                        importOpen = false;
                        toast('success', `Импортирована история «${sc.title}»!`);
                        renderStorySetup();
                    } catch (e) {
                        toast('error', e?.message || 'Ошибка JSON.');
                    }
                });
                impActions.append(pickFileBtn, doImpBtn, fileInp);
                impBox.append(impArea, impActions);
                wrap.append(impBox);
            }

            const scenarios = listScenarios();
            const cards = el('div', 'svz-scenario-list');
            for (const sc of scenarios) {
                if (sc.damaged) {
                    cards.append(buildDamagedScenarioCard(sc.raw));
                    continue;
                }
                const item = el('div', 'svz-scenario-card');
                const head = el('div', 'svz-side-row');
                const titleEl = el('strong');
                titleEl.textContent = sc.title;
                const metaTag = el('span', 'svz-dialog-pin');
                metaTag.textContent = `${genreMeta(sc.genre).name} · ${sc.characters.length} перс.`;
                head.append(titleEl, metaTag);
                const sub = el('div', 'svz-side-muted');
                sub.textContent = [sc.author, sc.builtin ? 'шаблон' : 'своя история'].filter(Boolean).join(' · ');
                const sum = el('p', 'svz-scenario-summary');
                sum.textContent = (sc.version !== STORY_GRAPH_VERSION && sc.summary) || sc.hook || 'Авторский интерактивный сюжет';

                const acts = el('div', 'svz-scenario-actions');
                const playBtn = el('button', 'svz-act-btn svz-act-btn--primary', { type: 'button' });
                playBtn.textContent = '▶ Играть';
                playBtn.addEventListener('click', async () => {
                    if (setupAutoTheme && sc.theme) patchSettings({ uiTheme: sc.theme });
                    const res = await startAuthoredScenario(ch, sc);
                    if (closed || hostAvatar !== ch.avatar) return;
                    setupPane.hidden = true;
                    if (res.npc) {
                        showStoryNotification({
                            sender: res.npc.name,
                            role: res.npc.role,
                            text: res.added?.at(-1)?.text || sc.hook,
                            onClick: () => openNpcDialog(ch, res.npc.id),
                        });
                        openNpcDialog(ch, res.npc.id);
                    } else {
                        openMainDialog(ch.avatar);
                    }
                });
                const editBtn = el('button', 'svz-mode-chip', { type: 'button' });
                editBtn.textContent = sc.builtin ? '📋 На базе этой' : '✏ Редактировать';
                editBtn.addEventListener('click', () => {
                    editingScenario = JSON.parse(JSON.stringify(sc));
                    if (sc.builtin) {
                        editingScenario.builtin = false;
                        editingScenario.id = `sc_${Date.now().toString(36)}`;
                        editingScenario.title = `${sc.title} (своя версия)`;
                    }
                    renderStorySetup();
                });
                const expBtn = el('button', 'svz-mode-chip', { type: 'button' });
                expBtn.textContent = '📤 JSON';
                expBtn.addEventListener('click', () => {
                    downloadScenarioJson(exportScenarioJson(sc), `${sc.id || 'story'}.json`);
                });
                acts.append(playBtn, editBtn, expBtn);
                if (!sc.builtin) {
                    const delBtn = el('button', 'svz-clue-del', { type: 'button', title: 'Удалить историю' });
                    delBtn.textContent = '🗑';
                    delBtn.addEventListener('click', () => {
                        deleteCustomScenario(sc.id);
                        toast('info', `История «${sc.title}» удалена.`);
                        renderStorySetup();
                    });
                    acts.append(delBtn);
                }
                item.append(head, sub, sum, acts);
                cards.append(item);
            }
            wrap.append(cards);
            setupPane.append(wrap);
            return;
        }

        const desc = el('p', 'svz-setup-desc');
        desc.textContent = 'ИИ-мастер сгенерирует историю с главами, задачами, разными стилями речи и реальными последствиями вокруг мира персонажа.';
        wrap.append(desc);

        const gLabel = el('div', 'svz-setup-label');
        gLabel.textContent = 'Жанр и атмосфера';
        const gGrid = el('div', 'svz-genre-grid');
        for (const g of STORY_GENRES.filter(item => item.id !== 'normal')) {
            const card = el('button', `svz-genre-card ${setupGenre === g.id ? 'active' : ''}`, { type: 'button' });
            card.append(textEl('strong', '', g.name), textEl('span', '', g.desc));
            card.addEventListener('click', () => {
                setupGenre = g.id;
                renderStorySetup();
            });
            gGrid.append(card);
        }
        wrap.append(gLabel, gGrid);

        const ctx = getCtx();
        const activeStChar = !ctx?.groupId && ctx?.characterId != null ? ctx?.characters?.[ctx.characterId] : null;
        const canUseStChat = Boolean(
            activeStChar?.avatar === ch.avatar
            && Array.isArray(ctx?.chat)
            && ctx.chat.some(m => m && !m.is_system && String(m.mes || '').trim()),
        );
        if (!canUseStChat) setupSource = 'fresh';
        if (canUseStChat) {
            const srcRow = el('div', 'svz-setup-sources');
            for (const [sid, slabel] of [
                ['fresh', '✨ Придумать новую историю'],
                ['from_st', '📜 Продолжить из чата таверны'],
            ]) {
                const sb = el('button', `svz-mode-chip ${setupSource === sid ? 'active' : ''}`, { type: 'button' });
                sb.textContent = slabel;
                sb.addEventListener('click', () => { setupSource = sid; renderStorySetup(); });
                srcRow.append(sb);
            }
            wrap.append(srcRow);
        }

        const ideas = STORY_IDEAS[setupGenre] || [];
        if (ideas.length) {
            const iLbl = el('div', 'svz-setup-label');
            iLbl.textContent = 'Готовые идеи завязки (в 1 клик)';
            const iWrap = el('div', 'svz-setup-ideas');
            for (const idea of ideas) {
                const chip = el('button', `svz-idea-chip ${setupHook.trim() === idea ? 'active' : ''}`, { type: 'button' });
                chip.textContent = idea;
                chip.addEventListener('click', () => {
                    setupHook = idea;
                    renderStorySetup();
                });
                iWrap.append(chip);
            }
            wrap.append(iLbl, iWrap);
        }

        const hookLbl = el('label', 'svz-setup-label', { for: 'svz-setup-hook' });
        hookLbl.textContent = 'Своя завязка или пожелание (необязательно)';
        const hookArea = el('textarea', 'svz-setup-textarea', {
            id: 'svz-setup-hook',
            rows: '2',
            placeholder: 'Опиши свою сцену, тайну или выбери идею выше…',
        });
        hookArea.value = setupHook;
        hookArea.addEventListener('input', () => { setupHook = hookArea.value; });
        wrap.append(hookLbl, hookArea);

        const endingLabel = el('label', 'svz-setup-label', { for: 'svz-setup-ending' });
        endingLabel.textContent = 'Желаемая концовка (необязательно)';
        const endingArea = el('textarea', 'svz-setup-textarea svz-setup-ending', {
            id: 'svz-setup-ending',
            rows: '2',
            maxlength: String(MAX_CUSTOM_ENDING_LENGTH),
            placeholder: 'Как ты хочешь завершить историю?',
        });
        endingArea.value = setupEndingDrafts.get(ch.avatar) ?? '';
        endingArea.addEventListener('input', () => { setupEndingDrafts.set(ch.avatar, endingArea.value); });
        wrap.append(endingLabel, endingArea);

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

        const lethalLbl = el('label', 'svz-drawer-toggle');
        const lethalChk = el('input', '', { type: 'checkbox' });
        lethalChk.checked = setupLethal;
        lethalChk.addEventListener('change', () => { setupLethal = lethalChk.checked; });
        const lethalSpan = el('span');
        lethalSpan.textContent = '💀 Реалистичные последствия (блокировки контактов и риск гибели)';
        lethalLbl.append(lethalChk, lethalSpan);
        wrap.append(lethalLbl);
        wrap.append(replyChoicesToggle(setupSuggestReplies, checked => { setupSuggestReplies = checked; }));

        const goBtn = el('button', 'svz-stage-cta svz-setup-go', { type: 'button' });
        const busy = isStoryBusy(ch.avatar);
        goBtn.textContent = '🚀 Запустить сюжет';
        if (busy) setActionLoading(goBtn, true, 'Мастер готовит завязку, контакты и задачи…');
        goBtn.addEventListener('click', async () => {
            if (isStoryBusy(ch.avatar)) return;
            const rec = genreMeta(setupGenre).theme;
            if (setupAutoTheme && rec) patchSettings({ uiTheme: rec });
            setActionLoading(goBtn, true, 'Мастер придумывает завязку, НПС и задачи…');
            let banner = goBtn.nextElementSibling;
            if (!banner?.classList?.contains('svz-busy-banner')) {
                banner = createBusyBanner('Создаём историю, задания и участников — подожди пару секунд…');
                goBtn.after(banner);
            }
            try {
                const res = await startCharacterStory(ch, {
                    genre: setupGenre,
                    sourceMode: setupSource,
                    customHook: setupHook,
                    customEnding: setupEndingDrafts.get(ch.avatar),
                    lethalMode: setupLethal,
                    suggestReplies: setupSuggestReplies,
                });
                setupEndingDrafts.delete(ch.avatar);
                if (closed || hostAvatar !== ch.avatar || setupPane.hidden) return;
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
                if (!closed && hostAvatar === ch.avatar && !setupPane.hidden) renderStorySetup();
            }
        });
        wrap.append(goBtn);
        if (busy) wrap.append(createBusyBanner('Создаём историю, задания и участников…'));
        setupPane.append(wrap);
    }

    function openStorySetup() {
        cancelStageRecording();
        setupPane.hidden = false;
        placeholder.hidden = true;
        opts.onHideScreen?.();
        updateStageCloseVisibility();
        renderStorySetup();
        setView('chat');
    }

    function openMainDialog(avatar, characterId) {
        setupPane.hidden = true;
        placeholder.hidden = true;
        activeThread = { kind: 'main', avatar };
        markDialogRead(avatar);
        setView('chat');
        applyThemeAttrs();
        renderSidebarBody();
        return Promise.resolve(opts.onOpenMain?.(avatar, characterId)).finally(() => updateStageCloseVisibility());
    }

    function openNpcDialog(ch, npcId) {
        setupPane.hidden = true;
        placeholder.hidden = true;
        activeThread = { kind: 'npc', avatar: ch.avatar, npcId };
        markNpcRead(ch.avatar, npcId);
        setView('chat');
        applyThemeAttrs();
        renderSidebarBody();
        void Promise.resolve(opts.onOpenNpc?.(ch, npcId)).finally(() => updateStageCloseVisibility());
    }

    function setView(view) {
        const nextView = view === 'chat' ? 'chat' : 'list';
        if (nextView === 'list' && root.dataset.svzView === 'chat' && window.innerWidth < DESKTOP_BP) {
            cancelStageRecording();
        }
        root.dataset.svzView = nextView;
        placeCounterNotice();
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
        const desktop = window.innerWidth >= DESKTOP_BP;
        if (!desktop && root.dataset.svzDesktop === 'true' && root.dataset.svzView === 'list') cancelStageRecording();
        if (root.dataset.svzDesktop !== String(desktop)) placeCounterNotice();
        root.dataset.svzDesktop = String(desktop);
    }

    charPickerBtn.addEventListener('click', () => toggleCharPopover());
    csClose.addEventListener('click', () => toggleCharPopover(false));
    cpSearch.addEventListener('input', renderCharPopoverList);
    root.addEventListener('pointerdown', e => {
        if (!charSheet.hidden && !charBar.contains(e.target) && !charSheet.contains(e.target)) toggleCharPopover(false);
    });

    animBtn.addEventListener('click', () => patchSettings({ uiAnimations: !getSettings().uiAnimations }));
    soundBtn.addEventListener('click', () => {
        const next = !getSettings().uiSounds;
        patchSettings({ uiSounds: next });
        if (next) playUiSound(getSettings().uiTheme, 'tap', true);
    });
    closeBtn.addEventListener('click', () => close());
    stageCloseBtn.addEventListener('click', () => close());
    phOpenMain.addEventListener('click', () => { if (hostAvatar) openMainDialog(hostAvatar); });
    phSetupBtn.addEventListener('click', () => openStorySetup());

    function openForwardModal({ view, sourceKind = 'main', sourceName = '', sourceNpcId = null, onConfirm } = {}) {
        root.querySelector('.svz-fwd-backdrop')?.remove();
        const ch = getHostChar();
        if (!ch || !view) return;
        const st = getStory(ch.avatar, ch.name);

        const targets = [];
        if (sourceKind !== 'main') {
            targets.push({
                kind: 'main',
                npcId: null,
                name: ch.name,
                role: 'Главный персонаж',
                avatarUrl: avatarSrc(ch.avatar),
            });
        }
        if (st.mode === 'story') {
            for (const npc of st.npcs) {
                if (sourceKind === 'npc' && npc.id === sourceNpcId) continue;
                targets.push({
                    kind: 'npc',
                    npcId: npc.id,
                    name: npc.name,
                    role: npc.role || 'Контакт сюжета',
                    color: npc.color,
                });
            }
        }

        const backdrop = el('div', 'svz-fwd-backdrop');
        const modal = el('div', 'svz-fwd-modal', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Переслать сообщение' });
        const head = el('div', 'svz-fwd-head');
        const title = el('strong');
        title.textContent = '↪ Переслать сообщение';
        const closeModalBtn = iconBtn('svz-fwd-close', 'Отмена', ICONS.close);
        head.append(title, closeModalBtn);

        const rawSnippet = String(view.text || view.forward?.text || view.caption || '').trim();
        const preview = el('div', 'svz-fwd-preview');
        const senderName = view.isUser ? 'Ты' : (sourceName || ch.name);
        const snippet = rawSnippet.slice(0, 180) + (rawSnippet.length > 180 ? '…' : '');
        preview.append(textEl('span', 'svz-fwd-from', `От: ${senderName}`), textEl('div', '', snippet));

        const commentInp = el('input', 'svz-fwd-comment', {
            type: 'text',
            placeholder: 'Комментарий (необязательно)…',
        });

        const targetsWrap = el('div', 'svz-fwd-targets');
        if (!targets.length) {
            const hint = el('div', 'svz-list-hint');
            hint.textContent = `В истории ${ch.name} пока нет других контактов. Запусти сюжет во вкладке «Сюжет», чтобы появились НПС для пересылки.`;
            const goBtn = el('button', 'svz-act-btn svz-act-btn--primary', { type: 'button' });
            goBtn.textContent = '🎬 Настроить сюжет';
            goBtn.addEventListener('click', () => {
                backdrop.remove();
                openStorySetup();
            });
            targetsWrap.append(hint, goBtn);
        } else {
            const lbl = el('div', 'svz-setup-label');
            lbl.textContent = `Кому переслать (внутри истории ${ch.name}):`;
            targetsWrap.append(lbl);
            for (const target of targets) {
                const btn = el('button', 'svz-fwd-target', { type: 'button' });
                if (target.avatarUrl) {
                    btn.append(el('img', 'svz-cp-opt-av', { src: target.avatarUrl, alt: '' }));
                } else {
                    const fallback = textEl('span', 'svz-fwd-av-dot', target.name.slice(0, 1).toUpperCase());
                    fallback.style.backgroundColor = 'var(--svz-accent)';
                    if (target.color) fallback.style.backgroundColor = target.color;
                    btn.append(fallback);
                }
                btn.append(contactOptionInfo(target.name, target.role), textEl('span', 'svz-fwd-send-ico', '↪'));
                btn.addEventListener('click', () => {
                    const comment = commentInp.value.trim();
                    backdrop.remove();
                    onConfirm?.({ targetKind: target.kind, targetNpcId: target.npcId, targetName: target.name, comment });
                });
                targetsWrap.append(btn);
            }
        }

        closeModalBtn.addEventListener('click', () => backdrop.remove());
        backdrop.addEventListener('click', e => { if (e.target === backdrop) backdrop.remove(); });
        modal.append(head, preview, commentInp, targetsWrap);
        backdrop.append(modal);
        root.append(backdrop);
        commentInp.focus();
    }

    const onKey = e => {
        if (e.key !== 'Escape') return;
        const fwdModal = root.querySelector('.svz-fwd-backdrop');
        if (fwdModal) { fwdModal.remove(); e.stopPropagation(); return; }
        if (!charSheet.hidden) { toggleCharPopover(false); return; }
        if (stage.querySelector('.svz-photo-viewer[open]')) return;
        e.stopPropagation();
        close();
    };
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('scroll', onResize);

    const unsubRecent = onRecentChanged(() => renderSidebarBody());
    const unsubStory = onStoryChanged((story, counterChanges) => {
        applyThemeAttrs();
        renderSidebarBody();
        if (deathOverlay.hidden && story.avatar === hostAvatar && counterChanges?.length) showCounterChanges(counterChanges);
    });
    const unsubBusy = onStoryBusyChanged(() => {
        if (closed) return;
        renderSidebarBody();
        if (!setupPane.hidden && !editingScenario && setupTab === 'ai') renderStorySetup();
    });
    const unsubRel = onRelationshipChanged(() => { renderCharPickerHeader(); if (sidebarTab === 'relation') renderSidebarBody(); });
    onSettingsChanged(next => { applyThemeAttrs(next); renderSidebarBody(); });

    function close() {
        if (closed) return;
        closed = true;
        clearTimeout(counterNoticeTimer);
        cancelStageRecording();
        unsubRecent();
        unsubStory();
        unsubBusy();
        unsubRel();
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
        openForwardModal,
        setView,
        toggleSidebar,
        isDesktop: () => window.innerWidth >= DESKTOP_BP,
        close,
        isOpen: () => !closed,
        bringToFront() { root.style.display = ''; },
    };

    activeHub = api;
    document.body.append(root);
    applyThemeAttrs(s0);
    setView(opts.initialView || 'list');
    onResize();
    renderSidebarBody();
    updateStageCloseVisibility();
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
