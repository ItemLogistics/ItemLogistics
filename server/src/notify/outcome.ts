// What the answer of one send does to its row, its target and its webhook endpoint (#65 step 6), as the sender keeps it
// in memory until it is written (sender.ts). The rules themselves are in rules.ts.
import type { Delivery, Result, TargetState } from '../db/notify-queue.ts';
import type { Db } from '../db/db.ts';
import type { Fields } from '../log.ts';
import type { Resolved, Sent } from './deliver.ts';
import { retryAt, shortResult } from './rules.ts';
import { endpoint, type Endpoint } from './settings.ts';

/** A send of the queue, with what its result needs. */
export interface InFlight {
    readonly row: Delivery;
    readonly token: string;
    readonly key: string;
    readonly resolved: Exclude<Resolved, { drop: string }>;
}

/**
 * A result with the change it makes to its target ('down': the back-off step follows from the stored state when it is
 * written, and the row waits as long as its target) and to its endpoint, and its log line.
 */
export interface Pending {
    readonly result: Result;
    readonly key: string;
    readonly target: TargetState | 'up' | 'down' | null;
    readonly webhook: { readonly id: number; readonly status: string; readonly sentTo: Endpoint } | null;
    readonly log: { readonly level: 'warn' | 'debug'; readonly fields: Fields } | null;
}

/** What a send's answer, at `now`, does to its row and target. */
export function outcome(f: InFlight, sent: Sent, now: number, second: number): Pending {
    const { row, token, key, resolved } = f;
    const attempt = row.Attempts + 1;
    const base = { id: row.Id, token, at: now, lastResult: shortResult(sent.outcome.result) };
    const failLog = (final: boolean): Pending['log'] => ({ level: attempt === 1 || final ? 'warn' : 'debug', fields: { event: 'notify-failed',
        channel: row.Channel, target: resolved.name, kind: row.Name ?? '', delivery: row.Id, attempt, result: base.lastResult, final } });
    const webhook = resolved.channel === 'webhook' ? { id: resolved.endpoint.id, status: sent.status, sentTo: resolved.endpoint } : null;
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
                target: { state: 'paused', reason: o.reason ?? 'auth', since: now, retryAt: now, step: 0, fingerprint: resolved.fingerprint }, log: null };
        case 'unreachable':
            return { result: { ...base, state: 'pending', attempts: -1, nextAt: now }, key, webhook, target: 'down', log: null };
    }
}

/**
 * The result as it is to be written now. An endpoint whose address or secret was changed during the send (modules/webhooks/endpoints.ts)
 * learns nothing from the answer of the one before: its state and last status stay, and a message that was not delivered goes at once.
 */
export function asOfNow(db: Db, p: Pending): Pending {
    const now = p.webhook === null ? undefined : endpoint(db, p.webhook.id), was = p.webhook?.sentTo;
    if (now === undefined || (now.url === was?.url && now.secret === was.secret)) return p;
    return { ...p, target: null, webhook: null, result: p.result.state === 'pending' ? { ...p.result, nextAt: p.result.at } : p.result };
}
