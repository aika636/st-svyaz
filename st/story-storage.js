import { emptyStory, normalizeStory } from '../core/story.js';
import { withBrowserLock } from './browser-lock.js';

const STORAGE_PREFIX = 'svz_story_v1:';

export function storyStorageKey(avatar) {
    return STORAGE_PREFIX + avatar;
}

export function withStoryLock(avatar, update, { required = false } = {}) {
    return withBrowserLock(storyStorageKey(avatar), 'story', update, { accountScoped: false, required });
}

export function getStory(avatar, charName = '') {
    if (!avatar) return emptyStory('', charName);
    try {
        const raw = localStorage.getItem(storyStorageKey(avatar));
        return raw ? normalizeStory(JSON.parse(raw), avatar, charName) : emptyStory(avatar, charName);
    } catch {
        return emptyStory(avatar, charName);
    }
}
