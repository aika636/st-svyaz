// Хранение и обновление отношений персонажа в localStorage (svz_rel_v1:<avatar>).
import {
    emptyRelationship, normalizeRelationship, RELATIONSHIP_PRESETS,
    evaluateMessageImpact, applyRelationshipDelta, relationshipHint,
} from '../core/relationships.js';

const PREFIX = 'svz_rel_v1:';
const listeners = new Set();

function key(avatar) {
    return `${PREFIX}${avatar}`;
}

export function getRelationship(avatar) {
    if (!avatar) return emptyRelationship('');
    try {
        const raw = localStorage.getItem(key(avatar));
        return raw ? normalizeRelationship(JSON.parse(raw), avatar) : emptyRelationship(avatar);
    } catch {
        return emptyRelationship(avatar);
    }
}

export function saveRelationship(rel) {
    if (!rel?.avatar) return rel;
    const clean = normalizeRelationship(rel, rel.avatar);
    try {
        localStorage.setItem(key(clean.avatar), JSON.stringify(clean));
    } catch { /* квота localStorage */ }
    for (const fn of listeners) {
        try { fn(clean); } catch { /* изолируем подписчиков */ }
    }
    return clean;
}

export function setRelationshipPreset(avatar, presetId) {
    const preset = RELATIONSHIP_PRESETS.find(p => p.id === presetId);
    if (!avatar || !preset) return getRelationship(avatar);
    const cur = getRelationship(avatar);
    return saveRelationship({
        ...cur,
        affection: preset.affection,
        trust: preset.trust,
        events: [...cur.events, {
            id: `preset_${Date.now()}`,
            ts: Date.now(),
            label: `Установлен этап: ${preset.label}`,
            deltaAff: preset.affection - cur.affection,
            deltaTrust: preset.trust - cur.trust,
        }].slice(-12),
        updatedAt: Date.now(),
    });
}

export function recordInteraction(avatar, text, isUser = true) {
    if (!avatar || !text) return null;
    const impact = evaluateMessageImpact(text, isUser);
    if (!impact) return null;
    const res = applyRelationshipDelta(getRelationship(avatar), impact);
    if (!res.changed) return null;
    saveRelationship(res.rel);
    return { ...res, label: impact.label };
}

export function relationshipPromptHint(avatar) {
    if (!avatar) return '';
    return relationshipHint(getRelationship(avatar));
}

export function onRelationshipChanged(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}
