import { LIMITS, validAvatar } from '../core/settings.js';
import { getCtx, getEventTypes, getSettings, patchSettings, onSettingsChanged, fail } from '../st/ctx.js';
import { bindVoiceSettings } from './voice-settings.js';
import { getReplyProfiles } from '../st/generate.js';

const CURRENT_CONNECTION = 'Текущее подключение таверны';
const NUMBER_FIELDS = {
    historyLength: 'svz_history_length',
    summaryEvery: 'svz_summary_every',
    maxTokens: 'svz_max_tokens',
    photosPerDay: 'svz_photos_per_day',
    replyWait: 'svz_reply_wait',
};
const BRIDGE_NUMBERS = {
    mainChatBridgeDepth: 'svz_main_chat_bridge_depth',
    mainChatBridgeMessages: 'svz_main_chat_bridge_messages',
};
const PROACTIVE_NUMBERS = {
    gapMin: 'svz_gap_min',
    gapMax: 'svz_gap_max',
    silenceHours: 'svz_silence_hours',
    proactivePerDay: 'svz_proactive_per_day',
    maxUnanswered: 'svz_max_unanswered',
};

function currentAvatar() {
    const ctx = getCtx();
    const avatar = ctx.characters?.[ctx.characterId]?.avatar;
    return !ctx.groupId && validAvatar(avatar) ? avatar : null;
}

function bindNotifications(control, status) {
    function refresh(settings = getSettings()) {
        const permission = globalThis.Notification?.permission;
        const enabled = permission === 'granted' && settings.notifications;
        control.disabled = !permission || permission === 'denied';
        control.textContent = enabled ? 'Выключить уведомления' : 'Включить уведомления';
        if (!permission) status.textContent = 'Уведомления недоступны в этом браузере.';
        else if (permission === 'denied') status.textContent = 'Разрешение заблокировано в настройках браузера.';
        else if (permission === 'granted') status.textContent = enabled ? 'Разрешены и включены.' : 'Разрешены браузером.';
        else status.textContent = 'Браузер ещё не запрашивал разрешение.';
    }

    control.addEventListener('click', async () => {
        const notification = globalThis.Notification;
        if (!notification || notification.permission === 'denied') return;
        if (notification.permission === 'granted') {
            patchSettings({ notifications: !getSettings().notifications });
            return;
        }
        try {
            const permission = await notification.requestPermission();
            patchSettings({ notifications: permission === 'granted' });
        } catch {
            status.textContent = 'Браузер не смог запросить разрешение.';
        }
    });
    onSettingsChanged(refresh);
    refresh();
}

function bindProactive(wrap) {
    const enabled = wrap.querySelector('#svz_proactive_enabled');
    const current = wrap.querySelector('#svz_proactive_current');
    const catchUp = wrap.querySelector('#svz_catch_up');
    const from = wrap.querySelector('#svz_active_from');
    const to = wrap.querySelector('#svz_active_to');
    const numbers = Object.entries(PROACTIVE_NUMBERS).map(([key, id]) => [key, wrap.querySelector(`#${id}`)]);

    function refresh(settings = getSettings()) {
        const avatar = currentAvatar();
        enabled.checked = settings.proactiveEnabled;
        current.disabled = !avatar;
        current.checked = settings.proactiveChars.includes(avatar);
        catchUp.checked = settings.catchUp;
        from.value = settings.activeFrom;
        to.value = settings.activeTo;
        for (const [key, input] of numbers) {
            input.min = key === 'gapMax' ? settings.gapMin : LIMITS[key].min;
            input.max = LIMITS[key].max;
            if (document.activeElement !== input) input.value = settings[key];
        }
    }
    enabled.addEventListener('change', () => patchSettings({ proactiveEnabled: enabled.checked }));
    current.addEventListener('change', () => {
        const avatar = currentAvatar();
        if (!avatar) return;
        const selected = new Set(getSettings().proactiveChars);
        if (current.checked) selected.add(avatar);
        else selected.delete(avatar);
        patchSettings({ proactiveChars: [...selected] });
    });
    catchUp.addEventListener('change', () => patchSettings({ catchUp: catchUp.checked }));
    from.addEventListener('change', () => patchSettings({ activeFrom: from.value }));
    to.addEventListener('change', () => patchSettings({ activeTo: to.value }));
    for (const [key, input] of numbers) {
        input.addEventListener('change', () => {
            input.value = patchSettings({ [key]: input.valueAsNumber })[key];
        });
    }
    const ctx = getCtx();
    const chatChanged = getEventTypes(ctx).CHAT_CHANGED;
    if (chatChanged) ctx.eventSource?.on(chatChanged, () => refresh());
    onSettingsChanged(refresh);
    bindNotifications(wrap.querySelector('#svz_notifications'), wrap.querySelector('#svz_notification_status'));
    refresh();
}

function bindProfileSelect(select) {
    function refresh() {
        const selected = getSettings().profileId;
        const profiles = getReplyProfiles();
        const options = profiles.map(profile => {
            const option = document.createElement('option');
            option.textContent = profile.name;
            option.value = profile.id;
            return option;
        });
        if (selected && !profiles.some(profile => profile.id === selected)) {
            const missing = new Option(CURRENT_CONNECTION, selected);
            missing.hidden = true;
            options.push(missing);
        }
        select.replaceChildren(new Option(CURRENT_CONNECTION, ''), ...options);
        select.value = selected;
    }

    refresh();
    select.addEventListener('change', () => patchSettings({ profileId: select.value }));
    onSettingsChanged(settings => {
        if (select.value !== settings.profileId) refresh();
    });
    const ctx = getCtx();
    const events = getEventTypes(ctx);
    for (const event of [events.CONNECTION_PROFILE_CREATED, events.CONNECTION_PROFILE_UPDATED, events.CONNECTION_PROFILE_DELETED]) {
        if (event) ctx.eventSource?.on(event, refresh);
    }
}

function bindMood(wrap, onReconcile) {
    const strength = wrap.querySelector('#svz_mood_strength');
    const decay = wrap.querySelector('#svz_mood_decay_hours');
    const reconcile = wrap.querySelector('#svz_reconcile_current');
    decay.min = LIMITS.moodDecayHours.min;
    decay.max = LIMITS.moodDecayHours.max;
    let saving = false;

    function refresh(settings = getSettings()) {
        strength.value = settings.moodStrength;
        if (document.activeElement !== decay) decay.value = settings.moodDecayHours;
        reconcile.disabled = saving || !onReconcile || !currentAvatar();
    }

    strength.addEventListener('change', () => patchSettings({ moodStrength: Number(strength.value) }));
    decay.addEventListener('change', () => {
        decay.value = patchSettings({ moodDecayHours: decay.valueAsNumber }).moodDecayHours;
    });
    reconcile.addEventListener('click', async () => {
        saving = true;
        refresh();
        try {
            await onReconcile?.();
        } finally {
            saving = false;
            refresh();
        }
    });
    const ctx = getCtx();
    const chatChanged = getEventTypes(ctx).CHAT_CHANGED;
    if (chatChanged) ctx.eventSource?.on(chatChanged, () => refresh());
    onSettingsChanged(refresh);
    refresh();
}

function bindAppearance(wrap) {
    const theme = wrap.querySelector('#svz_ui_theme');
    const colorMode = wrap.querySelector('#svz_ui_color_mode');
    const animations = wrap.querySelector('#svz_ui_animations');
    const splash = wrap.querySelector('#svz_ui_splash');
    const fab = wrap.querySelector('#svz_ui_fab');
    const sounds = wrap.querySelector('#svz_ui_sounds');
    if (!theme) return;

    function refresh(settings = getSettings()) {
        theme.value = settings.uiTheme;
        colorMode.value = settings.uiColorMode;
        animations.checked = settings.uiAnimations;
        splash.checked = settings.uiSplash;
        fab.checked = settings.uiFab;
        sounds.checked = settings.uiSounds;
    }

    theme.addEventListener('change', () => patchSettings({ uiTheme: theme.value }));
    colorMode.addEventListener('change', () => patchSettings({ uiColorMode: colorMode.value }));
    animations.addEventListener('change', () => patchSettings({ uiAnimations: animations.checked }));
    splash.addEventListener('change', () => patchSettings({ uiSplash: splash.checked }));
    fab.addEventListener('change', () => patchSettings({ uiFab: fab.checked }));
    sounds.addEventListener('change', () => patchSettings({ uiSounds: sounds.checked }));
    onSettingsChanged(refresh);
    refresh();
}

function bindMainChatBridge(wrap) {
    const enabled = wrap.querySelector('#svz_main_chat_bridge');
    const fields = Object.entries(BRIDGE_NUMBERS).map(([key, id]) => [key, wrap.querySelector(`#${id}`)]);

    function refresh(settings = getSettings()) {
        enabled.checked = settings.mainChatBridge;
        for (const [key, input] of fields) {
            if (document.activeElement !== input) input.value = settings[key];
            input.disabled = !settings.mainChatBridge;
        }
    }

    enabled.addEventListener('change', () => patchSettings({ mainChatBridge: enabled.checked }));
    for (const [key, input] of fields) {
        input.min = LIMITS[key].min;
        input.max = LIMITS[key].max;
        input.addEventListener('change', () => {
            input.value = patchSettings({ [key]: input.valueAsNumber })[key];
        });
    }
    onSettingsChanged(refresh);
    refresh();
}

export async function mountSettingsPanel(onOpen, onResetMemory, onReconcile) {
    const host = document.getElementById('extensions_settings');
    if (!host || host.querySelector('.svz-settings')) return;
    try {
        const html = await (await fetch(new URL('../settings.html', import.meta.url))).text();
        const wrap = document.createElement('div');
        wrap.innerHTML = html;
        const s = getSettings();
        const en = wrap.querySelector('#svz_enabled');
        const ent = wrap.querySelector('#svz_enter_sends');
        en.checked = s.enabled;
        ent.checked = s.enterSends;
        en.addEventListener('change', () => patchSettings({ enabled: en.checked }));
        onSettingsChanged(settings => { en.checked = settings.enabled; });
        ent.addEventListener('change', () => patchSettings({ enterSends: ent.checked }));
        const memory = wrap.querySelector('#svz_memory_enabled');
        memory.checked = s.memoryEnabled;
        memory.addEventListener('change', () => patchSettings({ memoryEnabled: memory.checked }));
        bindMainChatBridge(wrap);
        const imageMode = wrap.querySelector('#svz_image_mode');
        imageMode.value = s.imageMode;
        imageMode.addEventListener('change', () => patchSettings({ imageMode: imageMode.value }));
        onSettingsChanged(settings => { imageMode.value = settings.imageMode; });
        const characterPhotos = wrap.querySelector('#svz_character_photos');
        characterPhotos.checked = s.characterPhotos;
        characterPhotos.addEventListener('change', () => patchSettings({ characterPhotos: characterPhotos.checked }));
        bindProfileSelect(wrap.querySelector('#svz_profile_id'));
        bindProactive(wrap);
        bindMood(wrap, onReconcile);
        bindVoiceSettings(wrap, currentAvatar);
        bindAppearance(wrap);
        for (const [key, id] of Object.entries(NUMBER_FIELDS)) {
            const input = wrap.querySelector(`#${id}`);
            input.min = LIMITS[key].min;
            input.max = LIMITS[key].max;
            input.value = s[key];
            input.addEventListener('change', () => {
                input.value = patchSettings({ [key]: input.valueAsNumber })[key];
            });
        }
        const extra = wrap.querySelector('#svz_extra_prompt');
        extra.maxLength = LIMITS.extraPrompt;
        extra.value = s.extraPrompt;
        extra.addEventListener('input', () => patchSettings({ extraPrompt: extra.value }));
        wrap.querySelector('#svz_open').addEventListener('click', onOpen);
        wrap.querySelector('#svz_reset_memory').addEventListener('click', onResetMemory);
        host.append(...wrap.children);
    } catch (e) {
        fail('панель настроек не создана', e);
    }
}
