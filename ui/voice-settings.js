import { LIMITS } from '../core/settings.js';
import { normalizeTtsBaseUrl, supportsVoiceMp3, voiceConfig, voiceModel, voiceSpeed, voiceSpeedRange, VOICE_SPEED } from '../core/voice.js';
import { getCtx, getEventTypes, getSettings, onSettingsChanged, patchSettings, voiceSettingsCurrent } from '../st/ctx.js';
import { requestVoice, VoiceError } from '../st/voice.js';
import { playVoiceAudio, stopVoiceAudio } from './voice-player.js';

const TEST_PHRASE = 'Привет! Хорошего тебе дня.';

export function bindVoiceSettings(wrap, currentAvatar) {
    const enabled = wrap.querySelector('#svz_voice_enabled');
    const base = wrap.querySelector('#svz_tts_base_url');
    const baseError = wrap.querySelector('#svz_tts_url_error');
    const key = wrap.querySelector('#svz_tts_key');
    key.value = '';
    const keyStatus = wrap.querySelector('#svz_tts_key_status');
    const removeKey = wrap.querySelector('#svz_remove_tts_key');
    const formatStatus = wrap.querySelector('#svz_tts_format_status');
    const model = wrap.querySelector('#svz_tts_model');
    const sttModel = wrap.querySelector('#svz_stt_model');
    const sttLanguage = wrap.querySelector('#svz_stt_language');
    const limit = wrap.querySelector('#svz_voice_per_day');
    const defaultVoice = wrap.querySelector('#svz_default_voice');
    const characterVoice = wrap.querySelector('#svz_character_voice');
    const speed = wrap.querySelector('#svz_voice_speed');
    const test = wrap.querySelector('#svz_test_voice');
    const play = wrap.querySelector('#svz_play_voice_test');
    const setupHint = wrap.querySelector('#svz_tts_setup_hint');
    const status = wrap.querySelector('#svz_test_voice_status');
    let shownAvatar;
    let hasAddressDraft = false;
    let confirmedKeyAddress;
    let testing = false;
    let audio;
    let sampleUrl;

    function clearSample() {
        if (audio) stopVoiceAudio(audio);
        if (sampleUrl) URL.revokeObjectURL(sampleUrl);
        sampleUrl = undefined;
        audio = undefined;
        play.hidden = true;
    }

    function refresh(settings = getSettings()) {
        const avatar = currentAvatar();
        const profile = Object.hasOwn(settings.voices, avatar) ? settings.voices[avatar] : null;
        enabled.checked = settings.voiceEnabled;
        if (!hasAddressDraft) base.value = settings.ttsBaseUrl;
        const addressInput = base.value.trim();
        const normalizedAddress = normalizeTtsBaseUrl(addressInput);
        const invalidAddress = Boolean(addressInput && !normalizedAddress);
        const addressUnconfirmed = invalidAddress || (normalizedAddress ?? '') !== settings.ttsBaseUrl;
        baseError.hidden = !invalidAddress;
        base.setAttribute('aria-invalid', String(invalidAddress));
        keyStatus.hidden = removeKey.hidden = !settings.ttsKey;
        const keyAddress = addressUnconfirmed ? undefined : normalizedAddress;
        if (keyAddress !== confirmedKeyAddress) key.value = '';
        confirmedKeyAddress = keyAddress;
        key.disabled = !keyAddress;
        model.value = settings.ttsModel;
        sttModel.value = settings.sttModel;
        sttLanguage.value = settings.sttLanguage;
        limit.value = settings.voicePerDay;
        defaultVoice.value = settings.defaultVoice?.voice ?? '';
        characterVoice.value = profile?.voice ?? '';
        characterVoice.disabled = !avatar;
        const selectedModel = voiceModel(settings, avatar);
        const speedRange = voiceSpeedRange(selectedModel);
        speed.value = voiceSpeed(profile?.speed, speedRange) ?? '';
        speed.min = (speedRange ?? VOICE_SPEED).min;
        speed.max = (speedRange ?? VOICE_SPEED).max;
        speed.disabled = !profile || !speedRange;
        const supportsMp3 = supportsVoiceMp3(selectedModel);
        formatStatus.textContent = supportsMp3 ? '' : 'Звук этой модели сохраняется в WAV.';
        formatStatus.hidden = supportsMp3;
        setupHint.hidden = Boolean(settings.ttsBaseUrl && selectedModel);
        test.disabled = testing || addressUnconfirmed || !avatar
            || !voiceConfig(settings, avatar) || !voiceSettingsCurrent(settings);
        if (avatar !== shownAvatar) {
            clearSample();
            status.textContent = '';
            shownAvatar = avatar;
        }
    }

    limit.min = LIMITS.voicePerDay.min;
    limit.max = LIMITS.voicePerDay.max;
    sttModel.maxLength = LIMITS.sttModel;
    sttLanguage.maxLength = LIMITS.sttLanguage;
    function saveVoiceSettings(patch) {
        try {
            patchSettings(patch);
            status.textContent = '';
        } catch {
            refresh();
            status.textContent = 'Не удалось сохранить голосовые настройки. Дождитесь синхронизации и повторите.';
        }
    }

    enabled.addEventListener('change', () => saveVoiceSettings({ voiceEnabled: enabled.checked }));
    base.addEventListener('input', () => {
        const settings = getSettings();
        hasAddressDraft = base.value !== settings.ttsBaseUrl;
        refresh(settings);
    });
    base.addEventListener('change', () => {
        const input = base.value.trim();
        const ttsBaseUrl = normalizeTtsBaseUrl(input);
        hasAddressDraft = Boolean(input && !ttsBaseUrl);
        if (hasAddressDraft) {
            refresh();
            return;
        }
        saveVoiceSettings({ ttsBaseUrl: ttsBaseUrl ?? '' });
    });
    key.addEventListener('change', () => {
        const ttsKey = key.value.trim();
        key.value = '';
        const address = normalizeTtsBaseUrl(base.value.trim());
        if (!ttsKey || !address || address !== getSettings().ttsBaseUrl || address !== confirmedKeyAddress) return;
        saveVoiceSettings({ ttsKey });
    });
    removeKey.addEventListener('click', () => {
        key.value = '';
        saveVoiceSettings({ ttsKey: '' });
    });
    model.addEventListener('change', () => saveVoiceSettings({ ttsModel: model.value }));
    sttModel.addEventListener('change', () => saveVoiceSettings({ sttModel: sttModel.value }));
    sttLanguage.addEventListener('change', () => saveVoiceSettings({ sttLanguage: sttLanguage.value }));
    limit.addEventListener('change', () => saveVoiceSettings({ voicePerDay: limit.valueAsNumber }));
    defaultVoice.addEventListener('change', () => {
        saveVoiceSettings({ defaultVoice: { ...getSettings().defaultVoice, voice: defaultVoice.value } });
    });
    function updateCharacter(update) {
        const avatar = currentAvatar();
        if (!avatar || shownAvatar !== avatar) return refresh();
        const voices = getSettings().voices;
        saveVoiceSettings({ voices: { ...voices, [avatar]: { ...voices[avatar], ...update } } });
    }
    characterVoice.addEventListener('change', () => updateCharacter({ voice: characterVoice.value }));
    speed.addEventListener('change', () => updateCharacter({ speed: speed.valueAsNumber }));

    async function playSample() {
        const sample = audio;
        if (!sample) return;
        try {
            await playVoiceAudio(sample);
            if (audio === sample) {
                status.textContent = 'Голос проверен.';
                play.hidden = true;
            }
        } catch {
            if (audio === sample) {
                status.textContent = 'Запустите воспроизведение пробы.';
                play.hidden = false;
            }
        }
    }

    play.addEventListener('click', playSample);
    test.addEventListener('click', async () => {
        const avatar = currentAvatar();
        if (!avatar || test.disabled) return;
        clearSample();
        testing = true;
        test.disabled = true;
        status.textContent = 'Готовим пробу голоса…';
        try {
            const blob = await requestVoice(avatar, TEST_PHRASE);
            if (avatar !== currentAvatar()) return;
            sampleUrl = URL.createObjectURL(blob);
            audio = new Audio(sampleUrl);
            audio.addEventListener('ended', clearSample, { once: true });
            await playSample();
        } catch (error) {
            if (avatar === currentAvatar()) {
                status.textContent = error instanceof VoiceError ? error.message : 'Не удалось проверить голос.';
            }
        } finally {
            testing = false;
            refresh();
        }
    });

    const ctx = getCtx();
    const chatChanged = getEventTypes(ctx).CHAT_CHANGED;
    if (chatChanged) ctx.eventSource?.on(chatChanged, () => refresh());
    window.addEventListener('pagehide', clearSample);
    onSettingsChanged(refresh);
    refresh();
}
