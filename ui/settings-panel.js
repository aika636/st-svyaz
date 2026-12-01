import { getSettings, patchSettings, fail } from '../st/ctx.js';

export async function mountSettingsPanel(onOpen) {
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
        ent.addEventListener('change', () => patchSettings({ enterSends: ent.checked }));
        wrap.querySelector('#svz_open').addEventListener('click', onOpen);
        host.append(...wrap.children);
    } catch (e) {
        fail('панель настроек не создана', e);
    }
}
