// Work over many rows in memory, with the event loop free in between (#65 step 9): what the reports do with every row
// after the read, which would hold the other requests up in one go.
import type { Compare } from './collate.ts';
import { sortBy } from './collate.ts';

const waiting: (() => void)[] = [];
function next(): void {
    waiting.shift()!();
    if (waiting.length > 0) setImmediate(next);
}

/**
 * Leaves the event loop free once. Of several requests at work at the same time one goes on per round, in the order
 * they came: with all of them in each round, every other request would wait for a step of each, round after round.
 */
export const turn = (): Promise<void> => new Promise((resolve) => {
    if (waiting.push(resolve) === 1) setImmediate(next);
});

const STEP = 1_000;

/** take for each row, in order, with a turn of the event loop after every 1,000. */
export async function inTurns<T>(rows: Iterable<T>, take: (row: T) => void): Promise<void> {
    let seen = 0;
    for (const row of rows) {
        take(row);
        if (++seen % STEP === 0) await turn();
    }
}

/** sortBy with turns: runs of 1,000 rows sorted on their own, then merged two by two, the first of equal rows first. */
export async function sortInTurns<T>(rows: Iterable<T>, ...compares: readonly Compare<T>[]): Promise<T[]> {
    const all = [...rows];
    let runs: T[][] = [];
    for (let i = 0; i < all.length; i += STEP) {
        runs.push(sortBy(all.slice(i, i + STEP), ...compares));
        await turn();
    }
    const after = (a: T, b: T): boolean => {
        for (const compare of compares) {
            const order = compare(a, b);
            if (order !== 0) return order > 0;
        }
        return false;
    };
    let seen = 0;
    while (runs.length > 1) {
        const next: T[][] = [];
        for (let i = 0; i < runs.length; i += 2) {
            const [a, b] = [runs[i]!, runs[i + 1]];
            if (b === undefined) {
                next.push(a);
                continue;
            }
            const merged: T[] = [];
            for (let x = 0, y = 0; x < a.length || y < b.length;) {
                merged.push(y === b.length || (x < a.length && !after(a[x]!, b[y]!)) ? a[x++]! : b[y++]!);
                if (++seen % STEP === 0) await turn();
            }
            next.push(merged);
        }
        runs = next;
    }
    return runs[0] ?? [];
}
