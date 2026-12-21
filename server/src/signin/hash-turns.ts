// Turns for the password hashes of the pages (#65 step 8h). One PBKDF2 takes a thread of the pool for tens of
// milliseconds, a pool Node shares with DNS, mail and files. Without a bound, one client spreading wrong passwords over
// many names (never braked, as each name is a new key) would grow the queue until every sign-in ran into the .NET
// app's 15 s and failed: one client could hold back everybody. So:
//   - at most 6 hashes at once (two pool threads stay for the rest);
//   - waiting tries queue per source: the client's address as the brake counts it, or a known browser (known.ts), so
//     an account's own browsers never queue behind a shared address;
//   - a free turn goes to the waiting sources in rotation, so a busy source delays another one by one hash at most;
//   - a source has at most 64 tries waiting; one beyond that, or one that waited 4 s without a turn, gets NoTurn at
//     once (the page answers 503 and counts nothing), so every sign-in answers well within the .NET app's 15 s.
// A flood from one address slows the tries of that address only; one from many addresses can still slow everybody.

export const MAX_AT_ONCE = 6;
export const MAX_WAITING = 64;
export const MAX_WAIT_MS = 4_000;

/** No turn: the source has too many tries waiting, or the try waited too long. */
export class NoTurn extends Error {}

interface Waiter {
    readonly start: () => void;
    readonly timer: NodeJS.Timeout;
}

export interface TurnOptions {
    readonly atOnce?: number;
    readonly perSource?: number;
    readonly waitMs?: number;
}

export class HashTurns {
    private running = 0;
    // The sources with tries waiting, in the order their next turn comes (a Map keeps the order of insertion)
    private readonly waiting = new Map<string, Waiter[]>();
    private readonly atOnce: number;
    private readonly perSource: number;
    private readonly waitMs: number;

    constructor(options: TurnOptions = {}) {
        this.atOnce = options.atOnce ?? MAX_AT_ONCE;
        this.perSource = options.perSource ?? MAX_WAITING;
        this.waitMs = options.waitMs ?? MAX_WAIT_MS;
    }

    /** The tries waiting now, and the hashes running (for the tests). */
    get state(): { running: number; waiting: number } {
        let waiting = 0;
        for (const list of this.waiting.values()) waiting += list.length;
        return { running: this.running, waiting };
    }

    /** Runs work when the source has its turn; rejects with NoTurn when it gets none. */
    run<T>(source: string, work: () => Promise<T>): Promise<T> {
        return new Promise<T>((resolve, reject) => {
            const start = (): void => {
                this.running += 1;
                let result: Promise<T>;
                try {
                    result = work();
                } catch (error) {
                    result = Promise.reject(error);
                }
                // The turn is free again before the caller goes on
                const free = (): void => {
                    this.running -= 1;
                    this.next();
                };
                result.then((value) => { free(); resolve(value); }, (error: unknown) => { free(); reject(error); });
            };
            if (this.running < this.atOnce && this.waiting.size === 0) return start();
            const list = this.waiting.get(source) ?? [];
            if (list.length >= this.perSource) return reject(new NoTurn('too many tries waiting from this source'));
            const waiter: Waiter = {
                start,
                timer: setTimeout(() => {
                    const at = list.indexOf(waiter);
                    if (at >= 0) list.splice(at, 1);
                    if (list.length === 0 && this.waiting.get(source) === list) this.waiting.delete(source);
                    reject(new NoTurn('no turn in time'));
                }, this.waitMs),
            };
            list.push(waiter);
            if (!this.waiting.has(source)) this.waiting.set(source, list);
        });
    }

    // A turn is free: the first source in the rotation takes it and goes to the end of the rotation.
    private next(): void {
        while (this.running < this.atOnce && this.waiting.size > 0) {
            const [source, list] = this.waiting.entries().next().value!;
            this.waiting.delete(source);
            const waiter = list.shift()!;
            if (list.length > 0) this.waiting.set(source, list);
            clearTimeout(waiter.timer);
            waiter.start();
        }
    }
}
