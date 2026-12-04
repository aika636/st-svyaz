const USER_IMAGES = '/user/images/';
const CHARACTER_IMAGES = '/characters/';
const EXTENSION_ASSETS = new URL('../assets/', import.meta.url);
const UNSAFE_CHARACTERS = /[/\\?\u0000-\u001f\u007f]/u;

function isFileSegment(name) {
    return name && name !== '.' && name !== '..' && !UNSAFE_CHARACTERS.test(name);
}

function decodePathSegment(segment) {
    return segment.replace(/%([a-f\d]{2})/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));
}

function isSafeImagePath(path) {
    const [pathname] = path.split(/[?#]/, 1);
    return pathname.split('/').every(segment => {
        const decoded = decodePathSegment(segment);
        // ST может декодировать путь дважды.
        return isFileSegment(decoded) && isFileSegment(decodePathSegment(decoded));
    });
}

export function safeImageUrl(value, origin) {
    if (typeof value !== 'string' || value.trim() !== value || /[\u0000-\u001f\u007f]/u.test(value)) return null;
    if (/^data:image\/[a-z\d.+-]+[;,]/i.test(value)) return value;
    if (value.includes('\\')) return null;

    const path = origin && value.startsWith(origin + '/') ? value.slice(origin.length) : value;
    if (path.startsWith('/thumbnail?')) return value;
    for (const prefix of [USER_IMAGES, CHARACTER_IMAGES]) {
        if (path.startsWith(prefix) && isSafeImagePath(path.slice(prefix.length))) return value;
    }

    const asset = /^(?:\.\/)?assets\/(.*)$/u.exec(value);
    if (asset && isSafeImagePath(asset[1])) return new URL(`./${asset[1]}`, EXTENSION_ASSETS).href;
    return null;
}

export function userImageUrl(value, origin) {
    if (typeof value !== 'string' || !origin) return null;
    const path = value.startsWith(origin + USER_IMAGES) ? value.slice(origin.length) : value;
    if (!path.startsWith(USER_IMAGES)) return null;
    const segments = path.slice(USER_IMAGES.length).split('/');
    if (!segments.every(isFileSegment)) return null;
    try {
        // Express декодирует параметры маршрута, затем ST декодирует путь ещё раз.
        const encoded = segments.map(segment => encodeURIComponent(encodeURIComponent(segment)));
        return origin + USER_IMAGES + encoded.join('/');
    } catch {
        return null;
    }
}

export function generatedPhotoUrl(value, origin) {
    if (typeof value !== 'string' || !/\.(?:png|jpe?g|webp|gif)$/i.test(value)) return null;
    return userImageUrl(value, origin);
}
