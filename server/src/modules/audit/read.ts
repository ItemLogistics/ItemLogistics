// Reads the audit history for its report (#236): a page of at most 100 rows (50 in the window of an item), the newest entry first by its time, then by its
// number, never the whole table. Every way of reading begins inside the period: by the thing, by the user or by the time alone,
// each a walk along an index that has the time, so nothing is sorted. What has no index of its own (kind, origin, a key) is
// compared on the way, and such a walk stops after WALK entries; the page then says where to go on. The print and the file
// (everyEntry) read on to the end of the period, or stop where there are more entries than they may have.
//
// - An entry taken over from other data (TakenFrom) has numbers that mean other things there, so where a number decides, an item
//   or an account, it does not count.
// - The entries of one transaction have numbers one after the other, all from Batch on. Of more than FOLD of them (an import, a
//   category that was deleted) the page shows one row, and the walk goes on behind them.
import { all, get, int, type Db, type Row } from '../../db/db.ts';
import { turn } from '../../lib/event-loop.ts';
import { efBound, type DayRange } from '../../lib/zone.ts';
import { idsIn } from '../../stock/in-list.ts';
import { ORIGINS, type Origin } from '../../audit/who.ts';
import { kindOf, type Kind } from './kinds.ts';

/** The rows of a page of the report. */
export const PAGE = 100;
/** The most entries a page looks at. */
export const WALK = 20_000;
/** The most entries of one transaction that each have a row of their own. */
export const FOLD = 10;
/** Read at a time, with a turn of the event loop after it. */
const CHUNK = 250;

/** Whose entries: an account, also those without a user that are about it (a failed sign-in, a reset by mail); a key of the API; or the server itself. */
export type By = { readonly account: number } | { readonly key: number } | 'server';

/** Where an entry comes from: a page, the Terminal ..., or 'taken', from the data before a restore. */
export type From = Origin | 'taken';
export const FROMS: readonly From[] = [...ORIGINS, 'taken'];

export interface HistoryFilter {
    /** null: from the first to the last entry */
    readonly range: DayRange | null;
    readonly by: By | null;
    readonly kind: Kind | null;
    readonly from: From | null;
    readonly item: number | null;
    /** The entries of this transaction, whatever else is asked for */
    readonly batch: number | null;
}
export const NO_FILTER: HistoryFilter = { range: null, by: null, kind: null, from: null, item: null, batch: null };

/** The entries behind this one, older or newer; null, or one that is not there: from the newest on. */
export interface Start {
    readonly before: number | null;
    readonly after: number | null;
}
export const FROM_THE_NEWEST: Start = { before: null, after: null };

export interface EntryHead {
    readonly id: number;
    /** As stored, in UTC */
    readonly at: string;
    readonly batch: number;
    readonly userId: number | null;
    readonly username: string | null;
    readonly origin: string;
    readonly keyId: number | null;
    readonly keyName: string | null;
    readonly action: string;
    readonly type: string | null;
    readonly entityId: number | null;
    /** From other data (audit/carry.ts): its numbers mean nothing here */
    readonly taken: boolean;
    /** What it was there, as stored; null for an entry of this data */
    readonly takenFrom: string | null;
    /** Its check value (audit/chain.ts) */
    readonly hash: string;
}
export interface HistoryRow {
    readonly entry: EntryHead;
    /** AuditValues.Data as stored; null when it was erased */
    readonly data: string | null;
    /** How many entries of one transaction this row stands for; null: only this one */
    readonly entries: number | null;
}
/** The way to more entries: before or after this one. further: the page stopped at WALK, and there may be none. */
export interface More {
    readonly id: number;
    readonly further: boolean;
}
export interface HistoryPage {
    readonly rows: readonly HistoryRow[];
    readonly older: More | null;
    readonly newer: More | null;
}

const COLUMNS = '"Id", "At", "Batch", "UserId", "Username", "Origin", "ApiKeyId", "ApiKeyName", "Action", "EntityType", "EntityId", "TakenFrom", "Hash"';
const number = (value: unknown): number | null => (value === null ? null : Number(value));
const text = (value: unknown): string | null => (value === null ? null : String(value));
const headOf = (r: Row): EntryHead => ({
    id: Number(r['Id']), at: String(r['At']), batch: Number(r['Batch']), userId: number(r['UserId']), username: text(r['Username']), origin: String(r['Origin']),
    keyId: number(r['ApiKeyId']), keyName: text(r['ApiKeyName']), action: String(r['Action']), type: text(r['EntityType']), entityId: number(r['EntityId']),
    taken: r['TakenFrom'] !== null, takenFrom: text(r['TakenFrom']), hash: String(r['Hash']),
});

type Direction = 'older' | 'newer';
interface Place {
    readonly at: string;
    readonly id: number;
}

/** One walk along an index: its name and what it is narrowed down to. */
interface Source {
    readonly index: string;
    readonly where: string;
    readonly values: Readonly<Record<string, string | bigint>>;
}
const THING = 'IX_AuditEntries_EntityType_EntityId_At', USER = 'IX_AuditEntries_UserId_At';

/** The walks that together give the entries, and what is compared on the way. An item is the narrowest one, so it comes first. */
function sourcesOf({ item, by }: HistoryFilter): Source[] {
    if (item !== null) return [{ index: THING, where: `"EntityType" = 'InventoryItem' AND "EntityId" = :item`, values: { item: int(item) } }];
    if (by === null) return [{ index: 'IX_AuditEntries_At', where: '', values: {} }];
    if (by === 'server' || 'key' in by) return [{ index: USER, where: '"UserId" IS NULL', values: {} }];
    return [
        { index: USER, where: '"UserId" = :user', values: { user: int(by.account) } },
        { index: THING, where: `"EntityType" = 'User' AND "EntityId" = :user AND "UserId" IS NULL`, values: { user: int(by.account) } },
    ];
}

const isBy = (e: EntryHead, by: By): boolean => (by === 'server' ? e.userId === null && e.origin === 'server'
    : !e.taken && ('key' in by ? e.keyId === by.key : e.userId === by.account || (e.userId === null && e.type === 'User' && e.entityId === by.account)));
const matches = (e: EntryHead, { item, by, kind, from }: HistoryFilter): boolean =>
    (item === null || (!e.taken && e.type === 'InventoryItem' && e.entityId === item)) && (by === null || isBy(e, by))
    && (from === null || (from === 'taken' ? e.taken : e.origin === from)) && (kind === null || kindOf(e) === kind);

/** The next entries along an index behind a place, in the order of the direction. */
export function walkSql({ index, where }: Pick<Source, 'index' | 'where'>, direction: Direction, bounds: { readonly from: boolean; readonly to: boolean; readonly place: boolean }): string {
    const [sign, order] = direction === 'older' ? ['<', 'DESC'] : ['>', 'ASC'];
    const all = [where, bounds.from ? '"At" >= :from' : '', bounds.to ? '"At" <= :to' : '',
        bounds.place ? `("At" ${sign} :at OR ("At" = :at AND "Id" ${sign} :id))` : ''].filter((part) => part !== '');
    return `SELECT ${COLUMNS} FROM "AuditEntries" INDEXED BY "${index}"${all.length === 0 ? '' : ` WHERE ${all.join(' AND ')}`} ORDER BY "At" ${order}, "Id" ${order} LIMIT ${CHUNK}`;
}

const isBefore = (a: Place, b: Place): boolean => a.at < b.at || (a.at === b.at && a.id < b.id);

function chunk(db: Db, sources: readonly Source[], range: DayRange | null, place: Place | null, direction: Direction): EntryHead[] {
    let from = range === null ? null : efBound(range.start), to = range === null ? null : efBound(range.end);
    // The place is a bound of the index too, so that a walk begins there and not at the end of the period
    if (place !== null && direction === 'older' && (to === null || place.at < to)) to = place.at;
    if (place !== null && direction === 'newer' && (from === null || place.at > from)) from = place.at;
    const found = sources.flatMap((source) => (db.prepare(walkSql(source, direction, { from: from !== null, to: to !== null, place: place !== null })).all({
        ...source.values, ...(from === null ? {} : { from }), ...(to === null ? {} : { to }), ...(place === null ? {} : { at: place.at, id: int(place.id) }),
    }) as Row[]).map(headOf));
    if (sources.length > 1) found.sort((a, b) => (isBefore(a, b) === (direction === 'older') ? 1 : -1));
    return found.slice(0, CHUNK);
}

/** The entries of a transaction that are there: the first and the last number; null when there are none. */
export function batchOf(db: Db, batch: number): { readonly first: number; readonly last: number } | null {
    const next = get(db, 'SELECT "Id", "Batch", "TakenFrom" FROM "AuditEntries" WHERE "Id" >= ? ORDER BY "Id" LIMIT 1', int(batch));
    if (next === undefined || Number(next['Batch']) !== batch || next['TakenFrom'] !== null) return null;
    const belongs = db.prepare('SELECT 1 FROM "AuditEntries" WHERE "Id" = ? AND "Batch" = ? AND "TakenFrom" IS NULL');
    const first = Number(next['Id']);
    // The numbers have no hole, so the end is found by doubling the step and halving it again
    let last = first, step = 1;
    while (belongs.get(int(last + step), int(batch)) !== undefined) [last, step] = [last + step, step * 2];
    for (; step >= 1; step = Math.floor(step / 2)) if (belongs.get(int(last + step), int(batch)) !== undefined) last += step;
    return { first, last };
}

/**
 * The transactions of these entries that can have more than FOLD of their own, asked for with one statement: those with the entry that comes FOLD behind the
 * first. The keep time (audit/cut.ts) can have taken that one away from the transaction the history begins with, so this one is among them then.
 */
function foldedIn(db: Db, entries: readonly EntryHead[]): ReadonlySet<number> {
    const ids = [...new Set(entries.flatMap((entry) => (entry.taken ? [] : [entry.batch + FOLD])))];
    return new Set(ids.length === 0 ? [] : all(db, `SELECT "Batch" FROM "AuditEntries" WHERE "Id" IN ${idsIn()} AND "Batch" = "Id" - ${FOLD} AND "TakenFrom" IS NULL
        UNION ALL SELECT "Batch" FROM "AuditEntries" WHERE "Id" = (SELECT min("Id") FROM "AuditEntries" WHERE "Id" > 0) AND "Batch" < "Id" - ${FOLD} AND "TakenFrom" IS NULL -- any order`,
        JSON.stringify(ids)).map((row) => Number(row['Batch'])));
}

/** Which entry of a transaction says best what was done: the import itself, then the category or location that was changed, not each of its items. */
function spokesman(db: Db, { first, last }: { readonly first: number; readonly last: number }): EntryHead {
    const ends = (db.prepare(`SELECT ${COLUMNS} FROM "AuditEntries" WHERE "Id" BETWEEN :first AND :low OR "Id" BETWEEN :high AND :last ORDER BY "Id"`)
        .all({ first: int(first), low: int(Math.min(last, first + FOLD)), high: int(Math.max(first, last - FOLD)), last: int(last) }) as Row[]).map(headOf);
    const rank = (e: EntryHead): number => (e.type === null ? 0 : e.type !== 'InventoryItem' ? 1 : e.action !== 'Updated' ? 2 : 3);
    return ends.reduce((best, e) => (rank(e) < rank(best) ? e : best));
}

interface Found {
    readonly entry: EntryHead;
    readonly entries: number | null;
    /** The first and the last entry of the row */
    readonly low: number;
    readonly high: number;
}
/** next: where it goes on; null at the end. */
interface Walked {
    readonly found: readonly Found[];
    readonly next: More | null;
}

async function walk(db: Db, filter: HistoryFilter, start: Place | null, direction: Direction, size: number, signal: AbortSignal | undefined): Promise<Walked> {
    const sources = sourcesOf(filter), found: Found[] = [], older = direction === 'older';
    // The history of one item shows each of its entries, also that of an import
    const folds = filter.item === null;
    let place = start, looked = 0, skipped: { readonly first: number; readonly last: number } | null = null;
    for (;;) {
        signal?.throwIfAborted();
        const entries = chunk(db, sources, filter.range, place, direction), folded = foldedIn(db, folds ? entries.filter((entry) => matches(entry, filter)) : []);
        for (const entry of entries) {
            if (skipped !== null && entry.id >= skipped.first && entry.id <= skipped.last) continue;
            if (!matches(entry, filter)) continue;
            const last = found.at(-1);
            if (found.length === size) return { found, next: { id: older ? last!.low : last!.high, further: false } };
            const batch = !entry.taken && folded.has(entry.batch) ? batchOf(db, entry.batch) : null;
            if (batch === null || batch.last - batch.first < FOLD) {
                found.push({ entry, entries: null, low: entry.id, high: entry.id });
                continue;
            }
            skipped = batch;
            const best = spokesman(db, batch);
            found.push({ entry: matches(best, filter) ? best : entry, entries: batch.last - batch.first + 1, low: batch.first, high: batch.last });
        }
        const end = entries.at(-1);
        if (end === undefined || entries.length < CHUNK) return { found, next: null };
        looked += entries.length;
        // Behind the whole transaction: all of it has the same time
        place = skipped !== null && end.id >= skipped.first && end.id <= skipped.last ? { at: end.at, id: older ? skipped.first : skipped.last } : end;
        if (looked >= WALK) return { found, next: { id: place.id, further: true } };
        await turn();
    }
}

const placeOf = (db: Db, id: number | null): Place | null => {
    const at = id === null ? undefined : get(db, 'SELECT "At" FROM "AuditEntries" WHERE "Id" = ?', int(id))?.['At'];
    return at === undefined ? null : { at: String(at), id: id! };
};

/** The entries of one transaction, by their number. */
function batchPage(db: Db, batch: number, { before, after }: Start): HistoryPage {
    const bounds = batchOf(db, batch);
    if (bounds === null) return { rows: [], older: null, newer: null };
    const { first, last } = bounds, inside = (id: number | null): boolean => id !== null && id >= first && id <= last;
    const top = inside(after) ? Math.min(last, after! + PAGE) : inside(before) ? before! - 1 : last, low = Math.max(first, top - PAGE + 1);
    const entries = (db.prepare(`SELECT ${COLUMNS} FROM "AuditEntries" WHERE "Id" BETWEEN ? AND ? ORDER BY "Id" DESC`).all(int(low), int(top)) as Row[]).map(headOf);
    return {
        rows: [...withValues(db, entries.map((entry) => ({ entry, entries: null })))],
        older: low > first ? { id: low, further: false } : null, newer: top < last ? { id: top, further: false } : null,
    };
}

export const valuesOf = (db: Db, id: number): string | null => text(get(db, 'SELECT "Data" FROM "AuditValues" WHERE "EntryId" = ?', int(id))?.['Data'] ?? null);
/** Entries with their values, read for PAGE of them at a time while they are used: a query for each one makes a file of many entries take half a minute on PostgreSQL. */
export function* withValues<T extends { readonly entry: EntryHead }>(db: Db, all: readonly T[]): Generator<T & { readonly data: string | null }> {
    for (let from = 0; from < all.length; from += PAGE) {
        const part = all.slice(from, from + PAGE);
        const rows = db.prepare(`SELECT "EntryId", "Data" FROM "AuditValues" WHERE "EntryId" IN (${part.map(() => '?').join(', ')}) -- any order`).all(...part.map(({ entry }) => int(entry.id))) as Row[];
        const data = new Map(rows.map((row) => [Number(row['EntryId']), text(row['Data'])]));
        for (const one of part) yield { ...one, data: data.get(one.entry.id) ?? null };
    }
}

/** size: the most rows; those of one transaction (batch) come in pages of the report. */
export async function historyEntries(db: Db, filter: HistoryFilter, start: Start = FROM_THE_NEWEST, signal?: AbortSignal, size = PAGE): Promise<HistoryPage> {
    if (filter.batch !== null) return batchPage(db, filter.batch, start);
    const page = (found: readonly Found[], older: More | null, newer: More | null): HistoryPage =>
        ({ rows: [...withValues(db, found.map(({ entry, entries }) => ({ entry, entries })))], older, newer });
    const after = placeOf(db, start.after);
    if (after !== null) {
        const { found, next } = await walk(db, filter, after, 'newer', size, signal);
        // Fewer than a page are left there: the first page has them all
        if (next !== null) return page(found.toReversed(), { id: found[0]?.low ?? next.id, further: false }, next);
    }
    const before = after === null ? placeOf(db, start.before) : null;
    const { found, next } = await walk(db, filter, before, 'older', size, signal);
    return page(found, next, before === null ? null : { id: found[0]?.high ?? before.id, further: false });
}

/** The entries of one transaction from the last to the first, a part at a time. */
function* batchParts(db: Db, { first, last }: { readonly first: number; readonly last: number }): Generator<EntryHead[]> {
    for (let high = last; high >= first; high -= CHUNK)
        yield (db.prepare(`SELECT ${COLUMNS} FROM "AuditEntries" WHERE "Id" BETWEEN ? AND ? ORDER BY "Id" DESC`).all(int(Math.max(first, high - CHUNK + 1)), int(high)) as Row[]).map(headOf);
}
function* walkParts(db: Db, filter: HistoryFilter): Generator<EntryHead[]> {
    const sources = sourcesOf(filter);
    for (let place: Place | null = null; ;) {
        const entries = chunk(db, sources, filter.range, place, 'older');
        yield entries.filter((entry) => matches(entry, filter));
        if (entries.length < CHUNK) return;
        place = entries.at(-1)!;
    }
}

/** All the filter finds, the newest first and each entry on its own, also those of a large change; null when they are more than most. */
export async function everyEntry(db: Db, filter: HistoryFilter, most: number, signal?: AbortSignal): Promise<readonly EntryHead[] | null> {
    const bounds = filter.batch === null ? null : batchOf(db, filter.batch), found: EntryHead[] = [];
    if (filter.batch !== null && bounds === null) return found;
    if (bounds !== null && bounds.last - bounds.first >= most) return null;
    for (const entries of bounds === null ? walkParts(db, filter) : batchParts(db, bounds)) {
        for (const entry of entries) found.push(entry);
        if (found.length > most) return null;
        await turn();
        signal?.throwIfAborted();
    }
    return found;
}

/** Whether a restore took entries over from other data. Such an entry has no index; the restore says it about the server. */
export const tookOver = (db: Db): boolean => get(db, `SELECT 1 FROM "AuditEntries" INDEXED BY "${THING}"
    WHERE "EntityType" = 'Server' AND "EntityId" IS NULL AND "Action" = 'BackupRestored' LIMIT 1`) !== undefined;
