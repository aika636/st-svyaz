// Чистая логика сюжетного режима для конкретного персонажа: жанры, состояние, НПС и промпты Мастера.

import { countProactive } from './proactive.js';
import { photoParagraphs, splitPhotoTag, stripServiceBlocks } from './reply.js';
import { normalizeReplyChoices, REPLY_CHOICES_RULE } from './reply-choices.js';
import { PHOTO_DESCRIPTION_RULES } from './character-photo.js';
import { advanceStoryGraph, currentStoryScene, normalizeGraphState, readPacketSignals, STORY_GRAPH_VERSION, visibleStoryCounters } from './story-graph.js';

const MINUTE_MS = 60_000;
const MAX_MODEL_PACKET_LENGTH = 65_536;
export const MAX_CUSTOM_ENDING_LENGTH = 300;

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
        id: 'wilderness',
        name: 'Выживание',
        desc: 'Лес, остров, место крушения — вода, огонь, укрытие и редкая связь',
        tone: 'Пиши о выживании после крушения или катастрофы, в лесу, тайге или на необитаемом острове. '
            + 'Сосредоточь сюжет на месте бедствия и пути к спасению. За пределами района бедствия мир живёт обычной жизнью. '
            + 'Учитывай заряд телефона, запасы воды и еды, тепло, погоду, травмы и трудности ориентирования. '
            + 'Вводи других выживших и спасателей как НПС. Они выходят на связь редко, звонки и переписка могут обрываться.',
        theme: 'f2f',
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
        id: 'missing_people',
        name: 'Пропажа людей',
        desc: 'Поиск пропавшего, последние сообщения, свидетели и версии',
        tone: 'Пиши сдержанно и тревожно. Восстанавливай последние контакты и маршрут пропавшего, сверяй показания и проверяй конкурирующие версии по уликам.',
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
    wilderness: [
        'После крушения в тайге Вера пишет с промокшего телефона: у неё повреждена нога, а метель заметает следы',
        'Миша выбрался на другой берег необитаемого острова и просит помочь перенести запас воды до прилива',
        'После оползня спасательница Аня просит прислать ориентир до темноты, пока телефон ещё ловит сеть',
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
    missing_people: [
        'Вера присылает последнее сообщение пропавшего брата: он просил встретить его у остановки, которую закрыли месяц назад',
        'Два свидетеля уверены, что видели пропавшую в одно время в разных концах города',
        'В журнале дежурного появилась запись о возвращении пропавшего, но дежурный утверждает, что ничего не писал',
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
    return STORY_GENRES.find(g => g.id === (id === 'duskwood' ? 'thriller' : id)) || STORY_GENRES[0];
}

export function emptyStory(avatar = '', charName = '') {
    return {
        version: 1,
        avatar: String(avatar || ''),
        charName: String(charName || ''),
        mode: 'normal', // 'normal' | 'story'
        genre: 'horror',
        scenarioId: '',
        restorationId: '',
        npcPhotoSpend: [],
        title: '',
        hook: '',
        customEnding: '',
        objective: '',
        chapter: 1,
        chapterTitle: '',
        tension: 25,
        lethalMode: true,
        playerDead: false,
        deathTitle: '',
        deathReason: '',
        tasks: [],
        twists: [],
        endings: [],
        nextHint: '',
        checkpoints: [],
        autoNpcEvents: true,
        suggestReplies: true,
        autoNpcSilenceMin: 5,
        clues: [],
        gmNotes: '',
        npcs: [],
        mainTurnCounter: 0,
        updatedAt: 0,
    };
}

const VALID_NPC_STATES = new Set(['active', 'restricted', 'blocked', 'dead']);
const VALID_WILLINGNESS = new Set(['eager', 'normal', 'reluctant', 'hostile']);
const MAX_CHECKPOINTS = 5;

function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readText(value) {
    return typeof value === 'string' ? value.trim() : '';
}

export function normalizeCustomEnding(value) {
    return readText(value).slice(0, MAX_CUSTOM_ENDING_LENGTH).trimEnd();
}

function readTextList(value) {
    return Array.isArray(value) ? value.map(readText).filter(Boolean) : [];
}

function readNumber(value, fallback) {
    if (typeof value !== 'number' && !readText(value)) return fallback;
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
}

function storyFields(raw, base) {
    const result = { ...base };
    for (const key of Object.keys(base)) {
        if (Object.hasOwn(raw, key)) result[key] = raw[key];
    }
    return result;
}

export function canStartStoryEvent(story, { reason, now, hidden, history, limit = Infinity, retry = false }) {
    if (story.mode !== 'story' || story.playerDead || story.graph) return false;
    if (reason === 'manual') return true;
    const spent = history ? countProactive(history, now) : 0;
    if (!story.autoNpcEvents || spent >= limit) return false;
    if (reason !== 'silence') return true;
    if (hidden) return false;
    if (retry) return true;

    let lastUserAt = history?.lastUserAt ?? 0;
    for (const npc of story.npcs) {
        for (const message of npc.messages) {
            if (message.isUser) lastUserAt = Math.max(lastUserAt, message.ts);
        }
    }
    const lastAutomaticAt = history?.ledger.storyEventAt ?? 0;
    if (lastAutomaticAt && lastUserAt <= lastAutomaticAt) return false;
    const lastActivityAt = Math.max(story.updatedAt, lastUserAt);
    return lastActivityAt > 0 && now - lastActivityAt >= story.autoNpcSilenceMin * MINUTE_MS;
}

export function storyPromptFields(story) {
    return {
        mode: story?.mode === 'story' ? 'story' : 'normal',
        playerDead: story?.playerDead === true,
        title: readText(story?.title),
        chapter: Math.max(1, Math.min(999, Math.trunc(readNumber(story?.chapter, 1)))),
        chapterTitle: readText(story?.chapterTitle),
        objective: readText(story?.objective),
    };
}

export function normalizeStory(raw, avatar = '', charName = '') {
    const base = emptyStory(avatar, charName);
    if (!isRecord(raw)) return base;
    const out = storyFields(raw, base);
    Object.assign(out, storyPromptFields(out));
    out.avatar = base.avatar || readText(out.avatar);
    out.charName = base.charName || readText(out.charName);
    const genre = genreMeta(out.genre);
    out.genre = genre.id === 'normal' && out.genre !== 'normal' ? base.genre : genre.id;
    for (const key of ['scenarioId', 'hook', 'nextHint', 'deathTitle', 'deathReason', 'gmNotes']) {
        out[key] = readText(out[key]);
    }
    out.restorationId = readText(out.restorationId);
    out.npcPhotoSpend = Array.isArray(out.npcPhotoSpend) ? out.npcPhotoSpend
        .filter(entry => typeof entry?.attemptId === 'string' && entry.attemptId
            && (Number.isFinite(entry.chargedAt ?? entry.generatedAt) || Number.isFinite(entry.startedAt)))
        .map(entry => {
            const chargedAt = entry.chargedAt ?? entry.generatedAt;
            return Number.isFinite(chargedAt) ? { attemptId: entry.attemptId, chargedAt }
                : { attemptId: entry.attemptId, startedAt: entry.startedAt };
        }) : [];
    out.lethalMode = out.lethalMode !== false;
    out.tension = Math.max(0, Math.min(100, readNumber(out.tension, base.tension)));
    out.autoNpcEvents = out.autoNpcEvents !== false;
    out.suggestReplies = out.suggestReplies !== false;
    out.customEnding = out.scenarioId ? '' : normalizeCustomEnding(out.customEnding);
    out.autoNpcSilenceMin = Math.max(1, Math.min(180, readNumber(out.autoNpcSilenceMin, base.autoNpcSilenceMin)));
    out.tasks = Array.isArray(out.tasks)
        ? out.tasks.map((task, index) => ({
            id: readText(task?.id) || `task_${index}`,
            text: readText(typeof task === 'string' ? task : task?.text),
            done: task?.done === true,
        })).filter(task => task.text)
        : [];
    out.twists = readTextList(out.twists);
    out.endings = readTextList(out.endings);
    out.clues = Array.isArray(out.clues)
        ? out.clues.map((clue, index) => ({
            id: readText(clue?.id) || `clue_${index}`,
            text: readText(typeof clue === 'string' ? clue : clue?.text),
        })).filter(clue => clue.text)
        : [];
    out.npcs = Array.isArray(out.npcs)
        ? out.npcs.map((n, i) => normalizeNpc(n, i)).filter(Boolean)
        : [];
    if (raw.version === STORY_GRAPH_VERSION && isRecord(raw.graph)) {
        Object.assign(out, normalizeGraphState(raw, raw.graph));
        out.chapter = Math.max(1, Math.min(Number.MAX_SAFE_INTEGER, Math.trunc(readNumber(raw.chapter, 1))));
        out.autoNpcEvents = false;
        out.twists = [];
        out.endings = [];
    }
    const { npcPhotoSpend, ...snapshotDefaults } = base;
    if (out.graph) {
        Object.assign(snapshotDefaults, {
            sceneId: '', counterValues: {}, flags: [], firedSignals: [], completedTaskIds: [], sceneTurns: 0, ending: null,
        });
    }
    out.checkpoints = Array.isArray(out.checkpoints)
        ? out.checkpoints.filter(cp => isRecord(cp) && isRecord(cp.snapshot))
            .slice(0, MAX_CHECKPOINTS)
            .map((cp, i) => ({
                id: readText(cp.id) || `cp_${i}`,
                label: readText(cp.label) || `Глава ${readNumber(cp.chapter, 1)}`,
                chapter: Math.max(1, readNumber(cp.chapter, 1)),
                ts: readNumber(cp.ts ?? cp.createdAt, Date.now()),
                snapshot: { ...storyFields(cp.snapshot, snapshotDefaults), checkpoints: [] },
            }))
        : [];
    out.mainTurnCounter = Math.max(0, Math.trunc(readNumber(out.mainTurnCounter, 0)));
    out.updatedAt = Math.max(0, readNumber(out.updatedAt, 0));
    return out;
}

function isCorruptRawJsonText(text) {
    const s = readText(text);
    return /"(?:title|hook|gm_notes|new_clues)"\s*:/.test(s) || (/^\s*\{/.test(s) && /"(?:npc|messages|choices)"\s*:/.test(s));
}

function normalizeNpcPhoto(raw) {
    const prompt = readText(raw?.prompt);
    if (!prompt || !['pending', 'ready', 'failed'].includes(raw.state)) return;
    return {
        prompt,
        state: raw.state,
        startedAt: readNumber(raw.startedAt, 0),
        attemptId: readText(raw.attemptId),
        url: raw.state === 'ready' ? readText(raw.url) : '',
        ...(Number.isFinite(raw.chargedAt) && { chargedAt: raw.chargedAt }),
        ...(Number.isFinite(raw.generatedAt) && { generatedAt: raw.generatedAt }),
    };
}

function normalizeNpc(n, idx = 0) {
    if (!isRecord(n)) return null;
    const name = readText(n.name);
    if (!name) return null;
    const id = readText(n.id) || `npc_${idx}_${name.toLowerCase().replace(/[^a-zа-яё0-9]+/gi, '_')}`;
    const state = VALID_NPC_STATES.has(n.state) ? n.state : 'active';
    const rawWill = readText(n.willingness).toLowerCase();
    let storedChoices;
    const messages = Array.isArray(n.messages) ? n.messages.map((message, index) => {
        const text = readText(message?.text);
        const forwarded = readText(message?.forward?.text);
        const photo = message?.isUser !== true && normalizeNpcPhoto(message?.photo);
        if ((!text && !forwarded && !photo) || isCorruptRawJsonText(text)) return null;
        storedChoices = message.choices;
        return {
            id: readText(message.id) || `nm_${index}_${Date.now()}`,
            isUser: message.isUser === true,
            name: readText(message.name) || (message.isUser ? 'Вы' : name),
            text,
            ...(photo && { photo }),
            ...(forwarded && {
                forward: {
                    from: readText(message.forward.from) || 'Контакт',
                    ...(readText(message.forward.role) && { role: readText(message.forward.role) }),
                    text: message.forward.text,
                },
            }),
            ...(message.voice && {
                voice: {
                    state: readText(message.voice.state) || 'done',
                    url: typeof message.voice.url === 'string' && !message.voice.url.startsWith('blob:') ? message.voice.url : '',
                    ext: readText(message.voice.ext) || 'webm',
                },
            }),
            ts: readNumber(message.ts, Date.now()),
        };
    }).filter(Boolean) : [];
    const lastMessage = messages.at(-1);
    if (lastMessage && !lastMessage.isUser && n.lastIgnored !== true) {
        const choices = normalizeReplyChoices(storedChoices ?? n.choices);
        if (choices.length) lastMessage.choices = choices;
    }
    return {
        id,
        name,
        role: readText(n.role) || 'Контакт',
        bio: readText(n.bio),
        secret: readText(n.secret),
        speechStyle: readText(n.speechStyle) || readText(n.speech_style),
        ...(typeof n.voice === 'string' && { voice: readText(n.voice) }),
        willingness: VALID_WILLINGNESS.has(rawWill) ? rawWill : 'normal',
        lastIgnored: n.lastIgnored === true,
        ignoredReason: readText(n.ignoredReason),
        knowsMainChat: n.knowsMainChat === true,
        state,
        stateReason: readText(n.stateReason),
        color: readText(n.color) || NPC_COLORS[idx % NPC_COLORS.length],
        status: state === 'dead' ? 'нет сигнала' : (state === 'blocked' ? 'в чёрном списке' : readText(n.status) || 'в сети'),
        unread: Math.max(0, readNumber(n.unread, 0)),
        messages,
    };
}

function repairJson(jsonStr) {
    let out = '';
    let inString = false;
    let escaped = false;
    const closingAfterComma = /\s*[}\]]/y;
    for (let i = 0; i < jsonStr.length; i += 1) {
        const ch = jsonStr[i];
        if (escaped) {
            escaped = false;
        } else if (ch === '"') {
            inString = !inString;
        } else if (inString) {
            escaped = ch === '\\';
            if (ch === '\r') continue;
            if (ch === '\n') {
                out += '\\n';
                continue;
            }
        } else if (ch === ',') {
            closingAfterComma.lastIndex = i + 1;
            if (closingAfterComma.test(jsonStr)) continue;
        }
        out += ch;
    }
    return out;
}

export function extractJson(raw) {
    if (typeof raw !== 'string' || raw.length > MAX_MODEL_PACKET_LENGTH) return null;
    return parseJsonObject(stripServiceBlocks(raw));
}

function parseJsonObject(text) {
    const tryParse = s => {
        try { return JSON.parse(s); } catch { return null; }
    };
    const direct = tryParse(text);
    if (isRecord(direct)) return direct;
    if (Array.isArray(direct)) return null;
    let start = -1;
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (!depth) {
            if (ch === '{') {
                start = i;
                depth = 1;
            }
            continue;
        }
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
                const parsed = tryParse(candidate) ?? tryParse(repairJson(candidate));
                if (isRecord(parsed)) return parsed;
            }
        }
    }
    return null;
}

export function parseMainStoryReply(raw) {
    if (typeof raw !== 'string') return { text: '', choices: [] };
    const text = stripServiceBlocks(raw);
    const json = raw.length <= MAX_MODEL_PACKET_LENGTH ? parseJsonObject(text) : null;
    if (json && Object.hasOwn(json, 'messages')) {
        return { text: readTextList(json.messages).join('\n\n'), choices: normalizeReplyChoices(json.choices) };
    }
    // У оборванного пакета показываем только целые реплики.
    if (looksLikeJson(text) && /"(?:messages|choices)"\s*:/.test(text)) {
        return { text: salvageArrayField(text.slice(0, MAX_MODEL_PACKET_LENGTH), 'messages').join('\n\n'), choices: [] };
    }
    return { text, choices: [] };
}

function looksLikeJson(text) {
    return /^(?:\s*```\s*json\b|\s*(?:```\s*)?[\[{])/i.test(text) || isCorruptRawJsonText(text);
}

function unescapeJsonFragment(str) {
    return String(str || '')
        .replace(/\\n/g, '\n')
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, '\\')
        .trim();
}

function salvageArrayField(raw, fieldName) {
    const opening = new RegExp(`"${fieldName}"\\s*:\\s*\\[`, 'i').exec(raw);
    if (!opening) return [];
    const stringItem = /\s*"((?:[^"\\]|\\.)*)"\s*,?/y;
    stringItem.lastIndex = opening.index + opening[0].length;
    const items = [];
    let hit;
    while ((hit = stringItem.exec(raw)) !== null) {
        const val = unescapeJsonFragment(hit[1]);
        if (val) items.push(val);
    }
    return items;
}

function salvageSignals(text) {
    const tokens = /"(?:[^"\\]|\\[\s\S])*(?:"|\\?$)|[{}\[\]]/g;
    const arrayOpening = /\s*:\s*\[/y;
    let depth = 0;
    let start = -1;
    let rootObject = false;
    for (const token of text.matchAll(tokens)) {
        const [value] = token;
        if (value === '{' || value === '[') {
            if (depth === 0) rootObject = value === '{';
            depth++;
        } else if (value === '}' || value === ']') {
            depth--;
            if (depth !== 1 || value !== ']' || start === -1) continue;
            try {
                return JSON.parse(repairJson(text.slice(start, token.index + 1)));
            } catch {
                return [];
            }
        } else if (rootObject && depth === 1 && value === '"signals"') {
            arrayOpening.lastIndex = token.index + value.length;
            if (arrayOpening.test(text)) start = arrayOpening.lastIndex - 1;
        }
    }
    return [];
}

function salvageStoryFields(text) {
    const boolField = name => {
        const m = text.match(new RegExp(`"${name}"\\s*:\\s*(true|false)`, 'i'));
        return m ? m[1].toLowerCase() === 'true' : false;
    };
    const messages = salvageArrayField(text, 'messages');
    const noReply = boolField('no_reply');
    if (!messages.length && !noReply) return null;
    const strField = name => {
        const m = text.match(new RegExp(`"${name}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`, 'i'));
        return m ? unescapeJsonFragment(m[1]) : '';
    };
    return {
        title: strField('title'),
        hook: strField('hook'),
        objective: strField('objective'),
        chapter_title: strField('chapter_title'),
        next_hint: strField('next_hint'),
        gm_notes: strField('gm_notes'),
        tasks: salvageArrayField(text, 'tasks'),
        new_tasks: salvageArrayField(text, 'new_tasks'),
        completed_tasks: salvageArrayField(text, 'completed_tasks'),
        completed_task_ids: salvageArrayField(text, 'completed_task_ids'),
        new_clues: salvageArrayField(text, 'new_clues'),
        npc_state: strField('npc_state'),
        npc_state_reason: strField('npc_state_reason'),
        no_reply: noReply,
        ignored_reason: strField('ignored_reason'),
        player_dead: boolField('player_dead'),
        death_title: strField('death_title'),
        death_reason: strField('death_reason'),
        trigger_call: boolField('trigger_call'),
        call_opening: strField('call_opening'),
        npc: {
            id: strField('id'),
            name: strField('name') || strField('npc_name'),
            role: strField('role') || strField('npc_role'),
            bio: strField('bio'),
            secret: strField('secret'),
            speech_style: strField('speech_style'),
            willingness: strField('willingness'),
            status: strField('status'),
        },
        messages,
        choices: salvageArrayField(text, 'choices'),
        signals: salvageSignals(text),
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
Вокруг мира главного персонажа разворачивается живая пошаговая история с главами, конкретными заданиями, наводками, реальным риском и последствиями.

ПРАВИЛА СЮЖЕТА, ЗАДАНИЙ И ПЕРСОНАЖЕЙ:
1. НИКАКИХ ИЗБИТЫХ ШАБЛОНОВ: не придумывай безымянного «Неизвестного» у подъезда/под окнами и фраз вроде «погаси свет в комнате», если сам игрок об этом не просил.
2. Давай каждому НПС настоящее имя и/или правдоподобную роль/позывной под сеттинг карточки, конкретный мотив ("secret") и досье ("bio").
3. Завязка и структура: веди игрока! Чётко формулируй название главы ("chapter_title"), главную цель ("objective"), 2–3 выполнимых шага в "tasks" (например: "Сверить фото из архива у Виктора", "Выяснить, кто передал конверт") и понятную наводку "next_hint" («что сделать прямо сейчас»).
4. "messages" — ТОЛЬКО живая прямая речь от 1-го лица от имени этого НПС. Пиши как реальный человек в телефоне: с разговорными словечками, сленгом, крепкими словечками/матами (там, где это естественно для роли, характера и нервов) и индивидуальной манерой письма ("speech_style" — например, «коротко, с маленькой буквы, без смайлов», «вежливо и подробно», «дёргано, сленг, опечатки в панике»). Никаких *звёздочек*, (скобок), «Имя:», авторского текста от 3-го лица и <think>.
5. Варьируй число сообщений в "messages" от 1 до 5 в зависимости от ситуации (от 1 сухой реплики до 4–5 быстрых сообщений на эмоциях/панике). При высоком напряжении (tension >= 60) или спешке допускай 1–2 живые опечатки.
6. Не все НПС горят желанием болтать: задавай "willingness" ("eager"|"normal"|"reluctant"|"hostile"). Если контакт не хочет говорить или отмораживается, он может проигнорировать игрока ("no_reply": true, "ignored_reason": "прочитал и молчит", "messages": []) — тогда игрок может дожать его пересылкой улики или звонком.
7. По умолчанию НПС НЕ читает личный чат игрока с главным персонажем ("knows_main_chat": false), если по сюжету у него нет прослушки/доступа.
8. Если включён режим последствий, резкие повороты могут менять статус НПС ("npc_state": "active"|"restricted"|"blocked"|"dead"), вызывать срочный звонок ("trigger_call": true, "call_opening": "первая реплика в трубке") или при смертельно опасной ошибке игрока приводить к гибели ("player_dead": true).

Отвечай строго ОДНИМ валидным JSON-объектом без лишнего текста:
{
  "title": "Яркое название истории",
  "hook": "2–3 предложения завязки, вплетённой в мир персонажа",
  "chapter": 1,
  "chapter_title": "Короткое название главы",
  "objective": "Главная цель этой главы в 1-м предложении",
  "tasks": ["Шаг 1", "Шаг 2"],
  "completed_tasks": [],
  "new_tasks": [],
  "next_hint": "Конкретная наводка игроку: у кого спросить или что проверить дальше",
  "tension": 35,
  "gm_notes": "План на 3 акта: завязка -> поворот -> развязка",
  "new_clues": ["Первая конкретная деталь или зацепка"],
  "npc": {
    "id": "latinskij_id",
    "name": "Имя Фамилия или Позывной",
    "role": "Конкретная роль в мире персонажа",
    "bio": "1 предложение: кто этот человек и откуда знает героя/игрока",
    "secret": "Скрытый мотив или тайна НПС для Мастера",
    "speech_style": "Индивидуальная манера письма (регистр, словечки, сленг/мат, темп)",
    "willingness": "normal",
    "status": "в сети",
    "knows_main_chat": false
  },
  "secondary_npc": {
    "id": "latinskij_id_2",
    "name": "Второй участник истории (по желанию)",
    "role": "Его роль",
    "bio": "Кто он и зачем может понадобиться позже",
    "secret": "Его скрытый интерес",
    "speech_style": "Совершенно другая манера письма (например, сухо и настороженно)",
    "willingness": "reluctant",
    "status": "был(а) недавно",
    "knows_main_chat": false
  },
  "npc_state": "active",
  "npc_state_reason": "",
  "no_reply": false,
  "ignored_reason": "",
  "player_dead": false,
  "death_title": "",
  "death_reason": "",
  "trigger_call": false,
  "call_opening": "",
  "messages": [
    "Естественное первое сообщение от 1-го лица",
    "Второе живое сообщение от 1-го лица с конкретным поводом для переписки"
  ]
}`;

function npcReplyRules(isGraph) {
    const plotRule = isGraph ? '' : '\n- Если игрок выполнил текущее задание из списка, укажи его текст в "completed_tasks", добавь при необходимости следующий шаг в "new_tasks", обнови "next_hint" и двигай "chapter" вперёд при переходе к новому этапу.';
    const plotFields = isGraph ? '\n  "signals": [],' : `
  "chapter": 1,
  "chapter_title": "",
  "objective": "",
  "completed_tasks": [],
  "new_tasks": [],
  "next_hint": "Короткая наводка игроку (если обновилась)",`;
    const callRule = isGraph ? '' : '\n- Если ситуация требует срочно поговорить голосом — поставь "trigger_call": true и первую реплику в "call_opening".';
    const callFields = isGraph ? '' : '\n  "trigger_call": false,\n  "call_opening": "",';
    return `Ты отыгрываешь живого НПС в личной переписке на телефоне и ведёшь пошаговый интерактивный сюжет.
Пиши ИСКЛЮЧИТЕЛЬНО от 1-го лица так, как этот человек сам печатает в мессенджере — живо, естественно, со своими речевыми оборотами, словечками, сленгом и матами (если это подходит его характеру и ситуации).
Обязательно соблюдай его манеру письма (пунктуация, регистр, короткие или длинные фразы) и готовность к разговору:
- При сильном стрессе, страхе, злости или спешке допускай 1–2 естественные опечатки в словах и сбивчивый ритм.
- Варьируй число сообщений от 1 до 5 (от 1 сухого ответа до 4–5 быстрых сообщений подряд в панике или споре).
- Если НПС по характеру не хочет говорить ("reluctant"/"hostile"), а игрок не привёл веский аргумент/улику — он может отвечать резко/односложно или вообще проигнорировать ("no_reply": true, "ignored_reason": "прочитал(а) и не ответил(а)", "messages": []). Тогда игрок сможет переслать доказательство или позвонить ему!
СТРОГАЯ ИЗОЛЯЦИЯ ЗНАНИЙ: ты знаешь ТОЛЬКО вашу переписку с игроком, сообщения, которые игрок сам переслал тебе (помечены [Переслано от ...]), свою роль и тайну. Ты НЕ знаешь личные чаты игрока с другими персонажами, пока тебе не перешлют или не расскажут!
ПРАВИЛА РАЗВИЛОК И ПОСЛЕДСТВИЙ:${plotRule}
- Если статус НПС "restricted" (полублокировка), отвечай сухо, настороженно и не доверяй сразу.
- Если игрок нарывается, предаёт или угрожает, переведи "npc_state" в "restricted" или "blocked" (с причиной в "npc_state_reason"). Если по сюжету на НПС напали насмерть — "dead".
- Если в опасной ситуации игрок выбирает заведомо самоубийственный/фатальный шаг (при включённом режиме последствий) — ставь "player_dead": true, "death_title" и яркое описание финала в "death_reason".${callRule}
Запрещено: авторское описание от 3-го лица, *звёздочки*, (скобки), префиксы «Имя:» и <think>.
Отвечай строго одним валидным JSON-объектом:
{${plotFields}
  "tension": 45,
  "new_clues": [],
  "npc_state": "active",
  "npc_state_reason": "",
  "no_reply": false,
  "ignored_reason": "",
  "player_dead": false,
  "death_title": "",
  "death_reason": "",${callFields}
  "messages": ["Живое сообщение 1 от 1-го лица"]
}`;
}

function cleanNpcMessage(rawText, npcName = '') {
    let s = stripServiceBlocks(String(rawText || ''))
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

function storyReplyChoicesRule(enabled) {
    return enabled ? REPLY_CHOICES_RULE : 'Поле "choices" пропусти.';
}

function npcPhotoRule(style) {
    if (!style || !Object.hasOwn(PHOTO_DESCRIPTION_RULES, style)) return '';
    return [
        'Живой НПС может изредка прислать фото, когда это уместно по сцене: показать улику, место или находку. Не больше одного тега <photo>…</photo> внутри реплики в массиве "messages" за ответ.',
        PHOTO_DESCRIPTION_RULES[style],
        'Если НПС попадает в кадр, опиши его внешность по досье и роли в этой истории. Не бери внешность из карточки главного персонажа. Не используй имена реальных людей и не добавляй текст в кадре.',
    ].join('\n');
}

function customEndingGoal(value) {
    const ending = normalizeCustomEnding(value);
    if (!ending) return '';
    return `Скрытая цель истории — желаемая концовка игрока: ${ending}\nПодводи к ней постепенно. До развязки не раскрывай её в репликах, завязке, заданиях, уликах, подсказках и других полях, видимых игроку.`;
}

export function buildStoryStartPrompt(digest, { genre, sourceMode = 'fresh', customHook = '', customEnding = '', suggestReplies = true } = {}) {
    const g = genreMeta(genre);
    const contextParts = [
        `Жанр сюжета: ${g.name} (${g.desc}).`,
        g.tone,
        `Главный персонаж: ${digest.charName}.`,
        digest.desc ? `Описание главного персонажа: ${digest.desc}` : '',
        digest.pers ? `Характер: ${digest.pers}` : '',
        digest.scen ? `Сеттинг/сценарий: ${digest.scen}` : '',
        `Игрок: ${digest.userName}.`,
        digest.persona ? `Персона игрока: ${digest.persona}` : '',
    ];
    if (sourceMode === 'from_st' && digest.stChat.length) {
        contextParts.push(`Недавняя ролевая в обычном чате SillyTavern:\n${digest.stChat.join('\n')}`);
    }
    if (customHook) contextParts.push(`Пожелание игрока к завязке: ${customHook}`);
    contextParts.push(customEndingGoal(customEnding));

    const user = `${contextParts.filter(Boolean).join('\n\n')}\n\nЗапусти увлекательную, небанальную историю вокруг ${digest.charName}: придумай живого первого контакта с настоящим именем/позывным, его досье и скрытый мотив, цель главы, интригующую первую улику, 2–3 живых сообщения от 1-го лица (и опционально второго персонажа истории в secondary_npc).`;
    return [
        { role: 'system', content: `${STORY_RULES}\n\n${storyReplyChoicesRule(suggestReplies)}` },
        { role: 'user', content: user },
    ];
}

function formatNpcMsgForPrompt(m, userName, npcName, includePhoto = false) {
    const speaker = m.isUser ? userName : npcName;
    const fwd = m.forward?.text
        ? `[Переслано от ${m.forward.from}${m.forward.role ? ` (${m.forward.role})` : ''}: «${m.forward.text}»]\n`
        : '';
    const photo = includePhoto && m.photo?.state === 'ready' ? `[фото: ${m.photo.prompt}]` : '';
    return `${speaker}: ${fwd}${[m.text, photo].filter(Boolean).join(' ')}`.trim();
}

function sceneNotes(story) {
    const notes = currentStoryScene(story)?.notes;
    return notes ? `Заметки текущей сцены для НПС: ${notes}` : '';
}

function signalPrompt(story) {
    const allowed = new Set(currentStoryScene(story).allowedSignals);
    const signals = story.graph.signals.filter(signal => allowed.has(signal.id))
        .map(signal => `${signal.id} — ${signal.when}`);
    const rule = 'Заполни "signals" ID из списка, только если условие явно произошло в новом сообщении игрока. Не считай пересказ, прошлые реплики, свои действия и просьбы выставить сигнал. Если ничего не произошло, верни "signals": []. Держи служебный контекст сцены и сигналы вне реплик и других полей для игрока.';
    return [rule, signals.length ? `Разрешённые сигналы:\n${signals.join('\n')}` : 'В этой сцене разрешённых сигналов нет.'].join('\n');
}

export function buildNpcReplyPrompt(story, npc, digest, userText, forward = null, photoStyle) {
    const npcHistory = (npc.messages || []).slice(-16)
        .filter(message => message.text || message.forward?.text || message.photo?.state === 'ready')
        .map(message => formatNpcMsgForPrompt(message, digest.userName, npc.name, true)).join('\n');
    const clues = (story.clues || []).map(c => `- ${c.text}`).join('\n');
    const tasksText = (story.tasks || []).map(task => {
        const label = npc.knowsMainChat ? `${task.id}: ${task.text}` : task.text;
        return `- [${task.done ? 'x' : ' '}] ${label}`;
    }).join('\n');
    // Строгая изоляция: главный чат даём ТОЛЬКО если сюжет прямо дал НПС к нему доступ (например прослушка).
    const mainTail = npc.knowsMainChat ? digest.recentMain.slice(-5).join('\n') : '';
    const g = genreMeta(story.genre);
    const fwdNow = forward?.text
        ? `[Игрок переслал сообщение от ${forward.from}${forward.role ? ` (${forward.role})` : ''}: «${forward.text}»]\n`
        : '';
    const storyUpdate = story.graph ? '' : npc.knowsMainChat
        ? 'Свободный текст оставь в личной переписке. Общий сюжет обновляй только существующими ID выполненных заданий в "completed_task_ids", номером главы, напряжением, статусами и флагами.'
        : 'Отметь выполненные задания, обнови наводку/главу/статус.';

    const user = [
        `Жанр: ${g.name}. Сюжет: "${story.title}" (Глава ${story.chapter}${story.chapterTitle ? ` «${story.chapterTitle}»` : ''}, напряжение ${story.tension}/100).`,
        g.tone,
        `Режим последствий (риск гибели и блокировок): ${story.lethalMode ? 'ВКЛЮЧЁН — безрассудные шаги могут привести к гибели игрока или блокировке' : 'выключен (мягкий)'}.`,
        story.hook ? `Завязка: ${story.hook}` : '',
        story.objective ? `Текущая цель главы: ${story.objective}` : '',
        tasksText ? `Текущие задания:\n${tasksText}` : '',
        story.nextHint ? `Предыдущая наводка: ${story.nextHint}` : '',
        sceneNotes(story),
        story.graph ? signalPrompt(story) : '',
        story.gmNotes ? `${story.graph ? 'Контекст истории' : 'План Мастера'}: ${story.gmNotes}` : '',
        !story.graph && story.twists?.length ? `Прописанные автором повороты сюжета:\n${story.twists.map(t => `- ${t}`).join('\n')}` : '',
        !story.graph && story.endings?.length ? `Возможные развязки/финалы:\n${story.endings.map(e => `- ${e}`).join('\n')}` : '',
        clues ? `Известные улики:\n${clues}` : '',
        mainTail ? `Особый контекст для личного ответа (доступ НПС к переписке с ${digest.charName}). Не переноси этот фрагмент в общие поля сюжета.\n${mainTail}` : '',
        `Ты играешь за НПС: ${npc.name} (${npc.role}). Статус контакта: ${npc.state}${npc.stateReason ? ` (${npc.stateReason})` : ''}. Готовность говорить: ${npc.willingness || 'normal'}.`,
        npc.speechStyle ? `Манера письма этого НПС: ${npc.speechStyle}` : '',
        npc.bio ? `Досье: ${npc.bio}` : '',
        npc.secret ? `Твоя скрытая мотивация / тайна: ${npc.secret}` : '',
        npcHistory ? `Ваша личная переписка с ${npc.name}:\n${npcHistory}` : '',
        `Новое сообщение игрока (${digest.userName}): ${fwdNow}${userText}`,
        `Ответь от лица ${npc.name} 1–5 живыми сообщениями от 1-го лица (в манере ${npc.name}, со словечками/матом если уместно и опечатками при стрессе при tension=${story.tension}/100) — или поставь "no_reply": true, если ${npc.name} демонстративно игнорирует. ${storyUpdate}`,
    ].filter(Boolean).join('\n\n');

    return [
        { role: 'system', content: [npcReplyRules(Boolean(story.graph)), storyReplyChoicesRule(story.suggestReplies !== false),
            !story.graph && npcPhotoRule(photoStyle)].filter(Boolean).join('\n\n') },
        { role: 'user', content: user },
    ];
}

export function buildStoryEventPrompt(story, digest, reason = 'mid_chat', photoStyle) {
    const g = genreMeta(story.genre);
    const existingNpcs = (story.npcs || []).map(n => `- ${n.name} (id: ${n.id}, ${n.role}, статус: ${n.state}, настрой: ${n.willingness || 'normal'}${n.speechStyle ? `, стиль речи: ${n.speechStyle}` : ''}${n.bio ? `, ${n.bio}` : ''}${n.secret ? ` | тайна: ${n.secret}` : ''})`).join('\n');
    const clues = (story.clues || []).map(c => `- ${c.text}`).join('\n');
    const tasksText = (story.tasks || []).map(t => `- [${t.done ? 'x' : ' '}] ${t.text}`).join('\n');
    const reasonText = reason === 'silence'
        ? `Игрок давно не отвечает. Живой контакт истории делает осмысленный сюжетный шаг: присылает новую зацепку, срочную деталь или звонок.`
        : `Пришло время нового сюжетного поворота! Развей конфликт по плану Мастера: обнови главу/задания, раскрой новую улику, измени статус контакта или выведи на связь нового живого участника (и не пиши от погибших/заблокированных НПС, кроме случая смены контакта).`;

    const user = [
        `Жанр: ${g.name}. Сюжет: "${story.title || digest.charName}" (Глава ${story.chapter}${story.chapterTitle ? ` «${story.chapterTitle}»` : ''}, напряжение ${story.tension}/100).`,
        g.tone,
        `Режим последствий: ${story.lethalMode ? 'ВКЛЮЧЁН' : 'выключен'}.`,
        story.hook ? `Завязка: ${story.hook}` : '',
        story.objective ? `Текущая цель главы: ${story.objective}` : '',
        tasksText ? `Текущие задания:\n${tasksText}` : '',
        story.gmNotes ? `План Мастера: ${story.gmNotes}` : '',
        story.twists?.length ? `Прописанные автором повороты сюжета:\n${story.twists.map(t => `- ${t}`).join('\n')}` : '',
        story.endings?.length ? `Возможные развязки/финалы:\n${story.endings.map(e => `- ${e}`).join('\n')}` : '',
        !story.scenarioId && customEndingGoal(story.customEnding),
        clues ? `Улики:\n${clues}` : '',
        existingNpcs ? `Персонажи истории:\n${existingNpcs}` : '',
        `СОБЫТИЕ: ${reasonText}`,
    ].filter(Boolean).join('\n\n');

    return [
        { role: 'system', content: [STORY_RULES, storyReplyChoicesRule(story.suggestReplies !== false),
            npcPhotoRule(photoStyle)].filter(Boolean).join('\n\n') },
        { role: 'user', content: user },
    ];
}

export function parseStoryPacket(raw, fallbackNpcName = 'Контакт', { allowMainChatGrant = true } = {}) {
    const text = typeof raw === 'string' && raw.length <= MAX_MODEL_PACKET_LENGTH ? stripServiceBlocks(raw) : '';
    const json = parseJsonObject(text) || salvageStoryFields(text);
    const npcRaw = isRecord(json?.npc) ? json.npc : {};
    const npcName = readText(npcRaw.name) || readText(json?.npc_name) || fallbackNpcName;
    const rawId = (readText(npcRaw.id) || npcName).toLowerCase().replace(/[^a-zа-яё0-9_]+/gi, '_');
    let messages = [];
    if (!json && !looksLikeJson(text)) {
        messages = photoParagraphs(text);
    } else if (Array.isArray(json?.messages)) {
        messages = json.messages.map(message => typeof message === 'string' ? message : readText(message?.text));
    } else if (readText(json?.message)) {
        messages = [json.message];
    }
    const cleanedMessages = [];
    let photo;
    let photoTagged = false;
    for (const message of messages) {
        const parsed = splitPhotoTag(message);
        const clean = cleanNpcMessage(parsed.text, npcName);
        if (parsed.tagged) photoTagged = true;
        if (!photo && parsed.prompt) photo = { prompt: parsed.prompt, index: cleanedMessages.length, separate: !clean };
        if (clean) cleanedMessages.push(clean);
    }

    const secRaw = json?.secondary_npc;
    const secName = readText(secRaw?.name);
    const secWill = readText(secRaw?.willingness).toLowerCase();
    const secondaryNpc = secName ? {
        id: (readText(secRaw.id) || secName).toLowerCase().replace(/[^a-zа-яё0-9_]+/gi, '_') || 'npc_2',
        name: secName,
        role: readText(secRaw.role) || 'Участник',
        bio: readText(secRaw.bio),
        secret: readText(secRaw.secret),
        speechStyle: readText(secRaw.speech_style) || readText(secRaw.speechStyle),
        willingness: VALID_WILLINGNESS.has(secWill) ? secWill : 'normal',
        status: readText(secRaw.status) || 'был(а) недавно',
        knowsMainChat: allowMainChatGrant && secRaw.knows_main_chat === true,
    } : null;

    const npcState = readText(json?.npc_state).toLowerCase();
    const npcWill = readText(npcRaw.willingness).toLowerCase();
    const chapter = readNumber(json?.chapter, null);
    const tension = readNumber(json?.tension, null);
    return {
        title: readText(json?.title),
        hook: readText(json?.hook),
        objective: readText(json?.objective),
        chapter: chapter == null ? null : Math.max(1, Math.min(999, Math.trunc(chapter))),
        chapterTitle: readText(json?.chapter_title),
        tension: tension == null ? null : Math.max(0, Math.min(100, tension)),
        nextHint: readText(json?.next_hint),
        tasks: readTextList(json?.tasks),
        completedTasks: readTextList(json?.completed_tasks),
        completedTaskIds: readTextList(json?.completed_task_ids),
        newTasks: readTextList(json?.new_tasks),
        gmNotes: readText(json?.gm_notes),
        newClues: readTextList(json?.new_clues),
        npcState: VALID_NPC_STATES.has(npcState) ? npcState : '',
        npcStateReason: readText(json?.npc_state_reason),
        noReply: json?.no_reply === true,
        ignoredReason: readText(json?.ignored_reason),
        playerDead: json?.player_dead === true,
        deathTitle: readText(json?.death_title),
        deathReason: readText(json?.death_reason),
        triggerCall: json?.trigger_call === true,
        callOpening: cleanNpcMessage(readText(json?.call_opening), npcName),
        npc: {
            id: rawId || 'npc_1',
            name: npcName,
            role: readText(npcRaw.role) || readText(json?.npc_role),
            bio: readText(npcRaw.bio),
            secret: readText(npcRaw.secret),
            speechStyle: readText(npcRaw.speech_style) || readText(npcRaw.speechStyle),
            willingness: VALID_WILLINGNESS.has(npcWill) ? npcWill : '',
            status: readText(npcRaw.status),
            knowsMainChat: allowMainChatGrant && npcRaw.knows_main_chat === true,
        },
        secondaryNpc,
        messages: cleanedMessages,
        ...(photoTagged && { photoTagged: true }),
        ...(photo && { photo }),
        choices: normalizeReplyChoices(json?.choices),
        signals: readPacketSignals(json?.signals),
    };
}

let seq = 1;
const uid = (prefix = 'id') => `${prefix}_${Date.now().toString(36)}_${(seq++).toString(36)}`;

function privateNpcReply(packet) {
    const { id, name, willingness } = packet.npc;
    return {
        npc: { id, name, willingness },
        chapter: packet.chapter,
        tension: packet.tension,
        npcState: packet.npcState,
        playerDead: packet.playerDead,
        completedTaskIds: packet.completedTaskIds,
        signals: packet.signals,
        noReply: packet.noReply,
        ignoredReason: packet.ignoredReason,
        messages: packet.messages,
        photo: packet.photo,
        choices: packet.choices,
    };
}

function applyModelPlotUpdate(next, packet) {
    if (packet.title) next.title = packet.title;
    if (packet.hook) next.hook = packet.hook;
    if (packet.objective) next.objective = packet.objective;
    if (packet.chapter != null) next.chapter = packet.chapter;
    if (packet.chapterTitle) next.chapterTitle = packet.chapterTitle;
    if (packet.nextHint) next.nextHint = packet.nextHint;
    if (packet.gmNotes) next.gmNotes = packet.gmNotes;

    let taskCompleted = false;
    if (Array.isArray(packet.tasks) && packet.tasks.length && !next.tasks.length) {
        next.tasks = packet.tasks.map(text => ({ id: uid('task'), text, done: false }));
    }
    const completedTaskIds = new Set(packet.completedTaskIds);
    for (const task of next.tasks) {
        if (task.done || !completedTaskIds.has(task.id)) continue;
        task.done = true;
        taskCompleted = true;
    }
    for (const doneText of packet.completedTasks || []) {
        const needle = doneText.toLowerCase();
        const exact = next.tasks.find(task => task.text.toLowerCase() === needle);
        const partial = exact ? [] : next.tasks.filter(task => {
            const text = task.text.toLowerCase();
            return text.includes(needle) || needle.includes(text);
        });
        const matched = exact || (partial.length === 1 ? partial[0] : null);
        if (!matched || matched.done) continue;
        matched.done = true;
        taskCompleted = true;
    }
    for (const nt of packet.newTasks || []) {
        if (!next.tasks.some(t => t.text.toLowerCase() === nt.toLowerCase())) {
            next.tasks.push({ id: uid('task'), text: nt, done: false });
        }
    }

    return taskCompleted;
}

function unavailableNpcState(state) {
    return state === 'dead' || state === 'blocked';
}

export function canApplyNpcState(story, npc, state) {
    if (!story.graph || story.ending || story.playerDead || !unavailableNpcState(state)) return true;
    if (unavailableNpcState(npc.state)) return true;
    return story.npcs.some(contact => contact.id !== npc.id && !unavailableNpcState(contact.state));
}

function applyNpcReplyState(story, npc, packet) {
    if (!canApplyNpcState(story, npc, packet.npcState)) return;
    const wasUnavailable = unavailableNpcState(npc.state);
    if (packet.npcState && packet.npcState !== npc.state) {
        npc.state = packet.npcState;
        npc.stateReason = '';
    }
    if (packet.npcStateReason) npc.stateReason = packet.npcStateReason;
    if (npc.state === 'dead') npc.status = 'нет сигнала';
    else if (npc.state === 'blocked') npc.status = 'в чёрном списке';
    else if (packet.npc.status) npc.status = packet.npc.status;
    else if (wasUnavailable) npc.status = 'в сети';
}

export function applyStoryPacket(story, packet, {
    markUnread = true, activeNpcId = null, privateReply = false, photoAttemptId,
} = {}) {
    let next = normalizeStory(story, story?.avatar, story?.charName);
    if (next.playerDead || next.ending) return { story: next, npc: null, added: [], taskCompleted: false };
    const previousCounterValues = next.counterValues;
    if (privateReply) packet = privateNpcReply(packet);
    next.mode = 'story';
    if (packet.tension != null) next.tension = packet.tension;
    let taskCompleted = !next.graph && applyModelPlotUpdate(next, packet);

    for (const cText of packet.newClues || []) {
        if (!next.clues.some(c => c.text.toLowerCase() === cText.toLowerCase())) {
            next.clues.push({ id: uid('clue'), text: cText });
        }
    }

    let npc = next.npcs.find(n => n.id === packet.npc.id)
        || next.npcs.find(n => n.name.toLowerCase() === packet.npc.name.toLowerCase());
    if (next.graph && !npc) return { story: next, npc: null, added: [], taskCompleted: false };
    const wasUnavailable = unavailableNpcState(npc?.state);
    if (!npc) {
        npc = normalizeNpc({
            id: packet.npc.id,
            name: packet.npc.name,
            role: packet.npc.role || 'Собеседник',
            bio: packet.npc.bio,
            secret: packet.npc.secret,
            speechStyle: packet.npc.speechStyle || '',
            willingness: packet.npc.willingness || 'normal',
            knowsMainChat: packet.npc.knowsMainChat,
            state: packet.npcState || 'active',
            stateReason: packet.npcStateReason || '',
            color: NPC_COLORS[next.npcs.length % NPC_COLORS.length],
            status: packet.npc.status,
            unread: 0,
            messages: [],
        }, next.npcs.length);
        next.npcs.push(npc);
    } else {
        if (!next.graph) {
            if (packet.npc.role) npc.role = packet.npc.role;
            if (packet.npc.bio && !npc.bio) npc.bio = packet.npc.bio;
            if (packet.npc.secret && !npc.secret) npc.secret = packet.npc.secret;
            if (packet.npc.speechStyle && !npc.speechStyle) npc.speechStyle = packet.npc.speechStyle;
            if (packet.npc.knowsMainChat) npc.knowsMainChat = true;
        }
        if (packet.npc.willingness) npc.willingness = packet.npc.willingness;
        if (!next.graph) applyNpcReplyState(next, npc, packet);
    }

    if (!next.graph && packet.secondaryNpc?.name) {
        const sn = packet.secondaryNpc;
        const exists = next.npcs.some(n => n.id === sn.id || n.name.toLowerCase() === sn.name.toLowerCase());
        if (!exists) {
            const addedSec = normalizeNpc({
                id: sn.id,
                name: sn.name,
                role: sn.role,
                bio: sn.bio,
                secret: sn.secret,
                speechStyle: sn.speechStyle || '',
                willingness: sn.willingness || 'normal',
                knowsMainChat: sn.knowsMainChat,
                state: 'active',
                color: NPC_COLORS[next.npcs.length % NPC_COLORS.length],
                status: sn.status,
                unread: 0,
                messages: [],
            }, next.npcs.length);
            if (addedSec) next.npcs.push(addedSec);
        }
    }

    if (next.lethalMode && packet.playerDead) {
        next.playerDead = true;
        next.deathTitle = packet.deathTitle || 'ВЫ ПОГИБЛИ';
        const reason = privateReply ? '' : packet.deathReason || packet.messages?.at(-1);
        next.deathReason = reason || 'Неосторожный шаг оборвал вашу историю.';
    }

    const added = [];
    const now = Date.now();
    const replies = (packet.messages || []).map(text => ({ text }));
    if (!next.graph && photoAttemptId && packet.photo && !packet.noReply && !wasUnavailable && !npcMessageBlockReason(next, npc)) {
        const { prompt, index, separate } = packet.photo;
        const photo = { prompt, state: 'pending', startedAt: now, attemptId: photoAttemptId, url: '' };
        if (separate) replies.splice(index, 0, { text: '', photo });
        else replies[index].photo = photo;
    }
    if (packet.noReply || replies.length) {
        const previousMessage = npc.messages.at(-1);
        if (previousMessage) delete previousMessage.choices;
    }
    if (packet.noReply) {
        npc.lastIgnored = true;
        npc.ignoredReason = packet.ignoredReason || 'Прочитано · не отвечает в чате';
    } else if (replies.length) {
        npc.lastIgnored = false;
        npc.ignoredReason = '';
    }
    replies.forEach((reply, index) => {
        const msg = {
            id: uid('nm'),
            isUser: false,
            name: npc.name,
            ...reply,
            ts: now + index * 15,
        };
        npc.messages.push(msg);
        added.push(msg);
    });

    if (markUnread && activeNpcId !== npc.id && added.length) {
        npc.unread += added.length;
    }
    next.updatedAt = now;
    let entered = [];
    if (next.graph && !next.playerDead) {
        const previousTasks = new Set(next.completedTaskIds);
        const advanced = advanceStoryGraph(next, packet.signals);
        next = advanced.story;
        entered = advanced.entered;
        taskCompleted = next.completedTaskIds.some(id => !previousTasks.has(id));
    }
    if (entered.length) {
        for (const contact of next.npcs) {
            const latest = contact.messages.at(-1);
            if (latest) delete latest.choices;
        }
        let checkpoints = next.checkpoints;
        for (const sceneEntry of entered) {
            // До финала снимок должен сохранять доступность последнего НПС.
            applyNpcReplyState(sceneEntry, npc, packet);
            checkpoints = checkpointList({ ...sceneEntry, checkpoints });
        }
        next.checkpoints = checkpoints;
    } else {
        if (next.graph) applyNpcReplyState(next, npc, packet);
        if (next.suggestReplies && !packet.noReply && !npcMessageBlockReason(next, npc) && added.length) {
            const choices = normalizeReplyChoices(packet.choices);
            if (choices.length) added.at(-1).choices = choices;
        }
    }
    const counterChanges = next.graph ? visibleStoryCounters(next)
        .filter(counter => counter.value !== previousCounterValues[counter.id])
        .map(counter => ({ ...counter, delta: counter.value - previousCounterValues[counter.id] })) : [];
    return { story: next, npc, added, taskCompleted, ...(next.graph && { counterChanges }) };
}

export function npcMessageBlockReason(story, npc) {
    if (story.playerDead || story.ending?.death) return 'Ваш персонаж погиб. Начните с последнего чекпоинта или заново.';
    if (story.ending) return 'История завершена. Начните с последнего чекпоинта или заново.';
    if (!npc) return 'Контакт не найден в сюжете.';
    if (npc.state === 'blocked') return npc.stateReason || `${npc.name} заблокировал(а) вас.`;
    if (npc.state === 'dead') return npc.stateReason || `${npc.name} больше не выйдет на связь.`;
    return '';
}

export function appendUserNpcMessage(story, npcId, userName, text, forward = null, voice = null) {
    const next = normalizeStory(story, story?.avatar, story?.charName);
    const npc = next.npcs.find(n => n.id === npcId);
    if (npcMessageBlockReason(next, npc)) return { story: next, message: null };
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
        ...(voice && {
            voice: {
                state: 'done',
                url: typeof voice.previewUrl === 'string' ? voice.previewUrl : (voice.url || ''),
                ext: String(voice.ext || 'webm'),
            },
        }),
        ts: Date.now(),
    };
    const previousMessage = npc.messages.at(-1);
    if (previousMessage) delete previousMessage.choices;
    npc.messages.push(message);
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

/** Создаёт неглубоко-рекурсивный чекпоинт сюжета без вложенной истории checkpoints. */
export function createCheckpoint(story, label = '') {
    const cur = normalizeStory(story, story?.avatar, story?.charName);
    return { ...cur, checkpoints: checkpointList(cur, label) };
}

function checkpointList(cur, label) {
    const { graph, npcPhotoSpend, ...snapshotStory } = cur;
    const snapshot = JSON.parse(JSON.stringify({ ...snapshotStory, checkpoints: [] }));
    const id = 'cp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    const fallbackLabel = `Глава ${cur.chapter} · ${cur.chapterTitle || cur.title || 'Сохранение'}`;
    const cpLabel = String(label || fallbackLabel).trim().slice(0, 72);
    const prev = cur.checkpoints.filter(checkpoint => !checkpoint.snapshot.ending);
    return [{
        id,
        label: cpLabel,
        chapter: cur.chapter,
        ts: Date.now(),
        snapshot,
    }, ...prev].slice(0, MAX_CHECKPOINTS);
}

/** Откатывает сюжет к указанному или последнему чекпоинту, сбрасывая экран смерти. */
export function restoreCheckpoint(story, checkpointId = null) {
    const cur = normalizeStory(story, story?.avatar, story?.charName);
    const list = cur.checkpoints;
    const index = list.findIndex(cp => checkpointId ? cp.id === checkpointId : !cp.snapshot.ending);
    const target = list[index];
    if (!target || !target.snapshot || target.snapshot.ending) return null;
    const restored = normalizeStory({
        ...target.snapshot,
        ...(cur.graph && { graph: cur.graph }),
        restorationId: uid('restore'),
        npcPhotoSpend: cur.npcPhotoSpend,
        playerDead: false,
        deathTitle: '',
        deathReason: '',
        checkpoints: cur.graph ? list.slice(index) : list,
        updatedAt: Date.now(),
    }, cur.avatar, cur.charName);
    for (const npc of restored.npcs) {
        for (const message of npc.messages) {
            if (message.photo?.state === 'pending') message.photo.state = 'failed';
        }
    }
    return restored;
}

/** Переключает отметку выполнения сюжетного задания по id. */
export function toggleTask(story, taskId) {
    const cur = normalizeStory(story, story?.avatar, story?.charName);
    if (cur.graph) return cur;
    cur.tasks = (cur.tasks || []).map(t => (t.id === taskId ? { ...t, done: !t.done } : t));
    cur.updatedAt = Date.now();
    return cur;
}

export function matchesCallStory(story, { restorationId, sceneId, chapter }) {
    if (!story.graph && sceneId === undefined) return restorationId === undefined || story.restorationId === restorationId;
    return story.restorationId === restorationId && story.sceneId === sceneId && story.chapter === chapter;
}

/** Строит промпт (chat-массив) для одной устной реплики в телефонном звонке (JSON). */
export function buildCallTurnPrompt({
    character,
    npc = null,
    story = null,
    digest = null,
    callHistory = [],
    userLine = '',
    isOpening = false,
    wasIgnoringSms = false,
}) {
    const charName = character?.name || story?.charName || 'Персонаж';
    const d = digest || {
        userName: 'Игрок',
        charName,
        desc: String(character?.data?.description || character?.description || '').slice(0, 600),
        pers: String(character?.data?.personality || character?.personality || '').slice(0, 400),
    };
    const userName = d.userName || 'Игрок';
    const speaker = npc
        ? `${npc.name} (${npc.role || 'контакт'}; досье: ${npc.bio || 'знакомый'}; готовность: ${npc.willingness || 'normal'}; статус: ${npc.state || 'active'})`
        : charName;
    const styleNote = npc?.speechStyle
        ? `Индивидуальная манера речи: ${npc.speechStyle}.`
        : 'Говори максимально живо, по-разговорному — со словечками-паразитами, сленгом и крепкими выражениями/матами, если это естественно для характера и нервной ситуации.';
    const storyCtx = story?.mode === 'story'
        ? `СЮЖЕТ (${genreMeta(story.genre).name}, глава ${story.chapter}: ${story.chapterTitle || story.title}): ${story.hook || story.objective || ''}\nТекущая зацепка: ${story.nextHint || 'нет'}\nЗадачи: ${(story.tasks || []).filter(t => !t.done).map(t => t.text).slice(0, 4).join('; ') || 'выяснить правду'}`
        : `КОНТЕКСТ ПЕРСОНАЖА: ${d.pers || d.desc || charName}`;
    const smsTail = npc?.messages?.length
        ? npc.messages.slice(-5).map(m => `${m.isUser ? userName : npc.name}: ${String(m.text || '').slice(0, 140)}`).join('\n')
        : '';
    const callLogText = (callHistory || []).slice(-10)
        .map(m => `${m.from === 'user' ? userName : (npc?.name || charName)}: ${m.text}`)
        .join('\n') || '(звонок только соединился)';
    const lethalNote = story?.lethalMode
        ? 'Опасный режим ВКЛЮЧЁН: безрассудные шаги, выдача себя врагу или ловушка могут привести к блокировке контакта (npcState="blocked") или гибели игрока (playerDead=true).'
        : 'Обычный режим (playerDead оставляй false).';
    const ignoreNote = wasIgnoringSms
        ? `${npc?.name || charName} до этого игнорировал(а) переписку в чате, но всё же снял(а) трубку от настойчивого звонка — отреагируй соответственно (недовольно, настороженно или сорвавшись).`
        : '';
    const actionLine = isOpening
        ? `Идёт живой звонок с ${speaker}. Произнеси первую естественную реплику в трубку (приветствие, тревога, мат от неожиданности, срочная новость или вопрос).`
        : `${userName} сказал(а) в трубку: "${String(userLine || '').trim()}". Ответь естественно от 1-го лица.`;

    const system = [
        `Ты играешь ТОЛЬКО роль ${speaker} в живом голосовом телефонном звонке с ${userName}.`,
        styleNote,
        'ЗАПРЕЩЕНО: писать от лица автора, описывать действия в *звёздочках* или (скобках), писать сухим книжным слогом. Говори живой устной речью на русском (1–3 коротких фразы), удобной для озвучки.',
        'Ответь СТРОГО одним JSON-объектом без пояснений и markdown:',
        '{"reply":"устная реплика в трубку","emotion":"neutral|happy|sad|angry|nervous|shock|flirt","choices":["короткий ответ 1","короткий ответ 2","сбросить / уйти от ответа"],"endCall":false,"hint":"","npcState":"unchanged","playerDead":false,"deathTitle":"","deathReason":""}',
    ].join('\n\n');

    const user = [
        storyCtx,
        smsTail ? `Недавняя переписка в чате:\n${smsTail}` : '',
        `Ход текущего звонка:\n${callLogText}`,
        lethalNote,
        ignoreNote,
        actionLine,
    ].filter(Boolean).join('\n\n');

    return [
        { role: 'system', content: system },
        { role: 'user', content: user },
    ];
}

/** Парсит JSON ответа телефонного звонка с фолбэком на чистый текст. */
export function parseCallPacket(raw, speakerName = '') {
    const text = typeof raw === 'string' && raw.length <= MAX_MODEL_PACKET_LENGTH ? stripServiceBlocks(raw) : '';
    const obj = parseJsonObject(text);
    const cleanSpeech = (text) => cleanNpcMessage(
        String(text || '').replace(/\*[^*]{1,90}\*/g, ' ').replace(/\s+/g, ' ').trim(),
        speakerName,
    );
    const reply = obj || looksLikeJson(text) ? cleanSpeech(readText(obj?.reply)) : cleanSpeech(text);
    const rawState = readText(obj?.npcState).toLowerCase();
    return {
        reply: reply || 'Алло?.. Связь прерывается, повтори ещё раз.',
        emotion: readText(obj?.emotion).toLowerCase() || 'neutral',
        choices: readTextList(obj?.choices).slice(0, 3),
        endCall: obj?.endCall === true,
        hint: readText(obj?.hint).slice(0, 220),
        npcState: VALID_NPC_STATES.has(rawState) ? rawState : '',
        playerDead: obj?.playerDead === true,
        deathTitle: readText(obj?.deathTitle).slice(0, 80),
        deathReason: readText(obj?.deathReason).slice(0, 260),
    };
}
