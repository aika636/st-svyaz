const USER_IMAGES = '/user/images/';
const UNSAFE_CHARACTERS = /[/\\?\u0000-\u001f\u007f]/u;

function isFileSegment(name) {
    return name && name !== '.' && name !== '..' && !UNSAFE_CHARACTERS.test(name);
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
