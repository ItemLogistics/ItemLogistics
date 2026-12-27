// The notification sender (#65 step 6) on Node's main thread. Every second (rules.ts: one second is
// ITEMLOGISTICS_NODE_NOTIFY_MS in the tests) a tick opens its own connection and, unless an operator paused it:
//   1. writes the results kept in memory (those a send could not write at once, below);
//   2. fans out the notifications above the mark (at most 200), in one BEGIN IMMEDIATE with the mark;
//   3. looks at the oldest due delivery of each target (db/notify-queue.ts dueRows: the index finds each target, then
//      walks that target's pending rows in order until one is due, so a target with many rows waiting for a later
//      retry costs more) and, only when there is something to write, claims up to 3 targets, one row each, in one
//      BEGIN IMMEDIATE; the rows it drops instead (expired, or a reason of their whole target) are bounded per tick;
//   4. starts their sends outside any transaction, and never waits for them.
// When a send ends, steps 1, 3 and 4 run again at once (the sends that ended in the same turn of the event loop
// together), on the heads of turns.ts only: a target that stays up sends its rows one after the other, the free places
// go round all busy targets (turns.ts), and a target that went down or was paused is not claimed. One that answered
// 'busy' (408, 425, 429, 5xx) waits for the next tick, so it keeps the pace of one try a second.
// node:sqlite is synchronous, so a wait for the write lock blocks the event loop: one try waits at most 5 ms. A tick (or
// the claim after a send) that found the database busy is tried again every 5 ms, with the event loop free in between,
// for up to 50 ms; then it is left for the next tick (a send's result too, which is kept in memory until then). There is
// one such chain of tries at a time: a tick or a send's end that comes meanwhile is done by its next try. A tick
// with nothing to do (no rows, or rows that wait for their time or for a target that is down or paused) only reads and
// takes no write lock. Retention runs on the clean-up timer of the sign-ins (first after a minute, then hourly), in
// runs of at most 20 batches. Log lines: server/README.md, "Notifications".
import {
    claim, crashed, dropDue, dropRow, dueRow, dueRows, fanOut, finish, glance, hasQueue, liveTargets, newKey, openCount, readTargets,
    targetKey, webhookStatus, writeTargets, type Delivery, type TargetState, type Window,
} from '../db/notify-queue.ts';
import { efDate, walNormal, withImmediate, type Db } from '../db/db.ts';
import { openDb } from '../db/open.ts';
import { isAway } from '../db/postgres/errors.ts';
import { isThere, placeAt, type At } from '../db/place.ts';
import { errorText } from '../log.ts';
import type { Texts } from '../modules/texts/catalog.ts';
import { CLEANUP_TIMES, isBusy, type CleanUpTimes, type Log } from '../signin/store.ts';
import { planner, resolve, send, type Resolved } from './deliver.ts';
import { asOfNow, outcome, type InFlight, type Pending } from './outcome.ts';
import { cleaned, cleanUpRun } from './retention.ts';
import { Heads, Turns, type Head } from './turns.ts';
import type { Outbound } from '../lib/outbound/http.ts';
import {
    BACKLOG_S, BUSY_S, DROP_BATCH, due, DROPPED_LOG_S, ERROR_LOG_S, EXPIRE_BATCH, FAN_OUT_BATCH, IN_FLIGHT, leaseMs, LOOKUP_HOLD_S, MAX_ATTEMPTS, maxLeaseMs, ms, OPEN_CAP, RESULTS_KEPT, ROW_RETRY_S,
    since, TARGET_RETRY_S, targetRetryMs, type Channel,
} from './rules.ts';

/** What the sender, the test routes and the mail routes share: the database, the clock and the outbound rule. */
export interface NotifyContext {
    readonly place: At;
    readonly second: number;
    /** How long one send may take (config.ts notifyLimit, tests only); without it the seconds of rules.ts */
    readonly limitMs?: number | undefined;
    readonly outbound: Outbound;
    readonly now: () => number;
    readonly log: Log;
}

/** The context of the database, or null without a file or the queue (the session store or this logs why): no sender runs, and the routes answer 503. */
export function openNotify(at: At | undefined, log: Log, options: { second: number; limitMs?: number | undefined; outbound: Outbound; now?: () => number }): NotifyContext | null {
    if (at === undefined || !isThere(placeAt(at))) return null;
    let db: Db | undefined;
    try {
        db = openDb(at, { timeoutMs: 2_000 });
        if (!hasQueue(db)) {
            log('error', 'the database has no notification tables: nothing is sent', { event: 'notify-unavailable' });
            return null;
        }
    } catch (error) {
        log('error', 'the database cannot be read: nothing is sent', { event: 'notify-unavailable', error: errorText(error) });
        return null;
    } finally {
        db?.close();
    }
    return { place: at, log, second: options.second, limitMs: options.limitMs, outbound: options.outbound, now: options.now ?? Date.now };
}

/** One try for the write lock (the busy timeout of the sender's connections); the tries of one tick, at most LOCK_WAIT_MS. */
export const LOCK_TRY_MS = 5;
export const LOCK_WAIT_MS = 50;

/** What one look at the due rows found, and (in BEGIN IMMEDIATE) did. */
interface Scan {
    /** Something to write was found: the read-only look ends there. */
    act: boolean;
    readonly claimed: InFlight[];
    expired: number;
    crashed: { Id: number; Channel: string; Target: string; Attempts: number }[];
    /** Since when the oldest row that waits for the sender (not for its time or its target) is due. */
    oldest: number;
}

export interface Sender {
    /** One try of a tick now (the tests; the timer tries a busy tick again, for up to LOCK_WAIT_MS). */
    tick(): void;
    /** One run of retention now (retention.ts, at most 20 batches); the rows deleted, or -1 when the database was busy. */
    cleanUp(): number;
    /** Stops claiming and writes the results that came, at once; sends in flight are not waited for. until: tries it up to this moment (performance.now()). */
    stop(until?: number): void;
    /** Resolves when no send is in flight and no claim after a send is due (tests). */
    idle(): Promise<void>;
}

export function createSender(ctx: NotifyContext, times: { tick: boolean; cleanUp?: CleanUpTimes } = { tick: true }, texts?: Texts): Sender {
    const { place, log, second } = ctx;
    // The targets (keys as targetKey) with a send in flight, one each; and those whose send timed out a moment ago.
    // Both count against IN_FLIGHT.
    const inFlight = new Map<string, Promise<void>>();
    const held = new Map<string, NodeJS.Timeout>();
    const busyCount = (): number => inFlight.size + held.size;
    // The free places' order, the heads (turns.ts), and the targets that answered 'busy' since the tick (it claims them)
    const turns = new Turns();
    const heads = new Heads();
    const rest = new Set<string>();
    let errorSaid: { text: string; at: number; left: number } | null = null;
    let results: Pending[] = [];
    let stopped = false;
    const dropped = new Map<string, number>();
    let droppedLogAt = ctx.now();
    let backlogLogAt = -Infinity;
    let busySince: number | null = null;
    let busyLogged = false;
    const timers: NodeJS.Timeout[] = [];
    // When a target came up (back from down or paused): its rows waited for it, not for the sender, until then
    const upSince = new Map<string, number>();
    const totals = cleaned(); // retention runs that go on (retention.ts)

    const count = (reason: string, n = 1): void => void (n > 0 && dropped.set(reason, (dropped.get(reason) ?? 0) + n));
    // The claim after a send commits without waiting for the disk (synchronous NORMAL, which WAL keeps consistent; the
    // file's mode is read once, and in another mode it stays FULL): a flush per send would block the event loop for
    // milliseconds each, many times a second. What it writes (results, claims, drops) is at worst lost with a power cut
    // with what followed it, and sent again with the same Key. The tick (it fans out, the Keys) and stop() keep FULL.
    let wal: boolean | undefined;
    const using = <T>(body: (db: Db) => T, timeoutMs = LOCK_TRY_MS, flush = true, until?: number): T => {
        const db = openDb(place, { timeoutMs, ...(until && { until }) });
        try {
            if (!flush) wal = walNormal(db, wal);
            return body(db);
        } finally {
            db.close();
        }
    };

    // A busy database skips the step; after a minute without the lock it is said once.
    function busy(error: unknown): void {
        if (!isBusy(error)) throw error;
        const now = ctx.now();
        if (busySince === null || busySince > now) busySince = now; // the clock rule: a step back starts the minute again
        if (!busyLogged && now - busySince >= ms(BUSY_S, second)) {
            busyLogged = true;
            log('warn', 'notify-busy', { event: 'notify-busy', seconds: Math.round((now - busySince) / second) });
        }
    }
    const notBusy = (): void => {
        busySince = null;
        busyLogged = false;
    };

    // Step 1: the results in memory, with their targets and endpoints, in one transaction; an endpoint deleted during its send gets no target state.
    function writeResults(db: Db): void {
        if (results.length === 0) return;
        const taken = results;
        const lost: number[] = [];
        const changes: [string, TargetState | 'up', TargetState | undefined][] = [];
        // A target has one result here at most: it is claimed again only in a tick that wrote its result first.
        const write = (): void => withImmediate(db, () => {
            const targets = readTargets(db);
            let changed = false;
            for (const kept of taken) {
                const p = asOfNow(db, kept), before = targets[p.key];
                let { result, target } = p;
                if (target === 'down') {
                    const step = before?.state === 'down' ? before.step + 1 : 0;
                    const retry = result.at + targetRetryMs(step, second);
                    target = { state: 'down', reason: result.lastResult, since: before?.state === 'down' ? before.since : result.at, retryAt: retry, step, fingerprint: null };
                    result = { ...result, nextAt: retry };
                }
                if (!finish(db, result)) {
                    lost.push(result.id);
                    continue;
                }
                if (p.webhook && !webhookStatus(db, p.webhook.id, p.webhook.status, efDate(new Date(result.at)))) continue;
                if (target === null || (target === 'up' && before === undefined)) continue;
                changes.push([p.key, target, before]);
                if (target === 'up') delete targets[p.key];
                else targets[p.key] = target;
                changed = true;
            }
            if (changed) writeTargets(db, targets);
        }, 0);
        try {
            write();
        } catch (error) {
            // Busy, or no connection: kept for the next tick. Anything else would fail each time and stop every tick before its
            // claims: the results are let go, and their rows are sent again once their leases run out.
            if (!isBusy(error) && !isAway(error)) results = results.filter((p) => !taken.includes(p));
            throw error;
        }
        results = results.filter((p) => !taken.includes(p));
        for (const id of lost) log('warn', 'notify-lease-lost', { event: 'notify-lease-lost', id });
        for (const p of taken) if (p.log !== null && !lost.includes(p.result.id)) log(p.log.level, 'notify-failed', p.log.fields);
        for (const [key, to, from] of changes) {
            if (to === 'up') upSince.set(key, ctx.now());
            logTarget(key, to, from);
        }
    }

    function logTarget(key: string, to: TargetState | 'up', from: TargetState | undefined): void {
        const target = names.get(key) ?? key;
        if (to === 'up') log('info', 'notify-target-up', { event: 'notify-target-up', target, reason: from?.state ?? 'up', retryAt: null });
        else if (to.state !== from?.state || to.reason !== from?.reason)
            log(to.state === 'paused' ? 'error' : 'warn', `notify-target-${to.state}`, { event: `notify-target-${to.state}`, target, reason: to.reason, retryAt: to.retryAt });
    }
    const names = new Map<string, string>();

    // Step 2: fan out, in one transaction with the mark.
    function fanOutStep(db: Db): number {
        const now = ctx.now();
        const done = withImmediate(db, () => fanOut(db, now, planner(db, now, second, texts), FAN_OUT_BATCH, OPEN_CAP), 0);
        for (const [reason, n] of done.dropped) count(reason, n);
        for (const { id } of done.bad) log('warn', 'notify-bad-row', { event: 'notify-bad-row', id });
        return done.inserted;
    }

    // Step 3: a look at the due rows that only reads; then, only when it found something to write, the same in one
    // BEGIN IMMEDIATE, which claims. The sends start after the commit. After a send (chained) only the heads of turns.ts
    // are looked at; cut sends and the backlog are left to the tick.
    function claimStep(db: Db, chained: boolean): InFlight[] {
        const now = ctx.now();
        const window = { now, nextMaxMs: ms(Math.max(...ROW_RETRY_S), second), leaseMaxMs: maxLeaseMs(second, ctx.limitMs) };
        if (!chained) rest.clear();
        const looked = scan(db, window, false, chained);
        const done = looked.act ? withImmediate(db, () => scan(db, window, true, chained), 0) : looked;
        count('expired', done.expired);
        for (const r of done.crashed) {
            log('warn', 'notify-failed', { event: 'notify-failed', channel: r.Channel, target: names.get(targetKey(r.Channel, r.Target)) ?? r.Channel,
                kind: '', delivery: r.Id, attempt: r.Attempts, result: 'crashed', final: true });
        }
        if (!chained && now - done.oldest > ms(BACKLOG_S, second) && since(backlogLogAt, now) >= ms(BACKLOG_S, second)) {
            backlogLogAt = now;
            log('warn', 'notify-backlog', { event: 'notify-backlog', open: openCount(db), oldestS: Math.round((now - done.oldest) / second) });
        }
        return done.claimed;
    }

    // With write false the first thing to write ends the look (act); with write true it is written.
    function scan(db: Db, window: Window, write: boolean, chained: boolean): Scan {
        const { now } = window;
        const out: Scan = { act: false, claimed: [], expired: 0, crashed: [], oldest: Infinity };
        const act = (): boolean => (out.act = true) && write;
        if (!chained && crashed(db, window, MAX_ATTEMPTS, false).length > 0) {
            if (!act()) return out;
            out.crashed = crashed(db, window, MAX_ATTEMPTS, true);
        }
        const targets = readTargets(db);
        // One send per target: the mail server is one target, though dueRows gives one row per address
        const taken = new Set([...inFlight.keys(), ...held.keys(), ...liveTargets(db, window)]);
        const places = (): boolean => out.claimed.length + busyCount() < IN_FLIGHT;
        const full = (key: string): boolean => !places() || taken.has(key);
        const waits = (s: TargetState | undefined): boolean =>
            s?.state === 'paused' || (s?.state === 'down' && due(s.retryAt, now, ms(Math.max(...TARGET_RETRY_S), second)) > now);
        // A row is due since its NextAt or since its lease ran out (the clock rule applies), or since its target came up
        const dueSince = (row: Delivery, key: string): number => Math.max(upSince.get(key) ?? -Infinity, row.State === 'sending'
            ? due(row.LeaseUntil ?? now, now, window.leaseMaxMs) : due(row.NextAt, now, window.nextMaxMs));
        let changed = false;
        let atHeads = EXPIRE_BATCH; // rows dropped one at a time at the heads of their targets ('expired', 'bad-row', 'recipient-gone')
        let drops = DROP_BATCH; // rows dropped together for a reason of their whole target
        // The next due row of a target once its head is dropped; none when this tick's share is used up
        const next = (row: Delivery): Delivery | undefined => (--atHeads > 0 ? dueRow(db, window, row.Channel, row.Target) : undefined);
        // The target that waited longest first (turns.ts); the chained reads a head only for a target it may claim
        const found: readonly (Delivery | Head)[] = chained ? heads.open(db, window, (key) => !taken.has(key) && !rest.has(key) && !waits(targets[key]), turns) : dueRows(db, window);
        if (!chained) heads.reset(found as Delivery[]);
        each: for (const c of chained ? found : turns.order(found)) {
            if (chained && !places()) break;
            const key = targetKey(c.Channel, c.Target);
            if (chained && taken.has(key)) continue; // another address of the mail server claimed in this pass
            const head = chained ? dueRow(db, window, c.Channel, c.Target) : (c as Delivery);
            if (head === undefined) {
                heads.drop(c as Head);
                continue;
            }
            // What is written for this target changes its rows: the chained reads its head again
            const acts = (): boolean => act() && (heads.touch(c.Channel, c.Target), true);
            const state = targets[key];
            const down = state?.state === 'down';
            let row: Delivery | undefined = head;
            let resolved: Resolved | undefined;
            for (; row !== undefined; row = next(row)) {
                // Past its maximum age a row is dropped instead of sent, and the next one of its target takes its place
                if (row.NotAfter <= now) {
                    if (!acts()) return out;
                    if (dropRow(db, row.Id, 'expired', now)) out.expired += 1;
                    continue;
                }
                if (down && waits(state)) continue each;
                if (state?.state !== 'paused' && full(key)) {
                    if (!down) out.oldest = Math.min(out.oldest, dueSince(row, key));
                    continue each;
                }
                resolved = resolve(db, row);
                if (!('drop' in resolved)) break;
                if (!acts()) return out;
                if (resolved.drop !== 'bad-row' && resolved.drop !== 'recipient-gone') {
                    // A reason of the whole target: its due rows go together, up to this tick's share
                    const n = drops > 0 ? dropDue(db, window, row.Channel, row.Target, resolved.drop, drops) : 0;
                    drops -= n;
                    count(resolved.drop, n);
                    continue each;
                }
                if (dropRow(db, row.Id, resolved.drop, now)) count(resolved.drop);
            }
            if (row === undefined || resolved === undefined || 'drop' in resolved) continue;
            names.set(key, resolved.name);
            if (state?.state === 'paused') {
                if (resolved.fingerprint === null || resolved.fingerprint === state.fingerprint) continue;
                if (!acts()) return out;
                delete targets[key];
                changed = true;
                upSince.set(key, now);
                log('info', 'notify-target-up', { event: 'notify-target-up', target: resolved.name, reason: 'settings changed', retryAt: null });
            }
            if (!down) out.oldest = Math.min(out.oldest, dueSince(row, key)); // a probe of a down target is no backlog
            if (full(key)) continue;
            if (!acts()) return out;
            const token = newKey();
            if (claim(db, row.Id, token, now + leaseMs(row.Channel as Channel, second, ctx.limitMs))) {
                out.claimed.push({ row, token, key, resolved });
                taken.add(key);
            }
        }
        if (changed) writeTargets(db, targets);
        return out;
    }

    function keep(p: Pending): void {
        if (results.length >= RESULTS_KEPT) {
            log('warn', 'notify-lease-lost', { event: 'notify-lease-lost', id: p.result.id }); // sent again after the lease
            return;
        }
        results.push(p);
    }

    function start(f: InFlight): void {
        let timedOut = false;
        const run = send(f.resolved, f.row.Key, ctx)
            .then((sent) => {
                timedOut = sent.outcome.result === 'timeout';
                if (sent.outcome.kind === 'retry') rest.add(f.key);
                if (!stopped) keep(outcome(f, sent, ctx.now(), second));
            })
            .catch((error: unknown) => sayError(error))
            .finally(() => {
                inFlight.delete(f.key);
                if (stopped) return;
                if (timedOut) {
                    const hold = setTimeout(() => held.delete(f.key), ms(LOOKUP_HOLD_S, second));
                    hold.unref();
                    held.set(f.key, hold);
                }
                turns.ended(f.key);
                heads.touch(f.row.Channel, f.row.Target);
                afterSend();
            });
        inFlight.set(f.key, run);
    }

    // A lasting error (a full disk, a read-only file) is said once a minute, with the count of the lines left out.
    function sayError(error: unknown): void {
        const text = errorText(error);
        const now = ctx.now();
        if (errorSaid !== null && errorSaid.text === text && since(errorSaid.at, now) < ms(ERROR_LOG_S, second)) {
            errorSaid.left += 1;
            return;
        }
        log('error', 'notify-error', { event: 'notify-error', error: text, repeated: errorSaid?.text === text ? errorSaid.left : 0 });
        errorSaid = { text, at: now, left: 0 };
    }

    function flushDropped(): void {
        if (dropped.size === 0 || since(droppedLogAt, ctx.now()) < ms(DROPPED_LOG_S, second)) return;
        droppedLogAt = ctx.now();
        for (const [reason, n] of dropped) log('info', 'notify-dropped', { event: 'notify-dropped', reason, count: n });
        dropped.clear();
    }

    // One try of a tick (with the fan-out) or of the claim after a send (without); false when the database was busy.
    function attempt(fanOutToo: boolean): boolean {
        if (stopped) return true;
        let free = true;
        try {
            using((db) => {
                writeResults(db);
                const g = glance(db);
                if (g.paused) return;
                const inserted = fanOutToo && g.top > g.mark ? fanOutStep(db) : 0;
                if (g.open || inserted > 0) for (const f of claimStep(db, !fanOutToo)) start(f); // also when full: stale rows, backlog
            }, LOCK_TRY_MS, fanOutToo);
            notBusy();
        } catch (error) {
            try {
                busy(error);
                free = false;
            } catch (other) {
                sayError(other);
            }
        }
        flushDropped();
        return free;
    }
    // One chain of tries at a time, every LOCK_TRY_MS while busy for up to LOCK_WAIT_MS, then left to the next tick. A tick
    // that comes meanwhile makes the next try a tick (LOCK_WAIT_MS from then); a send that ends meanwhile is in it anyway.
    let trying: { until: number; tick: boolean } | null = null;
    function tries(tick: boolean): void {
        const until = performance.now() + LOCK_WAIT_MS;
        if (trying !== null) {
            if (tick) Object.assign(trying, { until, tick });
            return;
        }
        trying = { until, tick };
        again();
    }
    function again(): void {
        const t = trying!;
        const tick = t.tick;
        t.tick = false;
        if (attempt(tick) || stopped || performance.now() >= t.until) {
            trying = null;
            return;
        }
        t.tick ||= tick;
        setTimeout(again, LOCK_TRY_MS).unref();
    }
    // After a send: its result and the claim of the free place, once the sends that ended in this turn are in too.
    let soon = false;
    function afterSend(): void {
        if (soon || trying !== null) return;
        soon = true;
        setImmediate(() => {
            soon = false;
            tries(false);
        }).unref();
    }

    const sender: Sender = {
        tick: () => void attempt(true),
        cleanUp: () => {
            try {
                return cleanUpRun(place, ctx.now(), log, totals);
            } catch (error) {
                totals.more = false;
                throw error;
            }
        },
        stop: (until) => {
            if (stopped) return;
            stopped = true;
            for (const timer of [...timers, ...held.values()]) clearTimeout(timer);
            held.clear();
            try {
                using((db) => writeResults(db), until === undefined ? LOCK_WAIT_MS : Math.max(1, Math.floor(until - performance.now())), true, until);
            } catch (error) {
                if (!isBusy(error)) log('error', 'notify-error', { event: 'notify-error', error: errorText(error) });
            }
        },
        idle: async () => {
            while (inFlight.size > 0 || soon || trying !== null) {
                if (inFlight.size > 0) await Promise.allSettled([...inFlight.values()]);
                else await new Promise((r) => setTimeout(r, LOCK_TRY_MS));
            }
        },
    };

    if (times.tick) {
        const every = setInterval(() => tries(true), second);
        every.unref();
        timers.push(every);
    }
    if (times.cleanUp !== undefined) {
        const cleanUp = (): void => {
            try {
                sender.cleanUp();
            } catch (error) {
                log('error', 'notification clean-up failed', { event: 'notify-cleaned', error: errorText(error) });
            }
            if (!totals.more || stopped) return;
            const again = setTimeout(cleanUp, 0); // the next run after the server had its turn
            again.unref();
        };
        const first = setTimeout(() => {
            cleanUp();
            const every = setInterval(cleanUp, times.cleanUp!.everyMs);
            every.unref();
            timers.push(every);
        }, times.cleanUp.firstMs);
        first.unref();
        timers.push(first);
    }
    return sender;
}

/** Starts the sender (start-parts.ts begin): the tick and the retention timers, which never keep the process alive. */
export function startSender(ctx: NotifyContext, cleanUp: CleanUpTimes = CLEANUP_TIMES, texts?: Texts): Sender {
    ctx.log('info', 'notify-started', { event: 'notify-started', second: ctx.second, outbound: ctx.outbound });
    return createSender(ctx, { tick: true, cleanUp }, texts);
}
