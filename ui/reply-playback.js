const PAUSE_AFTER_BUBBLE_MS = 120;
const playing = new WeakMap();

export const isPlayingReply = screen => playing.has(screen);

function waitUntil(time, signal) {
    if (signal.aborted || time <= Date.now()) return Promise.resolve();
    return new Promise(resolve => {
        const timer = setTimeout(finish, time - Date.now());
        function finish() {
            clearTimeout(timer);
            signal.removeEventListener('abort', finish);
            resolve();
        }
        signal.addEventListener('abort', finish, { once: true });
    });
}

export function finishReply(screen) {
    const reply = playing.get(screen);
    if (!reply || screen.signal.aborted) return;
    reply.interrupt.abort();
    screen.setTyping(false);
    for (const view of reply.bubbles) {
        if (!screen.hasMessage(view.id)) {
            const current = reply.getView(view.id);
            if (current) screen.addMessage(current);
        }
    }
}

export async function playReply(screen, views, { readIds, typingAt, getView = id => views.find(view => view.id === id) }) {
    if (screen.signal.aborted) return;
    for (const id of readIds) screen.setRead(id, true);
    const bubbles = views.filter(view => !screen.hasMessage(view.id));
    if (!bubbles.length) return;
    const interrupt = new AbortController();
    const signal = AbortSignal.any([screen.signal, interrupt.signal]);
    const reply = { bubbles, interrupt, getView };
    playing.set(screen, reply);
    screen.setReplyPlaying?.(true);
    let nextTypingAt = typingAt;
    try {
        for (const view of bubbles) {
            await waitUntil(Math.min(nextTypingAt, view.ts), signal);
            if (signal.aborted) return;
            if (!getView(view.id)) continue;
            if (view.voice) screen.setTyping(true, 'записывает голосовое…');
            else if (view.photo) screen.setTyping(true, 'отправляет фото…');
            else screen.setTyping(true);
            await waitUntil(view.ts, signal);
            if (signal.aborted) return;
            screen.setTyping(false);
            const current = getView(view.id);
            if (current && !screen.hasMessage(view.id)) screen.addMessage(current);
            nextTypingAt = Date.now() + PAUSE_AFTER_BUBBLE_MS;
        }
    } finally {
        if (playing.get(screen) === reply) {
            playing.delete(screen);
            if (!screen.signal.aborted) {
                screen.setTyping(false);
                screen.setReplyPlaying?.(false);
            }
        }
    }
}
