import { dayKey } from './time.js';

function sameSeries(message, neighbor) {
    return neighbor != null
        && Boolean(message.isUser) === Boolean(neighbor.isUser)
        && dayKey(message.ts) === dayKey(neighbor.ts);
}

export function messageSeries(previous, message, next) {
    return {
        first: !sameSeries(message, previous),
        last: !sameSeries(message, next),
    };
}
