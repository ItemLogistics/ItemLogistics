// The activity log for the reports (#65 step 9, read only): the newest entries, or every entry of a time span, the
// newest first, entries of the same time with the later one first. Read in pages on the index of the Timestamp
// (IX_ActivityLogs_Timestamp), the event loop free between them: each page ends at the last row read, not at the end of the time span,
// so SQLite starts it there and never walks again over the rows it gave before.
//
// On a provider-hosted site the read leaves out the entries of the first admin, so the newest n are n; entries without a
// user stay. However many of them come one after the other, a page looks at no more than SPAN entries.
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
export const SPAN = 10_000;

const ORDER = 'ORDER BY "Timestamp" DESC, "Id" DESC LIMIT';
const LOWEST = '"Timestamp" >= :from';
const upper = (next: boolean, range: boolean): string[] =>
    (next ? ['"Timestamp" <= :lastTime AND ("Timestamp" < :lastTime OR "Id" < :lastId)'] : range ? ['"Timestamp" <= :to'] : []);
const from = (where: readonly string[]): string => `FROM "ActivityLogs"${where.length === 0 ? '' : ` WHERE ${where.join(' AND ')}`}`;

/** What a page looks for: the first one or one that goes on after the last row read, with a time span or without. */
export interface PageOf {
    readonly next: boolean;
    readonly range: boolean;
    /** Without the entries of one user */
    readonly hidden?: boolean;
    /** Down to the entry spanSql found, which is in the time span */
    readonly end?: boolean;
}

/** The statement of a page. */
export function pageSql({ next, range, hidden = false, end = false }: PageOf): string {
    return `SELECT "Id", "Username", "Action", "Details", "Timestamp" ${from([
        ...(end ? ['"Timestamp" >= :endTime AND ("Timestamp" > :endTime OR "Id" >= :endId)'] : range ? [LOWEST] : []),
        ...upper(next, range),
        ...(hidden ? ['("UserId" IS NULL OR "UserId" <> :hidden)'] : []),
    ])} ${ORDER} :count`;
}

/** The statement for the last entry a page may look at; none when fewer are left. Read from the index alone. */
export const spanSql = ({ next, range }: PageOf): string =>
    `SELECT "Id", "Timestamp" ${from([...(range ? [LOWEST] : []), ...upper(next, range)])} ${ORDER} 1 OFFSET ${SPAN - 1}`;

export async function activityLog(db: Db, { range, limit, hosted, signal }: LogRead): Promise<LogEntry[]> {
    const hidden = hosted ? firstAdmin(db) : null;
    const entries: LogEntry[] = [];
    let last: { lastTime: string; lastId: bigint } | null = null;
    for (let left = limit ?? Infinity; left > 0; ) {
        signal?.throwIfAborted();
        const count = Math.min(PAGE, left);
        const page: PageOf = { next: last !== null, range: range !== null };
        const bounds: Record<string, string | bigint> = {
            ...(range === null ? {} : { from: efBound(range.start) }), ...(last ?? (range === null ? {} : { to: efBound(range.end) })),
        };
        const end = hidden === null ? undefined : db.prepare(spanSql(page)).get(bounds) as Row | undefined;
        const { from: lowest, ...above } = bounds;
        const rows = db.prepare(pageSql({ ...page, hidden: hidden !== null, end: end !== undefined })).all({
            ...above, count: int(count), ...(hidden === null ? {} : { hidden: int(hidden) }),
            ...(end !== undefined ? { endTime: String(end['Timestamp']), endId: int(int32(end['Id'], 'Id')) } : lowest === undefined ? {} : { from: lowest }),
        }) as Row[];
        for (const r of rows) entries.push({
            id: int32(r['Id'], 'Id'), username: String(r['Username']), action: String(r['Action']),
            details: r['Details'] === null ? null : String(r['Details']), timestamp: String(r['Timestamp']),
        });
        // A full page ends at its last row, one with entries left out where it stopped looking
        const stop: Row | undefined = rows.length === count ? rows[count - 1] : end;
        if (stop === undefined) break;
        last = { lastTime: String(stop['Timestamp']), lastId: int(int32(stop['Id'], 'Id')) };
        left -= rows.length;
        await turn();
    }
    return entries;
}
