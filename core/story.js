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
        desc: 'Улики, свидетели, таинственные чаты в духе Duskwood',
        theme: 'duskwood',
    },
    {
        id: 'silenthill',
        name: 'Психологический хоррор / Туман',
        desc: 'Тревожные помехи, потерянные люди, туман и давящие тайны',
        theme: 'silenthill',
    },
    {
        id: 'medieval',
        name: 'Средневековая интрига',
        desc: 'Воронья почта, гонцы, тайные письма и придворные заговоры',
        theme: 'medieval',
    },
    {
        id: 'drama',
        name: 'Романтика / Новелла',
        desc: 'Ревность, общие знакомые, тайные чувства и признания',
        theme: 'novella',
    },
    {
        id: 'mystic',
        name: 'Мистика / Тёмное фэнтези',
        desc: 'Шёпот из эфира, пророчества, тайные круги и знаки',
        theme: 'mystic',
    },
]);

const NPC_COLORS = ['#ef4444', '#3b82f6', '#10b981', '#f59e0b', '#a855f7', '#ec4899', '#06b6d4'];

export const STORY_IDEAS = Object.freeze({
    horror: [
        'Сосед по этажу просит зайти за посылкой, которую принесли на твоё имя в 3 часа ночи',
        'Бывший коллега присылает голосовую заметку со странным эхом из закрытого здания',
        'Администратор дома предупреждает об экстренной проверке вентиляции только на твоём этаже',
    ],
    survival: [
        'Диспетчер соседней станции перехватил наш шифр и просит срочно встретиться на блокпосту',
        'Медик с периметра ищет пропавшую сумку с антибиотиками, оставленную у главного героя',
        'Разведчик сообщает, что туннель за третьим постом завален, но кто-то подаёт световые сигналы',
    ],
    bunker: [
        'Инженер сектора B-4 заметил чужой пропуск в журнале шлюза ровно во время твоей смены',
        'Дежурный врач просит подтвердить, кто из блока выдавал седативные без записи в карте',
        'Оператор связи поймал внутренний звонок с уровня, который законсервирован полгода назад',
    ],
    cyberpunk: [
        'Нетраннер сливает часть расшифрованного контракта, где внезапно всплыло твоё имя',
        'Старый фиксер предлагает быструю халтуру: забрать чип у курьера, пока не нагрянула служба безопасности',
        'Техник-рипер предупреждает, что на последнем импланте оказалась скрытая метка слежения',
    ],
    thriller: [
        'Журналист просит подтвердить старую фотографию из архива — на ней замечен человек из близкого круга',
        'Адвокат присылает копию документа с противоречием в датах и просит проверить алиби',
        'Эксперт из лаборатории шепчет, что ключевую экспертизу подменили до передачи дела в архив',
    ],
    silenthill: [
        'Сотрудница старого пансионата утверждает, что видела твою вещь в запертой комнате 204',
        'Попутчик с заправки оставил номер и просит не ехать по короткой дороге через озеро',
        'Диспетчер местной радиостанции ищет человека, чей голос уже неделю звучит на пустой частоте',
    ],
    medieval: [
        'Кастелян башни тайно предупреждает о письме с поддельной печатью, отправленном от имени лорда',
        'Травница из слободы просит срочно доставить флакон, пока стража не перекрыла мост',
        'Писец канцелярии готов выдать имя того, кто выкупил долговую расписку',
    ],
    drama: [
        'Общая подруга случайно проговаривается о встрече, которую от тебя тщательно скрывали',
        'Старый знакомый возвращается в город и зовёт поговорить с глазу на глаз до вечера',
        'Организатор вечера просит помочь с сюрпризом и ненароком выдаёт чужой секрет',
    ],
    mystic: [
        'Хранитель архива находит в твоём старом дневнике страницу, написанную незнакомым почерком',
        'Ученик алхимика просит спрятать артефакт до полуночи, пока за ним охотятся ищейки ордена',
        'Гадалка с ярмарки присылает описание места из твоего недавнего сна с точностью до мелочей',
    ],
});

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
        objective: '',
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
    out.title = String(out.title || '').trim();
    out.hook = String(out.hook || '').trim();
    out.objective = String(out.objective || '').trim();
    out.gmNotes = String(out.gmNotes || '').trim();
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

function isCorruptRawJsonText(text) {
    const s = String(text || '');
    return /"(?:title|hook|gm_notes|new_clues)"\s*:/.test(s) || (/^\s*\{/.test(s) && /"(?:npc|messages|choices)"\s*:/.test(s));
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
        bio: String(n.bio || '').trim(),
        secret: String(n.secret || '').trim(),
        knowsMainChat: Boolean(n.knowsMainChat),
        color: String(n.color || NPC_COLORS[idx % NPC_COLORS.length]),
        status: String(n.status || 'в сети').trim(),
        unread: Math.max(0, Number(n.unread) || 0),
        choices: Array.isArray(n.choices) ? n.choices.map(c => String(c || '').trim()).filter(Boolean).slice(0, 4) : [],
        messages: Array.isArray(n.messages)
            ? n.messages.map((m, mi) => {
                if (!m || (!m.text && !m.forward?.text) || isCorruptRawJsonText(m.text)) return null;
                return {
                    id: String(m.id || `nm_${mi}_${Date.now()}`),
                    isUser: Boolean(m.isUser),
                    name: String(m.name || (m.isUser ? 'Вы' : name)),
                    text: String(m.text || '').trim(),
                    ...(m.forward?.text && {
                        forward: {
                            from: String(m.forward.from || 'Контакт'),
                            ...(m.forward.role && { role: String(m.forward.role) }),
                            text: String(m.forward.text),
                        },
                    }),
                    ts: Number(m.ts) || Date.now(),
                };
            }).filter(Boolean)
            : [],
    };
}

function escapeNewlinesInStrings(jsonStr) {
    let out = '';
    let inStr = false;
    let esc = false;
    for (let i = 0; i < jsonStr.length; i += 1) {
        const ch = jsonStr[i];
        if (inStr) {
            if (esc) { out += ch; esc = false; continue; }
            if (ch === '\\') { out += ch; esc = true; continue; }
            if (ch === '"') { out += ch; inStr = false; continue; }
            if (ch === '\n') { out += '\\n'; continue; }
            if (ch === '\r') continue;
            out += ch;
        } else {
            if (ch === '"') inStr = true;
            out += ch;
        }
    }
    return out;
}

export function extractJson(raw) {
    let text = String(raw || '').trim();
    if (!text) return null;
    text = text.replace(/<(?:think|thought|reasoning)\b[^>]*>[\s\S]*?<\/\s*(?:think|thought|reasoning)\s*>/gi, '').trim();
    const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i) || text.match(/```(?:json)?\s*([\s\S]*)$/i);
    if (fence) text = fence[1].trim();
    const tryParse = s => {
        const cleaned = escapeNewlinesInStrings(s).replace(/,\s*([}\]])/g, '$1');
        try { return JSON.parse(cleaned); } catch { return null; }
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

function unescapeJsonFragment(str) {
    return String(str || '')
        .replace(/\\n/g, '\n')
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, '\\')
        .trim();
}

function salvageArrayField(raw, fieldName) {
    const m = raw.match(new RegExp(`"${fieldName}"\\s*:\\s*\\[([\\s\\S]*?)(?:\\]|$)`, 'i'));
    if (!m) return [];
    const items = [];
    const strRe = /"((?:[^"\\]|\\.)*)"/g;
    let hit;
    while ((hit = strRe.exec(m[1])) !== null) {
        const val = unescapeJsonFragment(hit[1]);
        if (val) items.push(val);
    }
    return items;
}

function salvageStoryFields(raw) {
    const text = String(raw || '')
        .replace(/<(?:think|thought|reasoning)\b[^>]*>[\s\S]*?<\/\s*(?:think|thought|reasoning)\s*>/gi, '')
        .trim();
    const messages = salvageArrayField(text, 'messages');
    if (!messages.length) return null;
    const strField = name => {
        const m = text.match(new RegExp(`"${name}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`, 'i'));
        return m ? unescapeJsonFragment(m[1]) : '';
    };
    return {
        title: strField('title'),
        hook: strField('hook'),
        objective: strField('objective'),
        gm_notes: strField('gm_notes'),
        new_clues: salvageArrayField(text, 'new_clues'),
        npc: {
            id: strField('id'),
            name: strField('name') || strField('npc_name'),
            role: strField('role') || strField('npc_role'),
            bio: strField('bio'),
            secret: strField('secret'),
            status: strField('status') || 'в сети',
        },
        messages,
        choices: salvageArrayField(text, 'choices'),
    };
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

    // Строгая изоляция: читаем открытый чат ST ТОЛЬКО если в нём открыт этот же персонаж.
    const activeChar = !ctx?.groupId && ctx?.characterId != null ? ctx?.characters?.[ctx.characterId] : null;
    const sameActiveChar = Boolean(activeChar?.avatar && ch.avatar && activeChar.avatar === ch.avatar);
    const stChat = sameActiveChar
        ? (Array.isArray(ctx?.chat) ? ctx.chat : [])
            .filter(m => m && !m.is_system && String(m.mes || '').trim())
            .slice(-8)
            .map(m => `${m.is_user ? userName : (m.name || charName)}: ${cut(m.mes, 220)}`)
        : [];

    return { userName, charName, desc, pers, scen, persona, recentMain, stChat };
}

const STORY_RULES = `Ты — сценарист и ИИ-ведущий интерактивной текстовой ролевой в мессенджере «Связь».
Вокруг мира главного персонажа разворачивается живая история, а его знакомые, коллеги, свидетели или соперники (НПС) пишут игроку напрямую.

ПРАВИЛА СЮЖЕТА И ПЕРСОНАЖЕЙ:
1. НИКАКИХ ИЗБИТЫХ ШАБЛОНОВ: не придумывай безымянного «Неизвестного» у подъезда/под окнами и фраз вроде «погаси свет в комнате», если сам игрок об этом не просил.
2. Давай каждому НПС настоящее имя и/или правдоподобную роль/позывной под сеттинг карточки (коллега по службе, лаборант, сосед, журналист, техник, старая подруга), конкретный мотив ("secret") и внятное досье ("bio").
3. Завязка ("hook"), цель главы ("objective") и план Мастера ("gm_notes": 3 акта — завязка, поворот, развязка) должны опираться на профессию, окружение и мир главного персонажа.
4. "messages" — ТОЛЬКО живая прямая речь от 1-го лица от имени этого НПС. Никаких *звёздочек*, (скобок), «Имя:», авторского текста от 3-го лица и <think>.
5. По умолчанию НПС НЕ читает личный чат игрока с главным персонажем ("knows_main_chat": false), если по сюжету у него нет прослушки или доступа.

Отвечай строго ОДНИМ валидным JSON-объектом без лишнего текста:
{
  "title": "Яркое название истории",
  "hook": "2–3 предложения завязки, вплетённой в мир персонажа",
  "objective": "Конкретная ближайшая цель игрока в 1-м предложении",
  "chapter": 1,
  "tension": 35,
  "gm_notes": "План на 3 акта: завязка -> конфликт/поворот -> развязка",
  "new_clues": ["Первая конкретная деталь или зацепка"],
  "npc": {
    "id": "latinskij_id",
    "name": "Имя Фамилия или Позывной",
    "role": "Конкретная роль в мире персонажа",
    "bio": "1 предложение: кто этот человек и откуда знает героя/игрока",
    "secret": "Скрытый мотив или тайна НПС для Мастера",
    "status": "в сети",
    "knows_main_chat": false
  },
  "secondary_npc": {
    "id": "latinskij_id_2",
    "name": "Второй участник истории (по желанию)",
    "role": "Его роль",
    "bio": "Кто он и зачем может понадобиться позже",
    "secret": "Его скрытый интерес",
    "status": "был(а) недавно",
    "knows_main_chat": false
  },
  "messages": [
    "Естественное первое сообщение от 1-го лица",
    "Второе живое сообщение от 1-го лица с конкретным поводом для переписки"
  ],
  "choices": ["Вариант ответа 1", "Вариант ответа 2", "Вариант ответа 3"]
}`;

const NPC_REPLY_RULES = `Ты отыгрываешь живого НПС в личной переписке на телефоне.
Пиши ИСКЛЮЧИТЕЛЬНО от 1-го лица так, как этот человек сам печатает в мессенджере.
СТРОГАЯ ИЗОЛЯЦИЯ ЗНАНИЙ: ты знаешь ТОЛЬКО вашу переписку с игроком, сообщения, которые игрок сам переслал тебе (помечены [Переслано от ...]), свою роль и тайну. Ты НЕ знаешь, о чём игрок переписывается в других чатах, пока тебе не перешлют или не расскажут!
Запрещено: авторское описание от 3-го лица, *звёздочки*, (скобки), префиксы «Имя:» и <think>.
Отвечай строго одним валидным JSON-объектом:
{
  "objective": "Обновлённая цель главы (если изменилась, иначе пустая строка)",
  "tension": 45,
  "new_clues": [],
  "messages": ["Короткое сообщение 1 от 1-го лица", "Короткое сообщение 2 от 1-го лица"],
  "choices": ["Вариант ответа 1", "Вариант ответа 2", "Вариант ответа 3"]
}`;

function cleanNpcMessage(rawText, npcName = '') {
    let s = String(rawText || '')
        .replace(/<(?:think|thought|reasoning|ooc)\b[^>]*>[\s\S]*?<\/\s*(?:think|thought|reasoning|ooc)\s*>/gi, '')
        .replace(/<(?:think|thought|reasoning)\b[^>]*>[\s\S]*$/gi, '')
        .replace(/^\s*(?:[-•]\s+|\*\s{2,}|\d+\.\s+)/u, '')
        .replace(/^(?:(?:среди\s+ночи|поздно\s+ночью|внезапно|вдруг|через\s+минуту|на\s+телефон[^:\n]*|новое\s+)?(?:сообщение|смс|sms|письмо|весть|ответ)\s+(?:от|для|на)\s+[^:\n]{1,50}\s*:\s*)/iu, '')
        .replace(/^[^:\n]{1,50}(?:приходит|пришло|присылает|отправляет)\s+(?:сообщение|смс|письмо)[^:\n]*:\s*/iu, '')
        .trim();
    if (npcName) {
        const esc = npcName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        s = s.replace(new RegExp(`^(?:\\*\\*${esc}\\s*:\\*\\*|${esc}\\s*:)\\s*`, 'i'), '').trim();
    }
    s = s.replace(/\*([^*\n]{1,160})\*/g, '').replace(/^\([^()\n]{2,120}\)\s*/gm, '').replace(/\s{2,}/g, ' ').trim();
    if ((s.startsWith('«') && s.endsWith('»')) || (s.startsWith('"') && s.endsWith('"'))) {
        s = s.slice(1, -1).trim();
    }
    if (!s || /^[\p{P}\s]+$/u.test(s) || isCorruptRawJsonText(s)) return '';
    return s;
}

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

    const user = `${contextParts.filter(Boolean).join('\n\n')}\n\nЗапусти увлекательную, небанальную историю вокруг ${digest.charName}: придумай живого первого контакта с настоящим именем/позывным, его досье и скрытый мотив, цель главы, интригующую первую улику, 2–3 живых сообщения от 1-го лица (и опционально второго персонажа истории в secondary_npc) и 3 разных варианта ответа.`;
    return [
        { role: 'system', content: STORY_RULES },
        { role: 'user', content: user },
    ];
}

function formatNpcMsgForPrompt(m, userName, npcName) {
    const speaker = m.isUser ? userName : npcName;
    const fwd = m.forward?.text
        ? `[Переслано от ${m.forward.from}${m.forward.role ? ` (${m.forward.role})` : ''}: «${m.forward.text}»]\n`
        : '';
    return `${speaker}: ${fwd}${m.text || ''}`.trim();
}

export function buildNpcReplyPrompt(story, npc, digest, userText, forward = null) {
    const npcHistory = (npc.messages || []).slice(-16).map(m => formatNpcMsgForPrompt(m, digest.userName, npc.name)).join('\n');
    const clues = (story.clues || []).map(c => `- ${c.text}`).join('\n');
    // Строгая изоляция: главный чат даём ТОЛЬКО если сюжет прямо дал НПС к нему доступ (например прослушка).
    const mainTail = npc.knowsMainChat ? digest.recentMain.slice(-5).join('\n') : '';
    const g = genreMeta(story.genre);
    const fwdNow = forward?.text
        ? `[Игрок переслал сообщение от ${forward.from}${forward.role ? ` (${forward.role})` : ''}: «${forward.text}»]\n`
        : '';

    const user = [
        `Жанр: ${g.name}. Сюжет: "${story.title}" (Глава ${story.chapter}, напряжение ${story.tension}/100).`,
        story.hook ? `Завязка: ${story.hook}` : '',
        story.objective ? `Текущая цель главы: ${story.objective}` : '',
        story.gmNotes ? `План Мастера: ${story.gmNotes}` : '',
        clues ? `Известные улики:\n${clues}` : '',
        mainTail ? `Особый контекст (доступ НПС к переписке с ${digest.charName}):\n${mainTail}` : '',
        `Ты играешь за НПС: ${npc.name} (${npc.role}).`,
        npc.bio ? `Досье: ${npc.bio}` : '',
        npc.secret ? `Твоя скрытая мотивация / тайна: ${npc.secret}` : '',
        npcHistory ? `Ваша личная переписка с ${npc.name}:\n${npcHistory}` : '',
        `Новое сообщение игрока (${digest.userName}): ${fwdNow}${userText}`,
        `Ответь от лица ${npc.name} 1–3 живыми сообщениями от 1-го лица (опираясь ТОЛЬКО на то, что ${npc.name} знает или ему переслали), при необходимости обнови цель/улики и предложи 2–3 новых варианта ответа.`,
    ].filter(Boolean).join('\n\n');

    return [
        { role: 'system', content: NPC_REPLY_RULES },
        { role: 'user', content: user },
    ];
}

export function buildStoryEventPrompt(story, digest, reason = 'mid_chat') {
    const g = genreMeta(story.genre);
    const existingNpcs = (story.npcs || []).map(n => `- ${n.name} (id: ${n.id}, ${n.role}${n.bio ? `, ${n.bio}` : ''}${n.secret ? ` | тайна: ${n.secret}` : ''})`).join('\n');
    const clues = (story.clues || []).map(c => `- ${c.text}`).join('\n');
    const hasListener = (story.npcs || []).some(n => n.knowsMainChat);
    const mainTail = hasListener ? digest.recentMain.slice(-5).join('\n') : '';
    const reasonText = reason === 'silence'
        ? `Игрок давно не отвечает. Существующий или новый контакт истории делает осмысленный сюжетный шаг: присылает новую зацепку, срочную деталь или просьбу.`
        : `Пришло время нового сюжетного поворота! Развей конфликт по плану Мастера: существующий НПС может прислать неожиданную деталь/предупреждение, либо на связь выйдет новый живой участник с настоящим именем и ролью.`;

    const user = [
        `Жанр: ${g.name}. Сюжет: "${story.title || digest.charName}" (Глава ${story.chapter}, напряжение ${story.tension}/100).`,
        story.hook ? `Завязка: ${story.hook}` : '',
        story.objective ? `Текущая цель главы: ${story.objective}` : '',
        story.gmNotes ? `План Мастера: ${story.gmNotes}` : '',
        clues ? `Улики:\n${clues}` : '',
        existingNpcs ? `Персонажи истории:\n${existingNpcs}` : '',
        mainTail ? `Особый канал (доступ к чату с ${digest.charName}):\n${mainTail}` : '',
        `СОБЫТИЕ: ${reasonText}`,
    ].filter(Boolean).join('\n\n');

    return [
        { role: 'system', content: STORY_RULES },
        { role: 'user', content: user },
    ];
}

export function parseStoryPacket(raw, fallbackNpcName = 'Контакт') {
    const json = extractJson(raw) || salvageStoryFields(raw);
    if (!json) {
        const stripped = String(raw || '')
            .replace(/<(?:think|thought|reasoning|ooc)\b[^>]*>[\s\S]*?<\/\s*(?:think|thought|reasoning|ooc)\s*>/gi, '')
            .replace(/<(?:think|thought|reasoning)\b[^>]*>[\s\S]*$/gi, '')
            .trim();
        // Никогда не пропускаем обломки JSON ("title", "hook", фигурные/квадратные скобки) в экранные пузыри чата
        const fallbackMsgs = isCorruptRawJsonText(stripped) || stripped.startsWith('{') || stripped.startsWith('[')
            ? []
            : stripped.split(/\n{2,}/).map(chunk => cleanNpcMessage(chunk, fallbackNpcName)).filter(Boolean);
        return {
            title: '',
            hook: '',
            objective: '',
            chapter: null,
            tension: null,
            gmNotes: '',
            newClues: [],
            npc: { id: 'npc_main', name: fallbackNpcName, role: 'Контакт', bio: '', secret: '', status: 'в сети', knowsMainChat: false },
            secondaryNpc: null,
            messages: fallbackMsgs,
            choices: [],
        };
    }
    const npcRaw = json.npc && typeof json.npc === 'object' ? json.npc : {};
    const npcName = String(npcRaw.name || json.npc_name || fallbackNpcName).trim() || fallbackNpcName;
    const rawId = String(npcRaw.id || npcName).trim().toLowerCase().replace(/[^a-zа-яё0-9_]+/gi, '_');
    const msgsRaw = Array.isArray(json.messages)
        ? json.messages.map(m => (typeof m === 'string' ? m : String(m?.text || '')))
        : (typeof json.message === 'string' && json.message.trim() ? [json.message] : []);
    const msgs = msgsRaw.map(m => cleanNpcMessage(m, npcName)).filter(Boolean);

    const secRaw = json.secondary_npc && typeof json.secondary_npc === 'object' && json.secondary_npc.name ? json.secondary_npc : null;
    const secondaryNpc = secRaw ? {
        id: String(secRaw.id || secRaw.name).trim().toLowerCase().replace(/[^a-zа-яё0-9_]+/gi, '_') || 'npc_2',
        name: String(secRaw.name).trim(),
        role: String(secRaw.role || 'Участник').trim(),
        bio: String(secRaw.bio || '').trim(),
        secret: String(secRaw.secret || '').trim(),
        status: String(secRaw.status || 'был(а) недавно').trim(),
        knowsMainChat: Boolean(secRaw.knows_main_chat),
    } : null;

    return {
        title: String(json.title || '').trim(),
        hook: String(json.hook || '').trim(),
        objective: String(json.objective || '').trim(),
        chapter: json.chapter != null ? Math.max(1, Math.min(999, Number(json.chapter) || 1)) : null,
        tension: json.tension != null ? Math.max(0, Math.min(100, Number(json.tension) || 25)) : null,
        gmNotes: String(json.gm_notes || '').trim(),
        newClues: Array.isArray(json.new_clues) ? json.new_clues.map(c => String(c || '').trim()).filter(Boolean) : [],
        npc: {
            id: rawId || 'npc_1',
            name: npcName,
            role: String(npcRaw.role || json.npc_role || 'Собеседник').trim(),
            bio: String(npcRaw.bio || '').trim(),
            secret: String(npcRaw.secret || '').trim(),
            status: String(npcRaw.status || 'в сети').trim(),
            knowsMainChat: Boolean(npcRaw.knows_main_chat),
        },
        secondaryNpc,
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
    if (packet.objective) next.objective = packet.objective;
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
            bio: packet.npc.bio,
            secret: packet.npc.secret,
            knowsMainChat: packet.npc.knowsMainChat,
            color: NPC_COLORS[next.npcs.length % NPC_COLORS.length],
            status: packet.npc.status,
            unread: 0,
            messages: [],
            choices: [],
        }, next.npcs.length);
        next.npcs.push(npc);
    } else {
        if (packet.npc.role) npc.role = packet.npc.role;
        if (packet.npc.bio && !npc.bio) npc.bio = packet.npc.bio;
        if (packet.npc.secret && !npc.secret) npc.secret = packet.npc.secret;
        if (packet.npc.knowsMainChat) npc.knowsMainChat = true;
        if (packet.npc.status) npc.status = packet.npc.status;
    }

    if (packet.secondaryNpc?.name) {
        const sn = packet.secondaryNpc;
        const exists = next.npcs.some(n => n.id === sn.id || n.name.toLowerCase() === sn.name.toLowerCase());
        if (!exists) {
            const addedSec = normalizeNpc({
                id: sn.id,
                name: sn.name,
                role: sn.role,
                bio: sn.bio,
                secret: sn.secret,
                knowsMainChat: sn.knowsMainChat,
                color: NPC_COLORS[next.npcs.length % NPC_COLORS.length],
                status: sn.status,
                unread: 0,
                messages: [],
                choices: [],
            }, next.npcs.length);
            if (addedSec) next.npcs.push(addedSec);
        }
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

export function appendUserNpcMessage(story, npcId, userName, text, forward = null) {
    const next = normalizeStory(story, story?.avatar, story?.charName);
    const npc = next.npcs.find(n => n.id === npcId);
    if (!npc) return { story: next, message: null };
    const message = {
        id: uid('nu'),
        isUser: true,
        name: userName || 'Вы',
        text: String(text || '').trim(),
        ...(forward?.text && {
            forward: {
                from: String(forward.from || 'Контакт'),
                ...(forward.role && { role: String(forward.role) }),
                text: String(forward.text),
            },
        }),
        ts: Date.now(),
    };
    npc.messages.push(message);
    npc.choices = [];
    npc.unread = 0;
    next.updatedAt = Date.now();
    return { story: next, npc, message };
}

export function deleteNpcMessage(story, npcId, msgId) {
    const next = normalizeStory(story, story?.avatar, story?.charName);
    const npc = next.npcs.find(n => n.id === npcId);
    if (!npc) return next;
    npc.messages = npc.messages.filter(m => m.id !== msgId);
    next.updatedAt = Date.now();
    return next;
}

export function clearNpcMessages(story, npcId) {
    const next = normalizeStory(story, story?.avatar, story?.charName);
    const npc = next.npcs.find(n => n.id === npcId);
    if (!npc) return next;
    npc.messages = [];
    npc.choices = [];
    npc.unread = 0;
    next.updatedAt = Date.now();
    return next;
}

export function removeNpc(story, npcId) {
    const next = normalizeStory(story, story?.avatar, story?.charName);
    next.npcs = next.npcs.filter(n => n.id !== npcId);
    next.updatedAt = Date.now();
    return next;
}

export function totalStoryUnread(story) {
    return (story?.npcs || []).reduce((sum, n) => sum + (Number(n.unread) || 0), 0);
}
