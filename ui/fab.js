// Плавающая перетаскиваемая кнопка «Связь» поверх интерфейса SillyTavern.
import { getSettings, onSettingsChanged } from '../st/ctx.js';
import { effectiveColorMode, themeMeta } from './themes.js';
import { getTotalUnread, onRecentChanged } from './recents.js';
import { getStory, onStoryChanged } from '../st/story-engine.js';
import { totalStoryUnread } from '../core/story.js';
import { getCtx } from '../st/ctx.js';

const POS_KEY = 'svz_fab_pos_v1';
const FAB_ID = 'svz_fab';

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
    if (document.getElementById(FAB_ID)) return;

    const btn = document.createElement('button');
    btn.id = FAB_ID;
    btn.type = 'button';
    btn.className = 'svz-fab';
    btn.setAttribute('data-svz-own', '');
    btn.setAttribute('aria-label', 'Открыть мессенджер Связь (/svyaz)');
    btn.title = 'Открыть «Связь» (/svyaz)';

    const iconWrap = document.createElement('span');
    iconWrap.className = 'svz-fab-icon';
    iconWrap.setAttribute('aria-hidden', 'true');

    const badge = document.createElement('span');
    badge.className = 'svz-fab-badge';
    badge.hidden = true;

    btn.append(iconWrap, badge);

    function placeFab() {
        const size = window.innerWidth <= 859 ? 48 : 54;
        const maxX = Math.max(8, window.innerWidth - size - 8);
        const maxY = Math.max(56, window.innerHeight - size - 72);
        const saved = loadPos();
        const rawX = saved ? saved.x : Math.max(8, window.innerWidth - size - 14);
        const rawY = saved ? saved.y : Math.max(56, window.innerHeight - size - 144);
        const x = Math.max(8, Math.min(maxX, Math.round(rawX)));
        const y = Math.max(56, Math.min(maxY, Math.round(rawY)));
        btn.style.left = `${x}px`;
        btn.style.top = `${y}px`;
        btn.style.right = 'auto';
        btn.style.bottom = 'auto';
        const rect = btn.getBoundingClientRect();
        btn.dataset.svzGeom = `${Math.round(rect.left)},${Math.round(rect.top)},${Math.round(rect.width)}x${Math.round(rect.height)}@${window.innerWidth}x${window.innerHeight}`;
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

    document.body.append(btn);
    onSettingsChanged(refresh);
    onRecentChanged(() => refresh());
    onStoryChanged(() => refresh());
    refresh();
    placeFab();
    requestAnimationFrame(placeFab);
    window.addEventListener('resize', placeFab);

    return { refresh, el: btn };
}
