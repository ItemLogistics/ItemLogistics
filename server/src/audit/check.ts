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
import type { StatementSync } from 'node:sqlite';
import { int, type Db } from '../db/sqlite.ts';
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
function prepared(db: Db, sql: string): StatementSync {
    const statement = db.prepare(sql);
    statement.setReadBigInts(true);
    return statement;
}

/** A cell as append wrote it. What it never writes becomes something else, so that it cannot pass for null or a number. */
export function plain(value: unknown): unknown {
    if (typeof value === 'bigint') return Number.isSafeInteger(Number(value)) ? Number(value) : String(value);
    return typeof value === 'number' && !Number.isFinite(value) ? String(value) : value;
}
type Line = Record<string, unknown>;
const plainRow = (row: Line | undefined): Line | undefined =>
    (row === undefined ? undefined : Object.fromEntries(Object.entries(row).map(([name, value]) => [name, plain(value)])));

/** What the entry of a cut says; null when there is no such entry, or it says nothing of the kind. */
function cutSaidBy(db: Db, entryId: unknown): Partial<CutValues> | null {
    if (typeof entryId !== 'number') return null;
    const entry = plainRow(prepared(db, 'SELECT e.Action, e.TakenFrom, v.Data FROM AuditEntries AS e INNER JOIN AuditValues AS v ON v.EntryId = e.Id WHERE e.Id = ?')
        .get(int(entryId)));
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
function startOf(db: Db, first: unknown): Start | null {
    const cut = plainRow(prepared(db, 'SELECT EntryId, StartHash, LastId, LastHash, Entries FROM AuditCuts ORDER BY LastId DESC, Id DESC LIMIT 1').get());
    if (cut === undefined) return { after: { id: 0, hash: NO_HASH }, saidBy: null };
    const [id, hash, said] = [cut['LastId'], cut['LastHash'], cutSaidBy(db, cut['EntryId'])];
    if (typeof id !== 'number' || typeof hash !== 'string' || typeof first !== 'number' || first <= id || said === null) return null;
    const same = said.lastId === id && said.lastHash === hash && said.startHash === cut['StartHash'] && said.entries === cut['Entries'];
    return same ? { after: { id, hash }, saidBy: cut['EntryId'] as number } : null;
}

/** Whether the values of an entry were erased: it is about one of PEOPLE, and a later entry about the same one says so. */
function erasures(db: Db): (entry: Line) => boolean {
    const find = prepared(db, `SELECT max(Id) AS Id FROM AuditEntries WHERE EntityType = ? AND EntityId = ? AND Action = '${ERASED}' AND TakenFrom IS NULL`);
    const known = new Map<string, unknown>();
    return ({ Id: id, EntityType: type, EntityId: about, TakenFrom: from }) => {
        if (from !== null || typeof type !== 'string' || !PEOPLE.includes(type) || typeof about !== 'number') return false;
        const key = `${type} ${about}`;
        if (!known.has(key)) known.set(key, plain(find.get(type, int(about))!['Id']));
        const last = known.get(key);
        return typeof last === 'number' && last > (id as number);
    };
}

/** Values without an entry before the first one or behind the last; between them each number has its entry. */
function strayValues(db: Db, first: number, last: number): HistoryCheck['fault'] {
    const [before, behind] = ['<', '>'].map((side, i) =>
        prepared(db, `SELECT min(EntryId) AS Id FROM AuditValues WHERE EntryId ${side} ?`).get(int([first, last][i]!))!['Id']);
    if (before !== null) return { id: Number(before), kind: 'values-changed' };
    return behind === null ? null : { id: Number(behind) + 1, kind: 'missing' };
}

/** Checks the whole history. db is in a read transaction (DbAccess.readPaged), so that all reads see one state of the file. */
export async function checkHistory(db: Db, signal: AbortSignal | null): Promise<HistoryCheck> {
    const lowest = prepared(db, 'SELECT min(Id) AS Id FROM AuditEntries').get()!['Id'] as bigint | null;
    let entries = 0, erased = 0, from: string | null = null, to: string | null = null, last: Head | null = null, shortened: HistoryCheck['shortened'] = null;
    const result = (fault: HistoryCheck['fault']): HistoryCheck => ({ entries, from, to, last, shortened, erased, fault });

    const start = startOf(db, plain(lowest));
    if (start === null) return result({ id: Number(lowest ?? 0), kind: 'cut' });
    const { after, saidBy } = start, wasErased = erasures(db);
    const page = prepared(db, `SELECT ${HASHED.map((name) => `e.${name}`).join(', ')}, e.Hash, v.EntryId, v.Data
        FROM AuditEntries AS e LEFT JOIN AuditValues AS v ON v.EntryId = e.Id WHERE e.Id >= ? ORDER BY e.Id LIMIT ${PAGE}`);

    let before = after;
    for (let next = lowest; next !== null;) {
        signal?.throwIfAborted();
        const had = entries;
        for (const row of page.iterate(next)) {
            const entry = plainRow(row as Line)!, id = Number(entry['Id']), expected = before.id + 1;
            if (id !== expected) return result({ id, kind: id > expected ? 'missing' : 'changed' });
            if (entryHash(before.hash, HASHED.map((name) => entry[name])) !== entry['Hash']) return result({ id, kind: 'changed' });
            if (entry['EntryId'] !== null) {
                // A blob with the same bytes has the same hash
                if (typeof entry['Data'] !== 'string' || valuesHash(entry['Data']) !== entry['ValuesHash']) return result({ id, kind: 'values-changed' });
            } else if (entry['ValuesHash'] !== null) {
                if (!wasErased(entry)) return result({ id, kind: 'values-missing' });
                erased++;
            }
            const at = entry['At'] as string;
            if (id === saidBy) shortened = { entries: after.id, at };
            from ??= at;
            to = at;
            last = before = { id, hash: entry['Hash'] as string };
            entries++;
        }
        next = entries - had === PAGE ? int(before.id + 1) : null;
        await turn();
    }
    return result(strayValues(db, after.id + 1, before.id));
}
