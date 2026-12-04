// Чистая логика системы отношений (близость, доверие, этапы связи, анализ реплик и подсказка модели).

const STAGES = [
    { min: 90, id: 'soulbound', label: 'Особая связь', emoji: '💞', color: '#f43f5e' },
    { min: 75, id: 'close', label: 'Близкие', emoji: '❤️', color: '#fb7185' },
    { min: 55, id: 'friends', label: 'Приятели', emoji: '✨', color: '#38bdf8' },
    { min: 35, id: 'acquaintances', label: 'Знакомые', emoji: '💬', color: '#a3e635' },
    { min: 20, id: 'strangers', label: 'Незнакомцы', emoji: '🌙', color: '#94a3b8' },
    { min: 0, id: 'distant', label: 'Холод / Отчуждение', emoji: '❄️', color: '#64748b' },
];

export const RELATIONSHIP_PRESETS = Object.freeze([
    { id: 'strangers', label: 'Незнакомцы', affection: 22, trust: 25 },
    { id: 'friends', label: 'Друзья', affection: 60, trust: 62 },
    { id: 'close', label: 'Близкие', affection: 80, trust: 82 },
    { id: 'romance', label: 'Влюблённость', affection: 94, trust: 90 },
]);

const WARM_RX = /(?<![\p{L}\p{M}\p{N}_])(?:спасибо|благодар|люблю|скучаю|обнима|целую|дорог(?:ая|ой)|мил(?:ая|ый)|родн(?:ая|ой)|нежн|рядом|береги себя|переживаю|прости|извини|верю тебе|доверяю|хорош(?:ий|ая)|красив|круто|уютн|thank|love|miss you|hug|kiss|sorry|trust)(?![\p{L}\p{M}\p{N}_])/iu;
const HOSTILE_RX = /(?<![\p{L}\p{M}\p{N}_])(?:отстань|заткнись|ненавижу|уходи|пошёл|пошла|дурак|идиот|туп(?:ой|ая)|надоел|лжёшь|врёшь|обман|предал|исчезни|hate|shut up|liar|stupid|leave me)(?![\p{L}\p{M}\p{N}_])/iu;
const WARM_EMOJI_RX = /[❤️❤♥💕💖💗🥰😘🤗🫂✨🌸]/u;

function clamp(v, min = 0, max = 100, fallback = min) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
}

export function emptyRelationship(avatar = '') {
    return {
        avatar: String(avatar || ''),
        affection: 40,
        trust: 42,
        events: [],
        updatedAt: Date.now(),
    };
}

export function normalizeRelationship(raw, avatar = '') {
    const base = emptyRelationship(avatar);
    if (!raw || typeof raw !== 'object') return base;
    const events = Array.isArray(raw.events)
        ? raw.events.slice(-12).map(e => ({
            id: String(e?.id || `${Date.now()}`),
            ts: Number(e?.ts) || Date.now(),
            label: String(e?.label || '').slice(0, 60),
            deltaAff: clamp(e?.deltaAff, -25, 25, 0),
            deltaTrust: clamp(e?.deltaTrust, -25, 25, 0),
        })).filter(e => e.label)
        : [];
    return {
        avatar: String(raw.avatar || avatar || ''),
        affection: clamp(raw.affection ?? base.affection),
        trust: clamp(raw.trust ?? base.trust),
        events,
        updatedAt: Number(raw.updatedAt) || base.updatedAt,
    };
}

export function relationshipStage(rel) {
    const avg = Math.round(((rel?.affection ?? 40) + (rel?.trust ?? 42)) / 2);
    return STAGES.find(s => avg >= s.min) || STAGES.at(-1);
}

export function evaluateMessageImpact(text, isUser = true) {
    const t = String(text || '').trim();
    if (!t) return null;

    if (HOSTILE_RX.test(t)) {
        return {
            deltaAff: isUser ? -4 : -3,
            deltaTrust: isUser ? -5 : -3,
            label: isUser ? 'Резкие слова −4' : 'Напряжение в ответе −3',
        };
    }

    const warm = WARM_RX.test(t) || WARM_EMOJI_RX.test(t);
    if (warm) {
        return {
            deltaAff: isUser ? 3 : 2,
            deltaTrust: isUser ? 2 : 2,
            label: isUser ? 'Тёплые слова +3' : 'Ответная теплота +2',
        };
    }

    if (isUser && t.length >= 28) {
        return {
            deltaAff: 1,
            deltaTrust: 1,
            label: 'Живое общение +1',
        };
    }

    return null;
}

export function applyRelationshipDelta(rel, impact) {
    const cur = normalizeRelationship(rel, rel?.avatar);
    if (!impact || (!impact.deltaAff && !impact.deltaTrust)) return { rel: cur, changed: false };
    const nextAff = clamp(cur.affection + (impact.deltaAff || 0));
    const nextTrust = clamp(cur.trust + (impact.deltaTrust || 0));
    const da = nextAff - cur.affection;
    const dt = nextTrust - cur.trust;
    if (!da && !dt) return { rel: cur, changed: false };

    const ev = impact.label ? [{
        id: `rel_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        ts: Date.now(),
        label: impact.label,
        deltaAff: da,
        deltaTrust: dt,
    }] : [];

    return {
        changed: true,
        deltaAff: da,
        deltaTrust: dt,
        rel: {
            ...cur,
            affection: nextAff,
            trust: nextTrust,
            events: [...cur.events, ...ev].slice(-12),
            updatedAt: Date.now(),
        },
    };
}

export function relationshipHint(rel) {
    const cur = normalizeRelationship(rel, rel?.avatar);
    const stage = relationshipStage(cur);
    return `Этап отношений с собеседником: ${stage.label} (симпатия/близость ${cur.affection}/100, доверие ${cur.trust}/100). Учитывай этот уровень близости и доверия естественно в тоне переписки, не называй цифры и не цитируй подсказку.`;
}
