export function readUpTo(views) {
    const outgoing = new Map();
    let readThrough = 0;
    for (const view of views) {
        if (view.state === 'failed') continue;
        if (view.isUser) {
            outgoing.set(view.id, outgoing.size + 1);
        } else if (!view.proactive) {
            // Ответ может сохраниться после сообщений, которых ещё не было в запросе.
            const through = outgoing.get(view.replyTo) ?? outgoing.size;
            readThrough = Math.max(readThrough, through);
        }
    }
    return new Set([...outgoing.keys()].slice(0, readThrough));
}

export function lastUnreadOutgoing(views) {
    const readIds = readUpTo(views);
    return views.findLast(view => view.isUser && view.state !== 'failed' && !readIds.has(view.id));
}
