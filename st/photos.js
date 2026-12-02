import { getCtx, getSettings, warn } from './ctx.js';
import { getReplyProfile, ReplyError } from './generate.js';

const INLINE_IMAGE_LIMIT = 2;
const MAX_SIDE_PX = 1024;
const JPEG_QUALITY = 0.82;
const MAX_CAPTION_CHARS = 600;
const CAPTION_PROMPT = 'Кратко опиши видимые детали фото по-русски. Не добавляй предположения.';
const ROUTE_FIELDS = [
    ['reverse_proxy'], ['custom_url'], ['azure_base_url'], ['azure_deployment_name'],
    ['azure_api_version'], ['vertexai_auth_mode'], ['vertexai_region'], ['vertexai_express_project_id'],
    ['zai_endpoint'], ['pollinations_endpoint'], ['siliconflow_endpoint'], ['minimax_endpoint'],
    ['workers_ai_account_id'], ['nanogpt_provider'], ['openrouter_providers', 'provider'],
    ['openrouter_use_fallback', 'use_fallback'], ['openrouter_allow_fallbacks', 'allow_fallbacks'],
    ['openrouter_quantizations', 'quantizations'],
];

const VISION_MODELS = {
    openai: /^(?:chatgpt-4o|gpt-(?:4o|4\.1|4\.5-preview|4-turbo(?!-preview)|4-vision|5|6-astra)|o[134](?!-mini)|o4-mini)/i,
    claude: /^claude-(?:3|fable|(?:opus|sonnet|haiku)-[45])/i,
    makersuite: /^(?:gemini-(?:2\.0|2\.5|3|exp-1206|robotics)|gemma-(?:3-(?:4|12|27)b|4)|learnlm)/i,
    cohere: /^(?:c4ai-aya-vision|command-a-vision)/i,
    xai: /^grok-(?:4|2-vision)/i,
    deepseek: /^deepseek-v4-flash-vision-exp/i,
    zai: /^(?:glm-(?:4\.[56]v|5v-turbo)|autoglm-phone)/i,
    siliconflow: /^(?:Qwen\/Qwen3-VL-|zai-org\/GLM-4\.5V)/i,
};

function catalogSupportsImages(source, model) {
    switch (source) {
        case 'openrouter': return model?.architecture?.input_modalities?.includes('image');
        case 'chutes':
        case 'pollinations': return model?.input_modalities?.includes('image');
        case 'mistralai':
        case 'nanogpt': return model?.capabilities?.vision;
        case 'aimlapi': return model?.features?.includes('openai/chat-completion.vision');
        case 'electronhub': return model?.metadata?.vision;
        case 'moonshot': return model?.supports_image_in;
        case 'fireworks': return model?.supports_image_input;
        case 'workers_ai': return model?.properties?.some(property =>
            property.property_id === 'vision' && property.value === 'true');
        default: return false;
    }
}

export function profileSupportsImages(api, ctx, profile) {
    const connection = ctx.CONNECT_API_MAP?.[profile?.api];
    if (connection?.selected !== 'openai' || !api.oai_settings.media_inlining) return false;
    const { source } = connection;
    const activeSource = api.oai_settings.chat_completion_source;
    if (ctx.mainApi === 'openai' && source === activeSource && profile.model === api.getChatCompletionModel()) {
        return Boolean(api.isImageInliningSupported());
    }
    if (source === 'custom' || source === 'cometapi') return true;
    let rule = VISION_MODELS[source];
    if (source === 'azure_openai') rule = VISION_MODELS.openai;
    if (source === 'vertexai') rule = VISION_MODELS.makersuite;
    if (rule?.test(profile.model)) return true;
    const model = source === activeSource && api.model_list?.find(entry => entry.id === profile.model);
    return Boolean(catalogSupportsImages(source, model));
}

function photoDestination(api, ctx, profile) {
    const settings = api.oai_settings;
    if (profile) {
        if (!profileSupportsImages(api, ctx, profile)) return;
        const proxyUrl = api.proxies?.find(proxy => proxy.name === profile.proxy)?.url;
        return JSON.stringify([ctx.CONNECT_API_MAP[profile.api].source, profile.model,
            profile['api-url'], profile['secret-id'], proxyUrl]);
    }
    if (ctx.mainApi !== 'openai' || !settings.media_inlining || !api.isImageInliningSupported()) return;
    return JSON.stringify([settings.chat_completion_source, api.getChatCompletionModel(),
        ...ROUTE_FIELDS.map(([field]) => settings[field])]);
}

export function inlinePermission(api, ctx, profileId, profile) {
    const destination = photoDestination(api, ctx, profile);
    if (!destination) return;
    return (current, activeProfile, payload) => {
        const settings = getSettings(current);
        if (!settings.enabled || settings.imageMode !== 'inline' || settings.profileId !== profileId) return false;
        try {
            if (photoDestination(api, current, activeProfile) !== destination) return false;
            if (!payload) return true;
            const active = api.oai_settings;
            return payload.chat_completion_source === active.chat_completion_source
                && payload.model === api.getChatCompletionModel()
                && ROUTE_FIELDS.every(([setting, field = setting]) => !Object.hasOwn(payload, field)
                    || JSON.stringify(payload[field]) === JSON.stringify(active[setting]));
        } catch {
            return false;
        }
    };
}

async function permissionForInline(profileId) {
    if (!profileId && getCtx().mainApi !== 'openai') return;
    try {
        const api = await import('/scripts/openai.js');
        const ctx = getCtx();
        const profile = profileId ? getReplyProfile(ctx, profileId) : undefined;
        return inlinePermission(api, ctx, profileId, profile);
    } catch (error) {
        if (error instanceof ReplyError) throw error;
    }
}

async function loadJpeg(url, signal) {
    const address = new URL(url, location.origin);
    if (address.origin !== location.origin || !address.pathname.startsWith('/user/images/')) throw new Error('недопустимый путь к фото');
    const response = await fetch(address.href, { mode: 'same-origin', redirect: 'error', signal });
    if (!response.ok) throw new Error('фото недоступно');
    const bitmap = await createImageBitmap(await response.blob());
    try {
        const scale = Math.min(1, MAX_SIDE_PX / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext('2d', { alpha: false });
        context.fillStyle = '#fff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/jpeg', JPEG_QUALITY);
    } finally {
        bitmap.close();
    }
}

async function inlinePhotos(photos, replyTo, signal) {
    const attachments = photos.flatMap(view => view.images.map((url, index) => ({ id: view.id, url, index })));
    const target = attachments.filter(photo => photo.id === replyTo).slice(-INLINE_IMAGE_LIMIT);
    const remaining = INLINE_IMAGE_LIMIT - target.length;
    const others = remaining ? attachments.filter(photo => photo.id !== replyTo).slice(-remaining) : [];
    const images = new Map();
    for (const { id, url, index } of [...target, ...others]) {
        try {
            const data = await loadJpeg(url, signal);
            if (!images.has(id)) images.set(id, []);
            images.get(id)[index] = data;
        } catch {
            if (!signal.aborted) warn('не удалось подготовить фото для запроса');
        }
    }
    return images;
}

async function captionPhotos(photos, signal, mayCaption, { beforeCaption, onRequestStart }) {
    const captions = new Map();
    const settings = getCtx().extensionSettings;
    if (settings?.caption?.source !== 'multimodal' || settings.disabledExtensions?.includes('caption')) return captions;
    if (photos.every(view => view.caption)) return captions;
    let captionImage;
    try {
        ({ getMultimodalCaption: captionImage } = await import('/scripts/extensions/shared.js'));
    } catch {
        warn('Captioning недоступен');
        return captions;
    }
    const prompt = settings.caption.prompt?.trim() || CAPTION_PROMPT;
    for (const view of photos) {
        if (view.caption) continue;
        try {
            const descriptions = [];
            for (const url of view.images) {
                if (!mayCaption()) return captions;
                const jpeg = await loadJpeg(url, signal);
                if (beforeCaption && !await beforeCaption()) return captions;
                if (!mayCaption()) return captions;
                onRequestStart?.();
                const description = (await captionImage(jpeg, prompt)).trim();
                if (!description) throw new Error('пустая подпись');
                descriptions.push(description);
            }
            const caption = descriptions.join(' ').slice(0, MAX_CAPTION_CHARS);
            captions.set(view.id, { images: view.images, caption });
        } catch (error) {
            if (error instanceof ReplyError) throw error;
            if (!signal.aborted) warn('не удалось получить подпись фото');
        }
    }
    return captions;
}

export async function preparePhotos(views, { imageMode, profileId }, signal, replyTo, captionRequest = {}) {
    if (profileId) getReplyProfile(getCtx(), profileId);
    if (imageMode === 'off') return {};
    const photos = views.filter(view => view.isUser && view.images.length);
    if (!photos.length) return {};
    if (imageMode === 'inline') {
        const allowsImages = await permissionForInline(profileId);
        if (allowsImages) return { inlineImages: await inlinePhotos(photos, replyTo, signal), allowsImages };
    }
    function mayCaption() {
        const current = getCtx();
        const settings = getSettings(current);
        if (signal.aborted || !settings.enabled || settings.imageMode !== imageMode || settings.profileId !== profileId) return false;
        if (profileId) getReplyProfile(current, profileId);
        const extensions = current.extensionSettings;
        return extensions?.caption?.source === 'multimodal' && !extensions.disabledExtensions?.includes('caption');
    }
    if (!mayCaption()) return {};
    return { captions: await captionPhotos(photos, signal, mayCaption, captionRequest) };
}
