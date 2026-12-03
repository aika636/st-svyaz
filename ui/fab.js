// Плавающая перетаскиваемая кнопка «Связь» поверх интерфейса SillyTavern (в изолированном Shadow DOM).
import { getSettings, onSettingsChanged } from '../st/ctx.js';
import { effectiveColorMode, themeMeta } from './themes.js';
import { getTotalUnread, onRecentChanged } from './recents.js';
import { getStory, onStoryChanged } from '../st/story-engine.js';
import { totalStoryUnread } from '../core/story.js';
import { getCtx } from '../st/ctx.js';

const POS_KEY = 'svz_fab_pos_v1';
const HOST_ID = 'svz_fab_host';
const FAB_ID = 'svz_fab';
const STYLE_URL = new URL('../style.css', import.meta.url).href;

function loadPos() {
    try {
        const raw = localStorage.getItem(POS_KEY);
        if (!raw) return null;
        const p = JSON.parse(raw);
        if (typeof p?.x === 'number' && typeof p?.y === 'number') return p;
    } catch { /* игнорируем */ }
    return null;
}

function savePos(pos) {
    try { localStorage.setItem(POS_KEY, JSON.stringify(pos)); } catch { /* игнорируем */ }
}

function currentCharUnread() {
    try {
        const c = getCtx();
        const ch = !c.groupId && c.characterId != null ? c.characters?.[c.characterId] : null;
        if (!ch?.avatar) return 0;
        return totalStoryUnread(getStory(ch.avatar, ch.name));
    } catch {
        return 0;
    }
}

export function mountFab({ onOpen } = {}) {
    if (document.getElementById(HOST_ID)) return;

    const host = document.createElement('div');
    host.id = HOST_ID;
    host.setAttribute('data-svz-own', '');
    host.style.cssText = 'all:initial;display:block !important;position:fixed !important;top:0 !important;left:0 !important;width:0 !important;height:0 !important;z-index:29990 !important;';
    const shadow = host.attachShadow({ mode: 'open' });

    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = STYLE_URL;
    shadow.append(link);

    const btn = document.createElement('button');
    btn.id = FAB_ID;
    btn.type = 'button';
    btn.className = 'svz-fab';
    btn.setAttribute('aria-label', 'Открыть мессенджер Связь (/svyaz)');
    btn.title = 'Открыть «Связь» (/svyaz)';

    const iconWrap = document.createElement('span');
    iconWrap.className = 'svz-fab-icon';
    iconWrap.setAttribute('aria-hidden', 'true');

    const badge = document.createElement('span');
    badge.className = 'svz-fab-badge';
    badge.hidden = true;

    btn.append(iconWrap, badge);

    const saved = loadPos();
    if (saved) {
        const maxX = Math.max(8, window.innerWidth - 62);
        const maxY = Math.max(8, window.innerHeight - 62);
        btn.style.left = `${Math.max(8, Math.min(maxX, saved.x))}px`;
        btn.style.top = `${Math.max(8, Math.min(maxY, saved.y))}px`;
        btn.style.right = 'auto';
        btn.style.bottom = 'auto';
    }

    function refresh(settings = getSettings()) {
        const meta = themeMeta(settings.uiTheme);
        const mode = effectiveColorMode(meta.id, settings.uiColorMode);
        btn.dataset.svzTheme = meta.id;
        btn.dataset.svzMode = mode;
        btn.dataset.svzAnim = settings.uiAnimations ? 'on' : 'off';
        btn.hidden = !settings.enabled || !settings.uiFab;
        iconWrap.innerHTML = meta.emblem;

        const unread = getTotalUnread() + currentCharUnread();
        badge.hidden = unread <= 0;
        badge.textContent = unread > 99 ? '99+' : String(unread);
        btn.classList.toggle('svz-fab--unread', unread > 0);
    }

    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let origX = 0;
    let origY = 0;

    btn.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        dragging = true;
        moved = false;
        const rect = btn.getBoundingClientRect();
        startX = e.clientX;
        startY = e.clientY;
        origX = rect.left;
        origY = rect.top;
        btn.setPointerCapture?.(e.pointerId);
    });

    btn.addEventListener('pointermove', e => {
        if (!dragging) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
        if (!moved) return;
        const maxX = Math.max(8, window.innerWidth - 62);
        const maxY = Math.max(8, window.innerHeight - 62);
        const nx = Math.max(8, Math.min(maxX, Math.round(origX + dx)));
        const ny = Math.max(8, Math.min(maxY, Math.round(origY + dy)));
        btn.style.left = `${nx}px`;
        btn.style.top = `${ny}px`;
        btn.style.right = 'auto';
        btn.style.bottom = 'auto';
    });

    btn.addEventListener('pointerup', () => {
        if (!dragging) return;
        dragging = false;
        if (moved) {
            const rect = btn.getBoundingClientRect();
            savePos({ x: Math.round(rect.left), y: Math.round(rect.top) });
        } else {
            onOpen?.();
        }
    });

    function clampSavedPos() {
        if (!btn.style.left || !btn.style.top) return;
        const rect = btn.getBoundingClientRect();
        const maxX = Math.max(8, window.innerWidth - 56);
        const maxY = Math.max(8, window.innerHeight - 56);
        btn.style.left = `${Math.max(8, Math.min(maxX, rect.left))}px`;
        btn.style.top = `${Math.max(8, Math.min(maxY, rect.top))}px`;
    }

    shadow.append(btn);
    document.body.append(host);
    window.addEventListener('resize', clampSavedPos);
    onSettingsChanged(refresh);
    onRecentChanged(() => refresh());
    onStoryChanged(() => refresh());
    refresh();

    return { refresh, el: btn, host };
}
