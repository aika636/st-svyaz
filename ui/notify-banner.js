// Тематический всплывающий баннер уведомлений (для НПС и сообщений персонажей, поверх таверны и внутри хаба).
import { getSettings } from '../st/ctx.js';
import { effectiveColorMode, themeMeta } from './themes.js';
import { playUiSound } from './sounds.js';

const BANNER_MS = 7500;
let activeBanner = null;
let hideTimer = 0;

export function showStoryNotification({ sender = 'Контакт', role = '', text = '', onClick } = {}) {
    const settings = getSettings();
    const meta = themeMeta(settings.uiTheme);
    const mode = effectiveColorMode(meta.id, settings.uiColorMode);

    activeBanner?.remove();
    clearTimeout(hideTimer);

    const banner = document.createElement('div');
    banner.className = 'svz-notify-banner';
    banner.setAttribute('data-svz-own', '');
    banner.setAttribute('role', 'status');
    banner.dataset.svzTheme = meta.id;
    banner.dataset.svzMode = mode;
    banner.dataset.svzAnim = settings.uiAnimations ? 'on' : 'off';

    const top = document.createElement('div');
    top.className = 'svz-notify-top';
    const tag = document.createElement('span');
    tag.textContent = meta.notifyTitle;
    const now = document.createElement('span');
    now.textContent = 'сейчас';
    top.append(tag, now);

    const who = document.createElement('div');
    who.className = 'svz-notify-who';
    who.textContent = role ? `${sender} · ${role}` : sender;

    const body = document.createElement('div');
    body.className = 'svz-notify-text';
    body.textContent = String(text || '').trim();

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'svz-notify-close';
    close.setAttribute('aria-label', 'Скрыть уведомление');
    close.textContent = '×';
    close.addEventListener('click', e => {
        e.stopPropagation();
        dismiss();
    });

    banner.append(close, top, who, body);
    banner.addEventListener('click', () => {
        dismiss();
        onClick?.();
    });

    function dismiss() {
        clearTimeout(hideTimer);
        if (!banner.isConnected) return;
        if (!settings.uiAnimations) {
            banner.remove();
            if (activeBanner === banner) activeBanner = null;
            return;
        }
        banner.classList.add('svz-notify-banner--out');
        setTimeout(() => {
            banner.remove();
            if (activeBanner === banner) activeBanner = null;
        }, 200);
    }

    document.body.append(banner);
    activeBanner = banner;
    playUiSound(meta.id, 'notify', settings.uiSounds);
    hideTimer = setTimeout(dismiss, BANNER_MS);
    return banner;
}
