export const FILE_PREFIX = 'Svyaz - ';
export const META_VERSION = 1;

const p2 = n => String(n).padStart(2, '0');

export function makeFileName(now = Date.now()) {
    const d = new Date(now);
    return `${FILE_PREFIX}${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}h${p2(d.getMinutes())}m${p2(d.getSeconds())}s`;
}

export const isSvyazFileName = name => typeof name === 'string' && name.startsWith(FILE_PREFIX);

export function makeHeader({ userName = '', characterName = '', now = Date.now() } = {}) {
    return {
        user_name: String(userName),
        character_name: String(characterName),
        create_date: new Date(now).toISOString(),
        chat_metadata: { svyaz: { version: META_VERSION } },
    };
}

export const isHeader = x => !!x && typeof x === 'object' && !('mes' in x) && ('chat_metadata' in x || 'user_name' in x);
export const hasSvyazMark = h => !!h?.chat_metadata?.svyaz && typeof h.chat_metadata.svyaz === 'object';

// Ответ /api/chats/get -> { header, messages } (пустой чат или {} -> header null).
export function splitChat(data) {
    if (!Array.isArray(data) || !data.length) return { header: null, messages: [] };
    if (isHeader(data[0])) return { header: data[0], messages: data.slice(1).filter(m => m && typeof m === 'object') };
    return { header: null, messages: data.filter(m => m && typeof m === 'object') };
}

// Из кандидатов (отсортированные имена) выбрать файл: самый старый по имени.
export const pickFile = names => names.filter(isSvyazFileName).sort()[0] ?? null;
