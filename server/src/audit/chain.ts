// The chain of the audit history (#236): each entry has a hash over its own columns and the hash of the entry before, so a line
// that is changed, removed or put in later no longer fits (check.ts). The hash of the first entry names the history.
//
// - The values are in a table of their own and only their hash is in the chain, so those of a deleted client can go while the
//   chain still fits. They hold a random salt, so nobody can guess erased values and compare the hash.
// - An entry gets the number of the last one plus one, not the next of a counter: no number is left out, also after a rollback,
//   and a hole is a fault.
import { createHash, randomBytes } from 'node:crypto';
import { efDate, get, insertMany, int, type Db, type Value } from '../db/db.ts';
import type { Who } from './who.ts';

/** The columns of an entry that its hash covers, in this order: all but the hash itself. */
export const HASHED = ['Id', 'At', 'Batch', 'UserId', 'Username', 'Origin', 'ApiKeyId', 'ApiKeyName', 'Action', 'EntityType', 'EntityId', 'ValuesHash', 'TakenFrom'] as const;
/** A value for each column of HASHED. */
export type HashedValues = readonly unknown[];

/** What the first entry has as the hash of the one before. */
export const NO_HASH = '';

/** The end of the history: the number and the hash of its last entry. */
export interface Head {
    readonly id: number;
    readonly hash: string;
}

/** What is added: an entry of entriesOf (entries.ts), or an event with values of its own. */
export interface Addition {
    readonly action: string;
    readonly entityType: string | null;
    readonly entityId: number | null;
    readonly data: object;
}

/** The action of the entry that says that the oldest entries were deleted, and of the one that says values were erased. */
export const SHORTENED = 'HistoryShortened', ERASED = 'ValuesErased';

/** The values of an entry HistoryShortened, in its data under `cut`; the row in AuditCuts says the same (check.ts compares them). */
export interface CutValues {
    /** The hash of entry 1 */
    readonly startHash: string;
    /** The last entry that goes */
    readonly lastId: number;
    readonly lastHash: string;
    /** How many go with this cut */
    readonly entries: number;
}

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

export const valuesHash = (data: string): string => sha256(data);
export const entryHash = (previous: string, values: HashedValues): string => sha256(`${previous}\n${JSON.stringify(values)}`);

const ADDED = [...HASHED, 'Hash'];

/** Half a character cannot be stored, nor the character 0 in PostgreSQL, and the hash is taken of what is, the same with both databases. */
const wellFormed = (text: string | null | undefined): string | null => text?.toWellFormed().replaceAll('\0', '\uFFFD') ?? null;

/** The last entry; null when the history is empty. */
export function headOf(db: Db): Head | null {
    const row = get(db, 'SELECT Id, Hash FROM AuditEntries ORDER BY Id DESC LIMIT 1');
    return row === undefined ? null : { id: Number(row['Id']), hash: String(row['Hash']) };
}

/** The values of an entry as they are stored, with their salt. */
export const salted = (data: object): string => JSON.stringify({ ...data, salt: randomBytes(16).toString('hex') });

/** The entry behind head as its two rows, and the new end. */
function behind(head: Head | null, columns: readonly unknown[], values: string, takenFrom: string | null = null): { readonly head: Head; readonly entry: Value[]; readonly values: Value[] } {
    const id = (head?.id ?? 0) + 1;
    if (!Number.isSafeInteger(id)) throw new Error('The audit history has no numbers left');
    const line = [id, ...columns, valuesHash(values), takenFrom], hash = entryHash(head?.hash ?? NO_HASH, line);
    return { head: { id, hash }, entry: [...line.map((value) => (Number.isSafeInteger(value) ? int(value as number) : value) as Value), hash], values: [int(id), values] };
}
/**
 * From so many entries on, PostgreSQL plans the look of the triggers at the tables anew for each row while the history is not ten times as long. Else
 * it may keep the plan it made for a history of a few entries, which reads all of it: an import of 5,000 items then took 6 s instead of 2 s.
 */
const MANY = 200;
function add(db: Db, entries: readonly { readonly entry: Value[]; readonly values: Value[] }[]): void {
    const anew = db.postgres !== undefined && entries.length >= MANY && Number(entries[0]!.entry[0]) < 10 * entries.length ? db.postgres : undefined;
    anew?.own("SET LOCAL plan_cache_mode = 'force_custom_plan'").run();
    insertMany(db, 'AuditEntries', ADDED, entries.map(({ entry }) => entry));
    insertMany(db, 'AuditValues', ['EntryId', 'Data'], entries.map(({ values }) => values));
    anew?.own("SET LOCAL plan_cache_mode = 'auto'").run();
}

/**
 * Adds one entry behind head; the new end. columns: At to EntityId of HASHED; values: its values as they are stored. takenFrom: only
 * of an entry of other data that a restore takes over (carry.ts), where it was there.
 */
export function link(db: Db, head: Head | null, columns: readonly unknown[], values: string, takenFrom: string | null = null): Head {
    const next = behind(head, columns, values, takenFrom);
    add(db, [next]);
    return next.head;
}

/**
 * Adds the entries of one transaction at the end of the history; the new end. It must run in the BEGIN IMMEDIATE of the change
 * itself (withImmediate): that puts two servers on one file in order, and nothing is added without its change.
 */
export function append(db: Db, who: Who, at: Date, entries: readonly Addition[]): Head | null {
    if (!db.isTransaction) throw new Error('The audit history is only written inside the transaction of a change');
    const time = efDate(at);
    let head = headOf(db);
    const batch = (head?.id ?? 0) + 1;
    add(db, entries.map(({ action, entityType, entityId, data }) => {
        const next = behind(head, [
            time, batch, who.id, wellFormed(who.username), who.origin, who.key?.id ?? null, wellFormed(who.key?.name),
            wellFormed(action), wellFormed(entityType), entityId,
        ], salted(data));
        head = next.head;
        return next;
    }));
    return head;
}
