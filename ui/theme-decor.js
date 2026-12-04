// Рисованный графический статус-бар телефона/устройства и уникальные декоративные эффекты 13 тем «Связи».
import { themeMeta } from './themes.js';

function liveClockText() {
    try {
        return new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    } catch {
        return '20:33';
    }
}

function signalSvg(bars = 4) {
    const heights = [3, 5.5, 8, 10];
    const rects = heights.map((h, i) => {
        const active = i < bars;
        return `<rect x="${i * 3.8 + 0.5}" y="${11 - h}" width="2.6" height="${h}" rx="0.7" fill="currentColor" opacity="${active ? '1' : '0.25'}"/>`;
    }).join('');
    return `<svg class="svz-sb-ico svz-sb-sig" viewBox="0 0 16 12" fill="none" aria-hidden="true">${rects}</svg>`;
}

function wifiSvg() {
    return `<svg class="svz-sb-ico svz-sb-wifi" viewBox="0 0 16 12" fill="none" aria-hidden="true"><path d="M1.5 4C5.2 0.8 10.8 0.8 14.5 4M4 6.8C6.3 4.6 9.7 4.6 12 6.8M6.4 9.2c.9-.9 2.3-.9 3.2 0" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="8" cy="10.8" r="1.1" fill="currentColor"/></svg>`;
}

function batterySvg(pct = 85, low = false) {
    const fillW = Math.max(2, Math.min(15, Math.round((pct / 100) * 15)));
    const cls = low ? 'svz-bat-low' : pct > 60 ? 'svz-bat-ok' : 'svz-bat-mid';
    return `<svg class="svz-sb-ico svz-sb-bat ${cls}" viewBox="0 0 24 12" fill="none" aria-hidden="true"><rect x="0.8" y="1.2" width="19.4" height="9.6" rx="2.3" stroke="currentColor" stroke-width="1.4" stroke-opacity="0.88"/><path d="M21.4 4.2v3.6a1.4 1.4 0 0 0 0-3.6z" fill="currentColor" fill-opacity="0.7"/><rect class="svz-bat-fill" x="2.8" y="3.1" width="${fillW}" height="5.8" rx="1.1"/></svg>`;
}

export function deviceStatusBarMarkup(themeId) {
    const meta = themeMeta(themeId);
    const sb = meta.statusBar;
    if (!sb || sb.type === 'none') return '';

    const time = sb.fixedTime || liveClockText();

    if (sb.type === 'device') {
        if (sb.kind === 'metro') {
            return `
            <div class="svz-device-bar svz-device-bar--metro" aria-hidden="true">
                <div class="svz-dev-left">
                    <span class="svz-dev-led svz-dev-led--blue"></span>
                    <span>РАЦИЯ «СПАРТА» · 104.7 МГц</span>
                </div>
                <div class="svz-dev-right">
                    <span class="svz-dev-nixie">${time}</span>
                    <span>ФИЛЬТР 14:20</span>
                    <span>0.16 мкЗв</span>
                </div>
            </div>`;
        }
        if (sb.kind === 'bunker') {
            return `
            <div class="svz-device-bar svz-device-bar--bunker" aria-hidden="true">
                <div class="svz-dev-left">
                    <span class="svz-dev-led svz-dev-led--green"></span>
                    <span>УБЕЖИЩЕ-07 · СЕКТОР B-4</span>
                </div>
                <div class="svz-dev-right">
                    <span>O₂ 91%</span>
                    <span>РАД 0.14 мЗв</span>
                    <span>${time}</span>
                </div>
            </div>`;
        }
        if (sb.kind === 'cyberpunk') {
            return `
            <div class="svz-device-bar svz-device-bar--cyber" aria-hidden="true">
                <div class="svz-dev-left">
                    <span class="svz-dev-led svz-dev-led--cyan"></span>
                    <span>KIROSHI OPTICS // NC-NET</span>
                </div>
                <div class="svz-dev-right">
                    <span>LINK OK</span>
                    <span>${time}</span>
                </div>
            </div>`;
        }
        if (sb.kind === 'silenthill') {
            return `
            <div class="svz-device-bar svz-device-bar--sh" aria-hidden="true">
                <div class="svz-dev-left">
                    ${signalSvg(1)}
                    <span>РАЦИЯ · ПОМЕХИ 74.0</span>
                </div>
                <div class="svz-dev-right">
                    <span>${time}</span>
                    ${batterySvg(27, true)}
                </div>
            </div>`;
        }
        return '';
    }

    // Стандартный верхний статус-бар смартфона с рисованными антеннами, Wi-Fi и батареей
    return `
    <div class="svz-device-bar svz-device-bar--phone" aria-hidden="true">
        <div class="svz-dev-left">
            <span class="svz-dev-time">${time}</span>
            ${meta.id === 'f2f' ? '<span class="svz-dev-rec"><i class="svz-f2f-dot"></i>REC</span>' : ''}
        </div>
        <div class="svz-dev-right">
            ${signalSvg(sb.signalBars ?? 4)}
            ${sb.netLabel ? `<span class="svz-dev-net">${sb.netLabel}</span>` : ''}
            ${sb.wifi ? wifiSvg() : ''}
            <span class="svz-dev-bat-wrap">
                <span class="svz-dev-bat-pct ${sb.lowBattery ? 'is-low' : ''}">${sb.battery ?? 85}%</span>
                ${batterySvg(sb.battery ?? 85, sb.lowBattery)}
            </span>
        </div>
    </div>`;
}

function metroDecor() {
    const clock = liveClockText();
    return `
    <div class="svz-metro-mask" aria-hidden="true"></div>
    <div class="svz-metro-lamp" aria-hidden="true"></div>
    <svg class="svz-metro-map" viewBox="0 0 420 420" fill="none" aria-hidden="true">
        <circle cx="210" cy="210" r="118" stroke="currentColor" stroke-width="2.2" stroke-dasharray="6 4"/>
        <path d="M40 210H380M210 34V386M82 90L338 330M338 82L82 338" stroke="currentColor" stroke-width="1.35"/>
        <circle cx="210" cy="92" r="5" fill="currentColor"/><text x="220" y="96" fill="currentColor" font-size="10">ВДНХ</text>
        <circle cx="210" cy="210" r="6" fill="currentColor"/><text x="220" y="205" fill="currentColor" font-size="10">ПОЛИС</text>
        <circle cx="328" cy="210" r="4.5" fill="currentColor"/><text x="336" y="214" fill="currentColor" font-size="9">КОЛЬЦЕВАЯ</text>
        <circle cx="126" cy="292" r="4.5" fill="currentColor"/><text x="64" y="296" fill="currentColor" font-size="9">СПАРТА</text>
    </svg>
    <div class="svz-metro-watch" aria-hidden="true">
        <div class="svz-metro-watch-top">
            <span class="svz-metro-led" title="Тень"></span>
            <span class="svz-metro-nixie">${clock}</span>
        </div>
        <div class="svz-metro-watch-meta">
            <span>ФИЛЬТР 14:20</span>
            <span>0.16 мкЗв</span>
        </div>
    </div>
    <span class="svz-metro-dust d1"></span><span class="svz-metro-dust d2"></span><span class="svz-metro-dust d3"></span>
    <span class="svz-metro-dust d4"></span><span class="svz-metro-dust d5"></span><span class="svz-metro-dust d6"></span>`;
}

function tlouDecor() {
    return `
    <div class="svz-tlou-rays" aria-hidden="true"></div>
    <svg class="svz-fx-crack" viewBox="0 0 200 200" fill="none" aria-hidden="true">
        <path d="M196 4L154 34L170 62L134 90M154 34L122 26L94 48M170 62L192 84" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/>
    </svg>
    <svg class="svz-tlou-firefly" viewBox="0 0 120 120" fill="none" aria-hidden="true">
        <ellipse cx="48" cy="54" rx="22" ry="12" transform="rotate(-28 48 54)" stroke="currentColor" stroke-width="2.2"/>
        <ellipse cx="72" cy="54" rx="22" ry="12" transform="rotate(28 72 54)" stroke="currentColor" stroke-width="2.2"/>
        <path d="M60 32v54M50 40c6 4 14 4 20 0M52 72c5 3 11 3 16 0" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
    </svg>
    <span class="svz-tlou-spore s1"></span><span class="svz-tlou-spore s2"></span><span class="svz-tlou-spore s3"></span>
    <span class="svz-tlou-spore s4"></span><span class="svz-tlou-spore s5"></span><span class="svz-tlou-spore s6"></span>
    <span class="svz-tlou-spore s7"></span>`;
}

function medievalDecor() {
    const cornerSvg = `<svg viewBox="0 0 84 84" fill="none"><path d="M4 74V16C4 9 9 4 16 4H74" stroke="currentColor" stroke-width="2"/><path d="M11 62V20C11 15 15 11 20 11H62" stroke="currentColor" stroke-width="1" stroke-opacity="0.65"/><path d="M4 28C16 28 28 16 28 4M14 44C28 44 44 28 44 14" stroke="currentColor" stroke-width="1.2" stroke-opacity="0.75"/><circle cx="14" cy="14" r="3.2" fill="currentColor"/><path d="M22 22L28 16L22 18L18 22Z" fill="currentColor"/></svg>`;
    return `
    <div class="svz-med-candle" aria-hidden="true"></div>
    <div class="svz-med-corner svz-med-corner--tl" aria-hidden="true">${cornerSvg}</div>
    <div class="svz-med-corner svz-med-corner--tr" aria-hidden="true">${cornerSvg}</div>
    <div class="svz-med-corner svz-med-corner--bl" aria-hidden="true">${cornerSvg}</div>
    <div class="svz-med-corner svz-med-corner--br" aria-hidden="true">${cornerSvg}</div>
    <svg class="svz-med-crest" viewBox="0 0 180 180" fill="none" aria-hidden="true">
        <circle cx="90" cy="90" r="66" stroke="currentColor" stroke-width="1.4" stroke-dasharray="4 4"/>
        <circle cx="90" cy="90" r="54" stroke="currentColor" stroke-width="1"/>
        <path d="M90 12L97 83L168 90L97 97L90 168L83 97L12 90L83 83Z" stroke="currentColor" stroke-width="1.2"/>
        <path d="M74 102c8-20 26-34 42-34-10 12-12 24-2 32-14 4-28 2-40 2z" fill="currentColor" fill-opacity="0.22"/>
    </svg>
    <span class="svz-med-ember e1"></span><span class="svz-med-ember e2"></span><span class="svz-med-ember e3"></span>
    <span class="svz-med-ember e4"></span><span class="svz-med-ember e5"></span>`;
}

function mysticDecor() {
    return `
    <svg class="svz-mystic-ring-outer" viewBox="0 0 240 240" fill="none" aria-hidden="true">
        <circle cx="120" cy="120" r="108" stroke="currentColor" stroke-width="1.1" stroke-dasharray="4 7"/>
        <circle cx="120" cy="120" r="96" stroke="currentColor" stroke-width="0.7" stroke-opacity="0.7"/>
        <path d="M120 8v14M120 218v14M8 120h14M218 120h14" stroke="currentColor" stroke-width="1.3"/>
    </svg>
    <svg class="svz-mystic-ring-inner" viewBox="0 0 200 200" fill="none" aria-hidden="true">
        <circle cx="100" cy="100" r="68" stroke="currentColor" stroke-width="0.9"/>
        <polygon points="100,26 164,136 36,136" stroke="currentColor" stroke-width="0.85"/>
        <polygon points="100,174 36,64 164,64" stroke="currentColor" stroke-width="0.85"/>
    </svg>
    <span class="svz-mystic-glyph g1">✦</span><span class="svz-mystic-glyph g2">✧</span>
    <span class="svz-mystic-glyph g3">☽</span><span class="svz-mystic-glyph g4">⋆</span>
    <span class="svz-mystic-glyph g5">✦</span><span class="svz-mystic-glyph g6">✧</span>`;
}

function f2fDecor() {
    return `
    <div class="svz-f2f-vignette" aria-hidden="true"></div>
    <div class="svz-f2f-scan" aria-hidden="true"></div>`;
}

function duskwoodDecor() {
    return `
    <div class="svz-dw-glow" aria-hidden="true"></div>
    <span class="svz-dw-smile" aria-hidden="true">:)</span>
    <span class="svz-dw-mote m1"></span><span class="svz-dw-mote m2"></span>
    <span class="svz-dw-mote m3"></span><span class="svz-dw-mote m4"></span>
    <span class="svz-dw-mote m5"></span>`;
}

function silentHillDecor() {
    return `
    <div class="svz-sh-fog" aria-hidden="true"></div>
    <span class="svz-sh-ash a1"></span><span class="svz-sh-ash a2"></span>
    <span class="svz-sh-ash a3"></span><span class="svz-sh-ash a4"></span>
    <span class="svz-sh-ash a5"></span><span class="svz-sh-ash a6"></span>
    <span class="svz-sh-ash a7"></span><span class="svz-sh-ash a8"></span>`;
}

function novellaDecor() {
    return `
    <div class="svz-nov-bokeh" aria-hidden="true"></div>
    <span class="svz-nov-petal p1">✿</span><span class="svz-nov-petal p2">✧</span>
    <span class="svz-nov-petal p3">❀</span><span class="svz-nov-petal p4">✦</span>
    <span class="svz-nov-petal p5">✿</span><span class="svz-nov-petal p6">✧</span>`;
}

function cyberpunkDecor() {
    return `<span class="svz-fx-a"></span><span class="svz-fx-b"></span><span class="svz-cyber-tag" aria-hidden="true">NC-NET // KIROSHI OS 4.2</span>`;
}

function bunkerDecor() {
    return `<span class="svz-fx-a"></span><span class="svz-fx-b"></span>`;
}

export function themeDecorMarkup(themeId) {
    switch (themeId) {
        case 'metro': return metroDecor();
        case 'tlou': return tlouDecor();
        case 'medieval': return medievalDecor();
        case 'mystic': return mysticDecor();
        case 'f2f': return f2fDecor();
        case 'duskwood': return duskwoodDecor();
        case 'silenthill': return silentHillDecor();
        case 'novella': return novellaDecor();
        case 'cyberpunk': return cyberpunkDecor();
        case 'bunker': return bunkerDecor();
        default: return '';
    }
}

export function sidebarDecorMarkup(themeId) {
    if (themeId === 'medieval') {
        return `<svg class="svz-sb-filigree" viewBox="0 0 80 80" fill="none" aria-hidden="true"><path d="M74 6H14C9 6 6 9 6 14V74" stroke="currentColor" stroke-width="1.5" stroke-opacity="0.45"/><circle cx="14" cy="14" r="2.5" fill="currentColor" fill-opacity="0.65"/></svg>`;
    }
    if (themeId === 'metro') return `<div class="svz-sb-rivets" aria-hidden="true"><span></span><span></span></div>`;
    if (themeId === 'mystic') return `<span class="svz-sb-mystic" aria-hidden="true">☽ ✦</span>`;
    if (themeId === 'f2f') return `<span class="svz-sb-f2f" aria-hidden="true">CAM-02 // NIGHT</span>`;
    if (themeId === 'duskwood') return `<span class="svz-sb-f2f" aria-hidden="true">TRACE // :)</span>`;
    if (themeId === 'silenthill') return `<span class="svz-sb-f2f" aria-hidden="true">TOLUCA // FOG</span>`;
    return '';
}
