// 9 уникальных тематических экранов загрузки при открытии приложения «Связь».
import { effectiveColorMode, themeMeta } from './themes.js';

const DEFAULT_SPLASH_MS = 760;

function extraMarkup(themeId) {
    switch (themeId) {
    case 'cyberpunk':
        return `<div class="svz-splash-hud"><span>KIROSHI // OPTICS v4.2</span><span>AUTH: EDGERUNNER</span></div>`;
    case 'f2f':
        return `<div class="svz-splash-hud"><span>02:47 AM</span><span>NO SERVICE</span><span>● REC</span></div>`;
    case 'duskwood':
        return `<div class="svz-splash-hud"><span>UNKNOWN NUMBER</span><span>E2E TRACE · :)</span></div>`;
    case 'silenthill':
        return `<div class="svz-splash-hud"><span>RADIO STATIC</span><span>TOLUCA LAKE · FOG</span></div>`;
    case 'novella':
        return `<div class="svz-splash-hud"><span>✦ PRIVATE ROUTE ✦</span><span>CHOOSE WISELY</span></div>`;
    case 'bunker':
        return `<div class="svz-splash-hud"><span>SECTOR B-04</span><span>O₂: 91%</span><span>RAD: 0.14 mSv</span></div>`;
    case 'tlou':
        return `<div class="svz-splash-spores" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
                <div class="svz-splash-hud"><span>BATTERY 14%</span><span>QUARANTINE ZONE</span></div>`;
    case 'metro':
        return `<div class="svz-splash-dial" aria-hidden="true"><span>98</span><span>101</span><span class="active">104.7</span><span>108</span></div>`;
    case 'medieval':
        return `<div class="svz-splash-wax" aria-hidden="true"><span>✦</span></div>`;
    case 'mystic':
        return `<div class="svz-splash-hud"><span>✦ АСТРОЛЯБИЯ ЭФИРА ✦</span></div>`;
    default:
        return '';
    }
}

export function showSplash(container, { themeId = 'telegram', colorMode = 'dark', animations = true, enabled = true } = {}) {
    if (!container || !animations || !enabled) return Promise.resolve();

    const meta = themeMeta(themeId);
    const mode = effectiveColorMode(meta.id, colorMode);

    const splash = document.createElement('div');
    splash.className = 'svz-splash';
    splash.setAttribute('data-svz-own', '');
    splash.dataset.svzTheme = meta.id;
    splash.dataset.svzMode = mode;

    const ring = document.createElement('div');
    ring.className = 'svz-splash-emblem';
    ring.innerHTML = `${meta.emblem}<span class="svz-splash-halo" aria-hidden="true"></span>`;

    const title = document.createElement('div');
    title.className = 'svz-splash-title';
    title.textContent = meta.id === 'tavern' ? 'Связь' : meta.name;

    const sub = document.createElement('div');
    sub.className = 'svz-splash-sub';
    sub.textContent = meta.bootNote;

    const bar = document.createElement('div');
    bar.className = 'svz-splash-bar';
    const fill = document.createElement('span');
    bar.append(fill);

    splash.append(ring, title, sub);
    const extra = extraMarkup(meta.id);
    if (extra) {
        const box = document.createElement('div');
        box.className = 'svz-splash-extra';
        box.innerHTML = extra;
        splash.append(box);
    }
    splash.append(bar);
    container.append(splash);

    return new Promise(resolve => {
        let done = false;
        const finish = (immediate = false) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            if (immediate) {
                splash.remove();
                resolve();
                return;
            }
            splash.classList.add('svz-splash--out');
            setTimeout(() => {
                splash.remove();
                resolve();
            }, 220);
        };
        splash.addEventListener('click', () => finish(true), { once: true });
        const timer = setTimeout(() => finish(false), DEFAULT_SPLASH_MS);
    });
}
