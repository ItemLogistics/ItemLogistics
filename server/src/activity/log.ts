// The activity log for the reports (#65 step 9, read only): the newest entries, or every entry of a time span, the
// newest first, entries of the same time with the later one first. Read in pages on the index of the Timestamp
// (m0008), the event loop free between them: each page ends at the last row read, not at the end of the time span,
// so SQLite starts it there and never walks again over the rows it gave before.
//
// On a provider-hosted site the entries of the first admin are left out after the read, so the newest n can be fewer;
// entries without a user stay.
import { int, type Db, type Row } from '../db/sqlite.ts';
import { efBound, type DayRange } from '../lib/zone.ts';
import { int32 } from '../stock/items.ts';
import { turn } from '../lib/event-loop.ts';
import { firstAdmin } from './recent.ts';

export interface LogEntry {
    readonly id: number;
    readonly username: string;
    readonly action: string;
    readonly details: string | null;
    /** As stored (EF's text, UTC) */
    readonly timestamp: string;
}

export interface LogRead {
    /** The time span; null for the newest entries of all */
    readonly range: DayRange | null;
    /** At most so many entries; null for all */
    readonly limit: number | null;
    /** A provider-hosted site (activity/recent.ts isHosted) */
    readonly hosted: boolean;
    /** Checked between the pages: a request given up stops the read with the signal's reason. */
    readonly signal?: AbortSignal;
}

export const PAGE = 1_000;

/** The statement of a page: the first one, or one that goes on after the last row read; with a time span or without. */
export function pageSql(next: boolean, range: boolean): string {
    const where = [
        ...(range ? ['"Timestamp" >= :from'] : []),
        ...(next ? ['"Timestamp" <= :lastTime AND ("Timestamp" < :lastTime OR "Id" < :lastId)'] : range ? ['"Timestamp" <= :to'] : []),
    ];
    return `SELECT "Id", "UserId", "Username", "Action", "Details", "Timestamp" FROM "ActivityLogs"${
        where.length === 0 ? '' : ` WHERE ${where.join(' AND ')}`} ORDER BY "Timestamp" DESC, "Id" DESC LIMIT :count`;
}

export async function activityLog(db: Db, { range, limit, hosted, signal }: LogRead): Promise<LogEntry[]> {
    const hidden = hosted ? firstAdmin(db) : null;
    const entries: LogEntry[] = [];
    let last: { lastTime: string; lastId: bigint } | null = null;
    for (let left = limit ?? Infinity; left > 0; ) {
        signal?.throwIfAborted();
        const count = Math.min(PAGE, left);
        const params: Record<string, string | bigint> = {
            count: int(count), ...(range === null ? {} : { from: efBound(range.start) }),
            ...(last ?? (range === null ? {} : { to: efBound(range.end) })),
        };
        const rows = db.prepare(pageSql(last !== null, range !== null)).all(params) as Row[];
        for (const r of rows) {
            if (hidden !== null && r['UserId'] !== null && int32(r['UserId'], 'UserId') === hidden) continue;
            entries.push({
                id: int32(r['Id'], 'Id'), username: String(r['Username']), action: String(r['Action']),
                details: r['Details'] === null ? null : String(r['Details']), timestamp: String(r['Timestamp']),
            });
        }
        if (rows.length < count) break;
        const end = rows[rows.length - 1]!;
        last = { lastTime: String(end['Timestamp']), lastId: int(int32(end['Id'], 'Id')) };
        left -= count;
        await turn();
    }
    return entries;
}
