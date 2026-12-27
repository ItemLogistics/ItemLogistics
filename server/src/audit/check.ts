// The check of the audit history (#236): whether every entry is as it was written and none is missing. It reads the entries in
// their order and stops at the first fault, as nothing can be said about what is behind it.
//
// What it does not see, as the hashes hold no secret: what somebody who can write to the file did to the end of the history and
// made fit again. Entries can be cut off there, changed from any number on, or added, also a ValuesErased or a HistoryShortened
// with its cut. For that, the hash of an entry has to be compared with one noted elsewhere (cli.ts, --entry): it covers all
// entries up to that one, and says nothing about those behind it.
//
// The oldest entries may be gone, up to the newest row of AuditCuts, but only when an entry behind it says the same
// (HistoryShortened): else anybody could add a row there and delete everything before it. The values of an entry may be gone
// only when they were about a person or a client's machine and a later entry says so (ValuesErased).
import { int, type Db, type Statement } from '../db/db.ts';
import { turn } from '../lib/event-loop.ts';
import { ERASED, entryHash, HASHED, NO_HASH, SHORTENED, valuesHash, type CutValues, type Head } from './chain.ts';
import type { Thing } from './tables.ts';

export type FaultKind =
    /** The entry does not fit its hash or its place */
    | 'changed'
    /** Entries are missing before this number */
    | 'missing'
    /** The values do not fit the entry with this number, or there is no such entry */
    | 'values-changed'
    /** The values of the entry are gone, and nothing says why */
    | 'values-missing'
    /** Older entries are gone, and the history does not say so; the number is that of the first one left */
    | 'cut';

export interface HistoryCheck {
    /** How many entries were read without a fault; from, to and last are about these */
    readonly entries: number;
    /** The time of the first and of the last one, in UTC */
    readonly from: string | null;
    readonly to: string | null;
    readonly last: Head | null;
    /** How many entries before them were deleted in all, and when the last time; only once the history has confirmed it */
    readonly shortened: { readonly entries: number; readonly at: string } | null;
    /** How many of them no longer have their values, because a person was deleted */
    readonly erased: number;
    readonly fault: { readonly id: number; readonly kind: FaultKind } | null;
}

/** Read at a time, with a turn of the event loop after it. */
const PAGE = 1_000;

/** The things whose values may be erased: people, and a client's machine (#11), whose name often says whose it is. */
export const PEOPLE: readonly unknown[] = ['Client', 'ClientMachine', 'User'] satisfies Thing[];

/** Read as BigInt, as a changed file can hold any number and node:sqlite throws for one beyond 2^53. */
function prepared(db: Db, sql: string): Statement {
    const statement = db.prepare(sql);
    statement.setReadBigInts(true);
    return statement;
}

/** A cell as append wrote it. What it never writes becomes something else, so that it cannot pass for null or a number. */
export function plain(value: unknown): unknown {
    if (typeof value === 'bigint') return Number.isSafeInteger(Number(value)) ? Number(value) : String(value);
    return typeof value === 'number' && !Number.isFinite(value) ? String(value) : value;
}
export type Line = Record<string, unknown>;
const plainRow = (row: Line | undefined): Line | undefined =>
    (row === undefined ? undefined : Object.fromEntries(Object.entries(row).map(([name, value]) => [name, plain(value)])));

/** Reads what is not next in the order of the entries. */
interface Ahead {
    /** undefined: it cannot be read */
    read<T>(work: () => T): T | undefined;
    /** At the end of a history without a fault: throws when something could not be read */
    end(): void;
}
/**
 * damaged: an error is kept until the end. Else it would hide a fault between the entry the check has reached and a page further
 * back that is broken. Without such a fault the check gets to that page itself, or end throws.
 */
function ahead(damaged: boolean): Ahead {
    let failed: { readonly error: unknown } | null = null;
    return {
        read(work) {
            try {
                return work();
            } catch (error) {
                if (!damaged) throw error;
                failed ??= { error };
                return undefined;
            }
        },
        end() {
            if (failed !== null) throw failed.error;
        },
    };
}

/** What the entry of a cut says; null when there is no such entry, or it says nothing of the kind. */
function cutSaidBy(db: Db, entryId: unknown): Partial<CutValues> | null {
    if (!Number.isSafeInteger(entryId)) return null;
    const entry = plainRow(prepared(db, 'SELECT e.Action, e.TakenFrom, v.Data FROM AuditEntries AS e INNER JOIN AuditValues AS v ON v.EntryId = e.Id WHERE e.Id = ?')
        .get(int(entryId as number)));
    if (entry?.['Action'] !== SHORTENED || entry['TakenFrom'] !== null) return null;
    try {
        return (JSON.parse(String(entry['Data'])) as { cut?: Partial<CutValues> } | null)?.cut ?? null;
    } catch {
        return null;
    }
}

interface Start {
    /** The number and the hash the first entry follows */
    readonly after: Head;
    /** The entry that says that those before were deleted. It is still to be read: until then it proves nothing */
    readonly saidBy: number | null;
}

/** Where the history begins; null when entries were deleted and no entry says the same as the newest row of AuditCuts. */
function startOf(db: Db, first: unknown, { read, end }: Ahead): Start | null {
    const cut = read(() => plainRow(prepared(db, 'SELECT EntryId, StartHash, LastId, LastHash, Entries FROM AuditCuts ORDER BY LastId DESC, Id DESC LIMIT 1').get()) ?? null);
    // Cannot be read: only a history that has its first entry begins somewhere that is known
    if (cut === undefined && first !== 1) end();
    if (cut === undefined || cut === null) return { after: { id: 0, hash: NO_HASH }, saidBy: null };
    const [id, hash, said] = [cut['LastId'], cut['LastHash'], read(() => cutSaidBy(db, cut['EntryId']))];
    if (typeof id !== 'number' || typeof hash !== 'string' || typeof first !== 'number' || first <= id || said === null) return null;
    if (said === undefined) return { after: { id, hash }, saidBy: null };
    const same = said.lastId === id && said.lastHash === hash && said.startHash === cut['StartHash'] && said.entries === cut['Entries'];
    return same ? { after: { id, hash }, saidBy: cut['EntryId'] as number } : null;
}

/**
 * Whether the values of an entry were erased: it is about one of PEOPLE, and a later entry about the same one says so. damaged: reads
 * all entries once and asks no index. When one of them cannot be read, it may be the one that says so.
 */
function erasures(db: Db, damaged: boolean, { read }: Ahead): (entry: Line) => boolean {
    const known = new Map<string, unknown>();
    const find = prepared(db, `SELECT max(Id) AS Id FROM AuditEntries WHERE EntityType = ? AND EntityId = ? AND Action = '${ERASED}' AND TakenFrom IS NULL`);
    let whole: boolean | null = null;
    const readAll = (): boolean => read(() => {
        const some = prepared(db, `SELECT Id, EntityType, EntityId FROM AuditEntries NOT INDEXED
            WHERE Action = '${ERASED}' AND TakenFrom IS NULL AND Id > ? ORDER BY Id LIMIT ?`);
        for (let after = -(2n ** 63n), rows: Line[]; (rows = some.all(after, int(PAGE))).length > 0; after = rows.at(-1)!['Id'] as bigint)
            for (const { Id: id, EntityType: type, EntityId: about } of rows) known.set(`${String(type)} ${String(about)}`, plain(id));
        return true;
    }) ?? false;
    return ({ Id: id, EntityType: type, EntityId: about, TakenFrom: from }) => {
        if (from !== null || typeof type !== 'string' || !PEOPLE.includes(type) || !Number.isSafeInteger(about)) return false;
        const key = `${type} ${String(about)}`;
        if (damaged) whole ??= readAll();
        else if (!known.has(key)) known.set(key, plain(find.get(type, int(about as number))!['Id']));
        const last = known.get(key);
        return (typeof last === 'number' && last > (id as number)) || whole === false;
    };
}

/** Values without an entry before the first one or behind the last; between them each number has its entry. */
function strayValues(db: Db, first: number, last: number): HistoryCheck['fault'] {
    const [before, behind] = ['<', '>'].map((side, i) =>
        prepared(db, `SELECT min(EntryId) AS Id FROM AuditValues WHERE EntryId ${side} ?`).get(int([first, last][i]!))!['Id']);
    if (before !== null) return { id: Number(before), kind: 'values-changed' };
    return behind === null ? null : { id: Number(behind) + 1, kind: 'missing' };
}

/** What compares the entries in their order, for the check and for what deletes the oldest ones (cut.ts). */
export interface HistoryReader {
    /** The number of the first entry; null when there is none */
    readonly lowest: bigint | null;
    /** null: entries were deleted, and the history does not say so */
    readonly start: Start | null;
    readonly further: Ahead;
    /** The entries from this number on, with their values */
    page(from: bigint, atMost: number): Generator<Line>;
    /** What is wrong with an entry that follows before; null for nothing */
    faultOf(entry: Line, before: Head): FaultKind | null;
}

/** damaged: for a file that may be. It asks no index, and a page that cannot be read hides no fault before it. */
export function historyReader(db: Db, damaged = false): HistoryReader {
    const lowest = prepared(db, 'SELECT min(Id) AS Id FROM AuditEntries').get()!['Id'] as bigint | null, further = ahead(damaged);
    const start = startOf(db, plain(lowest), further), wasErased = erasures(db, damaged, further);
    const page = prepared(db, `SELECT ${HASHED.map((name) => `e.${name}`).join(', ')}, e.Hash, v.EntryId, v.Data
        FROM AuditEntries AS e LEFT JOIN AuditValues AS v ON v.EntryId = e.Id WHERE e.Id >= ? ORDER BY e.Id LIMIT ?`);
    return {
        lowest, start, further,
        *page(from, atMost) {
            for (const row of page.iterate(from, int(atMost))) yield plainRow(row as Line)!;
        },
        faultOf(entry, before) {
            const id = Number(entry['Id']), expected = before.id + 1;
            if (id !== expected) return id > expected ? 'missing' : 'changed';
            if (entryHash(before.hash, HASHED.map((name) => entry[name])) !== entry['Hash']) return 'changed';
            // A blob with the same bytes has the same hash
            if (entry['EntryId'] !== null) return typeof entry['Data'] !== 'string' || valuesHash(entry['Data']) !== entry['ValuesHash'] ? 'values-changed' : null;
            return entry['ValuesHash'] !== null && !wasErased(entry) ? 'values-missing' : null;
        },
    };
}

/**
 * Checks the whole history. db is in a read transaction (DbAccess.readPaged), so that all reads see one state of the file. damaged:
 * as in historyReader; without a fault before a page that cannot be read, it throws.
 */
export async function checkHistory(db: Db, signal: AbortSignal | null, { damaged = false } = {}): Promise<HistoryCheck> {
    const steps = pageByPage(db, signal, damaged);
    for (;;) {
        const { done, value } = steps.next();
        if (done) return value;
        await turn();
    }
}

/** The same in one go, for a command that serves nobody meanwhile. */
export function checkHistoryNow(db: Db): HistoryCheck {
    const steps = pageByPage(db, null, false);
    for (;;) {
        const { done, value } = steps.next();
        if (done) return value;
    }
}

/** The check, which stops after each page so that others can work. */
function* pageByPage(db: Db, signal: AbortSignal | null, damaged: boolean): Generator<undefined, HistoryCheck> {
    const { lowest, start, further, page, faultOf } = historyReader(db, damaged);
    let entries = 0, erased = 0, from: string | null = null, to: string | null = null, last: Head | null = null, shortened: HistoryCheck['shortened'] = null;
    const result = (fault: HistoryCheck['fault']): HistoryCheck => ({ entries, from, to, last, shortened, erased, fault });

    if (start === null) return result({ id: Number(lowest ?? 0), kind: 'cut' });
    const { after, saidBy } = start;

    let before = after;
    for (let next = lowest; next !== null;) {
        signal?.throwIfAborted();
        const had = entries;
        for (const entry of page(next, PAGE)) {
            const id = Number(entry['Id']), kind = faultOf(entry, before);
            if (kind !== null) return result({ id, kind });
            if (entry['EntryId'] === null && entry['ValuesHash'] !== null) erased++;
            const at = entry['At'] as string;
            if (id === saidBy) shortened = { entries: after.id, at };
            from ??= at;
            to = at;
            last = before = { id, hash: entry['Hash'] as string };
            entries++;
        }
        next = entries - had === PAGE ? int(before.id + 1) : null;
        yield;
    }
    const stray = strayValues(db, after.id + 1, before.id);
    if (stray === null) further.end();
    return result(stray);
}
