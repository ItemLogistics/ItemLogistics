// The notification sender (#65 step 6) on Node's main thread. Every second (rules.ts: one second is
// ITEMLOGISTICS_NODE_NOTIFY_MS in the tests) a tick opens its own connection and, unless an operator paused it:
//   1. writes the results kept in memory (a send's result is written at once if the lock is free, else here);
//   2. fans out the notifications above the mark (at most 200), in one BEGIN IMMEDIATE with the mark;
//   3. looks at the oldest due delivery of each target (db/notify-queue.ts dueRows: the index finds each target, then
//      walks that target's pending rows in order until one is due, so a target with many rows waiting for a later
//      retry costs more) and, only when there is something to write, claims up to 3 targets, one row each, in one
//      BEGIN IMMEDIATE; the rows it drops instead (expired, or a reason of their whole target) are bounded per tick;
//   4. starts their sends outside any transaction, and never waits for them.
// Every write waits at most 50 ms for the lock and is otherwise left for the next tick, so a busy database never
// blocks the event loop for long. A tick with nothing to do (no rows, or rows that wait for their time or for a target
// that is down or paused) only reads and takes no write lock. Retention runs on the clean-up timer of the sign-ins
// (first after a minute, then hourly), in runs of at most 20 batches. Log lines: server/README.md, "Notifications".
import { existsSync } from 'node:fs';
import {
    claim, crashed, dropDue, dropRow, dueRow, dueRows, fanOut, finish, glance, hasQueue, liveTargets, newKey, openCount, readTargets,
    targetKey, webhookStatus, writeTargets, type Delivery, type Result, type TargetState, type Window,
} from '../db/notify-queue.ts';
import { efDate, openDb, withImmediate, type Db } from '../db/sqlite.ts';
import { errorText, type Fields } from '../log.ts';
import { CLEANUP_TIMES, isBusy, type CleanUpTimes, type Log } from '../signin/store.ts';
import { planner, resolve, send, type Resolved, type Sent } from './deliver.ts';
import { cleaned, cleanUpRun } from './retention.ts';
import type { Outbound } from './http.ts';
import {
    BACKLOG_S, BUSY_S, DROP_BATCH, due, DROPPED_LOG_S, ERROR_LOG_S, EXPIRE_BATCH, FAN_OUT_BATCH, IN_FLIGHT, leaseMs, LOOKUP_HOLD_S, MAX_ATTEMPTS, maxLeaseMs, ms, OPEN_CAP, RESULTS_KEPT, retryAt, ROW_RETRY_S,
    shortResult, since, TARGET_RETRY_S, targetRetryMs, type Channel,
} from './rules.ts';

/** What the sender, the test routes and the mail routes share: the database file, the clock and the outbound rule. */
export interface NotifyContext {
    readonly file: string;
    readonly second: number;
    readonly outbound: Outbound;
    readonly now: () => number;
    readonly log: Log;
    /** Tests only: mail goes to this receiver instead of Mailjet. */
    readonly mailUrl?: string;
}

/**
 * The context of the database file `serve --db` names, or null without a file or without the queue (m0004): then the
 * sender does not run and the routes answer 503. The reason is logged by the session store already, or here once.
 */
export function openNotify(file: string | undefined, log: Log, options: { second: number; outbound: Outbound; now?: () => number }): NotifyContext | null {
    if (file === undefined || !existsSync(file)) return null;
    let db: Db | undefined;
    try {
        db = openDb(file, { timeoutMs: 2_000 });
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
    return { file, log, second: options.second, outbound: options.outbound, now: options.now ?? Date.now };
}

const CLAIM_TIMEOUT_MS = 50;

/** A send of the queue, with what its result needs. */
interface InFlight {
    readonly row: Delivery;
    readonly token: string;
    readonly key: string;
    readonly resolved: Exclude<Resolved, { drop: string }>;
}

/**
 * A result with the change it makes to its target ('down': the back-off step follows from the stored state when it is
 * written, and the row waits as long as its target) and to its endpoint, and its log line.
 */
interface Pending {
    readonly result: Result;
    readonly key: string;
    readonly target: TargetState | 'up' | 'down' | null;
    readonly webhook: { readonly id: number; readonly status: string } | null;
    readonly log: { readonly level: 'warn' | 'debug'; readonly fields: Fields } | null;
}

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
    /** One tick now (the timer calls it; the tests too). */
    tick(): void;
    /** One run of retention now (retention.ts, at most 20 batches); the rows deleted, or -1 when the database was busy. */
    cleanUp(): number;
    /** Stops claiming and writes the results that came, at once; sends in flight are not waited for. */
    stop(): void;
    /** Resolves when no send is in flight (tests). */
    idle(): Promise<void>;
}

export function createSender(ctx: NotifyContext, times: { tick: boolean; cleanUp?: CleanUpTimes } = { tick: true }): Sender {
    const { file, log, second } = ctx;
    // The targets (keys as targetKey) with a send in flight, one each; and those whose send timed out a moment ago.
    // Both count against IN_FLIGHT.
    const inFlight = new Map<string, Promise<void>>();
    const held = new Map<string, NodeJS.Timeout>();
    const busyCount = (): number => inFlight.size + held.size;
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
    const using = <T>(body: (db: Db) => T): T => {
        const db = openDb(file, { timeoutMs: CLAIM_TIMEOUT_MS });
        try {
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

    // Step 1: the results in memory, with their targets and endpoints, in one transaction.
    function writeResults(db: Db): void {
        if (results.length === 0) return;
        const taken = results;
        const lost: number[] = [];
        const changes: [string, TargetState | 'up', TargetState | undefined][] = [];
        // A target has one result here at most: it is claimed again only in a tick that wrote its result first.
        const write = (): void => withImmediate(db, () => {
            const targets = readTargets(db);
            let changed = false;
            for (const p of taken) {
                const before = targets[p.key];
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
                if (p.webhook) webhookStatus(db, p.webhook.id, p.webhook.status, efDate(new Date(result.at)));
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
            // Busy: kept for the next tick. Anything else would fail each time and stop every tick before its claims:
            // the results are let go, and their rows are sent again once their leases run out.
            if (!isBusy(error)) results = results.filter((p) => !taken.includes(p));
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
        const done = withImmediate(db, () => fanOut(db, now, planner(db, now, second), FAN_OUT_BATCH, OPEN_CAP), 0);
        for (const [reason, n] of done.dropped) count(reason, n);
        for (const { id } of done.bad) log('warn', 'notify-bad-row', { event: 'notify-bad-row', id });
        return done.inserted;
    }

    // Step 3: a look at the due rows that only reads; then, only when it found something to write, the same in one
    // BEGIN IMMEDIATE, which claims. The sends start after the commit.
    function claimStep(db: Db): InFlight[] {
        const now = ctx.now();
        const window = { now, nextMaxMs: ms(Math.max(...ROW_RETRY_S), second), leaseMaxMs: maxLeaseMs(second) };
        const looked = scan(db, window, false);
        const done = looked.act ? withImmediate(db, () => scan(db, window, true), 0) : looked;
        count('expired', done.expired);
        for (const r of done.crashed) {
            log('warn', 'notify-failed', { event: 'notify-failed', channel: r.Channel, target: names.get(targetKey(r.Channel, r.Target)) ?? r.Channel,
                kind: '', delivery: r.Id, attempt: r.Attempts, result: 'crashed', final: true });
        }
        if (now - done.oldest > ms(BACKLOG_S, second) && since(backlogLogAt, now) >= ms(BACKLOG_S, second)) {
            backlogLogAt = now;
            log('warn', 'notify-backlog', { event: 'notify-backlog', open: openCount(db), oldestS: Math.round((now - done.oldest) / second) });
        }
        return done.claimed;
    }

    // With write false the first thing to write ends the look (act); with write true it is written.
    function scan(db: Db, window: Window, write: boolean): Scan {
        const { now } = window;
        const out: Scan = { act: false, claimed: [], expired: 0, crashed: [], oldest: Infinity };
        const act = (): boolean => (out.act = true) && write;
        if (crashed(db, window, MAX_ATTEMPTS, false).length > 0) {
            if (!act()) return out;
            out.crashed = crashed(db, window, MAX_ATTEMPTS, true);
        }
        const targets = readTargets(db);
        // One send per target: a mail domain is one target, though dueRows gives one row per address
        const taken = new Set([...inFlight.keys(), ...held.keys(), ...liveTargets(db, window)]);
        const full = (key: string): boolean => out.claimed.length + busyCount() >= IN_FLIGHT || taken.has(key);
        // A row is due since its NextAt or since its lease ran out (the clock rule applies), or since its target came up
        const dueSince = (row: Delivery, key: string): number => Math.max(upSince.get(key) ?? -Infinity, row.State === 'sending'
            ? due(row.LeaseUntil ?? now, now, window.leaseMaxMs) : due(row.NextAt, now, window.nextMaxMs));
        let changed = false;
        let heads = EXPIRE_BATCH; // rows dropped one at a time at the heads of their targets ('expired', 'bad-row')
        let drops = DROP_BATCH; // rows dropped together for a reason of their whole target
        // The next due row of a target once its head is dropped; none when this tick's share is used up
        const next = (row: Delivery): Delivery | undefined => (--heads > 0 ? dueRow(db, window, row.Channel, row.Target) : undefined);
        each: for (const head of dueRows(db, window)) {
            const key = targetKey(head.Channel, head.Target);
            const state = targets[key];
            const down = state?.state === 'down';
            let row: Delivery | undefined = head;
            let resolved: Resolved | undefined;
            for (; row !== undefined; row = next(row)) {
                // Past its maximum age a row is dropped instead of sent, and the next one of its target takes its place
                if (row.NotAfter <= now) {
                    if (!act()) return out;
                    if (dropRow(db, row.Id, 'expired', now)) out.expired += 1;
                    continue;
                }
                if (down && due(state.retryAt, now, ms(Math.max(...TARGET_RETRY_S), second)) > now) continue each;
                if (state?.state !== 'paused' && full(key)) {
                    if (!down) out.oldest = Math.min(out.oldest, dueSince(row, key));
                    continue each;
                }
                resolved = resolve(db, row);
                if (!('drop' in resolved)) break;
                if (!act()) return out;
                if (resolved.drop !== 'bad-row') {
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
                if (!act()) return out;
                delete targets[key];
                changed = true;
                upSince.set(key, now);
                log('info', 'notify-target-up', { event: 'notify-target-up', target: resolved.name, reason: 'settings changed', retryAt: null });
            }
            if (!down) out.oldest = Math.min(out.oldest, dueSince(row, key)); // a probe of a down target is no backlog
            if (full(key)) continue;
            if (!act()) return out;
            const token = newKey();
            if (claim(db, row.Id, token, now + leaseMs(row.Channel as Channel, second))) {
                out.claimed.push({ row, token, key, resolved });
                taken.add(key);
            }
        }
        if (changed) writeTargets(db, targets);
        return out;
    }

    // What a send's answer does to its row and target.
    function outcome(f: InFlight, sent: Sent): Pending {
        const now = ctx.now();
        const { row, token, key, resolved } = f;
        const attempt = row.Attempts + 1;
        const base = { id: row.Id, token, at: now, lastResult: shortResult(sent.outcome.result) };
        const failLog = (final: boolean): Pending['log'] => ({ level: attempt === 1 || final ? 'warn' : 'debug', fields: { event: 'notify-failed',
            channel: row.Channel, target: resolved.name, kind: row.Name ?? '', delivery: row.Id, attempt, result: base.lastResult, final } });
        const webhook = resolved.channel === 'webhook' ? { id: resolved.endpoint.id, status: sent.status } : null;
        const o = sent.outcome;
        switch (o.kind) {
            case 'sent':
                return { result: { ...base, state: 'sent', attempts: 0, nextAt: row.NextAt }, key, target: 'up', webhook, log: null };
            case 'retry': {
                const next = retryAt(attempt, o.retryAfter, now, second);
                return { result: { ...base, state: next === null ? 'failed' : 'pending', attempts: 0, nextAt: next ?? row.NextAt }, key, target: 'up', webhook, log: failLog(next === null) };
            }
            case 'failed':
                return { result: { ...base, state: 'failed', attempts: 0, nextAt: row.NextAt }, key, target: 'up', webhook, log: failLog(true) };
            case 'auth':
                return { result: { ...base, state: 'pending', attempts: -1, nextAt: now }, key, webhook,
                    target: { state: 'paused', reason: 'auth', since: now, retryAt: now, step: 0, fingerprint: resolved.fingerprint }, log: null };
            case 'unreachable':
                return { result: { ...base, state: 'pending', attempts: -1, nextAt: now }, key, webhook, target: 'down', log: null };
        }
    }

    function keep(p: Pending): void {
        if (results.length >= RESULTS_KEPT) {
            log('warn', 'notify-lease-lost', { event: 'notify-lease-lost', id: p.result.id }); // sent again after the lease
            return;
        }
        results.push(p);
        try {
            using((db) => writeResults(db));
            notBusy();
        } catch (error) {
            try {
                busy(error);
            } catch (other) {
                sayError(other);
            }
        }
    }

    function start(f: InFlight): void {
        let timedOut = false;
        const run = send(f.resolved, f.row.Key, ctx)
            .then((sent) => {
                timedOut = sent.outcome.result === 'timeout';
                if (!stopped) keep(outcome(f, sent));
            })
            .catch((error: unknown) => sayError(error))
            .finally(() => {
                inFlight.delete(f.key);
                if (!timedOut || stopped) return;
                const hold = setTimeout(() => held.delete(f.key), ms(LOOKUP_HOLD_S, second));
                hold.unref();
                held.set(f.key, hold);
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

    const sender: Sender = {
        tick: () => {
            if (stopped) return;
            try {
                using((db) => {
                    writeResults(db);
                    const g = glance(db);
                    if (g.paused) return;
                    const inserted = g.top > g.mark ? fanOutStep(db) : 0;
                    if (g.open || inserted > 0) for (const f of claimStep(db)) start(f); // also when full: stale rows, backlog
                });
                notBusy();
            } catch (error) {
                try {
                    busy(error);
                } catch (other) {
                    sayError(other);
                }
            }
            flushDropped();
        },
        cleanUp: () => {
            try {
                return cleanUpRun(file, ctx.now(), log, totals);
            } catch (error) {
                totals.more = false;
                throw error;
            }
        },
        stop: () => {
            if (stopped) return;
            stopped = true;
            for (const timer of [...timers, ...held.values()]) clearTimeout(timer);
            held.clear();
            try {
                using((db) => writeResults(db));
            } catch (error) {
                if (!isBusy(error)) log('error', 'notify-error', { event: 'notify-error', error: errorText(error) });
            }
        },
        idle: async () => {
            while (inFlight.size > 0) await Promise.allSettled([...inFlight.values()]);
        },
    };

    if (times.tick) {
        const every = setInterval(() => sender.tick(), second);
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

/** Starts the sender of `serve --db` (main.ts): the tick and the retention timers, which never keep the process alive. */
export function startSender(ctx: NotifyContext, cleanUp: CleanUpTimes = CLEANUP_TIMES): Sender {
    ctx.log('debug', 'notify-started', { event: 'notify-started', second: ctx.second, outbound: ctx.outbound });
    return createSender(ctx, { tick: true, cleanUp });
}
