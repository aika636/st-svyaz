const PICKUP_CHANCE = new Map([
    ['eager', 0.92],
    ['normal', 0.80],
    ['reluctant', 0.52],
    ['hostile', 0.38],
]);

function ringDuration(minMs, maxMs, random) {
    return Math.floor(minMs + random() * (maxMs - minMs + 1));
}

export function decideCallPickup({ npc = null, isMain = false, attempt = 1 } = {}, random = Math.random) {
    if (npc?.state === 'dead') {
        return { outcome: 'unavailable', ringMs: 4200, reason: 'Абонент вне зоны действия сети' };
    }
    if (npc?.state === 'blocked') {
        return { outcome: 'declined', ringMs: 1900, reason: 'Вызов сброшен · Вы в чёрном списке' };
    }
    if (isMain) {
        return { outcome: 'answer', ringMs: ringDuration(2300, 4100, random), reason: '' };
    }

    let chance = PICKUP_CHANCE.get(npc?.willingness) ?? PICKUP_CHANCE.get('normal');
    if (npc?.state === 'restricted') chance = Math.min(chance, 0.45);
    if (npc?.lastIgnored) chance = Math.min(0.95, chance + 0.22);
    if (attempt > 1) chance = Math.min(0.96, chance + (attempt - 1) * 0.25);

    if (random() <= chance) {
        const ringMs = (npc?.willingness === 'reluctant' || npc?.state === 'restricted')
            ? ringDuration(3600, 5600, random)
            : ringDuration(2400, 4600, random);
        return { outcome: 'answer', ringMs, reason: '' };
    }

    if (npc?.willingness === 'hostile') {
        return { outcome: 'declined', ringMs: ringDuration(2200, 3400, random), reason: `${npc.name} сбросил(а) вызов` };
    }
    return { outcome: 'no_answer', ringMs: ringDuration(4800, 6400, random), reason: 'Абонент не берёт трубку' };
}
