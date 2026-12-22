// The brake on failed sign-ins (#65 step 8h, owner decision O1): after 5 failures of one key within a sliding 15
// minutes, the key waits 15 minutes from the 5th; every try during the wait is answered at once, without reading the
// user or hashing, a right password too, and does not extend it. A key is a client (its network address, address.ts,
// or a browser that signed in to the account before, known.ts) together with the SHA-256 of the typed account text,
// so the account itself is never locked: the same account from another client is not held back. Only Node checks
// passwords on a page, so the counts live here, in memory: a restart forgets them.
//
// A try takes a slot in the same synchronous step as the check, before anything is awaited, so tries in flight count
// toward the 5: 50 parallel wrong passwords get 5 hashes, not 50. Every slot is given up exactly once (Slot): a failure
// turns it into a failure, a success clears the key (its failures and wait; the slots of other tries in flight stay),
// every other end (no hash turn, a busy database, an error) gives it back. A slot has no time limit, as every await
// after it is bounded.
//
// One map per kind (sign-in, "forgot password" from 8i, and the own current password from 11d), each at most 50,000 keys. A
// full map never refuses a new key (that would let one client hold back everybody): it drops the key with the fewest
// failures, the oldest among equals, a waiting key only when every other key waits, and never a key with open slots. The
// choice costs O(1): the keys without open slots sit in buckets by failure count. A key's old failures and ended wait are
// dropped when it is read; a sweep every 60 s drops the rest, so no address stays in memory long past its 15 minutes. The
// clock is monotonic (performance.now), so a jump of the wall clock neither ends nor extends a wait.
import type { Log } from './store.ts';

/** password: the current password on the page that changes the own one (#65 step 11d); its key is the account's Id. */
export type Kind = 'login' | 'forgot' | 'password';
export const LIMIT = 5;
export const WINDOW_MS = 15 * 60_000;
export const WAIT_MS = 15 * 60_000;
export const MAX_KEYS = 50_000;
const SWEEP_MS = 60_000;
const WARN_EVERY_MS = 3_600_000;
/** The bucket of the waiting keys, after those of 0 to LIMIT - 1 failures. */
const WAITING = LIMIT;

interface Entry {
    failures: number[];
    slots: number;
    until: number;
    /** The bucket the key is in, or null while it has open slots */
    bucket: number | null;
}

/** A refused try: how long its key still waits (ms), or 60 s while 5 tries are still in flight. */
export interface Refused {
    readonly waitMs: number;
}

/** The slot of a try. Exactly one of the three counts; later calls change nothing. */
export interface Slot {
    /** A wrong password, an unknown name, a suspended account: counted. */
    fail(): void;
    /** Signed in: the key's failures and wait end. */
    succeed(): void;
    /** Neither (no hash turn, a busy database, an error): the slot is given back, nothing counted. */
    release(): void;
}

class BrakeMap {
    private readonly keys = new Map<string, Entry>();
    private readonly buckets = Array.from({ length: LIMIT + 1 }, () => new Set<string>());
    private fullWarned = -Infinity;

    private readonly kind: Kind;
    private readonly now: () => number;
    private readonly log: Log;
    private readonly maxKeys: number;

    constructor(kind: Kind, now: () => number, log: Log, maxKeys: number) {
        this.kind = kind;
        this.now = now;
        this.log = log;
        this.maxKeys = maxKeys;
    }

    get size(): number {
        return this.keys.size;
    }

    // Drops the key's failures older than the window and its ended wait.
    private prune(entry: Entry, now: number): void {
        while (entry.failures.length > 0 && now - entry.failures[0]! >= WINDOW_MS) entry.failures.shift();
        if (entry.until !== 0 && entry.until <= now) entry.until = 0;
    }

    // Puts the key at the end of the bucket of its state, or into none while it has open slots. moved: only when the
    // bucket changes (the sweep), so that a key keeps its place among equals.
    private place(key: string, entry: Entry, now: number, moved = false): void {
        const bucket = entry.slots > 0 ? null : entry.until > now ? WAITING : Math.min(entry.failures.length, LIMIT - 1);
        if (moved && bucket === entry.bucket) return;
        if (entry.bucket !== null) this.buckets[entry.bucket]!.delete(key);
        entry.bucket = bucket;
        if (bucket !== null) this.buckets[bucket]!.add(key);
    }

    private drop(key: string, entry: Entry): void {
        if (entry.bucket !== null) this.buckets[entry.bucket]!.delete(key);
        this.keys.delete(key);
    }

    private empty = (entry: Entry): boolean => entry.failures.length === 0 && entry.slots === 0 && entry.until === 0;

    // A new key; when the map is full, the key to give way first (never one with open slots).
    private insert(key: string, now: number): Entry {
        if (this.keys.size >= this.maxKeys) {
            const bucket = this.buckets.find((b) => b.size > 0);
            const victim = bucket?.values().next().value;
            if (victim !== undefined) this.drop(victim, this.keys.get(victim)!);
            if (now - this.fullWarned >= WARN_EVERY_MS) {
                this.fullWarned = now;
                this.log('warn', 'sign-in brake: the list of clients is full, the least used give way', { event: 'signin-brake-full', kind: this.kind });
            }
        }
        const entry: Entry = { failures: [], slots: 0, until: 0, bucket: null };
        this.keys.set(key, entry);
        return entry;
    }

    /** The check of a try and its slot, in one step: refused, or the slot. */
    take(key: string, client: string): Refused | Slot {
        const now = this.now();
        let entry = this.keys.get(key);
        if (entry !== undefined) this.prune(entry, now);
        if (entry !== undefined && entry.until > now) return { waitMs: entry.until - now };
        if (entry !== undefined && entry.failures.length + entry.slots >= LIMIT) return { waitMs: 60_000 };
        entry ??= this.insert(key, now);
        entry.slots += 1;
        this.place(key, entry, now);
        let done = false;
        const settle = (how: (e: Entry, now: number) => void): void => {
            if (done) return;
            done = true;
            const e = this.keys.get(key);
            if (e === undefined || e.slots <= 0) {
                this.log('error', 'sign-in brake: a slot was given back that was not taken', { event: 'signin-brake-slot', kind: this.kind });
                return;
            }
            const at = this.now();
            e.slots -= 1;
            this.prune(e, at);
            how(e, at);
            if (this.empty(e)) this.drop(key, e);
            else this.place(key, e, at);
        };
        return {
            fail: () => settle((e, at) => {
                e.failures.push(at);
                if (e.until === 0 && e.failures.length >= LIMIT) {
                    e.until = at + WAIT_MS;
                    this.log('info', `sign-in brake: ${this.kind} from ${client} waits 15 min`, { event: 'signin-brake', kind: this.kind });
                }
            }),
            succeed: () => settle((e) => { e.failures = []; e.until = 0; }),
            release: () => settle(() => {}),
        };
    }

    /** Ends the failures and the wait of a key; its open slots stay (a reset through the link, 8i). */
    clear(key: string): void {
        const entry = this.keys.get(key);
        if (entry === undefined) return;
        entry.failures = [];
        entry.until = 0;
        if (this.empty(entry)) this.drop(key, entry);
        else this.place(key, entry, this.now());
    }

    /**
     * Clears every key of one account text (its SHA-256, the end of the key), from any client: a reset through the
     * link (8i). A walk over the keys, as a reset needs a link that was mailed, so it is rare.
     */
    clearAccount(accountHash: string): void {
        const end = `\n${accountHash}`;
        for (const key of [...this.keys.keys()]) if (key.endsWith(end)) this.clear(key);
    }

    /** The keys whose failures and wait are over and that have no open slots go. */
    sweep(): void {
        const now = this.now();
        for (const [key, entry] of this.keys) {
            this.prune(entry, now);
            if (this.empty(entry)) this.drop(key, entry);
            else this.place(key, entry, now, true);
        }
    }

    /** The state of a key, for the tests. */
    peek(key: string): { failures: number; slots: number; waiting: boolean } | undefined {
        const entry = this.keys.get(key);
        if (entry === undefined) return undefined;
        this.prune(entry, this.now());
        return { failures: entry.failures.length, slots: entry.slots, waiting: entry.until > 0 };
    }
}

export interface BrakeOptions {
    /** A monotonic clock in ms (the tests set it) */
    readonly now?: () => number;
    readonly maxKeys?: number;
    /** Starts the 60 s sweep (the app; the tests call sweep() with their clock) */
    readonly sweepEvery?: boolean;
}

/** The brake's maps, one per kind. */
export class Brakes {
    private readonly maps = new Map<Kind, BrakeMap>();
    private readonly timer: NodeJS.Timeout | undefined;

    private readonly log: Log;
    private readonly options: BrakeOptions;

    constructor(log: Log, options: BrakeOptions = {}) {
        this.log = log;
        this.options = options;
        if (options.sweepEvery ?? true) {
            this.timer = setInterval(() => this.sweep(), SWEEP_MS);
            this.timer.unref();
        }
    }

    map(kind: Kind): BrakeMap {
        let map = this.maps.get(kind);
        if (map === undefined) {
            map = new BrakeMap(kind, this.options.now ?? performance.now.bind(performance), this.log, this.options.maxKeys ?? MAX_KEYS);
            this.maps.set(kind, map);
        }
        return map;
    }

    sweep(): void {
        for (const map of this.maps.values()) map.sweep();
    }

    stop(): void {
        if (this.timer !== undefined) clearInterval(this.timer);
    }
}

/** Whether take() refused the try. */
export const isRefused = (taken: Refused | Slot): taken is Refused => 'waitMs' in taken;
