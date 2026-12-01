import { messageId, toViews } from '../core/message.js';
import { userImageUrl } from '../core/image-path.js';
import { makeFileName, makeHeader, splitChat, hasSvyazMark, isSvyazFileName } from '../core/chatfile.js';
import { activeSvyazChat, getCtx } from './ctx.js';

const conversations = new Map();
const draftsByAvatar = new Map();
const openingByAvatar = new Map();
const cacheKey = (avatar, file) => JSON.stringify([avatar, file]);

export function newMessageId() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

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

async function listFiles(avatar) {
    const chats = await post('/api/characters/chats', { avatar_url: avatar, simple: true });
    return Array.isArray(chats) ? chats.map(chat => chat?.file_id).filter(isSvyazFileName).sort() : [];
}

const readFile = async (avatar, file) => splitChat(await post('/api/chats/get', { avatar_url: avatar, file_name: file }));

function conversationFor(avatar, file, chat) {
    let { header, messages, hasFile = true } = chat;
    let unsaved = [];
    let queue = Promise.resolve();
    let operations = 0;
    let screens = 0;
    const key = cacheKey(avatar, file);

    function forgetDraft() {
        if (draftsByAvatar.get(avatar) === conversation) draftsByAvatar.delete(avatar);
    }

    function forgetIfIdle() {
        if (screens || operations || unsaved.length) return;
        forgetDraft();
        if (conversations.get(key) === conversation) conversations.delete(key);
    }

    function finishOperation() {
        operations -= 1;
        forgetIfIdle();
    }

    function enqueue(task) {
        operations += 1;
        const operation = queue.then(task);
        queue = operation.then(finishOperation, finishOperation);
        return operation;
    }

    async function save() {
        const ctx = getCtx();
        if (activeSvyazChat(ctx) === file && ctx.characters?.[ctx.characterId]?.avatar === avatar) {
            throw new Error('файл переписки открыт в обычном чате SillyTavern');
        }
        const nextMessages = [...messages, ...unsaved];
        await post('/api/chats/save', {
            avatar_url: avatar, file_name: file, chat: [header, ...nextMessages], force: true,
        });
        hasFile = true;
        forgetDraft();
        const confirmedIds = unsaved.map(messageId);
        messages = nextMessages;
        unsaved = [];
        return confirmedIds;
    }

    function views() {
        const savedViews = toViews(messages, location.origin);
        const failedViews = toViews(unsaved, location.origin).map(view => ({ ...view, state: 'failed' }));
        return [...savedViews, ...failedViews];
    }

    function append(messageOrPrepare) {
        return enqueue(async () => {
            const prepared = typeof messageOrPrepare === 'function' ? await messageOrPrepare() : messageOrPrepare;
            const message = messageId(prepared) ? prepared
                : { ...prepared, extra: { ...prepared.extra, svyazId: newMessageId() } };
            unsaved.push(message);
            const confirmedIds = await save();
            return { message, confirmedIds };
        });
    }

    const flush = () => queue;

    function acquire() {
        screens += 1;
        conversations.set(key, conversation);
        if (!hasFile) draftsByAvatar.set(avatar, conversation);
        let released = false;
        function requireOpen() {
            if (released) throw new Error('переписка уже закрыта');
        }
        return {
            file,
            avatar,
            views() {
                requireOpen();
                return views();
            },
            count() {
                requireOpen();
                return messages.length + unsaved.length;
            },
            async append(messageOrPrepare) {
                requireOpen();
                return append(messageOrPrepare);
            },
            flush,
            release() {
                if (released) return;
                released = true;
                screens -= 1;
                forgetIfIdle();
            },
        };
    }

    const conversation = {
        acquire,
        refresh() {
            return enqueue(async () => {
                if (!hasFile && !unsaved.length) return true;
                const fresh = await readFile(avatar, file);
                if (!hasSvyazMark(fresh.header)) return !hasFile && !fresh.header && !fresh.messages.length;
                hasFile = true;
                forgetDraft();
                header = fresh.header;
                messages = fresh.messages;
                const savedIds = new Set(messages.map(messageId));
                unsaved = unsaved.filter(message => !savedIds.has(messageId(message)));
                return true;
            });
        },
    };
    return conversation;
}

// Каждое открытие перечитывает файл после всех отправок, поставленных в его очередь.
async function loadConversation(character) {
    const avatar = character.avatar;
    const draft = draftsByAvatar.get(avatar);
    if (draft) {
        if (await draft.refresh()) return draft;
        if (draftsByAvatar.get(avatar) === draft) draftsByAvatar.delete(avatar);
    }
    for (const file of await listFiles(avatar)) {
        const key = cacheKey(avatar, file);
        const cached = conversations.get(key);
        if (cached) {
            if (await cached.refresh()) return cached;
            conversations.delete(key);
            continue;
        }
        const chat = await readFile(avatar, file);
        if (!hasSvyazMark(chat.header)) continue;
        return conversationFor(avatar, file, chat);
    }

    const file = makeFileName();
    const header = makeHeader({ userName: getCtx().name1, characterName: character.name });
    return conversationFor(avatar, file, { header, messages: [], hasFile: false });
}

export async function openConversation(character) {
    const avatar = character.avatar;
    const opening = openingByAvatar.get(avatar) ?? loadConversation(character);
    openingByAvatar.set(avatar, opening);
    try {
        const conversation = await opening;
        return conversation.acquire();
    } finally {
        if (openingByAvatar.get(avatar) === opening) openingByAvatar.delete(avatar);
    }
}

// Храним путь из upload в том же виде, в котором ST ищет файл на диске.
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
    if (!userImageUrl(d?.path, location.origin)) throw new Error('сервер не вернул путь к пользовательскому изображению');
    return d.path;
}
