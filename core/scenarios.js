// Авторские и пользовательские сюжетные сценарии: схема, встроенные истории, импорт/экспорт JSON и сборка сюжета.
import { emptyStory, createCheckpoint, genreMeta } from './story.js';
import { normalizeReplyChoices } from './reply-choices.js';
import { normalizeScenarioVoice, normalizeStoryGraph, STORY_GRAPH_VERSION } from './story-graph.js';

export const SCENARIO_SCHEMA_VERSION = 1;

const MAX_SCENARIO_BYTES = 256 * 1024;
const DEFAULT_SCENARIO_GENRE = 'thriller';
const NPC_COLORS = ['#7c3aed', '#0891b2', '#db2777', '#d97706', '#059669', '#dc2626'];
const VALID_WILL = new Set(['eager', 'normal', 'reluctant', 'hostile']);

function text(value) {
    return typeof value === 'string' ? value.trim() : '';
}

function cleanStrList(v) {
    if (Array.isArray(v)) return v.map(text).filter(Boolean);
    if (typeof v === 'string') return v.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
    return [];
}

function normalizeScenarioCharacter(raw, idx = 0) {
    const c = raw && typeof raw === 'object' ? raw : {};
    const name = text(c.name) || `Персонаж ${idx + 1}`;
    const rawId = (text(c.id) || name).toLowerCase().replace(/[^a-zа-яё0-9_]+/gi, '_');
    const will = text(c.willingness).toLowerCase();
    return {
        id: rawId || `sc_npc_${idx + 1}`,
        name,
        role: text(c.role) || 'Контакт',
        bio: text(c.bio),
        secret: text(c.secret),
        speechStyle: text(c.speechStyle) || text(c.speech_style),
        willingness: VALID_WILL.has(will) ? will : 'normal',
        status: text(c.status) || 'в сети',
        color: text(c.color) || NPC_COLORS[idx % NPC_COLORS.length],
        knowsMainChat: c.knowsMainChat === true,
        openingMessages: cleanStrList(c.openingMessages),
        openingChoices: cleanStrList(c.openingChoices).slice(0, 4),
    };
}

export function normalizeScenario(raw = {}) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const id = text(src.id) || `sc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const requestedGenre = genreMeta(text(src.genre));
    const genre = requestedGenre.id === 'normal' ? genreMeta(DEFAULT_SCENARIO_GENRE) : requestedGenre;
    const isGraph = src.version === STORY_GRAPH_VERSION;
    if (isGraph) validateScenarioCharacters(src.characters);
    const chars = Array.isArray(src.characters) ? src.characters.map(normalizeScenarioCharacter) : [];
    if (isGraph) {
        chars.forEach((character, i) => {
            character.voice = normalizeScenarioVoice(src.characters[i]?.voice, `characters[${i}].voice`);
        });
        validateCharacterIds(chars);
    }
    const normalized = {
        id,
        version: isGraph ? STORY_GRAPH_VERSION : SCENARIO_SCHEMA_VERSION,
        builtin: Boolean(src.builtin),
        title: text(src.title) || 'Новая история',
        author: typeof src.author === 'string' ? text(src.author) : '',
        genre: genre.id,
        theme: text(src.theme) || genre.theme,
        lethalMode: src.lethalMode !== false,
        summary: text(src.summary),
        hook: text(src.hook),
        objective: text(src.objective),
        chapterTitle: typeof src.chapterTitle === 'string' ? text(src.chapterTitle) : 'Завязка',
        nextHint: text(src.nextHint),
        tasks: cleanStrList(src.tasks),
        clues: cleanStrList(src.clues),
        twists: cleanStrList(src.twists),
        endings: cleanStrList(src.endings),
        characters: chars,
        updatedAt: Number(src.updatedAt) || Date.now(),
        ...(isGraph && normalizeStoryGraph(src, chars.map(character => character.id))),
    };
    if (isGraph) validateScenarioSize(JSON.stringify(normalized));
    return normalized;
}

export function createEmptyScenario() {
    return normalizeScenario({
        id: `sc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        builtin: false,
        title: '',
        author: '',
        genre: DEFAULT_SCENARIO_GENRE,
        theme: 'duskwood',
        lethalMode: true,
        summary: '',
        hook: '',
        objective: '',
        chapterTitle: 'Глава 1 · Начало',
        nextHint: '',
        tasks: [],
        clues: [],
        twists: [],
        endings: [],
        characters: [
            {
                id: 'contact_1',
                name: '',
                role: '',
                bio: '',
                secret: '',
                speechStyle: 'живо, коротко, как в реальной переписке',
                willingness: 'normal',
                status: 'в сети',
                openingMessages: [''],
                openingChoices: ['Что случилось?', 'Откуда у тебя мой номер?'],
            },
        ],
    });
}

export const BUILTIN_SCENARIOS = Object.freeze([
    normalizeScenario({
        id: 'builtin_last_route_404',
        builtin: true,
        title: 'Последний рейс 404',
        author: 'Встроенная история · Триллер',
        genre: DEFAULT_SCENARIO_GENRE,
        theme: 'duskwood',
        lethalMode: true,
        summary: 'Ночной попутчик пропадает на 47-м километре трассы. В его вещах остаётся флешка с номером диспетчера и аудиозаписью из леса.',
        hook: 'Попутчик Макс выскочил из маршрутки на глухой заправке «позвонить» и пропал. Через 12 минут с его телефона прилетают обрывочные сообщения, а ночной сторож на камерах почему-то выключает свет.',
        objective: 'Выяснить, что произошло на стоянке 47-го км и кто подменил записи с камер.',
        chapterTitle: 'Исчезновение у заправки',
        nextHint: 'Успокой Макса или вытяни у сторожа Славы, кто подъезжал на белом микроавтобусе в 01:15.',
        tasks: [
            'Связаться с Максом и узнать, где он прячется',
            'Дожать сторожа Славу насчёт записи с камер',
            'Переслать улику диспетчеру Алине и проверить номер рейса',
        ],
        clues: [
            'Камеры на стоянке 47-го км отключились ровно в 01:14',
            'У Макса в кармане осталась чужая ключ-карта от склада №3',
        ],
        twists: [
            'Сторож Слава видел белый микроавтобус без номеров, но ему заплатили за молчание — заговорит, только если надавить или позвонить.',
            'Диспетчер Алина сама слила маршрут попутчика людям со склада №3.',
            'Если игрок без подготовки сунется к складу №3 один — засада (высокий риск гибели в опасном режиме).',
        ],
        endings: [
            'Разоблачить Алину до рассвета, передать переписки и спасти Макса.',
            'Пойти на сделку с людьми со склада или попасться в ловушку на стоянке.',
        ],
        characters: [
            {
                id: 'maks_poputchik',
                name: 'Макс',
                role: 'Пропавший попутчик',
                bio: 'Ехал с тобой в одном рейсе, нервный парень с рюкзаком и разбитым телефоном.',
                secret: 'Стащил флешку со склада №3 и думал, что никто не заметил.',
                speechStyle: 'в панике, короткими сообщениями подряд, с капсом, матами и опечатками в спешке',
                willingness: 'eager',
                status: 'сеть ловит плохо',
                openingMessages: [
                    'слушай ты еще там в автобусе??',
                    'бляя короче не уезжай без меня пж',
                    'я тут за ангарами спрятался к заправке какаято тачка без номеров подкатила',
                ],
                openingChoices: [
                    'Ты чё творишь, Макс? Сиди тихо, что за тачка?',
                    'Скинь точку или позвони мне, связь ща пропадёт',
                    'Это не моё дело, разбирайся сам',
                ],
            },
            {
                id: 'slava_krot',
                name: 'Дед Слава «Крот»',
                role: 'Сторож ночной стоянки',
                bio: 'Ворчливый мужик на КПП заправки, ненавидит ночных звонарей и лишние вопросы.',
                secret: 'Вырубил камеры за две пачки купюр, но боится, что эти люди уберут и его.',
                speechStyle: 'хмуро, резко, сленг и крепкие словечки, без смайлов, часто игнорит пустую болтовню',
                willingness: 'reluctant',
                status: 'не в сети / читает редко',
                openingMessages: [
                    'Чего надо посреди ночи. Никого тут нету, заправка закрыта.',
                ],
                openingChoices: [
                    'Отец, парень в красной куртке к тебе подходил. Где он?',
                    'Я знаю, что камеры вырубили в 01:14. Не прикрывай их.',
                    'Позвонить напрямую',
                ],
            },
            {
                id: 'alina_disp',
                name: 'Алина',
                role: 'Ночной диспетчер трассы',
                bio: 'Ведёт журнал рейсов, отвечает быстро и гладко, будто по скрипту.',
                secret: 'Получает процент с нелегальных грузов через склад №3.',
                speechStyle: 'вежливо-деловито, но при неудобных вопросах начинает злиться и юлить',
                willingness: 'normal',
                status: 'в сети',
                openingMessages: [
                    'Добрый вечер, вы оставляли заявку по рейсу 404? Пассажир Максим вышел на остановке добровольно.',
                ],
                openingChoices: [
                    'Какой добровольно? Он мне только что в панике написал.',
                    'Проверь номер ключ-карты от склада №3 в журнале.',
                ],
            },
        ],
    }),
    normalizeScenario({
        id: 'builtin_freq_1047',
        builtin: true,
        title: 'Частота 104.7',
        author: 'Встроенная история · Хоррор / Мистика',
        genre: 'silenthill',
        theme: 'silenthill',
        lethalMode: true,
        summary: 'На старую радиочастоту выходят люди из города, который закрыли на карантин два года назад.',
        hook: 'В 02:11 телефон ловит странный шифр и голосовую метку с законсервированной радиовышки. Дежурный связист утверждает, что на вышке никого быть не может.',
        objective: 'Понять, кто именно подаёт сигнал с вышки и выбраться из тумана до того, как закроют периметр.',
        chapterTitle: 'Сигнал в тумане',
        nextHint: 'Расспроси Леру про старый позывной и сравни её слова с отчётом инженера Руслана.',
        tasks: [
            'Выяснить у Леры, откуда она знает твой личный позывной',
            'Узнать у инженера Руслана код от аварийного шлюза',
        ],
        clues: [
            'На частоте 104.7 каждые 4 минуты повторяется треск и чьё-то дыхание',
        ],
        twists: [
            'Инженер Руслан скрывает, что вчера сам спускался в подвал вышки и больше туда не вернётся.',
            'Сигнал транслируется с задержкой — или кто-то копирует голоса пропавших.',
        ],
        endings: [
            'Отрубить передатчик на частоте 104.7 и успеть выехать с периметра.',
            'Ответить на ночной вызов и остаться на вышке навсегда.',
        ],
        characters: [
            {
                id: 'lera_signal',
                name: 'Лера',
                role: 'Оператор старой вышки',
                bio: 'Твоя бывшая знакомая, пропавшая прошлой осенью во время аварии на станции.',
                secret: 'Она не уверена, жива ли по-настоящему, и боится тишины.',
                speechStyle: 'тихо, обрывисто, многоточия, иногда путает слова и пишет с опечатками',
                willingness: 'normal',
                status: 'слабый сигнал',
                openingMessages: [
                    'не клади трубку ладно…',
                    'ты ведь тоже слышишь этот гул на 104.7? скажи что слышишь',
                ],
                openingChoices: [
                    'Лера?! Где ты сейчас? Тебя искали полгода!',
                    'Кто рядом с тобой на вышке?',
                ],
            },
            {
                id: 'ruslan_eng',
                name: 'Руслан',
                role: 'Инженер периметра',
                bio: 'Циничный технарь, следит за глушилками вокруг закрытой зоны.',
                secret: 'Он сам запустил ретранслятор, чтобы заглушить что-то под вышкой.',
                speechStyle: 'жёстко, технический сленг, матерится, терпеть не может паникёров',
                willingness: 'reluctant',
                status: 'на дежурстве',
                openingMessages: [
                    'Слушай, мне плевать кто тебе там на 104.7 мерещится. Не лезь за забор.',
                ],
                openingChoices: [
                    'Тогда объясни, чья там живая речь на частоте.',
                    'Мне нужен код от шлюза, иначе я сам пойду к вышке.',
                ],
            },
        ],
    }),
]);

/** Мгновенно запускает готовую/пользовательскую историю без ожидания генерации старт-пакета. */
export function buildStoryFromScenario(scenarioRaw, avatar = '', charName = '') {
    const sc = normalizeScenario(scenarioRaw);
    const st = emptyStory(avatar, charName);
    const isGraph = sc.version === STORY_GRAPH_VERSION;
    if (isGraph) {
        const { counters, signals, start, scenes, anywhere } = sc;
        st.graph = { counters, signals, start, scenes, anywhere };
        st.version = STORY_GRAPH_VERSION;
        st.autoNpcEvents = false;
    }
    st.mode = 'story';
    st.scenarioId = sc.id;
    st.genre = sc.genre;
    st.title = sc.title;
    st.hook = isGraph ? sc.hook : sc.hook || sc.summary;
    st.objective = sc.objective || sc.tasks[0] || '';
    st.chapter = 1;
    st.chapterTitle = sc.chapterTitle || 'Глава 1';
    st.nextHint = sc.nextHint || '';
    st.lethalMode = sc.lethalMode !== false;
    st.twists = isGraph ? [] : [...sc.twists];
    st.endings = isGraph ? [] : [...sc.endings];
    st.gmNotes = [
        sc.summary ? `Суть: ${sc.summary}` : '',
        st.twists.length ? `Повороты: ${st.twists.join(' -> ')}` : '',
        st.endings.length ? `Финалы: ${st.endings.join(' / ')}` : '',
    ].filter(Boolean).join('\n');
    st.tasks = sc.tasks.map((t, i) => ({ id: `sc_task_${i}`, text: t, done: false }));
    st.clues = sc.clues.map((c, i) => ({ id: `sc_clue_${i}`, text: c }));

    const now = Date.now();
    st.npcs = sc.characters.map((ch, idx) => {
        const msgs = (ch.openingMessages || []).map((text, mi) => ({
            id: `snm_${idx}_${mi}_${now.toString(36)}`,
            isUser: false,
            name: ch.name,
            text,
            ts: now + idx * 40 + mi * 15,
        }));
        const choices = normalizeReplyChoices(ch.openingChoices);
        if (msgs.length && choices.length) msgs.at(-1).choices = choices;
        return {
            id: ch.id,
            name: ch.name,
            role: ch.role,
            bio: ch.bio,
            secret: ch.secret,
            speechStyle: ch.speechStyle,
            willingness: ch.willingness,
            ...(isGraph && { voice: ch.voice }),
            lastIgnored: false,
            ignoredReason: '',
            knowsMainChat: !isGraph && ch.knowsMainChat,
            state: 'active',
            stateReason: '',
            color: ch.color || NPC_COLORS[idx % NPC_COLORS.length],
            status: ch.status || 'в сети',
            unread: idx === 0 ? msgs.length : 0,
            messages: msgs,
        };
    });
    st.updatedAt = now;
    return createCheckpoint(st, isGraph ? '' : `Глава 1 · ${st.chapterTitle || st.title}`);
}

export function exportScenarioJson(scenario) {
    const clean = normalizeScenario({ ...scenario, builtin: false });
    const formatted = JSON.stringify(clean, null, 2);
    return clean.version === STORY_GRAPH_VERSION && exceedsScenarioSize(formatted) ? JSON.stringify(clean) : formatted;
}

function exceedsScenarioSize(json) {
    return json && (json.length > MAX_SCENARIO_BYTES || new TextEncoder().encode(json).length > MAX_SCENARIO_BYTES);
}

export function validateScenarioByteLength(byteLength) {
    if (byteLength > MAX_SCENARIO_BYTES) throw new Error(`Размер файла истории превышает ${MAX_SCENARIO_BYTES / 1024} КиБ.`);
}

function validateScenarioSize(json = '') {
    validateScenarioByteLength(json.length);
    validateScenarioByteLength(new TextEncoder().encode(json).length);
}

function validateScenarioCharacters(characters) {
    if (!Array.isArray(characters) || !characters.length || characters.some(character => !text(character?.name))) {
        throw new Error('В истории должен быть хотя бы один персонаж, и у каждого должно быть имя.');
    }
}

function validateCharacterIds(characters) {
    if (new Set(characters.map(character => character.id)).size !== characters.length) {
        throw new Error('У персонажей истории должны быть разные идентификаторы.');
    }
}

export function importScenarioJson(rawText) {
    let json;
    try {
        json = typeof rawText === 'string' ? rawText : JSON.stringify(rawText);
    } catch {
        throw new Error('Некорректный JSON файла истории.');
    }
    validateScenarioSize(json);
    let parsed;
    try {
        parsed = JSON.parse(json);
    } catch {
        throw new Error('Некорректный JSON файла истории.');
    }
    if (!text(parsed?.title)) {
        throw new Error('В истории должно быть хотя бы название ("title").');
    }
    if (parsed.version != null && parsed.version !== SCENARIO_SCHEMA_VERSION && parsed.version !== STORY_GRAPH_VERSION) {
        throw new Error('Версия формата файла истории не поддерживается.');
    }
    if (parsed.version !== STORY_GRAPH_VERSION) validateScenarioCharacters(parsed.characters);
    const sc = normalizeScenario({
        ...parsed,
        builtin: false,
        id: `sc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        updatedAt: Date.now(),
    });
    validateCharacterIds(sc.characters);
    return sc;
}
