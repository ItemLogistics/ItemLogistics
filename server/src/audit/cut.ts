// The end of the keep time of the audit history (#236): once a day the server deletes the entries that are older than an admin wants to
// keep them (modules/audit/module.ts, by default forever), while the module is on, as what goes needs its own entry.
//
// Always from the oldest end and never with a hole: it stops at the first entry that is younger, so a clock that was set back
// deletes no more. An entry that a restore took over has an older time than those before it and goes with its place.
//
// At most STEP entries go in one transaction, in this order: the entry HistoryShortened, which says what goes; the row in AuditCuts
// that says the same, after which the triggers let the entries go (db/migrations/m0012-audit.ts); the deletion. The check of the
// history (check.ts) compares the two. Each entry is checked before its time is looked at: one that was changed stays, with all behind
// it, and the log warns each day, or the deletion would take away the trace of the change. After a step comes a pause as long as the
// step, in which bookings go on: the first cut of a long history has hundreds of steps.
import { setTimeout as sleep } from 'node:timers/promises';
import { efDate, get, insert, int, run, type Db } from '../db/sqlite.ts';
import type { DbAccess } from '../lib/db-access.ts';
import { errorText } from '../log.ts';
import { audit } from '../modules/audit/module.ts';
import { read } from '../modules/manifest.ts';
import type { Log } from '../signin/store.ts';
import { append, SHORTENED, type CutValues } from './chain.ts';
import { historyReader, type HistoryCheck } from './check.ts';
import { additionOf, switchedOn, THE_SERVER } from './events.ts';
import { lastKnown } from './updated.ts';
import { SERVER } from './who.ts';

/** The most entries of one transaction: every booking waits while they go. */
export const STEP = 5_000;
const DAY_MS = 24 * 3_600_000;
/** The shortest pause after a step */
export const PAUSE_MS = 250;

export interface Cut {
    /** How many entries went, up to the one with the number last */
    readonly entries: number;
    readonly last: number;
    /** The first entry that does not fit; it stays, with all behind it */
    readonly fault: HistoryCheck['fault'];
}

/** The time before which an entry is too old, as the entries have it; null when all are kept. */
function oldestKept(db: Db, now: Date): string | null {
    const keep = switchedOn(db) ? read(db, audit.form.keep) : 'forever';
    if (keep === 'forever') return null;
    const from = new Date(now);
    from.setUTCFullYear(from.getUTCFullYear() - Number(keep));
    return efDate(from);
}

/** Whether the first entry is too old or does not fit: so nothing waits for the write lock on a day with nothing to do. */
function isDue(db: Db, now: Date): boolean {
    const limit = oldestKept(db, now);
    if (limit === null) return false;
    const { lowest, start, page, faultOf } = historyReader(db);
    if (lowest === null) return false;
    const [first] = page(lowest, 1);
    return start === null || faultOf(first!, start.after) !== null || String(first!['At']) < limit;
}

/** Deletes the oldest entries that are too old, at most STEP, inside a write; null when there is none. */
export function cutOldest(db: Db, now: Date): Cut | null {
    const limit = oldestKept(db, now), { lowest, start, page, faultOf } = historyReader(db);
    if (limit === null || lowest === null) return null;
    if (start === null) return { entries: 0, last: 0, fault: { id: Number(lowest), kind: 'cut' } };

    let last = start.after, from: string | null = null, to = '', fault: Cut['fault'] = null;
    for (const entry of page(lowest, STEP)) {
        const at = String(entry['At']), id = Number(entry['Id']), kind = faultOf(entry, last);
        // Before its time: that may be what was changed
        if (kind !== null) {
            fault = { id, kind };
            break;
        }
        if (at >= limit) break;
        to = at;
        from ??= to;
        last = { id, hash: String(entry['Hash']) };
    }
    const first = start.after.id + 1, entries = last.id - start.after.id;
    if (entries === 0) return fault === null ? null : { entries, last: last.id, fault };

    const startHash = String(get(db, `SELECT coalesce((SELECT StartHash FROM AuditCuts ORDER BY LastId DESC, Id DESC LIMIT 1),
        (SELECT Hash FROM AuditEntries WHERE Id = 1)) AS Hash`)!['Hash']);
    const cut: CutValues = { startHash, lastId: last.id, lastHash: last.hash, entries }, server = lastKnown(db);
    const said = additionOf({ action: SHORTENED, about: THE_SERVER, values: { entries, from, to } });
    const by = append(db, SERVER, now, [{ ...said, data: { ...said.data, cut, ...(server === null ? {} : { server }) } }])!;
    insert(db, 'INSERT INTO AuditCuts (EntryId, StartHash, LastId, LastHash, Entries, At) VALUES (?, ?, ?, ?, ?, ?)',
        int(by.id), startHash, int(last.id), last.hash, int(entries), efDate(now));
    // Values that belong to no entry stay: they are a fault of their own
    run(db, 'DELETE FROM AuditValues WHERE EntryId BETWEEN ? AND ?', int(first), int(last.id));
    run(db, 'DELETE FROM AuditEntries WHERE Id <= ?', int(last.id));
    return { entries, last: last.id, fault };
}

/** All that is too old, in steps that each stand for themselves; ended: asked before each. Never rejects: the next day goes on. */
export async function cutHistory(access: DbAccess, log: Log, now: () => number = Date.now, ended: () => boolean = () => false): Promise<void> {
    let entries = 0, last = 0;
    try {
        while (!ended() && access.read((db) => isDue(db, new Date(now())))) {
            const began = performance.now();
            const cut = await access.write(SERVER, (db) => cutOldest(db, new Date(now())));
            if (cut !== null && cut.entries > 0) [entries, last] = [entries + cut.entries, cut.last];
            if (cut !== null && cut.fault !== null)
                log('warn', 'old entries of the audit history are not deleted from here on, as an entry does not fit', { event: 'audit-cut', fault: cut.fault.kind, faultAt: cut.fault.id });
            if (cut === null || cut.fault !== null) break;
            await sleep(Math.max(PAUSE_MS, performance.now() - began));
        }
    } catch (error) {
        log('warn', 'old entries of the audit history are not deleted yet', { event: 'audit-cut', error: errorText(error) });
    }
    if (entries > 0) log('info', 'old entries of the audit history were deleted', { event: 'audit-cut', entries, last });
}

/** Soon after the start, then once a day; returns what ends it, also between two steps. The timers never keep the process alive. */
export function scheduleCut(access: DbAccess, log: Log, firstMs: number, now?: () => number): () => void {
    let ended = false, every: NodeJS.Timeout | undefined;
    const once = (): void => void cutHistory(access, log, now, () => ended);
    const first = setTimeout(() => {
        once();
        every = setInterval(once, DAY_MS);
        every.unref();
    }, firstMs);
    first.unref();
    return () => {
        ended = true;
        clearTimeout(first);
        clearInterval(every);
    };
}
