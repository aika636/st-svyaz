import { LIMITS } from '../core/settings.js';
import { getCtx, getEventTypes, getSettings, patchSettings, fail } from '../st/ctx.js';
import { getReplyProfiles } from '../st/generate.js';

const CURRENT_CONNECTION = 'Текущее подключение таверны';
const NUMBER_FIELDS = {
    historyLength: 'svz_history_length',
    summaryEvery: 'svz_summary_every',
    maxTokens: 'svz_max_tokens',
    photosPerDay: 'svz_photos_per_day',
    replyWait: 'svz_reply_wait',
};

function bindProfileSelect(select) {
    function refresh() {
        const selected = getSettings().profileId;
        const profiles = getReplyProfiles();
        const options = profiles.map(profile => new Option(profile.name, profile.id));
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
    const ctx = getCtx();
    const events = getEventTypes(ctx);
    for (const event of [events.CONNECTION_PROFILE_CREATED, events.CONNECTION_PROFILE_UPDATED, events.CONNECTION_PROFILE_DELETED]) {
        if (event) ctx.eventSource?.on(event, refresh);
    }
}

export async function mountSettingsPanel(onOpen, onDisable, onResetMemory) {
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
        en.addEventListener('change', () => {
            if (!patchSettings({ enabled: en.checked }).enabled) onDisable?.();
        });
        ent.addEventListener('change', () => patchSettings({ enterSends: ent.checked }));
        const memory = wrap.querySelector('#svz_memory_enabled');
        memory.checked = s.memoryEnabled;
        memory.addEventListener('change', () => patchSettings({ memoryEnabled: memory.checked }));
        const imageMode = wrap.querySelector('#svz_image_mode');
        imageMode.value = s.imageMode;
        imageMode.addEventListener('change', () => patchSettings({ imageMode: imageMode.value }));
        const characterPhotos = wrap.querySelector('#svz_character_photos');
        characterPhotos.checked = s.characterPhotos;
        characterPhotos.addEventListener('change', () => patchSettings({ characterPhotos: characterPhotos.checked }));
        bindProfileSelect(wrap.querySelector('#svz_profile_id'));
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
