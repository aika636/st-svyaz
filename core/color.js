// Яркость, при которой контраст с чёрным и белым одинаков.
const LIGHT_SCHEME_LUMINANCE = Math.sqrt(0.05 * 1.05) - 0.05;

function linearChannel(channel) {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance([red, green, blue]) {
    return 0.2126 * linearChannel(red) + 0.7152 * linearChannel(green) + 0.0722 * linearChannel(blue);
}

export function colorScheme(rgb) {
    return relativeLuminance(rgb) >= LIGHT_SCHEME_LUMINANCE ? 'light' : 'dark';
}
