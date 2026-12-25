// What the audit history (#236) forgets of a deleted client or account: every value it ever noted about it, also of the client's
// machines (#11), whose names often say whose they are. What stays is that there was one, who changed it and when, and in its
// entry Deleted the customer number or the login name.
//
// In the transaction of the deletion, in this order (record.ts):
// 1. an entry ValuesErased about it, with the number of entries that lose their values. The trigger of AuditValues lets the
//    values of an entry go only when there is such a later one, and the check (check.ts) reads it the same way.
// 2. its entry Deleted, which entries.ts has made without any other value of the row
// 3. the values of all entries before this transaction go. Those of Deleted stay for good, as nothing about it comes after.
import { all, get, int, run, type Db } from '../db/sqlite.ts';
import { append, ERASED, type Addition } from './chain.ts';
import type { Change } from './changeset.ts';
import type { Entry } from './entries.ts';
import { TABLES, type Recorded, type Thing } from './tables.ts';
import { idOf, valueOf, type Subject } from './things.ts';
import type { Who } from './who.ts';

const CLIENTS = 'Clients', MACHINES = 'ClientMachines', MACHINE: Thing = 'ClientMachine';

/** The tables whose rows are erased, each with the only column of a deleted one that stays; null: none does. */
const LEFT: ReadonlyMap<string, string | null> = new Map([[CLIENTS, 'Number'], ['Users', 'Username'], [MACHINES, null]]);
/** The column of such a row that stays in its entry Deleted; undefined: its rows are not erased. */
export const leftOf = (table: string): string | null | undefined => LEFT.get(table);

const erasable = (change: Change): boolean => change.op === 'delete' && LEFT.has(change.table);

/** The deleted rows of a transaction of which no value may stay: clients, accounts, and the machines that go with their client. */
export function erasedRows(changes: readonly Change[]): Set<Change> {
    const rows = changes.filter(erasable);
    const clients = new Set(rows.filter(({ table }) => table === CLIENTS).map((change) => valueOf(change, 'old', 'Id')));
    return new Set(rows.filter((change) => change.table !== MACHINES || clients.has(valueOf(change, 'old', 'ClientId'))));
}

/**
 * The same while the module is off: nothing is recorded, but what the history knows about them has to go all the same. A machine
 * that is deleted alone goes at once, as no entry would say later whose it was.
 */
export const erasedWhileOff = (changes: readonly Change[]): Set<Change> => new Set(changes.filter(erasable));

const keyOf = ({ type, id }: Subject): string => `${type} ${id}`;
const subjectOf = (change: Change): Subject => ({ type: (TABLES[change.table] as Recorded).thing, id: idOf(valueOf(change, 'old', 'Id')) });

/** The machines that the entries say were once this client's, also those that were deleted before or belong to another one now. */
const machinesOf = (db: Db, client: number): Subject[] =>
    all(db, `SELECT DISTINCT e.EntityId AS Id FROM AuditEntries AS e INNER JOIN AuditValues AS v ON v.EntryId = e.Id,
            json_tree(CASE WHEN json_valid(v.Data) THEN v.Data ELSE '{}' END, '$.rows') AS j
        WHERE e.EntityType = ? AND e.EntityId IS NOT NULL AND e.TakenFrom IS NULL AND j.key = 'ClientId' AND j.atom = ? ORDER BY e.EntityId`, MACHINE, int(client))
        .map((row) => ({ type: MACHINE, id: Number(row['Id']) }));

const ABOUT = 'SELECT Id FROM AuditEntries WHERE EntityType = ? AND EntityId = ? AND TakenFrom IS NULL';
/** How many entries about it still have their values. */
const valuesAbout = (db: Db, { type, id }: Subject): number =>
    Number(get(db, `SELECT count(*) AS n FROM AuditValues WHERE EntryId IN (${ABOUT})`, type, int(id!))!['n']);

const erasing = ({ type, id }: Subject, erased: number): Addition => ({ action: ERASED, entityType: type, entityId: id, data: { name: null, erased, rows: [] } });

/**
 * Adds the entries of a transaction and erases what the history knows about the rows in gone (see above). on: the module is on;
 * while it is off, only what is erased gets its two entries, and only if the history knows anything about it. events: come last.
 */
export function addEntries(db: Db, who: Who, at: Date, entries: readonly Entry[], gone: ReadonlySet<Change>, on: boolean, events: readonly Addition[] = []): void {
    const subjects = new Map([...gone].map(subjectOf).filter(({ id }) => id !== null).map((subject) => [keyOf(subject), subject]));
    const additions: Addition[] = [], erase: Subject[] = [];
    const forget = (subject: Subject, always: boolean): boolean => {
        const erased = valuesAbout(db, subject);
        if (erased === 0 && !always) return false;
        additions.push(erasing(subject, erased));
        erase.push(subject);
        return true;
    };
    for (const entry of entries) {
        const subject = subjects.get(keyOf({ type: entry.entityType, id: entry.entityId }));
        if (subject === undefined) {
            if (on) additions.push(entry);
            continue;
        }
        if (subject.type === 'Client') for (const machine of machinesOf(db, subject.id!)) if (!subjects.has(keyOf(machine))) forget(machine, false);
        if (forget(subject, on)) additions.push(entry);
    }
    if (on) additions.push(...events);
    if (additions.length === 0) return;
    const first = append(db, who, at, additions)!.id - additions.length + 1;
    for (const { type, id } of erase) run(db, `DELETE FROM AuditValues WHERE EntryId IN (${ABOUT} AND Id < ?)`, type, int(id!), int(first));
}
