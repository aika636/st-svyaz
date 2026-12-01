import { toViews } from '../core/message.js';
import { makeFileName, makeHeader, splitChat, hasSvyazMark, isSvyazFileName } from '../core/chatfile.js';
import { getCtx } from './ctx.js';

async function post(url, body) {
    const r = await fetch(url, {
        method: 'POST',
        headers: getCtx().getRequestHeaders(),
        body: JSON.stringify(body),
        cache: 'no-cache',
    });
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
    return r.json();
}

const listFiles = async avatar => {
    const d = await post('/api/characters/chats', { avatar_url: avatar, simple: true });
    return Array.isArray(d) ? d.map(x => x.file_id).filter(isSvyazFileName).sort() : [];
};

const readFile = async (avatar, file) => splitChat(await post('/api/chats/get', { avatar_url: avatar, file_name: file }));

// Переписка персонажа: отдельный файл чата ST; активный чат таверны не затрагивается.
// Запись — по очереди, по одному запросу; каждый запрос пишет весь файл целиком.
export async function openConversation(character) {
    const avatar = character.avatar;
    let file = null;
    let header = null;
    let messages = [];
    for (const f of await listFiles(avatar)) {
        const c = await readFile(avatar, f);
        if (c.header && hasSvyazMark(c.header)) { file = f; header = c.header; messages = c.messages; break; }
    }
    const created = !file;
    if (created) {
        file = makeFileName();
        header = makeHeader({ userName: getCtx().name1, characterName: character.name });
    }

    let queue = Promise.resolve();
    const save = () => {
        const p = queue.then(() => post('/api/chats/save', {
            avatar_url: avatar, file_name: file, chat: [header, ...messages], force: true,
        }));
        queue = p.catch(() => {});
        return p;
    };
    if (created) await save();

    return {
        file,
        avatar,
        views: () => toViews(messages),
        count: () => messages.length,
        // Добавляет сообщение в память и ставит запись в очередь; промис — когда записано.
        append(msg) {
            messages.push(msg);
            return save();
        },
        flush: () => queue,
    };
}

// Картинка -> каталог пользовательских изображений ST; возвращает относительный путь для src.
export async function uploadImage(file, folder) {
    const ext = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' })[file.type];
    if (!ext) throw new Error('формат изображения не поддерживается');
    const b64 = await new Promise((res, rej) => {
        const fr = new FileReader();
        fr.onload = () => res(String(fr.result).split(',')[1] ?? '');
        fr.onerror = () => rej(fr.error);
        fr.readAsDataURL(file);
    });
    const d = await post('/api/images/upload', {
        image: b64, format: ext, ch_name: folder, filename: `svz_${Date.now()}`,
    });
    if (!d?.path) throw new Error('сервер не вернул путь к изображению');
    return d.path;
}
