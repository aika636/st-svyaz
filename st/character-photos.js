import { generatedPhotoUrl } from '../core/image-path.js';
import { PHOTO_ATTEMPT_MS, photoPromptStyle } from '../core/character-photo.js';
import { getCtx, getSettings, isOpenInTavern, log } from './ctx.js';
import { accountKey } from './account.js';

const IMAGE_EXTENSION = 'stable-diffusion';
const PHOTO_LOCK_PREFIX = 'svyaz-photo:';
const activePhotos = new Set();
const LOCAL_SOURCE_URLS = { auto: 'auto_url', sdcpp: 'sdcpp_url', drawthings: 'drawthings_url', vlad: 'vlad_url' };
const SOURCE_KEYS = {
    novel: ['NOVEL'], openai: ['OPENAI'], aimlapi: ['AIMLAPI'], comfy: ['COMFY_RUNPOD'],
    togetherai: ['TOGETHERAI'], pollinations: ['POLLINATIONS'], stability: ['STABILITY'],
    huggingface: ['HUGGINGFACE'], chutes: ['CHUTES'], electronhub: ['ELECTRONHUB'], nanogpt: ['NANOGPT'],
    bfl: ['BFL'], falai: ['FALAI'], xai: ['XAI'], google: ['MAKERSUITE', 'VERTEXAI', 'VERTEXAI_SERVICE_ACCOUNT'],
    zai: ['ZAI'], openrouter: ['OPENROUTER'], workersai: ['WORKERS_AI'],
};
const VIDEO_MODELS = { openai: /sora-2/i, google: /^veo-/i, zai: /cogvideox|vidu/i };
const IMAGINE_MODES = /^(?:you|me|scene|raw_last|last|face|background)$|^char[\s,]/i;
const TAVERN_PROMPT_MACRO = /\{\{|<(?:USER|BOT|CHAR|GROUP|GROUP_NOT_MUTED|GROUPNOTMUTED|CHARIFNOTGROUP)>/i;
const MACRO_BRACKETS = { '{': '｛', '}': '｝', '<': '＜', '>': '＞' };
let imageQueue = Promise.resolve();
let mediaUpdates;

export function mediaChannel() {
    if (globalThis.window && globalThis.BroadcastChannel) mediaUpdates ??= new BroadcastChannel(accountKey('svyaz-media'));
    return mediaUpdates;
}

function imagineCommand(ctx) {
    if (ctx.extensionSettings?.disabledExtensions?.includes(IMAGE_EXTENSION)) return;
    const command = ctx.SlashCommandParser?.commands?.imagine;
    if (command?.source === IMAGE_EXTENSION && typeof command.callback === 'function') return command;
}

function selectedImageModel(sd) {
    if (sd.source === 'huggingface') return sd.huggingface_model_id;
    const select = globalThis.document?.getElementById?.('sd_model');
    // При устаревшем значении ST подставляет выбранную опцию перед генерацией.
    if (select?.selectedOptions?.length && !Array.from(select.options).some(option => option.value === sd.model)) {
        return select.selectedOptions[0].value;
    }
    return sd.model;
}

export function currentPhotoPromptStyle(ctx = getCtx()) {
    const sd = ctx.extensionSettings?.sd;
    return sd ? photoPromptStyle(sd.source, selectedImageModel(sd)) : photoPromptStyle();
}

function usesVideoModel(sd) {
    return Object.hasOwn(VIDEO_MODELS, sd.source) && VIDEO_MODELS[sd.source].test(selectedImageModel(sd));
}

async function sourceConfigured(ctx, sd, loadModule) {
    const { source } = sd;
    if (source === 'extras') {
        const { modules } = await loadModule('/scripts/extensions.js');
        return Array.isArray(modules) && modules.includes('sd');
    }
    if (source === 'horde') return true;
    if (Object.hasOwn(LOCAL_SOURCE_URLS, source)) return Boolean(sd[LOCAL_SOURCE_URLS[source]]);
    if (source === 'comfy') {
        if (sd.comfy_type === 'standard') return Boolean(sd.comfy_url);
        if (sd.comfy_type !== 'runpod_serverless' || !sd.comfy_runpod_url) return false;
    }
    if (source === 'workersai' && !ctx.chatCompletionSettings?.workers_ai_account_id) return false;
    if (!Object.hasOwn(SOURCE_KEYS, source)) return false;
    const { secret_state, SECRET_KEYS } = await loadModule('/scripts/secrets.js');
    return SOURCE_KEYS[source].some(name => {
        const key = SECRET_KEYS?.[name];
        const state = key && secret_state?.[key];
        return state === true || (Array.isArray(state) && state.length > 0);
    });
}

export async function characterPhotosAvailable(ctx = getCtx(), loadModule = path => import(path)) {
    const sd = ctx.extensionSettings?.sd;
    if (typeof sd?.source !== 'string' || !imagineCommand(ctx)) return false;
    const source = sd.source;
    try {
        const configured = await sourceConfigured(ctx, sd, loadModule);
        return configured && sd.source === source && !usesVideoModel(sd);
    } catch {
        return false;
    }
}

export function photoLimitInContext(conv, ctx = getCtx()) {
    const settings = getSettings(ctx);
    if (!settings.enabled || !settings.characterPhotos) return 0;
    if (ctx.groupId || ctx.characters?.[ctx.characterId]?.avatar !== conv.avatar || isOpenInTavern(conv, ctx)) return 0;
    return settings.photosPerDay;
}

export async function photoLimitFor(conv, ctx = getCtx()) {
    const limit = photoLimitInContext(conv, ctx);
    if (!limit || !await characterPhotosAvailable(ctx)) return 0;
    return limit;
}

export function npcPhotoLimitInContext(ctx = getCtx()) {
    const settings = getSettings(ctx);
    if (!settings.enabled || !settings.characterPhotos) return 0;
    const sd = ctx.extensionSettings?.sd;
    // ComfyUI может подставить аватар открытой карточки из шаблона.
    if (!sd || sd.source === 'comfy') return 0;
    if ([sd.prompt_prefix, sd.negative_prompt].some(prefix => TAVERN_PROMPT_MACRO.test(prefix))) return 0;
    return settings.photosPerDay;
}

export async function npcPhotoLimitFor(ctx = getCtx()) {
    const limit = npcPhotoLimitInContext(ctx);
    return limit && await characterPhotosAvailable(ctx) ? limit : 0;
}

export function isPhotoRunning(id) {
    return activePhotos.has(id);
}

export async function activePhotoIds() {
    const locks = globalThis.navigator?.locks;
    try {
        const held = locks ? (await locks.query()).held : [];
        const prefix = accountKey(PHOTO_LOCK_PREFIX);
        return new Set([...activePhotos, ...held.filter(lock => lock.name.startsWith(prefix))
            .map(lock => lock.name.slice(prefix.length))]);
    } catch {
        return null;
    }
}

export function reservePhoto(id) {
    if (activePhotos.has(id)) return Promise.resolve(null);
    activePhotos.add(id);
    const locks = globalThis.navigator?.locks;
    const acquired = Promise.withResolvers();
    const finished = Promise.withResolvers();
    let expiry;
    function release() {
        clearTimeout(expiry);
        activePhotos.delete(id);
        finished.resolve();
    }
    if (!locks) return Promise.resolve(release);
    void locks.request(accountKey(PHOTO_LOCK_PREFIX + id), { ifAvailable: true }, lock => {
        if (!lock) {
            release();
            return acquired.resolve(null);
        }
        // Соседняя вкладка может начать повтор, даже если исходный запрос завис.
        expiry = setTimeout(finished.resolve, PHOTO_ATTEMPT_MS);
        acquired.resolve(release);
        return finished.promise;
    }).catch(() => {
        release();
        acquired.resolve(null);
    });
    return acquired.promise;
}

function imageTrigger(prompt) {
    // Подстановки ST и ComfyUI работают и при прямом вызове обработчика.
    const literal = prompt.replace(/%[^%]*%/g, ' ').replaceAll('%', '％')
        .replace(/[{}<>]/g, bracket => MACRO_BRACKETS[bracket]).replace(/\s+/g, ' ').trim();
    return IMAGINE_MODES.test(literal) ? `photo, ${literal}` : literal;
}

async function generateCharacterPhoto(conv, prompt, { beforeGenerate, authorizeNpc } = {}) {
    const trigger = imageTrigger(prompt);
    if (!trigger) return;
    const ctx = getCtx();
    const source = ctx.extensionSettings?.sd?.source;
    const limit = authorizeNpc ? await npcPhotoLimitFor(ctx) : await photoLimitFor(conv, ctx);
    if (!limit) return;

    function invokeImagine(beforeDispatch) {
        const current = getCtx();
        const sd = current.extensionSettings?.sd;
        const currentLimit = authorizeNpc ? npcPhotoLimitInContext(current) : photoLimitInContext(conv, current);
        if (!currentLimit || sd?.source !== source || usesVideoModel(sd)) return;
        const command = imagineCommand(current);
        if (!command) return;
        const args = { quiet: 'true', gallery: 'false' };
        if (sd.free_extend) args.extend = 'false';
        if (beforeDispatch && !beforeDispatch()) return;
        return command.callback(args, trigger);
    }

    if (beforeGenerate && !await beforeGenerate()) return;
    const path = await (authorizeNpc ? authorizeNpc(invokeImagine) : invokeImagine());
    if (generatedPhotoUrl(path, location.origin)) return path;
}

function enqueuePhoto(generate) {
    const task = imageQueue.then(generate);
    imageQueue = task.catch(() => {});
    return task;
}

export function generatePhoto(conv, prompt, beforeGenerate) {
    return enqueuePhoto(() => generateCharacterPhoto(conv, prompt, { beforeGenerate }));
}

export function generateNpcPhoto(prompt, authorizeNpc) {
    return enqueuePhoto(() => generateCharacterPhoto(null, prompt, { authorizeNpc }));
}

export async function completePhoto(conv, message, onStart) {
    let expected = message;
    let path;

    async function start() {
        const started = await conv.startPhoto(message);
        if (!started) return false;
        expected = started;
        onStart?.();
        return true;
    }

    try {
        path = await generatePhoto(conv, message.extra.svyazPhoto.prompt, start);
    } catch {
        log('генерация фото завершилась ошибкой');
    }
    try {
        if (await conv.finishPhoto(expected, path, Date.now())) return;
    } catch {
        // Подтверждение записи могло потеряться после успешного POST.
        await conv.refresh().catch(() => false);
        const view = conv.views().find(view => view.id === message.extra.svyazId);
        if (path && view?.photo?.state === 'done' && view.images.includes(generatedPhotoUrl(path, location.origin))) return;
    }
    if (path) log('сгенерированное фото не записано в переписку');
}
