// One lock for what replaces the data or the program (#103): a restore of a backup and an update from the browser shut
// each other out, and each of them a second one of its own kind. It lives in this process, as both begin here.

export type Work = 'restore' | 'update';

let held: { readonly work: Work } | null = null;

/** Takes the lock and gives the function that releases it; null while it is held. */
export function take(work: Work): (() => void) | null {
    if (held !== null) return null;
    const mine = held = { work };
    // Called a second time it does nothing, also when somebody else has the lock by then
    return () => {
        if (held === mine) held = null;
    };
}

/** What holds the lock, or null. */
export const busyWith = (): Work | null => held?.work ?? null;
