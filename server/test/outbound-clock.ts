// The clock of the lookup tests (LookupsOptions now, timeout and after of src/lib/outbound/get.ts): it stands until a
// test moves it, so a budget, a hold or a down window ends where the test says so, however slow the computer is. What
// takes real time (a call reaching a source of the test, an answer) is waited for with reached().
import { setTimeout as sleep } from 'node:timers/promises';

/** The real seconds a test may take when what it waits for never comes: far over any pause of the computer. */
export const LIMIT = { timeout: 180_000 };
const REACHED_MS = 60_000;

/** Waits until done() holds; an error when it does not within a minute of looking. */
export async function reached(done: () => boolean, what: string): Promise<void> {
    // Counted in looks, so a computer that stands still uses none of them up
    for (let looks = 0; !done(); looks++) {
        if (looks >= REACHED_MS / 5) throw new Error(`never reached: ${what}`);
        await sleep(5);
    }
}

/** The result of a call that must come while the clock stands; an error when it does not within a minute. */
export async function answered<T>(call: Promise<T>, what: string): Promise<T> {
    let settled = false;
    const end = (): void => void (settled = true);
    call.then(end, end);
    await reached(() => settled, what);
    return call;
}

/** A few turns of the event loop: what is due at once has run. */
async function turns(n = 5): Promise<void> {
    for (let i = 0; i < n; i++) await new Promise((resolve) => setImmediate(resolve));
}

export interface TestClock {
    readonly now: () => number;
    readonly timeout: (ms: number) => AbortSignal;
    readonly after: (ms: number, fn: () => void) => void;
    /** Moves it on by ms: what falls due runs in the order of its time, at its time, with the event loop turning between. */
    advance(ms: number): Promise<void>;
}

export function testClock(): TestClock {
    let at = 0;
    let due: { readonly at: number; readonly fn: () => void }[] = [];
    const after = (ms: number, fn: () => void): void => void due.push({ at: at + ms, fn });
    return {
        now: () => at,
        after,
        timeout(ms) {
            const end = new AbortController();
            after(ms, () => end.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError')));
            return end.signal;
        },
        async advance(ms) {
            // A call made just before starts at the time it was made: it takes its slot or waits for one
            await turns();
            const end = at + ms;
            for (;;) {
                const next = due.filter((d) => d.at <= end).sort((a, b) => a.at - b.at)[0];
                if (next === undefined) break;
                due = due.filter((d) => d !== next);
                at = next.at;
                next.fn();
                await turns();
            }
            at = end;
            await turns();
        },
    };
}
