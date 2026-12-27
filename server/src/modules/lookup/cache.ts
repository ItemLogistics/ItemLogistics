// The saved answers of the online lookups (#65 step 7f, brief 9.7), the table LookupCache.
//   - Barcode sources: misses only (the source answered without the product), for 1 day; a found product is a
//     ProductMetadata row, answered before any lookup.
//   - PubChem (#65 step 7g, modules/sds): a complete sheet for 30 days, a miss with its suggestions for 1 day, keyed
//     by the chemical name trimmed and in lower case.
//   - Never saved: a failure, the down state, 429 and 5xx, an unreadable answer, a result over 16 KiB, a barcode that
//     is not sent (sources.ts sendable), a chemical name of exactly "." or ".." (sds/routes.ts), a PubChem sheet whose
//     GHS or CAS view gave no data.
//   - Deleted with what it answered: the explorer's refresh and delete (explorer.ts), the delete of a safety data sheet
//     (its name, sds/routes.ts), and the Clear button (every row).
//   - Read in this order per service: its switch (off: not read), then the cache, then the down state, then the network.
//     An expired row, one of another Version and one whose FetchedAt or ExpiresAt is no EF date (a copied FetchedAt
//     would break every reader of SafetyDataSheets) count as absent; a read never writes.
//   - Written in the same BEGIN IMMEDIATE as the ProductMetadata or SafetyDataSheets write, inside a savepoint, so a
//     cache error rolls back the cache's part only.
//   - At most 5,000 rows and 16 MiB of Query and Result in all (a chemical name can be as long as it likes; with one over 2,000 bytes nothing is saved): the hourly prune
//     (start-parts.ts) deletes expired rows, rows of another Version, then the oldest by FetchedAt until both limits hold.
//   - A cache error is logged (one line until the cache works again) and never fails a request.
// Nothing of a query (a barcode or a chemical name) is ever logged.
import { recordEvent } from '../../audit/events.ts';
import { SERVER } from '../../audit/who.ts';
import { errorText } from '../../log.ts';
import { all, efDate, get, int, run, type Db } from '../../db/db.ts';
import { CLEANUP_TIMES, type CleanUpTimes, type Log } from '../../signin/store.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import type { Service } from '../../lib/outbound/get.ts';

export const CACHE_VERSION = 1;
export const MISS_DAYS = 1;
export const SHEET_DAYS = 30;
export const MAX_ROWS = 5_000;
export const MAX_RESULT_BYTES = 16 * 1024;
/** The longest query that is saved: PostgreSQL refuses a longer key (lib/text-length.ts). */
export const MAX_QUERY_BYTES = 2_000;
export const MAX_TOTAL_BYTES = 16 * 1024 * 1024;
const DAY_MS = 24 * 3_600_000;
const EF_DATE = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)(?:\.\d{1,7})?$/;

/**
 * A date as EF writes it (efDate: yyyy-MM-dd HH:mm:ss, up to 7 fraction digits) that is a real date and time .NET can
 * read: its DateTime starts at year 0001, JavaScript's at year 0.
 */
function isEfDate(value: unknown): boolean {
    const m = typeof value === 'string' ? EF_DATE.exec(value) : null;
    if (m === null || m[1]!.startsWith('0000')) return false;
    const date = new Date(`${m[1]}T${m[2]}Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(`${m[1]}T${m[2]}`);
}

export type Outcome = 'found' | 'miss';

export interface Cached {
    readonly outcome: Outcome;
    /** The saved fields, parsed; null for a miss without any. */
    readonly result: unknown;
    /** When it was saved: EF's date text. */
    readonly fetchedAt: string;
}

export interface CacheEntry {
    readonly service: Service;
    readonly query: string;
    readonly outcome: Outcome;
    readonly result: unknown;
    /** How long it is kept. */
    readonly days: number;
}

/**
 * The cache's error log: one line, then quiet until every kind of access that failed (read, write, delete) has worked
 * again. A read that works does not end a period of failing writes (a full disk), so that logs one line, not one a lookup.
 */
export class CacheLog {
    private readonly failing = new Set<string>();
    private readonly log: Log;
    constructor(log: Log) {
        this.log = log;
    }
    worked(what: string): void {
        this.failing.delete(what);
    }
    failed(what: string, error: unknown): void {
        const quiet = this.failing.size > 0;
        this.failing.add(what);
        if (!quiet) this.log('warn', 'lookup cache error, going on without it', { event: 'lookup-cache-error', what, error: errorText(error) });
    }
}

/** The saved answer of a service for a query, or undefined (none, expired, another Version, a date that is no EF date, or the cache failed). */
export function readCache(db: Db, service: Service, query: string, now: Date, log: CacheLog): Cached | undefined {
    try {
        const row = get(db, 'SELECT Outcome, Result, FetchedAt, ExpiresAt FROM LookupCache WHERE Service = ? AND Query = ? AND Version = ? AND ExpiresAt > ?',
            service, query, int(CACHE_VERSION), efDate(now));
        log.worked('read');
        if (row === undefined) return undefined;
        const outcome = row['Outcome'];
        if (outcome !== 'found' && outcome !== 'miss') return undefined;
        if (!isEfDate(row['FetchedAt']) || !isEfDate(row['ExpiresAt'])) return undefined;
        return { outcome, result: row['Result'] === null ? null : JSON.parse(String(row['Result'])), fetchedAt: String(row['FetchedAt']) };
    } catch (error) {
        log.failed('read', error);
        return undefined;
    }
}

/** Runs body in a savepoint of the caller's transaction: a failure rolls back body's writes only, logged. */
function guarded(db: Db, what: string, log: CacheLog, body: () => void): void {
    try {
        run(db, 'SAVEPOINT lookup_cache');
    } catch (error) {
        log.failed(what, error);
        return;
    }
    try {
        body();
        run(db, 'RELEASE lookup_cache');
        log.worked(what);
    } catch (error) {
        try {
            run(db, 'ROLLBACK TO lookup_cache');
            run(db, 'RELEASE lookup_cache');
        } catch {
            // The transaction is gone; the caller's COMMIT or ROLLBACK reports it
        }
        log.failed(what, error);
    }
}

/** Saves answers, inside the caller's BEGIN IMMEDIATE; one with a result over 16 KiB or a query over 2,000 bytes is not saved. */
export function writeCache(db: Db, entries: readonly CacheEntry[], now: Date, log: CacheLog): void {
    if (entries.length === 0) return;
    guarded(db, 'write', log, () => {
        for (const e of entries) {
            const result = e.result === null || e.result === undefined ? null : JSON.stringify(e.result);
            if (result !== null && Buffer.byteLength(result) > MAX_RESULT_BYTES) continue;
            if (Buffer.byteLength(e.query) > MAX_QUERY_BYTES) continue;
            run(db, 'INSERT INTO LookupCache (Service, Query, Version, Outcome, Result, FetchedAt, ExpiresAt) VALUES (?, ?, ?, ?, ?, ?, ?) '
                + 'ON CONFLICT (Service, Query) DO UPDATE SET Version = excluded.Version, Outcome = excluded.Outcome, '
                + 'Result = excluded.Result, FetchedAt = excluded.FetchedAt, ExpiresAt = excluded.ExpiresAt',
                e.service, e.query, int(CACHE_VERSION), e.outcome, result, efDate(now), efDate(new Date(now.getTime() + e.days * DAY_MS)));
        }
    });
}

/** Deletes the saved answer of a service for a query, inside the caller's BEGIN IMMEDIATE. */
export function deleteCache(db: Db, service: Service, query: string, log: CacheLog): void {
    guarded(db, 'delete', log, () => void run(db, 'DELETE FROM LookupCache WHERE Service = ? AND Query = ?', service, query));
}

/** Deletes every saved answer (the Clear button), with its entry of the audit history; the number of rows. Errors are the caller's. */
export function clearCache(db: Db): number {
    const removed = run(db, 'DELETE FROM LookupCache');
    recordEvent(db, { action: 'LookupCacheCleared', values: { removed } });
    return removed;
}

/** The prune of the hour: expired rows, other Versions, then the oldest until both limits (bytes: Query and Result) hold; the rows deleted. */
export function pruneCache(db: Db, now: Date, limits = { rows: MAX_ROWS, bytes: MAX_TOTAL_BYTES }): number {
    let deleted = run(db, 'DELETE FROM LookupCache WHERE ExpiresAt <= ? OR Version <> ?', efDate(now), int(CACHE_VERSION));
    // Newest first, with the running count and size: every row past a limit goes
    const over = all(db, `SELECT "e"."Service", "e"."Query" FROM (SELECT "Service", "Query",
            row_number() OVER (ORDER BY "FetchedAt" DESC, "Service", "Query") AS "Number",
            sum(octet_length("Query") + coalesce(octet_length("Result"), 0)) OVER (ORDER BY "FetchedAt" DESC, "Service", "Query" ROWS UNBOUNDED PRECEDING) AS "Bytes"
        FROM "LookupCache") AS "e" WHERE "e"."Number" > ? OR "e"."Bytes" > ? -- any order`, int(limits.rows), int(limits.bytes));
    for (const row of over) deleted += run(db, 'DELETE FROM LookupCache WHERE Service = ? AND Query = ?', String(row['Service']), String(row['Query']));
    return deleted;
}

/** Runs the prune on the timers of the session clean-up (first after a minute, then every hour); never keeps the process alive. */
export function schedulePrune(db: DbAccess, log: Log, times: CleanUpTimes = CLEANUP_TIMES, now: () => number = Date.now): () => void {
    const once = async (): Promise<void> => {
        try {
            const deleted = await db.write(SERVER, (d) => pruneCache(d, new Date(now())));
            if (deleted > 0) log('info', 'saved lookups pruned', { event: 'lookup-cache-pruned', deleted });
        } catch (error) {
            log('warn', 'saved lookups not pruned', { event: 'lookup-cache-pruned', error: errorText(error) });
        }
    };
    let every: NodeJS.Timeout | undefined;
    const first = setTimeout(() => {
        void once();
        every = setInterval(() => void once(), times.everyMs);
        every.unref();
    }, times.firstMs);
    first.unref();
    return () => {
        clearTimeout(first);
        if (every !== undefined) clearInterval(every);
    };
}
