import { messageId, toViews } from '../core/message.js';
import { userImageUrl } from '../core/image-path.js';
import { makeFileName, makeHeader, splitChat, hasSvyazMark, isSvyazFileName } from '../core/chatfile.js';
import { getCtx, isOpenInTavern } from './ctx.js';

const conversations = new Map();
const draftsByAvatar = new Map();
const openingByAvatar = new Map();
const cacheKey = (avatar, file) => JSON.stringify([avatar, file]);

export function newMessageId() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function post(url, body, onUncertain) {
    const options = {
        method: 'POST',
        headers: getCtx().getRequestHeaders(),
        body: JSON.stringify(body),
        cache: 'no-cache',
    };
    let response;
    try {
        response = await fetch(url, options);
    } catch (error) {
        onUncertain?.();
        throw error;
    }
    if (!response.ok) {
        if (response.status === 408 || response.status >= 500) onUncertain?.();
        throw new Error(`${url}: HTTP ${response.status}`);
    }
    try {
        return await response.json();
    } catch (error) {
        onUncertain?.();
        throw error;
    }
}

async function listFiles(avatar) {
    const chats = await post('/api/characters/chats', { avatar_url: avatar, simple: true });
    return Array.isArray(chats) ? chats.map(chat => chat?.file_id).filter(isSvyazFileName).sort() : [];
}

const readFile = async (avatar, file) => splitChat(await post('/api/chats/get', { avatar_url: avatar, file_name: file }));

function withWriteLock(avatar, write) {
    const locks = globalThis.navigator?.locks;
    return locks ? locks.request(`svyaz-chat:${avatar}`, write) : write();
}

function conversationFor(avatar, file, chat) {
    let { header, messages, hasFile = true } = chat;
    let unsaved = [];
    let queue = Promise.resolve();
    let operations = 0;
    let holders = 0;
    const firstName = file;
    const key = cacheKey(avatar, firstName);

    function forgetDraft() {
        if (draftsByAvatar.get(avatar) === conversation) draftsByAvatar.delete(avatar);
    }

    function forgetIfIdle() {
        if (holders || operations || unsaved.length) return;
        forgetDraft();
        const currentKey = cacheKey(avatar, file);
        if (conversations.get(currentKey) === conversation) conversations.delete(currentKey);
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

    function checkActiveFile() {
        if (isOpenInTavern({ file, avatar })) {
            throw new Error('файл переписки открыт в обычном чате SillyTavern');
        }
    }

    function save(replyTo) {
        return withWriteLock(avatar, async () => {
            checkActiveFile();
            const pending = unsaved;
            const fresh = await refresh({ chooseName: true });
            if (replyTo != null && (!fresh || !messages.some(message =>
                message.is_user && !message.is_system && messageId(message) === replyTo))) return null;
            if (!fresh) throw new Error('файл переписки изменился');
            checkActiveFile();
            const writable = unsaved.filter(entry => !entry.uncertain);
            if (writable.length) {
                const nextMessages = [...messages, ...writable.map(entry => entry.message)];
                await post('/api/chats/save', {
                    avatar_url: avatar, file_name: file, chat: [header, ...nextMessages], force: true,
                }, () => {
                    for (const entry of writable) entry.uncertain = true;
                });
                hasFile = true;
                forgetDraft();
                messages = nextMessages;
                unsaved = unsaved.filter(entry => entry.uncertain);
            }
            const remaining = new Set(unsaved);
            return pending.filter(entry => !remaining.has(entry)).map(entry => messageId(entry.message));
        });
    }

    function views() {
        const failedMessages = unsaved.map(entry => entry.message);
        const failedIds = new Set(failedMessages.map(messageId));
        return toViews([...messages, ...failedMessages], location.origin)
            .map(view => failedIds.has(view.id) ? { ...view, state: 'failed' } : view);
    }

    function useName(name) {
        if (name === file) return;
        const oldKey = cacheKey(avatar, file);
        if (conversations.get(oldKey) === conversation) conversations.delete(oldKey);
        file = name;
        conversations.set(cacheKey(avatar, file), conversation);
    }

    function useFile(name, fresh) {
        useName(name);
        hasFile = true;
        forgetDraft();
        header = fresh.header;
        messages = fresh.messages;
        const savedIds = new Set(messages.map(messageId));
        unsaved = unsaved.filter(entry => !savedIds.has(messageId(entry.message)));
    }

    async function refresh({ chooseName = false } = {}) {
        if (hasFile) {
            const fresh = await readFile(avatar, file);
            if (!hasSvyazMark(fresh.header)) return false;
            useFile(file, fresh);
            return true;
        }
        if (!unsaved.length) return true;
        const listed = new Set(await listFiles(avatar));
        for (const candidate of listed) {
            const fresh = await readFile(avatar, candidate);
            if (hasSvyazMark(fresh.header)) {
                useFile(candidate, fresh);
                return true;
            }
        }
        if (!chooseName) return true;
        for (let suffix = 1; ; suffix += 1) {
            const candidate = suffix === 1 ? firstName : `${firstName} (${suffix})`;
            if (listed.has(candidate)) continue;
            const fresh = await readFile(avatar, candidate);
            if (hasSvyazMark(fresh.header)) {
                useFile(candidate, fresh);
                return true;
            }
            if (!fresh.header && !fresh.messages.length) {
                useName(candidate);
                return true;
            }
        }
    }

    function append(messageOrPrepare, { retryOnFailure = true, replyTo } = {}) {
        return enqueue(async () => {
            const prepared = typeof messageOrPrepare === 'function' ? await messageOrPrepare() : messageOrPrepare;
            const isBatch = Array.isArray(prepared);
            const batch = (isBatch ? prepared : [prepared]).map(message => messageId(message) ? message
                : { ...message, extra: { ...message.extra, svyazId: newMessageId() } });
            if (!batch.length) return { messages: [], confirmedIds: [] };
            const entries = batch.map(message => ({ message, uncertain: false }));
            unsaved.push(...entries);
            function removeBatch() {
                const discarded = new Set(entries);
                unsaved = unsaved.filter(entry => !discarded.has(entry));
            }
            try {
                const confirmedIds = await save(replyTo);
                if (!confirmedIds) {
                    removeBatch();
                    return null;
                }
                const savedViews = views();
                return isBatch ? { messages: batch, confirmedIds, views: savedViews }
                    : { message: batch[0], confirmedIds, views: savedViews };
            } catch (error) {
                if (!retryOnFailure) removeBatch();
                throw error;
            }
        });
    }

    const flush = () => queue;

    function acquire() {
        holders += 1;
        conversations.set(cacheKey(avatar, file), conversation);
        if (!hasFile) draftsByAvatar.set(avatar, conversation);
        let released = false;
        function requireOpen() {
            if (released) throw new Error('переписка уже закрыта');
        }
        return {
            key,
            get file() { return file; },
            avatar,
            views() {
                requireOpen();
                return views();
            },
            count() {
                requireOpen();
                return messages.length + unsaved.length;
            },
            refresh() {
                requireOpen();
                return conversation.refresh();
            },
            async append(messageOrPrepare, options) {
                requireOpen();
                return append(messageOrPrepare, options);
            },
            retain() {
                requireOpen();
                return acquire();
            },
            flush,
            release() {
                if (released) return;
                released = true;
                holders -= 1;
                forgetIfIdle();
            },
        };
    }

    const conversation = {
        acquire,
        refresh() {
            return enqueue(refresh);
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
