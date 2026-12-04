const MAX_REPLY_CHOICES = 3;
const MAX_REPLY_CHOICE_LENGTH = 80;

export const REPLY_CHOICES_RULE = 'Только на развилке добавь в "choices" 2–3 разных коротких варианта реплики от лица игрока (до 80 символов каждый). В остальных случаях пропусти поле или оставь пустой массив.';

export function normalizeReplyChoices(value) {
    if (!Array.isArray(value)) return [];
    const choices = new Set();
    for (const item of value) {
        if (typeof item !== 'string') continue;
        const text = item.replace(/\s+/gu, ' ').trim();
        if (!text || text.length > MAX_REPLY_CHOICE_LENGTH || /^[\p{P}\s]+$/u.test(text)) continue;
        choices.add(text);
        if (choices.size === MAX_REPLY_CHOICES) break;
    }
    return [...choices];
}
