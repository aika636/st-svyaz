// Реестр 9 уникальных тем оформления «Связи» с диегетическими метками, статусами присутствия и эмблемами.
import { formatTime, dayKey, dayLabel, ONLINE_AFTER_MESSAGE_MS } from '../core/time.js';

export const THEME_IDS = [
    'telegram', 'vk', 'cyberpunk', 'f2f', 'bunker', 'tlou', 'metro', 'medieval', 'mystic', 'tavern',
];

export const THEMES = {
    telegram: {
        id: 'telegram',
        name: 'Telegram',
        short: 'Telegram',
        tagline: 'Облачный мессенджер · Тёмная и светлая',
        sidebarSub: 'Облачный мессенджер',
        bootNote: 'Соединение с серверами…',
        hudTag: 'Облачный чат',
        showHudChip: false,
        inputPlaceholder: 'Сообщение',
        typingLabel: 'печатает…',
        recordingLabel: 'записывает голосовое…',
        notifyTitle: 'Telegram',
        supportsLight: true,
        swatchDark: ['#17212b', '#0e1621', '#6ab2f2'],
        swatchLight: ['#ffffff', '#88b884', '#3390ec'],
        presence: {
            online: 'в сети',
            today: t => `был(а) сегодня в ${t}`,
            yesterday: t => `был(а) вчера в ${t}`,
            older: d => `был(а) ${d}`,
            idle: 'был(а) недавно',
        },
        emblem: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21.2 4.4L2.8 11.5c-1.2.5-1.2 1.2-.2 1.5l4.7 1.5 11-6.9c.5-.3 1-.1.6.2L9.9 16l-.4 4.8c.5 0 .8-.2 1.1-.5l2.6-2.5 5.4 4c1 .5 1.7.3 1.9-.9l3.4-16c.3-1.4-.5-2-1.7-1.5z" fill="currentColor" fill-opacity="0.2"/></svg>`,
    },
    vk: {
        id: 'vk',
        name: 'ВКонтакте',
        short: 'ВКонтакте',
        tagline: 'Мессенджер VK · Светлая и тёмная',
        sidebarSub: 'VK Мессенджер',
        bootNote: 'Загрузка диалогов…',
        hudTag: 'VK Мессенджер',
        showHudChip: false,
        inputPlaceholder: 'Напишите сообщение…',
        typingLabel: 'набирает сообщение…',
        recordingLabel: 'записывает аудиосообщение…',
        notifyTitle: 'ВКонтакте',
        supportsLight: true,
        swatchDark: ['#222222', '#141414', '#71aaeb'],
        swatchLight: ['#ffffff', '#edeef0', '#0077ff'],
        presence: {
            online: 'в сети',
            today: t => `был(а) в сети сегодня в ${t}`,
            yesterday: t => `был(а) в сети вчера в ${t}`,
            older: d => `был(а) в сети ${d}`,
            idle: 'был(а) в сети недавно',
        },
        emblem: `<svg viewBox="0 0 24 24" fill="none"><path d="M5.4 8.2h2.3c.1 3.4 1.6 5.2 3.4 5.4V8.2h2.2v3.1c1.7-.2 3.1-1.5 3.6-3.1h2.2c-.4 1.9-1.8 3.3-2.9 3.9 1.1.5 2.6 1.7 3.2 3.9h-2.4c-.5-1.6-1.8-2.8-3.7-3v3h-.4C7.9 16 5.6 12.9 5.4 8.2z" fill="currentColor"/></svg>`,
    },
    cyberpunk: {
        id: 'cyberpunk',
        name: 'Cyberpunk 2077',
        short: 'Cyberpunk',
        tagline: 'NC-NET // HOLO-MESSAGES',
        sidebarSub: 'KIROSHI // NC-NET v4.2',
        bootNote: 'KIROSHI OPTICS · ПОДКЛЮЧЕНИЕ К ДАТА-ПУЛУ…',
        hudTag: 'NC-NET // ЗАЩИЩЁННЫЙ КАНАЛ',
        showHudChip: true,
        inputPlaceholder: 'ВВЕСТИ ПАКЕТ // НАЙТ-СИТИ…',
        typingLabel: 'ПЕРЕДАЁТ ДАННЫЕ…',
        recordingLabel: 'ЗАПИСЬ ГОЛОСООБЩЕНИЯ…',
        notifyTitle: '⚠️ KIROSHI // ВХОДЯЩИЙ',
        supportsLight: false,
        swatchDark: ['#14060b', '#ff2a55', '#00f0ff'],
        presence: {
            online: 'ХОЛО-КАНАЛ АКТИВЕН',
            today: t => `ПИНГ СЕГОДНЯ · ${t}`,
            yesterday: t => `ПИНГ ВЧЕРА · ${t}`,
            older: d => `ОФФЛАЙН // ${d}`,
            idle: 'ОЖИДАНИЕ НЕЙРОЛИНКА',
        },
        emblem: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="miter"><polygon points="4 3 18 3 21 6 21 18 17 21 3 21 3 7" fill="currentColor" fill-opacity="0.14"/><path d="M7 9h10M7 13h6M15 15l3 2"/></svg>`,
    },
    f2f: {
        id: 'f2f',
        name: 'Fears to Fathom',
        short: 'Fears to Fathom',
        tagline: 'Ночной VHS-хоррор · СМС в темноте',
        sidebarSub: '02:47 · LTE (1 палочка) · REC',
        bootNote: '02:47 · События основаны на реальной истории…',
        hudTag: '02:47 · LTE 1/4 · БАТАРЕЯ 19%',
        showHudChip: true,
        inputPlaceholder: 'Написать сообщение…',
        typingLabel: 'печатает…',
        recordingLabel: 'записывает аудио…',
        notifyTitle: 'Новое сообщение · 02:47',
        supportsLight: false,
        swatchDark: ['#0c1018', '#1f2937', '#4f8cff'],
        presence: {
            online: 'в сети · слабый сигнал',
            today: t => `последнее сообщение в ${t}`,
            yesterday: t => `на связи вчера в ${t}`,
            older: d => `тишина с ${d}`,
            idle: '02:47 · сигнал пропадает',
        },
        emblem: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2.5" width="12" height="19" rx="2.5" fill="currentColor" fill-opacity="0.14"/><circle cx="12" cy="18" r="0.9" fill="currentColor"/><path d="M9.5 6h5M15.5 8.5a1.5 1.5 0 1 1-3 0" stroke-opacity="0.8"/></svg>`,
    },
    bunker: {
        id: 'bunker',
        name: 'Бункер',
        short: 'Бункер',
        tagline: 'УБЕЖИЩЕ-07 // СЛУЖЕБНЫЙ ТЕРМИНАЛ',
        sidebarSub: 'УБЕЖИЩЕ-07 · ГЕРМОШЛЮЗ',
        bootNote: 'ПРОВЕРКА ГЕРМЕТИЧНОСТИ… O₂ 91% · РАД 0.14 мЗв',
        hudTag: 'СЕКТОР B-4 · O₂ 91% · РАД 0.14 мЗв',
        showHudChip: true,
        inputPlaceholder: '> КОМАНДА / СООБЩЕНИЕ В ШЛЮЗ…',
        typingLabel: 'ВВОД В ТЕРМИНАЛ…',
        recordingLabel: 'АУДИОЗАПИСЬ ОТСЕКА…',
        notifyTitle: '☢ УБЕЖИЩЕ-07 // СИГНАЛ',
        supportsLight: false,
        swatchDark: ['#0a120a', '#5cff82', '#ffb020'],
        presence: {
            online: 'ЛИНИЯ АКТИВНА • ТЕРМИНАЛ ОК',
            today: t => `СЕАНС В ${t}`,
            yesterday: t => `СВЯЗЬ ВЧЕРА В ${t}`,
            older: d => `НЕТ СИГНАЛА С ${d}`,
            idle: 'ДЕЖУРНЫЙ РЕЖИМ ШЛЮЗА',
        },
        emblem: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/><path d="M12 12L8.2 5.4A7.5 7.5 0 0 1 15.8 5.4Z" fill="currentColor" fill-opacity="0.28"/><path d="M12 12L4.5 13.5A7.5 7.5 0 0 0 8.5 18.6Z" fill="currentColor" fill-opacity="0.28"/><path d="M12 12L19.5 13.5A7.5 7.5 0 0 1 15.5 18.6Z" fill="currentColor" fill-opacity="0.28"/></svg>`,
    },
    tlou: {
        id: 'tlou',
        name: 'Споры (TLOU)',
        short: 'Споры',
        tagline: 'Заросшие руины · Плющ, папоротник и споры',
        sidebarSub: 'Бостонская зона · Сигнал слабый',
        bootNote: 'Заряд 14% · Слабый сигнал ретранслятора…',
        hudTag: 'КАРАНТИН · 14% · СПОРЫ',
        showHudChip: true,
        inputPlaceholder: 'Написать тихо, пока заряда хватает…',
        typingLabel: 'пишет в укрытии…',
        recordingLabel: 'шепчет в микрофон…',
        notifyTitle: '🔦 ВХОДЯЩИЙ СИГНАЛ',
        supportsLight: false,
        swatchDark: ['#131914', '#3b4f3e', '#d4a373'],
        presence: {
            online: 'на связи · сигнал ловит',
            today: t => `выходил(а) на связь в ${t}`,
            yesterday: t => `сигнал вчера в ${t}`,
            older: d => `тишина в эфире с ${d}`,
            idle: 'слабый сигнал ретранслятора',
        },
        emblem: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 21c-4.5-3.2-7-7-7-11.2A7 7 0 0 1 19 9.8C19 14 16.5 17.8 12 21z" fill="currentColor" fill-opacity="0.14"/><path d="M12 21V9M12 14l3.5-2.5M12 11.5L9 9.5"/><circle cx="6" cy="5" r="1" fill="currentColor"/><circle cx="19" cy="17" r="1.2" fill="currentColor"/></svg>`,
    },
    metro: {
        id: 'metro',
        name: 'Метро 2033',
        short: 'Метро 2033',
        tagline: 'Часы Артёма · Рация «Спарта» 104.7 МГц',
        sidebarSub: 'Станция ВДНХ · Волна 104.7 МГц',
        bootNote: 'ПОИСК ЧАСТОТЫ 104.7 МГц · ФИЛЬТР 14:20',
        hudTag: '104.7 МГц · ФИЛЬТР 14:20 · 0.16 мкЗв',
        showHudChip: true,
        inputPlaceholder: 'Передать по рации (Приём)…',
        typingLabel: 'выходит на частоту…',
        recordingLabel: 'жмёт тангенту…',
        notifyTitle: '📻 ПЕРЕХВАТ 104.7 МГц',
        supportsLight: false,
        swatchDark: ['#141210', '#ff7b29', '#38bdf8'],
        presence: {
            online: 'в эфире • 104.7 МГц (приём)',
            today: t => `на связи со станции · ${t}`,
            yesterday: t => `выходил(а) в эфир вчера · ${t}`,
            older: d => `в тоннеле с ${d}`,
            idle: 'частота открыта • тишина в тоннеле',
        },
        emblem: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19V5l8 7 8-7v14" fill="none"/><path d="M7.5 19v-7l4.5 4 4.5-4v7" stroke-opacity="0.65"/><line x1="2.5" y1="19" x2="21.5" y2="19"/></svg>`,
    },
    medieval: {
        id: 'medieval',
        name: 'Воронья почта',
        short: 'Средневековье',
        tagline: 'Иллюминированный манускрипт · Свеча и сургуч',
        sidebarSub: 'Скрипторий · Воронья башня',
        bootNote: 'Зажигается свеча · Срывается печать…',
        hudTag: 'Воронья грамота · При свете свечи',
        showHudChip: true,
        inputPlaceholder: 'Вывести письмо пером…',
        typingLabel: 'ворон в пути…',
        recordingLabel: 'записывает устную весть…',
        notifyTitle: '🪶 Прилетел ворон',
        supportsLight: false,
        swatchDark: ['#1e150f', '#f4e4c1', '#9f1d24'],
        presence: {
            online: 'ворон на башне · ждёт ответа',
            today: t => `гонец прибыл в ${t}`,
            yesterday: t => `весть получена вчера в ${t}`,
            older: d => `последняя грамота — ${d}`,
            idle: 'ворон готов к отправке',
        },
        emblem: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.2 3.8c-4.5.3-9 2.8-12 6.8l-3.4 9.6 9.6-3.4c4-3 6.5-7.5 6.8-12z" fill="currentColor" fill-opacity="0.18"/><path d="M4.8 20.2L14 11"/></svg>`,
    },
    mystic: {
        id: 'mystic',
        name: 'Гримуар',
        short: 'Гримуар',
        tagline: 'Звёздный фолиант · Руны, луна и эфир',
        sidebarSub: 'Зеркало эфира · Пелена тонка',
        bootNote: 'Нить эфира отзывается на зов…',
        hudTag: 'Зеркало эфира · Пелена тонка',
        showHudChip: true,
        inputPlaceholder: 'Начертать ответ в зеркале…',
        typingLabel: 'выводит знаки…',
        recordingLabel: 'шёпот приближается…',
        notifyTitle: '✨ Знак из эфира',
        supportsLight: false,
        swatchDark: ['#160c24', '#53228b', '#d4af37'],
        presence: {
            online: 'нить эфира светится',
            today: t => `отклик в зеркале · ${t}`,
            yesterday: t => `шёпот вчера в ${t}`,
            older: d => `зеркало молчит с ${d}`,
            idle: 'пелена тиха',
        },
        emblem: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l2.3 6.5L21 10.8l-6.7 2.3L12 19.6l-2.3-6.5L3 10.8l6.7-2.3z" fill="currentColor" fill-opacity="0.16"/><circle cx="12" cy="11" r="9.2" stroke-dasharray="2.5 3.5"/></svg>`,
    },
    tavern: {
        id: 'tavern',
        name: 'Таверна',
        short: 'Таверна',
        tagline: 'В палитре вашей темы SillyTavern',
        sidebarSub: 'В палитре SillyTavern',
        bootNote: 'Подключение к чату…',
        hudTag: 'Связь · Тема таверны',
        showHudChip: false,
        inputPlaceholder: 'Сообщение',
        typingLabel: 'печатает…',
        recordingLabel: 'записывает голосовое…',
        notifyTitle: '💬 Связь',
        supportsLight: false,
        swatchDark: ['#22252b', '#2b5278', '#7aa2f7'],
        presence: {
            online: 'в сети',
            today: t => `был(а) в сети в ${t}`,
            yesterday: t => `был(а) в сети вчера в ${t}`,
            older: d => `был(а) в сети ${d}`,
            idle: 'был(а) недавно',
        },
        emblem: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" fill="currentColor" fill-opacity="0.16"/></svg>`,
    },
};

export function validThemeId(id) {
    return THEME_IDS.includes(id) ? id : 'telegram';
}

export function themeMeta(id) {
    return THEMES[validThemeId(id)];
}

export function effectiveColorMode(themeId, colorMode) {
    const meta = themeMeta(themeId);
    if (!meta.supportsLight) return 'dark';
    return colorMode === 'light' ? 'light' : 'dark';
}

export function formatThemePresence(themeId, lastCharAt, { now = Date.now(), playing = false } = {}) {
    const meta = themeMeta(themeId);
    const p = meta.presence;
    const online = Boolean(playing || (lastCharAt != null && now - lastCharAt < ONLINE_AFTER_MESSAGE_MS));
    if (online) return { text: p.online, online: true };
    if (lastCharAt == null) return { text: p.idle, online: false };

    const t = formatTime(lastCharAt);
    if (dayKey(lastCharAt) === dayKey(now)) return { text: p.today(t), online: false };
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    if (dayKey(lastCharAt) === dayKey(yesterday)) return { text: p.yesterday(t), online: false };
    return { text: p.older(dayLabel(lastCharAt, now)), online: false };
}
