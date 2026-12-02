import { buildSummaryPrompt, pendingForSummary, summaryText } from '../core/memory.js';
import { getSettings, warn } from './ctx.js';
import { generateReply } from './generate.js';
import { withReplyLock } from './browser-lock.js';

const SUMMARY_MAX_TOKENS = 500;
const updates = new Map();

async function updateMemory(conv, { names, resetId }) {
    const settings = getSettings();
    if (!settings.enabled || !settings.memoryEnabled || !await conv.refresh()) return;
    const previous = conv.memory();
    if (previous.summaryResetId !== resetId) return;
    const views = conv.views().filter(view => view.state !== 'failed');
    const pending = pendingForSummary(views, previous.summary, settings.historyLength, settings.summaryEvery);
    if (!pending.length) return;
    const existing = views.some(view => view.id === previous.summary?.upToId) ? previous.summary : undefined;
    const prompt = buildSummaryPrompt(pending, existing);
    const text = summaryText(await generateReply(prompt, {
        ...names, profileId: settings.profileId, maxTokens: SUMMARY_MAX_TOKENS, conversation: conv, quiet: true,
    }));
    const current = getSettings();
    if (!text || !current.enabled || !current.memoryEnabled) return;
    await conv.saveSummary(previous, pending, { text, upToId: pending.at(-1).id, updatedAt: new Date().toISOString() }, current);
}

export async function scheduleMemory(conv, names) {
    if (!getSettings().memoryEnabled) return;
    const update = { names, resetId: conv.memory().summaryResetId };
    const active = updates.get(conv.key);
    if (active) {
        active.next = update;
        return;
    }
    const updating = conv.retain();
    const job = { next: update };
    updates.set(conv.key, job);
    try {
        while (job.next) {
            const update = job.next;
            job.next = null;
            try {
                await withReplyLock(updating.avatar, () => updateMemory(updating, update));
            } catch {
                warn('не удалось обновить память переписки');
            }
        }
    } finally {
        updates.delete(conv.key);
        updating.release();
    }
}
