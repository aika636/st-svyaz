// Диегетический SVG/HTML-декор и уникальные частицы для каждой темы «Связи».

function liveClockText() {
    try {
        return new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    } catch {
        return '20:33';
    }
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
    <span class="svz-metro-dust d1"></span>
    <span class="svz-metro-dust d2"></span>
    <span class="svz-metro-dust d3"></span>
    <span class="svz-metro-dust d4"></span>
    <span class="svz-metro-dust d5"></span>
    <span class="svz-metro-dust d6"></span>`;
}

function tlouDecor() {
    // Без рисованных мультяшных листьев поверх фото-обоев — только лучи света, трещина, Цикады и мягкие споры в луче.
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
    <span class="svz-tlou-spore s1"></span>
    <span class="svz-tlou-spore s2"></span>
    <span class="svz-tlou-spore s3"></span>
    <span class="svz-tlou-spore s4"></span>
    <span class="svz-tlou-spore s5"></span>
    <span class="svz-tlou-spore s6"></span>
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
    <span class="svz-med-ember e1"></span>
    <span class="svz-med-ember e2"></span>
    <span class="svz-med-ember e3"></span>
    <span class="svz-med-ember e4"></span>
    <span class="svz-med-ember e5"></span>`;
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
    <span class="svz-mystic-glyph g1">✦</span>
    <span class="svz-mystic-glyph g2">✧</span>
    <span class="svz-mystic-glyph g3">☽</span>
    <span class="svz-mystic-glyph g4">⋆</span>
    <span class="svz-mystic-glyph g5">✦</span>
    <span class="svz-mystic-glyph g6">✧</span>`;
}

function f2fDecor() {
    return `
    <div class="svz-f2f-vignette" aria-hidden="true"></div>
    <div class="svz-f2f-scan" aria-hidden="true"></div>
    <div class="svz-f2f-rec" aria-hidden="true"><span class="svz-f2f-dot"></span>REC · 02:47</div>`;
}

function cyberpunkDecor() {
    return `
    <span class="svz-fx-a"></span><span class="svz-fx-b"></span>
    <span class="svz-cyber-tag" aria-hidden="true">NC-NET // KIROSHI OS 4.2</span>`;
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
        case 'cyberpunk': return cyberpunkDecor();
        case 'bunker': return bunkerDecor();
        default: return '';
    }
}

export function sidebarDecorMarkup(themeId) {
    if (themeId === 'medieval') {
        return `<svg class="svz-sb-filigree" viewBox="0 0 80 80" fill="none" aria-hidden="true"><path d="M74 6H14C9 6 6 9 6 14V74" stroke="currentColor" stroke-width="1.5" stroke-opacity="0.45"/><circle cx="14" cy="14" r="2.5" fill="currentColor" fill-opacity="0.65"/></svg>`;
    }
    if (themeId === 'metro') {
        return `<div class="svz-sb-rivets" aria-hidden="true"><span></span><span></span></div>`;
    }
    if (themeId === 'mystic') {
        return `<span class="svz-sb-mystic" aria-hidden="true">☽ ✦</span>`;
    }
    if (themeId === 'f2f') {
        return `<span class="svz-sb-f2f" aria-hidden="true">CAM-02 // NIGHT</span>`;
    }
    return '';
}
