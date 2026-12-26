// The report of the audit history (#236) as its page shows it: the rows of the page asked for, in the words of describe.ts, and
// what its filters offer. For the print the page has all the filter finds, for the file historyExport gives it entry by entry; both
// carry the end of the history, whose check value shows later whether somebody wrote the history anew. Neither leaves out an entry:
// what is too much is refused. The file has every value as the history keeps it: one of more than 4,000 characters is its
// beginning, its length and its check value. Page and paper end a long value in "…" and count the lines of an entry they do not show. All of it is read in the transaction of the request; nothing here is markup.
import { isHosted } from '../../activity/recent.ts';
import { mayManageProtected } from '../../accounts/protected.ts';
import { all, get, int, type Db } from '../../db/sqlite.ts';
import { turn } from '../../lib/event-loop.ts';
import { dayRange } from '../../lib/zone.ts';
import { headOf, type Head } from '../../audit/chain.ts';
import { textOrNull } from '../../stock/dto.ts';
import type { ModuleMap } from '../registry.ts';
import type { PageTexts } from '../../pages/texts.ts';
import { Describer, type ShownEntry, type WholeEntry } from './describe.ts';
import type { Kind } from './kinds.ts';
import { nameIn, Names } from './names.ts';
import { batchOf, everyEntry, historyEntries, tookOver, valuesIn, valuesOf, type By, type From, type HistoryFilter, type HistoryRow, type More, type Start } from './read.ts';

/** The most entries on paper, and in a file. */
export const PRINT_MOST = 2_000, FILE_MOST = 100_000;
/** Why there is no print or no file: more entries than that, or a file too large to make, or no room for one now. */
export const REFUSALS = ['print', 'file', 'size', 'busy'] as const;
export type Refusal = (typeof REFUSALS)[number];

/** What the address of the page asks for (modules/reports/query.ts). */
export interface HistoryQuery extends Start {
    /** Days yyyy-MM-dd in the time zone of the site */
    readonly from: string | null;
    readonly to: string | null;
    readonly by: By | null;
    readonly kind: Kind | null;
    readonly origin: From | null;
    readonly item: number | null;
    /** What was typed into the field of the item: its name or SKU */
    readonly find: string | null;
    readonly batch: number | null;
    /** All of it on one page, to be printed */
    readonly print: boolean;
    /** The file that was asked for before was refused */
    readonly refused: Refusal | null;
}

export interface Person {
    readonly by: By;
    readonly name: string;
}
export interface FoundItem {
    readonly id: number;
    readonly name: string;
    readonly sku: string | null;
}

export interface HistoryReport {
    readonly rows: readonly ShownEntry[];
    readonly older: More | null;
    readonly newer: More | null;
    /** Whose entries can be asked for: the accounts, also deleted ones, then the keys of the API */
    readonly accounts: readonly Person[];
    readonly keys: readonly Person[];
    /** The item whose entries are shown, also a deleted one */
    readonly item: FoundItem | null;
    /** What the text typed into its field found: nothing, or more than one, of which one has to be chosen; null: nothing to choose */
    readonly found: readonly FoundItem[] | null;
    /** There are entries from the data before a restore */
    readonly taken: boolean;
    /** How many entries the transaction asked for has; null: none was asked for */
    readonly inBatch: number | null;
    /** The page has all the filter finds, to be printed */
    readonly whole: boolean;
    readonly refused: Refusal | null;
    /** The last entry of the whole history; null while it is empty */
    readonly end: Head | null;
}

export interface ReportOptions {
    readonly texts: PageTexts;
    readonly modules: ModuleMap;
    readonly zone: string;
    /** The site has a time zone; else the page shows its times in the one of the device */
    readonly ownZone: boolean;
    readonly hosted?: boolean;
    /** The account that reads it; a hosted site shows the protected settings to its provider only */
    readonly viewer: number | null;
    readonly signal?: AbortSignal;
}

/** The most characters of a value on the page, and on paper, where nobody can look further. */
export const LONGEST = 300;
const LONGEST_PRINT = 5_000;
/** The most lines of an entry on the page. */
export const LINES = 200;
/** After so many characters of values the event loop is free once: some 1,000 rows. */
const STEP = 200_000;
/** The most items to choose from. */
const MOST = 10;

/** So many of the latest entries of a deleted account are looked at for its name: all the others may be from other data. */
const LATEST = 1_000;

/** Every number in this column of the history, each found by one step into its index; rest: the columns before it. */
function numbers(db: Db, column: string, rest = ''): number[] {
    const next = (behind: string): string => `(SELECT min("${column}") FROM "AuditEntries" WHERE ${rest}"${column}" > ${behind})`;
    return all(db, `WITH RECURSIVE "n" ("Id") AS (SELECT ${next('-1')} UNION ALL SELECT ${next('"n"."Id"')} FROM "n" WHERE "n"."Id" IS NOT NULL)
        SELECT "Id" FROM "n" WHERE "Id" IS NOT NULL ORDER BY "Id"`).map((row) => Number(row['Id']));
}
/** What the last entry about a deleted account or key calls it; null when all its entries are from other data. */
function lastName(db: Db, type: 'User' | 'ApiKey', id: number): string | null {
    const row = get(db, `SELECT "e"."Id" FROM (SELECT "Id", "At", "TakenFrom" FROM "AuditEntries" WHERE "EntityType" = ? AND "EntityId" = ? ORDER BY "At" DESC, "Id" DESC LIMIT ${LATEST}) AS "e"
            WHERE "e"."TakenFrom" IS NULL ORDER BY "e"."At" DESC, "e"."Id" DESC LIMIT 1`, type, int(id));
    const data = row === undefined ? null : valuesOf(db, Number(row['Id']));
    return data === null ? null : nameIn(data);
}

function people(db: Db, names: Names): Pick<HistoryReport, 'accounts' | 'keys'> {
    const byName = (a: Person, b: Person): number => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1);
    const now = (table: 'Users' | 'ApiKeys', column: string): Map<number, string> => new Map(all(db, `SELECT "Id", "${column}" AS "Name" FROM "${table}" ORDER BY "Id"`).map((r) => [Number(r['Id']), String(r['Name'])]));
    const accounts = now('Users', 'Username'), keys = now('ApiKeys', 'Name');
    for (const id of numbers(db, 'UserId')) if (!accounts.has(id)) {
        const name = get(db, `SELECT "e"."Username" FROM (SELECT "Id", "At", "Username", "TakenFrom" FROM "AuditEntries" WHERE "UserId" = ? ORDER BY "At" DESC, "Id" DESC LIMIT ${LATEST}) AS "e"
            WHERE "e"."TakenFrom" IS NULL ORDER BY "e"."At" DESC, "e"."Id" DESC LIMIT 1`, int(id))?.['Username'];
        if (name !== undefined && name !== null) accounts.set(id, String(name));
    }
    for (const [type, known] of [['User', accounts], ['ApiKey', keys]] as const)
        for (const id of numbers(db, 'EntityId', `"EntityType" = '${type}' AND `)) if (!known.has(id)) {
            const name = lastName(db, type, id);
            if (name !== null) known.set(id, name);
        }
    return {
        accounts: [...accounts].map(([id, name]) => ({ by: { account: id }, name: names.account(name, id)! })).sort(byName),
        keys: [...keys].map(([id, name]) => ({ by: { key: id }, name })).sort(byName),
    };
}

/** The items with this name or SKU, else those that have the text in one of them; one more than can be chosen from. */
function itemsWith(db: Db, text: string): FoundItem[] {
    const pattern = `%${text.slice(0, 200).replace(/[%_\\]/g, '\\$&')}%`;
    const find = (where: string, value: string): FoundItem[] => all(db, `SELECT "Id", "Name", "SKU" FROM "InventoryItems" WHERE ${where} ORDER BY "Name" COLLATE NOCASE, "Id" LIMIT ${MOST + 1}`, value, value)
        .map((r) => ({ id: Number(r['Id']), name: String(r['Name']), sku: textOrNull(r['SKU']) }));
    const exact = find('"SKU" = ? COLLATE NOCASE OR "Name" = ? COLLATE NOCASE', text);
    return exact.length > 0 ? exact : find(`lower("SKU") LIKE lower(?) ESCAPE '\\' OR lower("Name") LIKE lower(?) ESCAPE '\\'`, pattern);
}

function itemOf(db: Db, names: Names, { item, find }: HistoryQuery): Pick<HistoryReport, 'item' | 'found'> {
    const name = item === null ? null : names.everKnown('InventoryItem', item);
    const chosen = item === null ? null : { id: item, name: name || `#${item}`, sku: null };
    // The field still has the name of the item it was opened with
    if (find === null || (chosen !== null && find === chosen.name)) return { item: chosen, found: null };
    const found = itemsWith(db, find);
    return found.length === 1 ? { item: found[0]!, found: null } : { item: null, found: found.slice(0, MOST) };
}

const filterOf = ({ from, to, by, kind, origin, batch }: HistoryQuery, zone: string, item: FoundItem | null): HistoryFilter =>
    ({ range: from === null && to === null ? null : dayRange(zone, from, to), by, kind, from: origin, item: item?.id ?? null, batch });

/** The entries in words, with the event loop free in between. */
export async function inWords(describer: Describer, rows: Iterable<HistoryRow>, signal?: AbortSignal): Promise<ShownEntry[]> {
    const shown: ShownEntry[] = [];
    let read = 0;
    for (const row of rows) {
        shown.push(describer.entry(row));
        read += row.data?.length ?? 0;
        if (read < STEP) continue;
        await turn();
        signal?.throwIfAborted();
        read = 0;
    }
    return shown;
}

export async function historyReport(db: Db, query: HistoryQuery, { texts, modules, zone, ownZone, hosted = isHosted(), viewer, signal }: ReportOptions): Promise<HistoryReport> {
    const { origin, batch } = query, names = new Names(db, { texts, modules, hosted });
    const { item, found } = itemOf(db, names, query), filter = filterOf(query, zone, item);
    const every = query.print && found === null ? await everyEntry(db, filter, PRINT_MOST, signal) : null;
    const page: { readonly rows: Iterable<HistoryRow>; readonly older: More | null; readonly newer: More | null } = found !== null ? { rows: [], older: null, newer: null }
        : every === null ? await historyEntries(db, filter, query, signal)
        : { rows: every.values().map((entry) => ({ entry, entries: null, data: valuesOf(db, entry.id) })), older: null, newer: null };
    const describer = new Describer({ texts, names, zone, zoneName: ownZone ? null : zone, longest: every === null ? LONGEST : LONGEST_PRINT, most: LINES, seesProtected: mayManageProtected(db, viewer, hosted) });
    const rows = await inWords(describer, page.rows, signal), bounds = batch === null ? null : batchOf(db, batch);
    return {
        ...people(db, names), rows, older: page.older, newer: page.newer, item, found, taken: origin === 'taken' || rows.some((row) => row.taken) || tookOver(db),
        inBatch: batch === null ? null : bounds === null ? 0 : bounds.last - bounds.first + 1,
        whole: every !== null, refused: query.print && found === null && every === null ? 'print' : query.refused, end: headOf(db),
    };
}

/** For the file: the entries, to be read once and inside the transaction. */
export interface HistoryExport {
    readonly entries: Iterable<WholeEntry>;
    readonly item: FoundItem | null;
    readonly end: Head | null;
}
/** null: more than FILE_MOST entries. 'choose': the text for the item found none, or several, which the page shows. */
export async function historyExport(db: Db, query: HistoryQuery, { texts, modules, zone, hosted = isHosted(), viewer, signal }: Omit<ReportOptions, 'ownZone'>): Promise<HistoryExport | 'choose' | null> {
    const names = new Names(db, { texts, modules, hosted }), { item, found } = itemOf(db, names, query);
    if (found !== null) return 'choose';
    const every = await everyEntry(db, filterOf(query, zone, item), FILE_MOST, signal);
    if (every === null) return null;
    const describer = new Describer({ texts, names, zone, zoneName: null, longest: Infinity, most: Infinity, plainTimes: true, seesProtected: mayManageProtected(db, viewer, hosted) });
    const values = valuesIn(db);
    return { entries: every.values().map((entry) => describer.whole({ entry, data: values(entry.id) })), item, end: headOf(db) };
}
