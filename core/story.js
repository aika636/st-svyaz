// Чистая логика сюжетного режима для конкретного персонажа: жанры, состояние, НПС и промпты Мастера.

export const STORY_GENRES = Object.freeze([
    {
        id: 'normal',
        name: 'Обычная переписка',
        desc: 'Только живое общение с персонажем без сюжета и НПС',
        theme: null,
    },
    {
        id: 'horror',
        name: 'Хоррор',
        desc: 'Тревога, неизвестные номера, сбои, загадочные преследователи',
        theme: 'f2f',
    },
    {
        id: 'survival',
        name: 'Апокалипсис / Метро',
        desc: 'Радиоперехваты, нехватка ресурсов, сигналы бедствия извне',
        theme: 'metro',
    },
    {
        id: 'bunker',
        name: 'Бункер / Изоляция',
        desc: 'Аварии систем, отсеки убежища, подозрительные донесения',
        theme: 'bunker',
    },
    {
        id: 'cyberpunk',
        name: 'Киберпанк / Заказ',
        desc: 'Фиксеры, контракты, взломы, голозвонки из Найт-Сити',
        theme: 'cyberpunk',
    },
    {
        id: 'thriller',
        name: 'Детектив / Триллер',
        desc: 'Улики, свидетели, пропавшие люди и скрытые мотивы',
        theme: 'telegram',
    },
    {
        id: 'medieval',
        name: 'Средневековая интрига',
        desc: 'Воронья почта, гонцы, тайные письма и придворные заговоры',
        theme: 'medieval',
    },
    {
        id: 'drama',
        name: 'Драма / Романтика',
        desc: 'Ревность, общие знакомые, сплетни и неожиданные признания',
        theme: 'vk',
    },
    {
        id: 'mystic',
        name: 'Мистика / Тёмное фэнтези',
        desc: 'Шёпот из эфира, пророчества, тайные круги и знаки',
        theme: 'mystic',
    },
]);

const NPC_COLORS = ['#ef4444', '#3b82f6', '#10b981', '#f59e0b', '#a855f7', '#ec4899', '#06b6d4'];

export function genreMeta(id) {
    return STORY_GENRES.find(g => g.id === id) || STORY_GENRES[0];
}

export function emptyStory(avatar = '', charName = '') {
    return {
        version: 1,
        avatar: String(avatar || ''),
        charName: String(charName || ''),
        mode: 'normal', // 'normal' | 'story'
        genre: 'horror',
        title: '',
        hook: '',
        chapter: 1,
        tension: 25,
        autoNpcEvents: true,
        autoNpcSilenceMin: 5,
        clues: [],
        gmNotes: '',
        npcs: [],
        mainTurnCounter: 0,
        updatedAt: 0,
    };
}

export function normalizeStory(raw, avatar = '', charName = '') {
    const base = emptyStory(avatar, charName);
    if (!raw || typeof raw !== 'object') return base;
    const out = { ...base, ...raw };
    out.mode = out.mode === 'story' ? 'story' : 'normal';
    out.genre = STORY_GENRES.some(g => g.id === out.genre) ? out.genre : 'horror';
    out.chapter = Math.max(1, Math.min(999, Number(out.chapter) || 1));
    out.tension = Math.max(0, Math.min(100, Number(out.tension) || 25));
    out.autoNpcEvents = out.autoNpcEvents !== false;
    out.autoNpcSilenceMin = Math.max(1, Math.min(180, Number(out.autoNpcSilenceMin) || 5));
    out.clues = Array.isArray(out.clues)
        ? out.clues.map((c, i) => (typeof c === 'string'
            ? { id: `clue_${i}`, text: c.trim() }
            : (c?.text ? { id: String(c.id || `clue_${i}`), text: String(c.text).trim() } : null)))
            .filter(Boolean)
        : [];
    out.npcs = Array.isArray(out.npcs)
        ? out.npcs.map((n, i) => normalizeNpc(n, i)).filter(Boolean)
        : [];
    out.mainTurnCounter = Math.max(0, Number(out.mainTurnCounter) || 0);
    return out;
}

function normalizeNpc(n, idx = 0) {
    if (!n || typeof n !== 'object') return null;
    const name = String(n.name || '').trim();
    if (!name) return null;
    const id = String(n.id || `npc_${idx}_${name.toLowerCase().replace(/[^a-zа-яё0-9]+/gi, '_')}`);
    return {
        id,
        name,
        role: String(n.role || 'Контакт').trim(),
        color: String(n.color || NPC_COLORS[idx % NPC_COLORS.length]),
        status: String(n.status || 'в сети').trim(),
        unread: Math.max(0, Number(n.unread) || 0),
        choices: Array.isArray(n.choices) ? n.choices.map(c => String(c || '').trim()).filter(Boolean).slice(0, 4) : [],
        messages: Array.isArray(n.messages)
            ? n.messages.map((m, mi) => (m?.text ? {
                id: String(m.id || `nm_${mi}_${Date.now()}`),
                isUser: Boolean(m.isUser),
                name: String(m.name || (m.isUser ? 'Вы' : name)),
                text: String(m.text).trim(),
                ts: Number(m.ts) || Date.now(),
            } : null)).filter(Boolean)
            : [],
    };
}

export function extractJson(raw) {
    let text = String(raw || '').trim();
    if (!text) return null;
    text = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) text = fence[1].trim();
    const tryParse = s => {
        try { return JSON.parse(s); } catch {
            try { return JSON.parse(s.replace(/,\s*([}\]])/g, '$1')); } catch { return null; }
        }
    };
    const direct = tryParse(text);
    if (direct && typeof direct === 'object') return direct;
    const start = text.indexOf('{');
    if (start < 0) return null;
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = start; i < text.length; i++) {
        const ch = text[i];
        if (inStr) {
            if (esc) esc = false;
            else if (ch === '\\') esc = true;
            else if (ch === '"') inStr = false;
            continue;
        }
        if (ch === '"') { inStr = true; continue; }
        if (ch === '{') depth++;
        else if (ch === '}') {
            depth--;
            if (depth === 0) {
                const candidate = text.slice(start, i + 1);
                const parsed = tryParse(candidate);
                if (parsed && typeof parsed === 'object') return parsed;
                break;
            }
        }
    }
    return null;
}

function cut(s, max) {
    const t = String(s || '').replace(/\s+/g, ' ').trim();
    return t.length <= max ? t : t.slice(0, max - 1).trimEnd() + '…';
}

export function buildCharacterDigest(ctx, character, mainChatViews = []) {
    const ch = character || {};
    const data = ch.data || ch;
    const userName = String(ctx?.name1 || 'Игрок').trim() || 'Игрок';
    const charName = String(ch.name || 'Персонаж').trim() || 'Персонаж';
    const desc = cut(data.description || '', 1100);
    const pers = cut(data.personality || '', 500);
    const scen = cut(data.scenario || '', 600);
    const persona = cut(ctx?.powerUserSettings?.persona_description || '', 600);
    const recentMain = (Array.isArray(mainChatViews) ? mainChatViews : [])
        .slice(-10)
        .filter(v => v?.text?.trim())
        .map(v => `${v.isUser ? userName : charName}: ${cut(v.text, 220)}`);

    const stChat = (Array.isArray(ctx?.chat) ? ctx.chat : [])
        .filter(m => m && !m.is_system && String(m.mes || '').trim())
        .slice(-8)
        .map(m => `${m.is_user ? userName : (m.name || charName)}: ${cut(m.mes, 220)}`);

    return { userName, charName, desc, pers, scen, persona, recentMain, stChat };
}

const STORY_RULES = `Ты — ИИ-Мастер сюжетных НПС-событий и переписок в мессенджере «Связь» (в духе Duskwood, Lifeline, Cyberpunk holocalls, или вороньей почты для средневековья).
Главный персонаж общается с игроком в основном окне диалога, а ты ведёшь окружающий сюжет: придумываешь интригу, улики и НПС-контакты (незнакомцев, связных, свидетелей, гонцов, коллег, врагов), которые пишут игроку параллельно.
Пиши живыми короткими сообщениями (как в реальной переписке / письмах), на языке карточки (по умолчанию на русском).

Отвечай ТОЛЬКО валидным JSON строго по схеме:
{
  "title": "Короткое название сюжета",
  "hook": "1-2 предложения завязки",
  "chapter": 1,
  "tension": 35,
  "gm_notes": "Скрытый план мастера на следующие ходы",
  "new_clues": ["Новая улика или факт (если есть, иначе [])"],
  "npc": {
    "id": "латинский_id_контакта",
    "name": "Имя или позывной НПС",
    "role": "Кем приходится / статус (напр. Фиксер, Неизвестный, Гонец, Сосед)",
    "status": "в сети"
  },
  "messages": [
    "Первое короткое сообщение от этого НПС",
    "Второе короткое сообщение (опционально)"
  ],
  "choices": ["Вариант ответа игроку 1", "Вариант ответа игроку 2", "Вариант ответа игроку 3"]
}`;

export function buildStoryStartPrompt(digest, { genre, sourceMode = 'fresh', customHook = '' } = {}) {
    const g = genreMeta(genre);
    const contextParts = [
        `Жанр сюжета: ${g.name} (${g.desc}).`,
        `Главный персонаж: ${digest.charName}.`,
        digest.desc ? `Описание главного персонажа: ${digest.desc}` : '',
        digest.pers ? `Характер: ${digest.pers}` : '',
        digest.scen ? `Сеттинг/сценарий: ${digest.scen}` : '',
        `Игрок: ${digest.userName}.`,
        digest.persona ? `Персона игрока: ${digest.persona}` : '',
    ];
    if (sourceMode === 'from_st' && digest.stChat.length) {
        contextParts.push(`Недавняя ролевая в обычном чате SillyTavern:\n${digest.stChat.join('\n')}`);
    } else if (digest.recentMain.length) {
        contextParts.push(`Недавняя переписка в «Связи»:\n${digest.recentMain.join('\n')}`);
    }
    if (customHook) contextParts.push(`Пожелание игрока к завязке: ${customHook}`);

    const user = `${contextParts.filter(Boolean).join('\n\n')}\n\nЗапусти сюжет: придумай название, завязку, первую улику и первого НПС (друга, связного, свидетеля или неизвестного), который прямо сейчас пишет игроку 1–3 коротких интригующих сообщения и даёт 2–3 варианта ответа.`;
    return [
        { role: 'system', content: STORY_RULES },
        { role: 'user', content: user },
    ];
}

export function buildNpcReplyPrompt(story, npc, digest, userText) {
    const npcHistory = (npc.messages || []).slice(-16).map(m => `${m.isUser ? digest.userName : npc.name}: ${m.text}`).join('\n');
    const clues = (story.clues || []).map(c => `- ${c.text}`).join('\n');
    const mainTail = digest.recentMain.slice(-5).join('\n');
    const g = genreMeta(story.genre);

    const user = [
        `Жанр: ${g.name}. Сюжет: "${story.title}" (Глава ${story.chapter}, напряжение ${story.tension}/100).`,
        story.hook ? `Завязка: ${story.hook}` : '',
        story.gmNotes ? `Скрытый план Мастера: ${story.gmNotes}` : '',
        clues ? `Известные улики:\n${clues}` : '',
        mainTail ? `Что сейчас происходит у игрока в главном диалоге с ${digest.charName}:\n${mainTail}` : '',
        `Ты играешь за НПС: ${npc.name} (${npc.role}).`,
        npcHistory ? `История переписки с ${npc.name}:\n${npcHistory}` : '',
        `Новое сообщение игрока (${digest.userName}): ${userText}`,
        `Ответь от лица ${npc.name} 1–3 короткими сообщениями (сохраняя id "${npc.id}"), обнови при необходимости улики и предложи 2–3 новых варианта ответа.`,
    ].filter(Boolean).join('\n\n');

    return [
        { role: 'system', content: STORY_RULES },
        { role: 'user', content: user },
    ];
}

export function buildStoryEventPrompt(story, digest, reason = 'mid_chat') {
    const g = genreMeta(story.genre);
    const existingNpcs = (story.npcs || []).map(n => `- ${n.name} (id: ${n.id}, ${n.role})`).join('\n');
    const clues = (story.clues || []).map(c => `- ${c.text}`).join('\n');
    const mainTail = digest.recentMain.slice(-6).join('\n');
    const reasonText = reason === 'silence'
        ? `Игрок давно не отвечает в чате. НПС пишет первым, чтобы поторопить, предупредить или подкинуть новую зацепку.`
        : `Пока игрок общается с ${digest.charName}, прямо в этот момент приходит неожиданное сообщение от НПС (может написать уже знакомый НПС или появиться новый контакт с предупреждением, просьбой о помощи или уликой).`;

    const user = [
        `Жанр: ${g.name}. Сюжет: "${story.title || digest.charName}" (Глава ${story.chapter}, напряжение ${story.tension}/100).`,
        story.hook ? `Завязка: ${story.hook}` : '',
        story.gmNotes ? `План Мастера: ${story.gmNotes}` : '',
        clues ? `Улики:\n${clues}` : '',
        existingNpcs ? `Уже существующие НПС в сюжете:\n${existingNpcs}` : '',
        mainTail ? `Недавние реплики в переписке с главным персонажем ${digest.charName}:\n${mainTail}` : '',
        `СОБЫТИЕ: ${reasonText}`,
    ].filter(Boolean).join('\n\n');

    return [
        { role: 'system', content: STORY_RULES },
        { role: 'user', content: user },
    ];
}

export function parseStoryPacket(raw, fallbackNpcName = 'Неизвестный') {
    const json = extractJson(raw);
    if (!json) {
        const text = String(raw || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
        return {
            title: '',
            hook: '',
            chapter: null,
            tension: null,
            gmNotes: '',
            newClues: [],
            npc: { id: 'npc_main', name: fallbackNpcName, role: 'Контакт', status: 'в сети' },
            messages: text ? [text] : [],
            choices: [],
        };
    }
    const npcRaw = json.npc && typeof json.npc === 'object' ? json.npc : {};
    const npcName = String(npcRaw.name || fallbackNpcName).trim() || fallbackNpcName;
    const rawId = String(npcRaw.id || npcName).trim().toLowerCase().replace(/[^a-zа-яё0-9_]+/gi, '_');
    const msgs = Array.isArray(json.messages)
        ? json.messages.map(m => (typeof m === 'string' ? m.trim() : String(m?.text || '').trim())).filter(Boolean)
        : (typeof json.message === 'string' && json.message.trim() ? [json.message.trim()] : []);

    return {
        title: String(json.title || '').trim(),
        hook: String(json.hook || '').trim(),
        chapter: json.chapter != null ? Math.max(1, Math.min(999, Number(json.chapter) || 1)) : null,
        tension: json.tension != null ? Math.max(0, Math.min(100, Number(json.tension) || 25)) : null,
        gmNotes: String(json.gm_notes || '').trim(),
        newClues: Array.isArray(json.new_clues) ? json.new_clues.map(c => String(c || '').trim()).filter(Boolean) : [],
        npc: {
            id: rawId || 'npc_1',
            name: npcName,
            role: String(npcRaw.role || 'Собеседник').trim(),
            status: String(npcRaw.status || 'в сети').trim(),
        },
        messages: msgs,
        choices: Array.isArray(json.choices) ? json.choices.map(c => String(c || '').trim()).filter(Boolean).slice(0, 4) : [],
    };
}

let seq = 1;
const uid = (prefix = 'id') => `${prefix}_${Date.now().toString(36)}_${(seq++).toString(36)}`;

export function applyStoryPacket(story, packet, { markUnread = true, activeNpcId = null } = {}) {
    const next = normalizeStory(story, story?.avatar, story?.charName);
    next.mode = 'story';
    if (packet.title) next.title = packet.title;
    if (packet.hook) next.hook = packet.hook;
    if (packet.chapter != null) next.chapter = packet.chapter;
    if (packet.tension != null) next.tension = packet.tension;
    if (packet.gmNotes) next.gmNotes = packet.gmNotes;

    for (const cText of packet.newClues || []) {
        if (!next.clues.some(c => c.text.toLowerCase() === cText.toLowerCase())) {
            next.clues.push({ id: uid('clue'), text: cText });
        }
    }

    let npc = next.npcs.find(n => n.id === packet.npc.id || n.name.toLowerCase() === packet.npc.name.toLowerCase());
    if (!npc) {
        npc = normalizeNpc({
            id: packet.npc.id,
            name: packet.npc.name,
            role: packet.npc.role,
            color: NPC_COLORS[next.npcs.length % NPC_COLORS.length],
            status: packet.npc.status,
            unread: 0,
            messages: [],
            choices: [],
        }, next.npcs.length);
        next.npcs.push(npc);
    } else {
        if (packet.npc.role) npc.role = packet.npc.role;
        if (packet.npc.status) npc.status = packet.npc.status;
    }

    const added = [];
    const now = Date.now();
    (packet.messages || []).forEach((text, i) => {
        const msg = {
            id: uid('nm'),
            isUser: false,
            name: npc.name,
            text,
            ts: now + i * 15,
        };
        npc.messages.push(msg);
        added.push(msg);
    });

    if (packet.choices?.length) npc.choices = packet.choices;
    if (markUnread && activeNpcId !== npc.id && added.length) {
        npc.unread += added.length;
    }
    next.updatedAt = Date.now();
    return { story: next, npc, added };
}

export function appendUserNpcMessage(story, npcId, userName, text) {
    const next = normalizeStory(story, story?.avatar, story?.charName);
    const npc = next.npcs.find(n => n.id === npcId);
    if (!npc) return { story: next, message: null };
    const message = {
        id: uid('nu'),
        isUser: true,
        name: userName || 'Вы',
        text: String(text || '').trim(),
        ts: Date.now(),
    };
    npc.messages.push(message);
    npc.choices = [];
    npc.unread = 0;
    next.updatedAt = Date.now();
    return { story: next, npc, message };
}

export function totalStoryUnread(story) {
    return (story?.npcs || []).reduce((sum, n) => sum + (Number(n.unread) || 0), 0);
}
