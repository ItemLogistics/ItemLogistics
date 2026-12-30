// Helpers of the tests of Reports > Audit history (reports-audit.test.ts, reports-audit-speed.test.ts): entries in a history, as the
// recorder and a restore write them, and the report and its page of them.
// Runs on both databases: each has its own function for the text of a time
import { append, type Addition } from '../src/audit/chain.ts';
import type { Who } from '../src/audit/who.ts';
import { insert, withImmediate, type Db } from '../src/db/db.ts';
import { FROM_THE_NEWEST, historyEntries, NO_FILTER, type HistoryFilter, type HistoryPage, type Start } from '../src/modules/audit/read.ts';
import { historyReport, type HistoryQuery, type HistoryReport, type ReportOptions } from '../src/modules/audit/report.ts';
import { reportQuery } from '../src/modules/reports/query.ts';
import { auditTab } from '../src/modules/reports/view/audit.ts';
import { alter } from './any-db.ts';
import { allOn, context } from './pages-helpers.ts';
import { textsOf, type Seed } from './report-helpers.ts';
import { open } from './signin-helpers.ts';

export const ALEX: Who = { id: 1, username: 'alex', origin: 'page' }, SAM: Who = { id: 2, username: 'sam', origin: 'terminal' };
export const KEY: Who = { id: null, username: null, origin: 'api', key: { id: 3, name: 'shop' } }, CLI: Who = { id: null, username: null, origin: 'cli' };
export const NOBODY: Who = { id: null, username: null, origin: 'page' };
export const T0 = Date.UTC(2026, 5, 1, 12), MINUTE = 60_000;
export const NO_QUERY: HistoryQuery = { from: null, to: null, by: null, kind: null, origin: null, item: null, find: null, batch: null, before: null, after: null, print: false, refused: null };

export const about = (entityType: string | null, entityId: number | null, action = 'Updated', data: object = { name: 'Drill', rows: [] }): Addition => ({ action, entityType, entityId, data });
/** A changed row of a table, about the thing of this type. */
export const changed = (entityType: string, id: number, table: string, old: object | undefined, now: object | undefined, more: object = {}, action = 'Updated'): Addition =>
    about(entityType, id, action, { name: 'Drill', rows: [{ table, id, ...(old === undefined ? {} : { old }), ...(now === undefined ? {} : { new: now }), ...more }] });

export function within<T>(seed: Pick<Seed, 'file'>, body: (db: Db) => T): T {
    const db = open(seed.file);
    try {
        return body(db);
    } finally {
        db.close();
    }
}
export const add = (seed: Seed, who: Who, at: number, ...entries: Addition[]): number =>
    within(seed, (db) => withImmediate(db, () => append(db, who, new Date(at), entries)!.id));
/** An entry as a restore takes one over: it keeps its time, its numbers are those of the other data. */
export const take = (seed: Pick<Seed, 'file'>, at: string, row: { user?: number | null; username?: string | null; action?: string; type?: string | null; id?: number | null; data?: object }): number => within(seed, (db) => {
    const id = insert(db, `INSERT INTO AuditEntries (Id, At, Batch, UserId, Username, Origin, Action, EntityType, EntityId, ValuesHash, TakenFrom, Hash)
        VALUES ((SELECT coalesce(max(Id), 0) + 1 FROM AuditEntries), ?, 1, ?, ?, 'page', ?, ?, ?, 'x', '4711', 'x')`,
        at, row.user === undefined || row.user === null ? null : BigInt(row.user), row.username ?? null, row.action ?? 'Updated', row.type ?? null, row.id === undefined || row.id === null ? null : BigInt(row.id));
    db.prepare('INSERT INTO AuditValues (EntryId, Data) VALUES (?, ?)').run(BigInt(id), JSON.stringify(row.data ?? { name: 'Drill', rows: [] }));
    return id;
});

/** The rows of one statement of fill. One for all of them would take longer than PostgreSQL gives a statement (14 s) when the computer is busy. */
const PIECE = 20_000;
/**
 * Adds so many entries as fast as the database can, each with these values; their chain does not fit. columns: what each column has for the
 * entry number "i", with time for the text of the time so many seconds after 1970.
 */
export function fill(seed: Seed, count: number, data: object, columns: (time: (seconds: string) => string) => Readonly<Record<string, string>>): void {
    const text = JSON.stringify(data).replaceAll("'", "''");
    for (let first = 1; first <= count; first += PIECE) {
        const last = Math.min(count, first + PIECE - 1), numbers = `WITH RECURSIVE "n" ("i") AS (SELECT ${first} UNION ALL SELECT "i" + 1 FROM "n" WHERE "i" < ${last})`;
        const sql = (time: (seconds: string) => string): string => {
            const all = Object.entries(columns(time));
            return `${numbers} INSERT INTO "AuditEntries" ("Id", ${all.map(([name]) => `"${name}"`).join(', ')}) SELECT "i", ${all.map(([, value]) => value).join(', ')} FROM "n"`;
        };
        alter(seed.file, sql((seconds) => `strftime('%Y-%m-%d %H:%M:%S', ${seconds}, 'unixepoch')`), sql((seconds) => `to_char(to_timestamp(${seconds}) AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`));
        alter(seed.file, `${numbers} INSERT INTO "AuditValues" ("EntryId", "Data") SELECT "i", '${text}' FROM "n"`);
    }
}

export const read = (seed: Seed, filter: Partial<HistoryFilter> = {}, start: Start = FROM_THE_NEWEST): Promise<HistoryPage> =>
    seed.read((db) => historyEntries(db, { ...NO_FILTER, ...filter }, start));
export const ids = (page: HistoryPage): number[] => page.rows.map(({ entry }) => entry.id);
export const report = (seed: Seed, query: Partial<HistoryQuery> = {}, { lang = 'en', ...options }: Partial<ReportOptions> & { lang?: string } = {}): Promise<HistoryReport> =>
    seed.read((db) => historyReport(db, { ...NO_QUERY, ...query }, { texts: textsOf(lang), modules: allOn(), zone: 'Europe/Berlin', ownZone: true, hosted: false, viewer: null, ...options }));

export const queryOf = (query: string): HistoryQuery => reportQuery(`http://node/Reports${query}`, { modules: allOn(), roles: ['Admin'], reconcile: true, conditions: [], services: false, software: false }, '2026-06-02').audit;
export const page = (query: string, shown: HistoryReport, lang = 'en'): string =>
    [...auditTab(context({ lang, roles: ['Admin'], path: '/Reports' }), queryOf(query), shown, T0)].join('');
