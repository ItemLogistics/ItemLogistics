// From the changed rows of one transaction to its entries of the audit history (#236): one for each thing, in the order the
// tables were first written to and by the key within one. It reads the database inside the transaction (things.ts) and writes
// nothing. An unusual value never throws, as that would stop the change itself; what the list does not know does.
//
// Beside what the list says of each column (tables.ts):
// - deleting a client takes it out of all its loans, and deleting its machine (#11) out of all the parts that were once in it.
//   Nobody touched those items, so the entry of the client or the machine counts them.
// - a safety data sheet that was fetched again and says the same is no change.
// - of a deleted client or account only the number or the login name is in its entry, of the machines that go with a client
//   nothing (erase.ts).
// - an entry is called as the activity log calls the change, where it has a line about the thing.
// - a changed row about one piece of an item (#10) says its serial number, as the piece can get another number later, and a loan
//   another piece.
import { createHash } from 'node:crypto';
import { keepStatements, type Db } from '../db/db.ts';
import type { Change, Value } from './changeset.ts';
import { erasedRows, leftOf } from './erase.ts';
import { shownAs } from './setting-values.ts';
import { TABLES, type Column, type Only, type Recorded } from './tables.ts';
import { idOf, keyOf, keyValues, NAMED, OWN_TABLE, recordedAs, Rows, valueOf, type Subject } from './things.ts';

/** The longest text that is stored as a whole. */
export const LONGEST = 4_000;

/** A long text: its beginning, its length and the hash of all of it, which shows a change behind the beginning. */
export interface Cut {
    readonly cut: string;
    readonly length: number;
    readonly sha256: string;
}
/** The Id of another row and its name at that time. */
export interface Named {
    readonly id: string | number;
    readonly name: string | null;
}
export type Stored = string | number | null | Cut | Named;
export type Values = Readonly<Record<string, Stored>>;

/**
 * A changed row. An added one has only new, a deleted one only old, and a column that is missing there was empty or is not
 * stored; a changed one has both, each with the changed columns only. hidden: the columns of whose value only this is stored.
 */
export interface EntryRow {
    readonly table: string;
    /** The key; a list for a table with a key of two columns. */
    readonly id: Stored | readonly Stored[];
    readonly old?: Values;
    readonly new?: Values;
    readonly hidden?: Readonly<Record<string, Hidden>>;
    /** The serial number of the piece a changed row was about, when none of its columns says it */
    readonly piece?: string;
}
export type Hidden = 'set' | 'changed' | 'removed';

export interface Entry {
    readonly action: string;
    readonly entityType: string;
    readonly entityId: number | null;
    readonly data: {
        /** What the thing was called; a client by its number, a webhook by its address. A machine deleted with its client has none. */
        readonly name: string | null;
        /** Every action the log names, in order, when there is more than one; the last is the entry's own. */
        readonly steps?: readonly string[];
        /** Only of a deleted client or client's machine: how many checkouts no longer point to it. */
        readonly unlinked?: number;
        readonly rows: readonly EntryRow[];
    };
}

/** The beginning of a text, without half a character at its end. */
const beginning = (text: string): string => text.slice(0, LONGEST).replace(/[\uD800-\uDBFF]$/, '');
const shortName = (name: string | null): string | null => (name === null ? null : beginning(name));

/** A value as an entry holds it: a long text is cut. */
export function stored(value: Value): Exclude<Stored, Named> {
    if (value === undefined || value === null) return null;
    if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
    const text = typeof value === 'string' ? value : `x'${Buffer.from(value).toString('hex')}'`;
    return text.length <= LONGEST ? text : { cut: beginning(text), length: text.length, sha256: createHash('sha256').update(text, 'utf8').digest('hex') };
}

/** Scheme, host and port: the rest of an address, and a name before the host, often holds a token. null: not an address. */
function addressOf(value: Value): string | null {
    const url = typeof value === 'string' ? URL.parse(value) : null;
    return url === null || url.host === '' ? null : `${url.protocol}//${url.host}`;
}

const isEmpty = (value: Value): boolean => value === undefined || value === null || value === '';
const hiddenAs = (old: Value, now: Value): Hidden => (isEmpty(old) === isEmpty(now) ? 'changed' : isEmpty(old) ? 'set' : 'removed');

/** What the rows of a transaction say together, before each one is looked at alone. */
interface Facts {
    /** The times of its lines in the log, which are those of its bookings */
    readonly times: ReadonlySet<Value>;
    /** A template gave an item, a client or its machine its number */
    readonly gaveNumber: boolean;
    /** The Ids of the deleted rows, by each table of LINKS */
    readonly deleted: ReadonlyMap<string, ReadonlySet<Value>>;
    readonly renewed: ReadonlySet<Change>;
    /** Something was handed over from a prepared order (#454) for a client, who may be deleted by now: the checkouts have the name alone then */
    readonly handedToClient: boolean;
}

const SHEETS = 'SafetyDataSheets', FETCHED = 'FetchedAt';

/** The rows of sheets that were replaced by one that differs only in its Id and the time it was fetched. */
function renewedSheets(changes: readonly Change[]): Set<Change> {
    const deleted = new Map<string, Change>(), renewed = new Set<Change>();
    const same = Object.keys((TABLES[SHEETS] as Recorded).columns).filter((column) => column !== 'Id' && column !== FETCHED);
    const says = (change: Change, side: 'old' | 'new'): string => JSON.stringify(same.map((column) => stored(valueOf(change, side, column))));
    const sheets = changes.filter((change) => change.table === SHEETS);
    for (const sheet of sheets) if (sheet.op === 'delete') deleted.set(says(sheet, 'old'), sheet);
    for (const sheet of sheets) {
        const before = sheet.op === 'insert' ? deleted.get(says(sheet, 'new')) : undefined;
        if (before === undefined) continue;
        renewed.add(before).add(sheet);
        deleted.delete(says(before, 'old'));
    }
    return renewed;
}

const gives = (change: Change, table: string, column: string): boolean => change.table === table && !isEmpty(valueOf(change, 'new', column));

/** The links of a checkout that go with their target, and the table of it. */
const LINKS: Readonly<Record<string, string>> = { ClientId: 'Clients', InstalledInClientMachineId: 'ClientMachines' };
const LINKED: ReadonlySet<string | undefined> = new Set(Object.values(LINKS));

const factsOf = (changes: readonly Change[], lines: readonly Line[], rows: Rows): Facts => ({
    times: new Set(lines.map((line) => line.at)),
    gaveNumber: changes.some((change) => gives(change, 'InventoryItems', 'SKU') || gives(change, 'Clients', 'Number') || gives(change, 'ClientMachines', 'Number')),
    deleted: new Map(Object.values(LINKS).map((table) =>
        [table, new Set(changes.filter((change) => change.table === table && change.op === 'delete').map((change) => valueOf(change, 'old', 'Id')))])),
    renewed: renewedSheets(changes),
    // The row of a part that was split off for it is new
    handedToClient: changes.some((change) => gives(change, 'PreparedRecords', 'HandedOverAt')
        && !isEmpty(rows.of('PreparedOrders', rows.current(change, 'OrderId'), 'ClientId'))),
});

/** The client or the machine whose deletion emptied this link of a checkout; undefined for every other change. */
const unlinkedFrom = (change: Change, link: string, { deleted }: Facts): Value => {
    const table = LINKS[link];
    if (table === undefined || change.table !== 'CheckoutRecords' || change.op !== 'update' || valueOf(change, 'new', link) !== null) return undefined;
    const target = valueOf(change, 'old', link);
    return deleted.get(table)!.has(target) ? target : undefined;
};

type Kept = 'value' | 'address' | 'hidden' | 'nothing';

const withoutClient = (change: Change, rows: Rows): boolean => isEmpty(valueOf(change, 'old', 'ClientId')) && rows.current(change, 'ClientId') === null;

/** Whether a note, before or after the change, holds the name the row has for whoever used it. */
function namesUser(change: Change, rows: Rows): boolean {
    const names = [valueOf(change, 'old', 'UsedBy'), rows.current(change, 'UsedBy')].filter((name) => !isEmpty(name)).map(String);
    return (['old', 'new'] as const).some((side) => names.some((name) => String(valueOf(change, side, 'Notes') ?? '').includes(name)));
}

/** How the value of a column with a condition is stored in this row. */
function keptAs(only: Only, change: Change, rows: Rows, facts: Facts): Kept {
    switch (only) {
        case 'without-client':
            return withoutClient(change, rows) ? 'value' : 'nothing';
        case 'without-name':
            return withoutClient(change, rows) || !namesUser(change, rows) ? 'value' : 'hidden';
        // A copy of an older record keeps its time, and so does one that is changed or deleted
        case 'own-booking':
            return change.op === 'insert' && Object.keys(LINKS).every((link) => valueOf(change, 'new', link) === null)
                && facts.times.has(valueOf(change, 'new', 'CheckedOutAt'))
                // Not of a part that was split off for the hand over: that one has ended, and names the order
                ? facts.handedToClient && isEmpty(valueOf(change, 'new', 'CheckedInAt')) ? 'hidden' : 'value' : 'nothing';
        case 'typed':
            return change.op === 'update' && facts.gaveNumber ? 'nothing' : 'value';
        case 'address':
            return 'address';
        case 'known-key': {
            // A row that got another key, which the app never does, had its old value under the old one
            const shown = shownAs(rows.current(change, 'Key')), before = valueOf(change, 'old', 'Key');
            return before === undefined || shownAs(before) === shown ? shown : 'hidden';
        }
        default:
            throw new Error(`The audit history does not know the condition ${String(only satisfies never)}`);
    }
}

function kept(column: Column, name: string, change: Change, rows: Rows, facts: Facts): Kept {
    if (column === 'skip') return 'nothing';
    if (column === 'secret') return 'hidden';
    // The key says which row it is; a row that gets another thing would else change without a word
    if (column === 'key') return change.op === 'update' && !keyOf(change.table).includes(name) ? 'value' : 'nothing';
    if (unlinkedFrom(change, name, facts) !== undefined) return 'nothing';
    return column.only === undefined ? 'value' : keptAs(column.only, change, rows, facts);
}

/** The column that says which piece a row is about. */
const PIECES: Readonly<Record<string, string>> = { ItemUnits: 'SerialNumber', CheckoutRecords: 'UnitId', DeviceSoftware: 'UnitId', Seals: 'UnitId' };

/** The serial number of that piece now, for a changed row in which this column stays as it is; null for a loan without one. */
function pieceOf(change: Change, rows: Rows): string | null {
    const column = PIECES[change.table];
    if (column === undefined || change.op !== 'update' || valueOf(change, 'new', column) !== undefined) return null;
    return shortName(rows.name('ItemUnits', change.table === 'ItemUnits' ? keyValues(change)[0] : rows.current(change, column)));
}

/** The row as its entry holds it; null when nothing of what changed is stored. Adding and deleting a row always is. */
function rowOf(change: Change, listed: Recorded, rows: Rows, facts: Facts): EntryRow | null {
    const old: Record<string, Stored> = {}, now: Record<string, Stored> = {}, hidden: Record<string, Hidden> = {};
    const store = (name: string, value: Value): Stored => {
        const table = NAMED[name];
        if (table === undefined || value === undefined || value === null) return stored(value);
        const id = stored(value);
        return typeof id === 'string' || typeof id === 'number' ? { id, name: shortName(rows.name(table, value)) } : id;
    };
    for (const [name, column] of Object.entries(listed.columns)) {
        const [before, after] = [valueOf(change, 'old', name), valueOf(change, 'new', name)];
        // Not changed, or empty in a row that came or went
        if (change.op === 'update' ? after === undefined : (before ?? after ?? null) === null) continue;
        const how = kept(column, name, change, rows, facts);
        if (how === 'nothing') continue;
        const [from, to] = how === 'address' ? [addressOf(before), addressOf(after)] : [before, after];
        // Of an address only the rest changed, or it is none
        if (how === 'hidden' || (how === 'address' && (from === to || (from === null && !isEmpty(before)) || (to === null && !isEmpty(after))))) {
            hidden[name] = hiddenAs(before, after);
            continue;
        }
        if (change.op !== 'insert') old[name] = store(name, from);
        if (change.op !== 'delete') now[name] = store(name, to);
    }
    const secrets = Object.keys(hidden).length > 0;
    if (change.op === 'update' && !secrets && Object.keys(now).every((name) => change.table === SHEETS && name === FETCHED)) return null;
    const key = keyValues(change).map(stored), piece = pieceOf(change, rows);
    return {
        table: change.table, id: key.length === 1 ? key[0]! : key, ...(change.op === 'insert' ? {} : { old }), ...(change.op === 'delete' ? {} : { new: now }),
        ...(secrets ? { hidden } : {}), ...(piece === null ? {} : { piece }),
    };
}

/** A deleted client, account or client's machine: which one it was, and nothing else of the row. */
function erasedRow(change: Change): EntryRow {
    const column = leftOf(change.table) ?? null, value = column === null ? null : stored(valueOf(change, 'old', column));
    return { table: change.table, id: stored(valueOf(change, 'old', 'Id')), old: column === null || value === null ? {} : { [column]: value } };
}

/** A line the transaction wrote into the activity log. */
interface Line {
    readonly id: number;
    readonly userId: number | null;
    readonly action: string;
    readonly about: Subject | null;
    readonly at: Value;
}

const linesOf = (changes: readonly Change[]): Line[] => changes.filter((change) => change.table === 'ActivityLogs' && change.op === 'insert').map((change) => {
    const value = (column: string): Value => valueOf(change, 'new', column);
    const type = value('EntityType'), id = idOf(value('EntityId'));
    return {
        id: idOf(value('Id')) ?? 0, userId: idOf(value('UserId')), action: String(value('Action')), at: value('Timestamp'),
        about: isEmpty(type) || id === null ? null : { type: String(type), id },
    };
}).sort((a, b) => a.id - b.id);

interface Group extends Subject {
    readonly rows: EntryRow[];
    /** What happened to the thing itself, not to what belongs to it */
    own: Change['op'] | null;
    /** It is erased, and its name with it */
    nameless: boolean;
    readonly steps: string[];
}

const OWN_ACTION = { insert: 'Created', update: 'Updated', delete: 'Deleted' };

/** Compares two keys as numbers, else as texts. */
function byKey(a: readonly Value[], b: readonly Value[]): number {
    for (const [i, one] of a.entries()) {
        const other = b[i];
        if (typeof one === 'number' && typeof other === 'number' ? one !== other : String(one) !== String(other))
            return typeof one === 'number' && typeof other === 'number' ? one - other : String(one) < String(other) ? -1 : 1;
    }
    return 0;
}

/** SQLite notes the tables in the order they were first written to, but the rows of one in no order. */
function inOrder(changes: readonly Change[]): Change[] {
    const tables = new Map<string, { readonly key: Value[]; readonly change: Change }[]>();
    for (const change of changes) {
        const rows = tables.get(change.table), row = { key: keyValues(change), change };
        if (rows === undefined) tables.set(change.table, [row]);
        else rows.push(row);
    }
    return [...tables.values()].flatMap((rows) => rows.sort((a, b) => byKey(a.key, b.key)).map(({ change }) => change));
}

/**
 * Gives each line of the log to its thing. One without a thing is about the account it names, if that is new or changed in
 * more than its last sign-in, also when an admin set the password; else it is about the location of the change (stock/locations.ts).
 */
function assign(lines: readonly Line[], find: (subject: Subject) => Group | undefined, location: Group | undefined): void {
    for (const line of lines) {
        const account = line.userId === null ? undefined : find({ type: 'User', id: line.userId });
        (line.about === null ? account ?? location : find(line.about))?.steps.push(line.action);
    }
}

/** The entries of a transaction, from all its changed rows (readChangeset), before it ends. gone: the rows whose values must not stay. */
export const entriesOf = (db: Db, changes: readonly Change[], gone: ReadonlySet<Change> = erasedRows(changes)): Entry[] => keepStatements(db, () => {
    const listed = changes.map((change) => ({ change, as: recordedAs(change) }));
    const recorded = new Map(listed.flatMap(({ change, as }) => (as === null ? [] : [[change, as] as const])));
    const lines = linesOf(changes), rows = new Rows(db, [...recorded.keys()]), facts = factsOf(changes, lines, rows);
    const groups = new Map<string, Group>(), lost: { readonly table: string; readonly row: EntryRow; readonly own: Change['op'] }[] = [];
    const unlinked = new Map<string, number>();
    const groupOf = ({ type, id }: Subject): Group => {
        const key = `${type} ${id}`;
        let group = groups.get(key);
        if (group === undefined) groups.set(key, group = { type, id, rows: [], own: null, nameless: false, steps: [] });
        return group;
    };
    for (const change of inOrder([...recorded.keys()])) {
        for (const [link, table] of Object.entries(LINKS)) {
            const target = unlinkedFrom(change, link, facts), key = `${table} ${String(target)}`;
            if (target !== undefined) unlinked.set(key, (unlinked.get(key) ?? 0) + 1);
        }
        const as = recorded.get(change)!, row = facts.renewed.has(change) ? null : gone.has(change) ? erasedRow(change) : rowOf(change, as, rows, facts);
        if (row === null) continue;
        const subject = rows.subject(change, as);
        if (subject === null) {
            lost.push({ table: change.table, row, own: change.op });
            continue;
        }
        const group = groupOf(subject);
        group.rows.push(row);
        if (OWN_TABLE.get(subject.type) === change.table) {
            group.own = change.op;
            group.nameless = gone.has(change) && leftOf(change.table) === null;
        }
    }
    // A row that leads to nothing goes to the first thing of the transaction, or else it is one for itself
    const [first] = groups.values();
    for (const { table, row, own } of lost) {
        const group = first ?? groupOf({ type: table, id: null });
        group.rows.push(row);
        if (first === undefined) group.own ??= own;
    }
    assign(lines, ({ type, id }) => groups.get(`${type} ${id}`), [...groups.values()].find((group) => group.type === 'Location'));
    return [...groups.values()].map(({ type, id, rows: changed, own, nameless, steps }) => {
        const table = OWN_TABLE.get(type), name = id === null || table === undefined || nameless ? null : rows.name(table, id);
        return {
            action: steps.at(-1) ?? OWN_ACTION[own ?? 'update'], entityType: type, entityId: id,
            data: {
                name: type === 'WebhookEndpoint' ? addressOf(name) : shortName(name),
                ...(steps.length > 1 ? { steps } : {}), ...(own === 'delete' && LINKED.has(table) ? { unlinked: unlinked.get(`${table} ${id}`) ?? 0 } : {}), rows: changed,
            },
        };
    });
});
