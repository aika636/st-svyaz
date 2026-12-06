import { getCtx, getEventTypes, getSettings, onSettingsChanged, syncSettingsBetweenTabs, log, warn, fail } from './st/ctx.js';
import { cancelPendingReplies, openForCurrentCharacter, openMessengerHub, reconcileCurrentCharacter, refreshVisibleMood,
    refreshVisibleSpeak, resetCurrentMemory, startStoryEventsLoop } from './app.js';
import { mountSettingsPanel } from './ui/settings-panel.js';
import { mountFab } from './ui/fab.js';
import { protectActiveChat, stopWatchingActiveChat } from './st/chat-guard.js';
import { pokeCurrentCharacter, startProactive } from './st/proactive.js';
import { initAccount } from './st/account.js';
import { watchMoodActivity } from './st/mood.js';
import { startMainChatBridge } from './st/main-chat-bridge.js';

export { disableMainChatBridge, enableMainChatBridge } from './st/main-chat-bridge.js';

const WAND_ID = 'svz_wand_item';
const CHARACTER_ACTIONS = '#form_create .form_create_bottom_buttons_block';
let ready = false;

function addWandItem() {
    const menu = document.getElementById('extensionsMenu');
    if (!menu || document.getElementById(WAND_ID)) return;
    const item = document.createElement('div');
    item.id = WAND_ID;
    item.className = 'list-group-item flex-container flexGap5';
    item.setAttribute('data-svz-own', '');
    const icon = document.createElement('div');
    icon.className = 'fa-solid fa-comments extensionsMenuExtensionButton';
    const label = document.createElement('span');
    label.textContent = 'Связь';
    item.append(icon, label);
    item.addEventListener('click', () => openMessengerHub());
    menu.append(item);
}

function updateCharacterButton() {
    const actions = document.querySelector(CHARACTER_ACTIONS);
    if (!actions) return;
    let button = actions.querySelector('.svz-character-open');
    if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.className = 'svz-character-open menu_button fa-solid fa-comments';
        button.title = 'Открыть Связь';
        button.setAttribute('aria-label', button.title);
        button.setAttribute('data-svz-own', '');
        button.addEventListener('click', () => openForCurrentCharacter());
        actions.append(button);
    }
    const ctx = getCtx();
    button.hidden = Boolean(ctx.groupId) || !ctx.characters?.[ctx.characterId];
}

function addSlash() {
    const ctx = getCtx();
    try {
        ctx.SlashCommandParser.addCommandObject(ctx.SlashCommand.fromProps({
            name: 'svyaz',
            callback: async () => { await openMessengerHub(); return ''; },
            helpString: 'Открыть переписку «Связь».',
        }));
        ctx.SlashCommandParser.addCommandObject(ctx.SlashCommand.fromProps({
            name: 'svyaz-poke',
            callback: async () => { await pokeCurrentCharacter(); return ''; },
            helpString: 'Попросить текущего персонажа написать первым. Суточный лимит действует.',
        }));
    } catch (e) {
        warn('слэш-команда /svyaz не зарегистрирована', e);
    }
}

async function init() {
    if (ready) return;
    ready = true;
    try {
        const ctx = getCtx();
        await initAccount(ctx);
        const { CHAT_CHANGED: chatChanged, CHARACTER_EDITOR_OPENED: editorOpened } = getEventTypes(ctx);
        if (chatChanged) ctx.eventSource?.on(chatChanged, protectActiveChat);
        if (chatChanged) ctx.eventSource?.on(chatChanged, updateCharacterButton);
        if (editorOpened) ctx.eventSource?.on(editorOpened, updateCharacterButton);
        protectActiveChat();
        window.addEventListener('pagehide', stopWatchingActiveChat);
        window.addEventListener('pageshow', protectActiveChat);
        getSettings();
        addWandItem();
        updateCharacterButton();
        addSlash();
        onSettingsChanged(settings => {
            if (!settings.enabled) cancelPendingReplies();
            refreshVisibleMood();
            refreshVisibleSpeak(settings);
        });
        syncSettingsBetweenTabs();
        startMainChatBridge(ctx);
        watchMoodActivity();
        startProactive();
        startStoryEventsLoop();
        mountFab({ onOpen: () => openMessengerHub() });
        mountSettingsPanel(openMessengerHub, resetCurrentMemory, reconcileCurrentCharacter);
        log('готово');
    } catch (e) {
        fail('ошибка инициализации', e);
    }
}

try {
    const ctx = getCtx();
    const ev = getEventTypes(ctx).APP_READY;
    if (ev && ctx.eventSource) ctx.eventSource.on(ev, init);
    if (document.getElementById('extensionsMenu')) init();
    else {
        document.addEventListener('DOMContentLoaded', () => setTimeout(init, 400), { once: true });
        setTimeout(init, 1000);
    }
} catch (e) {
    fail('не удалось запуститься', e);
}
