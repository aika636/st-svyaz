export const STORY_GRAPH_VERSION = 2;

const MAX_SCENES = 64;
const MAX_SIGNALS = 128;
const MAX_COUNTERS = 32;
const MAX_SCENE_ITEMS = 32;
const MAX_RULE_ITEMS = 16;
const MAX_LABEL_LENGTH = 120;
const MAX_TEXT_LENGTH = 4000;
const MAX_BEAT_SOURCE_LENGTH = 256 * 1024;
const ID_PATTERN = /^[a-zа-яё0-9_-]{1,64}$/i;
const COMPARISONS = {
    gte: (value, threshold) => value >= threshold,
    lte: (value, threshold) => value <= threshold,
    gt: (value, threshold) => value > threshold,
    lt: (value, threshold) => value < threshold,
    eq: (value, threshold) => value === threshold,
};

function invalid(path, reason) {
    throw new Error(`${path}: ${reason}.`);
}

function record(value, path) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(path, 'ожидается объект');
    return value;
}

function list(value, limit, path) {
    if (value === undefined) return [];
    if (!Array.isArray(value)) invalid(path, 'ожидается массив');
    if (value.length > limit) invalid(path, `допустимо не более ${limit} элементов`);
    return value;
}

function identifier(value, path) {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!ID_PATTERN.test(id)) invalid(path, 'ID должен содержать от 1 до 64 букв, цифр, дефисов или подчёркиваний');
    return id;
}

function string(value, path, limit, required = false) {
    if (value === undefined && !required) return '';
    if (typeof value !== 'string' || (required && !value.trim())) invalid(path, 'ожидается текст');
    if (value.length > limit) invalid(path, `допустимо не более ${limit} символов`);
    return value.trim();
}

export function normalizeScenarioVoice(value, path) {
    return string(value, path, MAX_LABEL_LENGTH);
}

function readCounterNumber(value, path) {
    if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) {
        invalid(path, 'ожидается конечное число в пределах безопасного целого');
    }
    return value;
}

function turnCount(value, path) {
    if (!Number.isSafeInteger(value) || value < 0) invalid(path, 'ожидается целое число от 0');
    return value;
}

function boolean(value, path, fallback) {
    if (value === undefined && fallback !== undefined) return fallback;
    if (typeof value !== 'boolean') invalid(path, 'ожидается true или false');
    return value;
}

function uniqueId(ids, value, path, kind) {
    const id = identifier(value, path);
    if (ids.has(id)) invalid(path, `повторяется ID ${kind} «${id}»`);
    ids.add(id);
    return id;
}

function reference(ids, value, path, kind) {
    const id = identifier(value, path);
    if (!ids.has(id)) invalid(path, `неизвестный ID ${kind} «${id}»`);
    return id;
}

function checkKeys(object, keys, path) {
    for (const key of Object.keys(object)) {
        if (!keys.includes(key)) invalid(`${path}.${key}`, 'неизвестное поле');
    }
}

function roundCounterNumber(value) {
    return Math.round(value) || 0;
}

function clampCounter(value, counter) {
    return Math.max(counter.min ?? -Number.MAX_SAFE_INTEGER,
        Math.min(counter.max ?? Number.MAX_SAFE_INTEGER, roundCounterNumber(value)));
}

function integerCounter({ min, max, start, ...counter }) {
    const bounds = {
        ...(min !== undefined && { min: roundCounterNumber(min) }),
        ...(max !== undefined && { max: roundCounterNumber(max) }),
    };
    return { ...counter, ...bounds, start: clampCounter(start, bounds) };
}

function normalizeCounter(raw, path, ids) {
    record(raw, path);
    const id = uniqueId(ids, raw.id, `${path}.id`, 'счётчика');
    const min = raw.min === undefined ? undefined : readCounterNumber(raw.min, `${path}.min`);
    const max = raw.max === undefined ? undefined : readCounterNumber(raw.max, `${path}.max`);
    if (min > max) invalid(path, 'min должен быть меньше или равен max');
    return integerCounter({
        id,
        name: string(raw.name, `${path}.name`, MAX_LABEL_LENGTH) || id,
        start: readCounterNumber(raw.start === undefined ? 0 : raw.start, `${path}.start`),
        min,
        max,
        visible: boolean(raw.visible, `${path}.visible`, true),
    });
}

function normalizeEffect(raw, path, ids) {
    record(raw, path);
    if (Object.hasOwn(raw, 'counter')) {
        const operation = Object.hasOwn(raw, 'add') ? 'add' : 'set';
        checkKeys(raw, ['counter', operation], path);
        return {
            counter: reference(ids.counters, raw.counter, `${path}.counter`, 'счётчика'),
            [operation]: roundCounterNumber(readCounterNumber(raw[operation], `${path}.${operation}`)),
        };
    }
    if (Object.hasOwn(raw, 'flag')) {
        checkKeys(raw, ['flag', 'value'], path);
        return { flag: identifier(raw.flag, `${path}.flag`), value: boolean(raw.value, `${path}.value`, true) };
    }
    if (Object.hasOwn(raw, 'task')) {
        checkKeys(raw, ['task', 'done'], path);
        return { task: reference(ids.tasks, raw.task, `${path}.task`, 'задания'), done: boolean(raw.done, `${path}.done`) };
    }
    checkKeys(raw, ['goto'], path);
    return { goto: reference(ids.scenes, raw.goto, `${path}.goto`, 'сцены') };
}

function conditionIds(values, path, targetIds, kind, limit = MAX_RULE_ITEMS) {
    return list(values, limit, path).map((value, index) => {
        const itemPath = `${path}[${index}]`;
        return targetIds ? reference(targetIds, value, itemPath, kind) : identifier(value, itemPath);
    });
}

function normalizeCondition(raw, path, ids) {
    record(raw, path);
    checkKeys(raw, ['flag', 'flags', 'notFlag', 'notFlags', 'counter', 'tasks', 'signal', 'signals', 'turns'], path);
    const condition = {};
    for (const key of ['flag', 'notFlag', 'signal']) {
        if (!Object.hasOwn(raw, key)) continue;
        const field = `${path}.${key}`;
        condition[key] = key === 'signal' ? reference(ids.signals, raw[key], field, 'сигнала') : identifier(raw[key], field);
    }
    for (const key of ['flags', 'notFlags', 'tasks', 'signals']) {
        if (!Object.hasOwn(raw, key)) continue;
        const targetIds = key === 'tasks' || key === 'signals' ? ids[key] : null;
        condition[key] = conditionIds(raw[key], `${path}.${key}`, targetIds, key === 'tasks' ? 'задания' : 'сигнала');
    }
    if (Object.hasOwn(raw, 'counter')) {
        const counters = Object.entries(record(raw.counter, `${path}.counter`));
        if (counters.length > MAX_COUNTERS) invalid(`${path}.counter`, `допустимо не более ${MAX_COUNTERS} счётчиков`);
        const usedCounters = new Set();
        condition.counter = Object.fromEntries(counters.map(([id, checks]) => {
            const field = `${path}.counter.${id}`;
            const counterId = reference(ids.counters, id, field, 'счётчика');
            uniqueId(usedCounters, counterId, field, 'счётчика');
            record(checks, field);
            checkKeys(checks, Object.keys(COMPARISONS), field);
            if (!Object.keys(checks).length) invalid(field, 'укажите хотя бы одно сравнение');
            const comparisons = Object.entries(checks)
                .map(([op, value]) => [op, roundCounterNumber(readCounterNumber(value, `${field}.${op}`))]);
            return [counterId, Object.fromEntries(comparisons)];
        }));
    }
    if (Object.hasOwn(raw, 'turns')) {
        const field = `${path}.turns`;
        record(raw.turns, field);
        checkKeys(raw.turns, ['gte'], field);
        condition.turns = { gte: turnCount(raw.turns.gte, `${field}.gte`) };
    }
    return condition;
}

function normalizeTransitions(raw, path, ids) {
    return list(raw, MAX_SCENE_ITEMS, path).map((transition, index) => {
        const field = `${path}[${index}]`;
        record(transition, field);
        const to = reference(ids.scenes, transition.to, `${field}.to`, 'сцены');
        const { when } = transition;
        if (when === undefined) return { to };
        const condition = Array.isArray(when)
            ? list(when, MAX_RULE_ITEMS, `${field}.when`).map((entry, i) => normalizeCondition(entry, `${field}.when[${i}]`, ids))
            : normalizeCondition(when, `${field}.when`, ids);
        return { when: condition, to };
    });
}

function normalizeBeatOn(raw, path, ids) {
    if (raw === 'enter') return raw;
    record(raw, path);
    const keys = Object.keys(raw);
    if (keys.length !== 1) invalid(path, 'укажите один триггер события');
    const [key] = keys;
    if (key === 'afterTurns') return { afterTurns: turnCount(raw.afterTurns, `${path}.afterTurns`) };
    if (key === 'signal') return { signal: reference(ids.signals, raw.signal, `${path}.signal`, 'сигнала') };
    if (key === 'task') return { task: reference(ids.tasks, raw.task, `${path}.task`, 'задания') };
    invalid(path, 'допустимы enter, afterTurns, signal или task');
}

function normalizeBeat(raw, path, ids) {
    record(raw, path);
    const actions = ['message', 'photo', 'voice', 'call'].filter(key => Object.hasOwn(raw, key));
    if (actions.length !== 1) invalid(path, 'укажите одно действие message, photo, voice или call');
    const [action] = actions;
    const field = `${path}.${action}`;
    const beat = {
        on: normalizeBeatOn(raw.on, `${path}.on`, ids),
        npc: reference(ids.characters, raw.npc, `${path}.npc`, 'персонажа'),
    };
    if (action === 'message') {
        const messages = list(raw.message, MAX_RULE_ITEMS, field);
        if (!messages.length) invalid(field, 'укажите хотя бы одно сообщение');
        messages.forEach((value, i) => string(value, `${field}[${i}]`, MAX_TEXT_LENGTH, true));
        beat.message = [...messages];
    } else if (action === 'voice') {
        string(raw.voice, field, MAX_TEXT_LENGTH, true);
        beat.voice = raw.voice;
    } else if (action === 'call') {
        record(raw.call, field);
        string(raw.call.opening, `${field}.opening`, MAX_TEXT_LENGTH, true);
        beat.call = { opening: raw.call.opening };
    } else {
        record(raw.photo, field);
        beat.photo = { src: string(raw.photo.src, `${field}.src`, MAX_BEAT_SOURCE_LENGTH, true) };
        if (Object.hasOwn(raw.photo, 'caption')) {
            string(raw.photo.caption, `${field}.caption`, MAX_TEXT_LENGTH);
            beat.photo.caption = raw.photo.caption;
        }
    }
    return beat;
}

function normalizeEnding(raw, path) {
    record(raw, path);
    return {
        title: string(raw.title, `${path}.title`, MAX_LABEL_LENGTH, true),
        text: string(raw.text, `${path}.text`, MAX_TEXT_LENGTH, true),
        death: boolean(raw.death, `${path}.death`, false),
    };
}

export function normalizeStoryGraph(raw, characterIds) {
    const ids = { scenes: new Set(), signals: new Set(), counters: new Set(), tasks: new Set(), characters: new Set(characterIds) };
    const counters = list(raw.counters, MAX_COUNTERS, 'counters')
        .map((counter, i) => normalizeCounter(counter, `counters[${i}]`, ids.counters));
    const signalList = list(raw.signals, MAX_SIGNALS, 'signals');
    const signals = signalList.map((signal, i) => {
        const path = `signals[${i}]`;
        record(signal, path);
        return {
            id: uniqueId(ids.signals, signal.id, `${path}.id`, 'сигнала'),
            when: string(signal.when, `${path}.when`, MAX_TEXT_LENGTH, true),
            repeat: boolean(signal.repeat, `${path}.repeat`, false),
        };
    });
    const sceneList = list(raw.scenes, MAX_SCENES, 'scenes');
    const scenes = sceneList.map((scene, i) => {
        const path = `scenes[${i}]`;
        record(scene, path);
        const id = uniqueId(ids.scenes, scene.id, `${path}.id`, 'сцены');
        const tasks = list(scene.tasks, MAX_SCENE_ITEMS, `${path}.tasks`).map((task, j) => {
            const field = `${path}.tasks[${j}]`;
            record(task, field);
            return {
                id: uniqueId(ids.tasks, task.id, `${field}.id`, 'задания'),
                text: string(task.text, `${field}.text`, MAX_TEXT_LENGTH, true),
            };
        });
        return {
            id,
            title: string(scene.title, `${path}.title`, MAX_LABEL_LENGTH) || id,
            objective: string(scene.objective, `${path}.objective`, MAX_TEXT_LENGTH),
            hint: string(scene.hint, `${path}.hint`, MAX_TEXT_LENGTH),
            notes: string(scene.notes, `${path}.notes`, MAX_TEXT_LENGTH),
            tasks,
            ...(scene.ending !== undefined && { ending: normalizeEnding(scene.ending, `${path}.ending`) }),
        };
    });
    if (!scenes.some(scene => scene.ending)) invalid('scenes', 'нужна хотя бы одна сцена с концовкой (ending)');
    const start = reference(ids.scenes, raw.start, 'start', 'сцены');
    signals.forEach((signal, i) => {
        const path = `signals[${i}].effects`;
        signal.effects = list(signalList[i].effects, MAX_RULE_ITEMS, path)
            .map((effect, j) => normalizeEffect(effect, `${path}[${j}]`, ids));
    });
    scenes.forEach((scene, i) => {
        const source = sceneList[i];
        const path = `scenes[${i}]`;
        scene.allowedSignals = conditionIds(source.allowedSignals, `${path}.allowedSignals`, ids.signals, 'сигнала', MAX_SCENE_ITEMS);
        scene.beats = list(source.beats, MAX_SCENE_ITEMS, `${path}.beats`)
            .map((beat, j) => normalizeBeat(beat, `${path}.beats[${j}]`, ids));
        scene.next = normalizeTransitions(source.next, `${path}.next`, ids);
    });
    return { counters, signals, start, scenes, anywhere: normalizeTransitions(raw.anywhere, 'anywhere', ids) };
}

export function currentStoryScene(story) {
    return story.graph?.scenes.find(scene => scene.id === story.sceneId);
}

function sceneFields(scene, completedTasks) {
    return {
        sceneId: scene.id,
        chapterTitle: scene.title,
        objective: scene.objective,
        nextHint: scene.hint,
        tasks: scene.tasks.map(task => ({ ...task, done: completedTasks.includes(task.id) })),
        ending: scene.ending ? { ...scene.ending } : null,
    };
}

const validIds = (values, isValid) => Array.isArray(values) ? [...new Set(values.filter(isValid))] : [];

export function normalizeGraphState(story, graph) {
    const scene = graph.scenes.find(entry => entry.id === story.sceneId) ?? graph.scenes.find(entry => entry.id === graph.start);
    const completedTaskIds = validIds(story.completedTaskIds, id => graph.scenes.some(entry => entry.tasks.some(task => task.id === id)));
    const firedSignals = validIds(story.firedSignals, id => graph.signals.some(signal => signal.id === id));
    const counters = graph.counters.map(integerCounter);
    const counterValues = Object.fromEntries(counters.map(counter => {
        const value = Object.hasOwn(story.counterValues ?? {}, counter.id) ? story.counterValues[counter.id] : undefined;
        return [counter.id, Number.isFinite(value) ? clampCounter(value, counter) : counter.start];
    }));
    return {
        ...sceneFields(scene, completedTaskIds),
        graph: { ...graph, counters },
        counterValues,
        flags: validIds(story.flags, flag => typeof flag === 'string' && ID_PATTERN.test(flag)),
        firedSignals,
        completedTaskIds,
        sceneTurns: Number.isSafeInteger(story.sceneTurns) && story.sceneTurns >= 0 ? story.sceneTurns : 0,
    };
}

export function readPacketSignals(value) {
    if (!Array.isArray(value)) return [];
    const ids = value.map(id => typeof id === 'string' ? id.trim() : '').filter(id => ID_PATTERN.test(id));
    return [...new Set(ids)].slice(0, MAX_SIGNALS);
}

function matchesCondition(condition, state, responseSignals) {
    const { flag, flags = [], notFlag, notFlags = [], counter = {}, tasks = [], signal, signals = [], turns } = condition;
    return (!flag || state.flags.includes(flag)) && flags.every(id => state.flags.includes(id))
        && (!notFlag || !state.flags.includes(notFlag)) && notFlags.every(id => !state.flags.includes(id))
        && Object.entries(counter).every(([id, checks]) => Object.entries(checks)
            .every(([op, threshold]) => COMPARISONS[op](state.counterValues[id], roundCounterNumber(threshold))))
        && tasks.every(id => state.completedTaskIds.includes(id))
        && (!signal || responseSignals.has(signal)) && signals.every(id => responseSignals.has(id))
        && (!turns || state.sceneTurns >= turns.gte);
}

function matchingTransition(transitions, state, signals) {
    return transitions.find(({ to, when }) => {
        if (to === state.sceneId) return false;
        if (!when || (Array.isArray(when) && !when.length)) return true;
        const conditions = Array.isArray(when) ? when : [when];
        return conditions.some(condition => matchesCondition(condition, state, signals));
    });
}

function applySignalEffects(state, effects) {
    for (const effect of effects) {
        if (effect.goto) return effect.goto;
        if (effect.counter) {
            const counter = state.graph.counters.find(entry => entry.id === effect.counter);
            const value = effect.set === undefined
                ? state.counterValues[counter.id] + roundCounterNumber(effect.add)
                : effect.set;
            state.counterValues[counter.id] = clampCounter(value, counter);
        } else if (effect.flag) {
            const flags = new Set(state.flags);
            if (effect.value) flags.add(effect.flag);
            else flags.delete(effect.flag);
            state.flags = [...flags];
        } else {
            const tasks = new Set(state.completedTaskIds);
            if (effect.done) tasks.add(effect.task);
            else tasks.delete(effect.task);
            state.completedTaskIds = [...tasks];
        }
    }
    return '';
}

export function advanceStoryGraph(story, signals) {
    let state = {
        ...story,
        counterValues: { ...story.counterValues },
        firedSignals: [...story.firedSignals],
        sceneTurns: Math.min(Number.MAX_SAFE_INTEGER, story.sceneTurns + 1),
    };
    let scene = currentStoryScene(state);
    const allowed = new Set(scene.allowedSignals);
    const responseSignals = new Set();
    let destination = '';
    for (const id of readPacketSignals(signals)) {
        if (!allowed.has(id)) continue;
        const signal = state.graph.signals.find(entry => entry.id === id);
        const fired = state.firedSignals.includes(id);
        if (fired && !signal.repeat) continue;
        if (!fired) state.firedSignals.push(id);
        responseSignals.add(id);
        destination = applySignalEffects(state, signal.effects);
        if (destination) break;
    }
    state.tasks = sceneFields(scene, state.completedTaskIds).tasks;

    const entered = [];
    // Повторный вход в уже посещённую за этот ответ сцену образует цикл.
    const visited = new Set([scene.id]);
    while (!state.ending) {
        destination ||= (matchingTransition(state.graph.anywhere, state, responseSignals)
            ?? matchingTransition(scene.next, state, responseSignals))?.to;
        if (!destination || visited.has(destination)) break;
        scene = state.graph.scenes.find(entry => entry.id === destination);
        visited.add(scene.id);
        state = {
            ...state,
            ...sceneFields(scene, state.completedTaskIds),
            chapter: Math.min(Number.MAX_SAFE_INTEGER, state.chapter + 1),
            sceneTurns: 0,
        };
        entered.push(state);
        destination = '';
    }
    return { story: state, entered };
}

export function visibleStoryCounters(story) {
    return (story.graph?.counters ?? []).filter(counter => counter.visible !== false)
        .map(counter => ({ ...counter, value: story.counterValues[counter.id] }));
}
