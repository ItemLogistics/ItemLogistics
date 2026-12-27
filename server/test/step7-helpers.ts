// The app of the step-7 routes (vendors, costs, forecast, lookups) on a test database, called in process with the key and the
// headers the front hands on, and a clock the tests set.
import { createApp } from '../src/app.ts';
import { SENT_HEADER } from '../src/visitor.ts';
import { WRITE_DEADLINE_MS, type DbAccess } from '../src/lib/db-access.ts';
import type { Lookups } from '../src/lib/outbound/get.ts';
import type { Log } from '../src/signin/store.ts';
import { accessTo, type At } from './any-db.ts';
import { newKey } from './helpers.ts';
import { clock, NOW, signinDb } from './signin-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';
import { rows, setting, sql } from './notify-helpers.ts';

export { NOW, rows, setting, sql };
export const DAY = 86_400_000;
export const JSON_TYPE = 'application/json; charset=utf-8';

export interface Call {
    readonly method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
    /** null: no roles header (not signed in) */
    readonly roles?: string | null;
    readonly culture?: string;
    readonly body?: unknown;
    readonly type?: string | null;
    readonly key?: string | null;
    /** More request headers (the Public API's key) */
    readonly headers?: Record<string, string>;
    /** The request's signal (a client that leaves) */
    readonly signal?: AbortSignal;
}

/** X-Internal-Sent of a request the front sent on this many ms ago. */
export const sentAgo = (ms = 0): Record<string, string> => ({ [SENT_HEADER]: String(process.hrtime.bigint() - BigInt(Math.round(ms * 1e6))) });

/** How long the writes of tests wait that are not about the deadline: a busy machine may stand still for the 12 s of the server. */
export const LONG_WRITE_MS = 180_000;
/** An access whose every write has that long. */
export const patient = (db: DbAccess): DbAccess => ({ ...db, write: (who, body, o) => db.write(who, body, { ...o, deadlineMs: LONG_WRITE_MS }) });
/** The same for the writes with the server's own 12 s; one that a test gave less time keeps it. Together with a request of `justSent`. */
export const longer = (db: DbAccess): DbAccess => ({
    ...db, write: (who, body, o) => db.write(who, body, (o?.deadlineMs ?? WRITE_DEADLINE_MS) > 10_000 ? { ...o, deadlineMs: LONG_WRITE_MS } : o),
});
/** X-Internal-Sent of a request that keeps its 12 s until its write begins, however long the machine stands still before. */
export const justSent = (): Record<string, string> => sentAgo(-LONG_WRITE_MS);

/** A database with the schema and three users, the module's switch on unless `on` is false. */
export function stepDb(t: { after(fn: () => void): void }, module: string, on = true): At {
    const file = signinDb(t);
    if (on) setting(file, `module.${module}.enabled`, 'true');
    return file;
}

/**
 * wrap: changes the database access the app is given (a test that steps in between its reads); outbound and log: the
 * online lookups of the routes of 7f and where the app logs.
 */
export function stepApp(file: At | null, start = NOW, wrap: (db: DbAccess) => DbAccess = (db) => db,
    more: { outbound?: Lookups; log?: Log } = {}) {
    const key = newKey();
    const time = clock(start);
    const hono = createApp(key, repositoryTexts(), more.log ?? (() => {}),
        { db: file === null ? null : wrap(longer(accessTo(file))), now: time.now, outbound: more.outbound ?? null });
    const call = (path: string, options: Call = {}): Promise<Response> => {
        const method = options.method ?? 'GET';
        const headers: Record<string, string> = { 'X-Internal-Culture': options.culture ?? 'en', ...justSent(), ...options.headers };
        if (options.roles !== null) headers['X-Internal-Roles'] = options.roles ?? 'Admin';
        if (options.key !== null) headers['X-Internal-Key'] = options.key ?? key;
        const hasBody = method !== 'GET';
        if (hasBody && options.type !== null) headers['Content-Type'] = options.type ?? 'application/json';
        const body = options.body === undefined ? '' : typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
        return Promise.resolve(hono.request(path, { method, headers, body: hasBody ? body : undefined, signal: options.signal }));
    };
    return { call, time };
}

/** Status, content type and body text, as the contract compares them. */
export const answer = async (res: Response): Promise<[number, string | null, string]> =>
    [res.status, res.headers.get('content-type'), await res.text()];

/** Adds an item and returns its id. */
export function addItem(file: At, name: string, options: { id?: number; quantity?: number; type?: number; category?: number | null } = {}): number {
    const { id } = options;
    sql(file, `INSERT INTO InventoryItems (${id === undefined ? '' : 'Id, '}Name, Quantity, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, CreatedAt, UpdatedAt,
        CreatedByUserId, ItemType, CategoryId) VALUES (${id === undefined ? '' : '?, '}?, ?, 0, 0, 0, 0, '2026-01-01 00:00:00', '2026-01-01 00:00:00', 1, ?, ?)`,
    ...(id === undefined ? [] : [id]), name, options.quantity ?? 1, options.type ?? 0, options.category ?? null);
    return id ?? Number(rows(file, 'SELECT max(Id) AS Id FROM InventoryItems')[0]!['Id']);
}
