// Keeps the index of the full-text search (#237) right. The triggers of the database (db/start/search.ts) note in SearchQueue whose rows a
// change concerns, and refreshSearch, which every write of the app ends with (lib/db-access.ts), makes those rows of the index
// anew before the same COMMIT. So the index is right for whoever reads it, also for a second server on the same file.
//
// The rule that makes everything else simple: an index counts only while SearchState has a row for it with this version (versionOf) and the
// queue has none (isReady). Else the search of before answers (stock/list.ts). There are more rows to make than one write
// should wait for when the module or one of its switches is turned on, after an import, a restore or an update, or when a
// category with thousands of items gets another name: then they stay in the queue, and a few hundred at a time are made in
// writes of their own, with pauses in which bookings go on.
//
// The index is never worth a booking: when it is damaged, it is emptied and made again, and the change is saved all the same. That is
// so with SQLite. The tables PostgreSQL has instead are like all others: an error there is a fault, and nothing is saved.
import { setTimeout as sleep } from 'node:timers/promises';
import { emptyIndex, resetSearch } from '../../db/search-index.ts';
import { all, get, hasTable, int, run, scalar, type Db } from '../../db/db.ts';
import { isThere, placeAt } from '../../db/place.ts';
import { errorText, log as writeLog } from '../../log.ts';
import { textsIn } from '../../stock/in-list.ts';
import { hasAssetNumbers } from '../asset-number/name.ts';
import { read } from '../manifest.ts';
import { isOn } from '../registry.ts';
import { PARTS, type Part, type PartName } from './documents.ts';
import { search } from './module.ts';

/** The version of what the index holds: of fold.ts, documents.ts and the translated sentences of the log, which test/activity-text.test.ts
    knows for each VERSION. A database with another one gets a new index. */
export const VERSION = 3;
/** Added for the items while the index has the additional numbers of the pieces (#457): so it is made anew when their module is switched. */
const WITH_ASSETS = 1_000;
const versionOf = (db: Db, part: PartName): number => (part === 'items' && hasAssetNumbers(db) ? VERSION + WITH_ASSETS : VERSION);
/** The most rows a write makes besides its own work, and those of a write in the background. */
export const AT_ONCE = 200, IN_BACKGROUND = 250;
const PAUSE_MS = 15;

const NAMES = Object.keys(PARTS) as PartName[];
const SQLITE_ERROR = 1, SQLITE_CORRUPT = 11;

/** The parts the settings ask for. */
function wanted(db: Db): ReadonlySet<PartName> {
    if (!isOn(db, 'search')) return new Set();
    return new Set(['items', ...(read(db, search.form.closed) ? ['checkouts'] as const : []), ...(read(db, search.form.log) ? ['log'] as const : [])] as const);
}

const waiting = (db: Db, part: PartName): boolean => get(db, 'SELECT 1 FROM "SearchQueue" WHERE "Part" = ? LIMIT 1', part) !== undefined;

/** Whether the index of a part is complete and right in what this connection reads. The module must be on. */
export const isReady = (db: Db, part: PartName): boolean =>
    scalar(db, 'SELECT "Version" FROM "SearchState" WHERE "Part" = ?', part) === versionOf(db, part) && !waiting(db, part);

/** Begins or ends the parts as the settings say: a new one is empty, and everything that belongs into it is in the queue. */
function settle(db: Db): PartName[] {
    const wants = wanted(db), has = new Map(all(db, 'SELECT "Part", "Version" FROM "SearchState" -- any order').map((r) => [String(r['Part']), r['Version']]));
    for (const name of NAMES) {
        const { index, own, all: everything } = PARTS[name], version = versionOf(db, name);
        if (wants.has(name) ? has.get(name) === version : !has.has(name)) continue;
        run(db, 'DELETE FROM "SearchQueue" WHERE "Part" = ?', name);
        run(db, 'DELETE FROM "SearchState" WHERE "Part" = ?', name);
        emptyIndex(db, index);
        if (!wants.has(name)) continue;
        run(db, 'INSERT INTO "SearchState" ("Part", "Version") VALUES (?, ?)', name, int(version));
        run(db, `INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT ?, ?, "e"."Id" FROM (${everything}) AS "e" ORDER BY "e"."Id"`, name, own);
    }
    return NAMES.filter((name) => wants.has(name));
}

/** Makes up to most rows of the index of a part that the queue names; the others stay in it. */
function make(db: Db, name: PartName, most: number): void {
    const part: Part = PARTS[name];
    const rows = all(db, 'SELECT "Id", "Kind", "Of" FROM "SearchQueue" WHERE "Part" = ? ORDER BY "Id" LIMIT ?', name, int(most));
    if (rows.length === 0) return;
    const ids = new Set<number>(), kinds = new Map<string, Set<number>>();
    for (const row of rows) {
        const kind = String(row['Kind']), of = Number(row['Of']), known = kinds.get(kind);
        if (kind === part.own) ids.add(of);
        else if (known === undefined) kinds.set(kind, new Set([of]));
        else known.add(of);
    }
    // One of a newer release that this one does not know leads nowhere
    for (const [kind, of] of kinds) for (const sql of part.leads[kind] ?? []) for (const row of all(db, sql, JSON.stringify([...of]))) ids.add(Number(row['Id']));
    const [now, later] = [[...ids].slice(0, most), [...ids].slice(most)];
    if (later.length > 0) run(db, `INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT ?, ?, CAST("l"."value" AS BIGINT) FROM ${textsIn()} AS "l"`, name, part.own, JSON.stringify(later));
    run(db, 'DELETE FROM "SearchQueue" WHERE "Part" = ? AND "Id" <= ?', name, int(Number(rows.at(-1)!['Id'])));
    part.make(db, now);
}

const queued = (db: Db, name: PartName, most: number): boolean =>
    Number(scalar(db, 'SELECT count(*) FROM (SELECT 1 FROM "SearchQueue" WHERE "Part" = ? LIMIT ?) AS "some"', name, int(most + 1))) > most;

/** Everything that is less than a write should wait for. */
function refresh(db: Db): void {
    for (const name of settle(db)) if (!queued(db, name, AT_ONCE)) make(db, name, AT_ONCE);
}
/** A piece of what is more: of the items first. */
function makeSome(db: Db): void {
    const name = settle(db).find((part) => waiting(db, part));
    if (name !== undefined) make(db, name, IN_BACKGROUND);
}

const damaged = new Set<string>();
/** An error that says the index itself is broken, not a full disk or a lock; only SQLite has one that can be. */
export function isDamage(db: Db, error: unknown): boolean {
    if (db.postgres !== undefined) return false;
    const code = (error as { errcode?: unknown }).errcode;
    return typeof code === 'number' && [SQLITE_ERROR, SQLITE_CORRUPT].includes(code & 0xff);
}
/** Notes that an index could not be read: the next write makes all of them anew. */
export function noteDamage(db: Db, error: unknown): void {
    const file = db.location() ?? '';
    if (!damaged.has(file)) say('the index of the search is damaged and is made again', { error: errorText(error) });
    damaged.add(file);
}
const say = (msg: string, fields: { readonly error: string }): void => writeLog('warn', msg, { event: 'search-index', ...fields });

/** Runs work so that a failure undoes only what it did. */
function apart(db: Db, work: () => void): void {
    run(db, 'SAVEPOINT search');
    try {
        work();
        run(db, 'RELEASE search');
    } catch (error) {
        // A full disk has ended the whole transaction already
        if (db.isTransaction) for (const back of ['ROLLBACK TO search', 'RELEASE search']) run(db, back);
        throw error;
    }
}

function upkeep(db: Db, work: (db: Db) => void): boolean {
    // Not a file that this release has brought up to date. PostgreSQL is used only after `migrate`, and each question is a way through the network
    if (db.postgres === undefined && !['SearchState', 'SearchQueue', 'AppSettings'].every((table) => hasTable(db, table))) return false;
    const file = db.location() ?? '';
    try {
        apart(db, () => {
            if (damaged.has(file)) resetSearch(db);
            work(db);
        });
        damaged.delete(file);
    } catch (error) {
        if (!db.isTransaction || !isDamage(db, error)) throw error;
        noteDamage(db, error);
        try {
            apart(db, () => resetSearch(db));
        } catch (again) {
            if (!db.isTransaction || !isDamage(db, again)) throw again;
            // Then the queue keeps it from being used
            say('the index of the search could not be emptied', { error: errorText(again) });
            return false;
        }
        return true;
    }
    return get(db, 'SELECT 1 FROM "SearchQueue" LIMIT 1') !== undefined;
}

type Write = (body: (db: Db) => boolean) => Promise<boolean>;
const writers = new Map<string, { readonly write: Write; readonly there: () => boolean }>();
/** How to write to the database of a connection, told with every read and write of the app, so that a search alone can begin the index. */
export function writesWith(db: Db, write: Write): void {
    const name = db.location() ?? '';
    writers.set(name, { write, there: db.postgres === undefined ? () => isThere(placeAt(name)) : () => true });
}

/** The end of every write, inside its transaction. true: more is left to do (goOn). */
export const refreshSearch = (db: Db): boolean => upkeep(db, refresh);

const running = new Set<string>();
/** Makes what is left in the background, for each database once at a time, until it is done. name: as db.location() has it. */
export function goOn(name: string): void {
    const writer = writers.get(name);
    if (writer === undefined || running.has(name)) return;
    const { write, there } = writer;
    running.add(name);
    void (async () => {
        try {
            do await sleep(PAUSE_MS, undefined, { ref: false });
            while (there() && await write((db) => upkeep(db, makeSome)));
        } catch (error) {
            // The next write goes on with it
            say('the index of the search is not complete yet', { error: errorText(error) });
        } finally {
            running.delete(name);
        }
    })();
}
