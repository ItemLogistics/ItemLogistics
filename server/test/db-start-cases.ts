// What the triggers of the start schema do, as SQL that SQLite and PostgreSQL both read, each with what must come of it. db-start.test.ts
// runs the cases on SQLite, postgres-triggers.test.ts on PostgreSQL.
import assert from 'node:assert/strict';
import { WATCHED } from '../src/db/start/search.ts';
import { TABLES } from '../src/db/start/tables.ts';

export interface Case {
    readonly sql: string;
    /** The history refuses it, and nothing of it is done. */
    readonly refused?: true;
    /** The rows it gives, each as its values with | between them. */
    readonly rows?: readonly string[];
}

/** Runs the cases one after the other; all: runs one statement and gives its rows. */
export function play(all: (sql: string) => readonly object[], cases: readonly Case[]): void {
    for (const { sql, refused, rows } of cases) {
        if (refused) assert.throws(() => all(sql), /the audit history is only added to/, sql);
        else if (rows) assert.deepEqual(all(sql).map((r) => Object.values(r).join('|')), rows, sql);
        else all(sql);
    }
}

const does = (...statements: string[]): Case[] => statements.map((sql) => ({ sql }));
const refuses = (...statements: string[]): Case[] => statements.map((sql) => ({ sql, refused: true }));
const gives = (sql: string, ...rows: string[]): Case => ({ sql, rows });

const NEW_ENTRY = 'INSERT INTO "AuditEntries" ("Id", "At", "Batch", "Origin", "Action", "EntityType", "EntityId", "TakenFrom", "Hash")';
const entry = (id: number, action = 'ItemEdited', type: string | null = 'InventoryItem', of: number | null = 1, from: string | null = null): string =>
    `${NEW_ENTRY} VALUES (${id}, 'x', ${id}, 'server', '${action}', ${type === null ? 'NULL' : `'${type}'`}, ${of}, ${from === null ? 'NULL' : `'${from}'`}, 'h${id}')`;
const values = (id: number): string => `INSERT INTO "AuditValues" ("EntryId", "Data") VALUES (${id}, '{}')`;
const cut = (id: number, by: number, last: number): string =>
    `INSERT INTO "AuditCuts" ("Id", "EntryId", "StartHash", "LastId", "LastHash", "Entries", "At") VALUES (${id}, ${by}, 's', ${last}, 'h', ${last}, 'x')`;
const LEFT = [
    `SELECT "Id" FROM "AuditEntries" ORDER BY "Id"`, `SELECT "EntryId" FROM "AuditValues" ORDER BY "EntryId"`, `SELECT "Id" FROM "AuditCuts" ORDER BY "Id"`,
] as const;

/** The history is only added to, but for a cut and for erased values. On empty tables. */
export const HISTORY_CASES: readonly Case[] = [
    // 1 and 2: items; 3: about no thing; 4: a client with the number of item 2; 5: another client, taken over from other data
    ...does(
        entry(1), values(1), entry(2, 'ItemEdited', 'InventoryItem', 8), values(2), entry(3, 'SettingsEdited', null, null), values(3),
        entry(4, 'ClientEdited', 'Client', 8), values(4), entry(5, 'ClientEdited', 'Client', 9, 'backup'), values(5),
    ),
    ...refuses(
        `UPDATE "AuditEntries" SET "Username" = 'kim' WHERE "Id" = 3`, 'DELETE FROM "AuditEntries" WHERE "Id" = 3', 'DELETE FROM "AuditEntries"',
        entry(3), `${entry(3)} ON CONFLICT ("Id") DO UPDATE SET "Hash" = 'new'`,
        `UPDATE "AuditValues" SET "Data" = '{"a":1}' WHERE "EntryId" = 3`, 'DELETE FROM "AuditValues" WHERE "EntryId" = 3', 'DELETE FROM "AuditValues"',
        values(3), `${values(3)} ON CONFLICT ("EntryId") DO UPDATE SET "Data" = '[]'`,
        // Two rows of one statement: the second finds the first
        `${NEW_ENTRY} VALUES (6, 'x', 6, 'server', 'a', NULL, NULL, NULL, 'h'), (6, 'x', 6, 'server', 'a', NULL, NULL, NULL, 'h')`,
        // A cut needs its entry: one that is there, says so, is of this data and lies behind the cut
        cut(1, 3, 2), cut(1, 99, 2),
    ),
    // Erased values: only those of the same thing, from before, and not taken over from other data
    ...does(entry(6, 'ValuesErased', 'Client', 8), entry(7, 'ValuesErased', 'Client', 9), entry(8, 'ValuesErased', 'InventoryItem', 1, 'backup'), entry(9, 'ValuesErased', null, null), values(6)),
    ...refuses(...[1, 2, 3, 5, 6].map((id) => `DELETE FROM "AuditValues" WHERE "EntryId" = ${id}`)),
    ...does('DELETE FROM "AuditValues" WHERE "EntryId" = 4'),
    gives(LEFT[1], '1', '2', '3', '5', '6'),
    // Old entries go up to a cut and no further
    ...does(entry(10, 'HistoryShortened'), entry(11, 'HistoryShortened', 'InventoryItem', 1, 'backup')),
    ...refuses(cut(1, 10, 10), cut(1, 10, 13), cut(1, 11, 2), 'DELETE FROM "AuditEntries" WHERE "Id" = 1'),
    ...does(cut(1, 10, 2)),
    ...refuses(
        cut(1, 10, 3), cut(2, 10, 2), cut(2, 10, 1), 'UPDATE "AuditCuts" SET "LastId" = 5', 'DELETE FROM "AuditCuts"', `${cut(1, 10, 3)} ON CONFLICT ("Id") DO UPDATE SET "LastId" = 3`,
        'DELETE FROM "AuditEntries" WHERE "Id" = 3', 'DELETE FROM "AuditValues" WHERE "EntryId" = 3', 'DELETE FROM "AuditEntries"', 'DELETE FROM "AuditValues"',
    ),
    ...does('DELETE FROM "AuditValues" WHERE "EntryId" <= 2', 'DELETE FROM "AuditEntries" WHERE "Id" <= 2'),
    gives(LEFT[0], '3', '4', '5', '6', '7', '8', '9', '10', '11'), gives(LEFT[1], '3', '5', '6'), gives(LEFT[2], '1'),
];

const QUEUE = 'SELECT "Part", "Kind", "Of" FROM "SearchQueue" ORDER BY "Part", "Kind", "Of"';
const CLEAR = 'DELETE FROM "SearchQueue"';

/** A row whose columns have the numbers 11, 12 and so on in their order, so that the wrong column gives another number in the queue. */
function searchCases({ table, kind, id, parts, columns }: (typeof WATCHED)[number]): Case[] {
    const all = TABLES.find((t) => t.name === table)!.columns;
    const number = (column: string): number => 11 + all.findIndex((c) => c.name === column);
    const insert = `INSERT INTO "${table}" (${all.map((c) => `"${c.name}"`).join(', ')}) VALUES (${all.map((c) => (c.kind === 'text' ? `'${number(c.name)}'` : number(c.name))).join(', ')})`;
    const update = (column: string): string => `UPDATE "${table}" SET "${column}" = "${column}"`;
    const rows = parts.map((part) => `${part}|${kind}|${number(id)}`).sort();
    const gone = table === 'CheckoutRecords' ? [...rows, `items|item|${number('InventoryItemId')}`].sort() : rows;
    const others = all.filter((c) => c.key === undefined && c.name !== id && !columns.includes(c.name));
    return [
        ...does(insert), gives(QUEUE, ...rows), ...does(CLEAR),
        ...columns.flatMap((column) => [...does(update(column)), gives(QUEUE, ...rows), ...does(CLEAR)]),
        ...does(...others.map((c) => update(c.name))), gives(QUEUE),
        ...does(`DELETE FROM "${table}"`), gives(QUEUE, ...gone), ...does(CLEAR),
    ];
}

/** Each change of a watched row comes into the queue of the parts that are kept, and nothing else does. On empty tables. */
export const SEARCH_CASES: readonly Case[] = [
    ...does(`INSERT INTO "Tags" ("Name") VALUES ('a')`, 'DELETE FROM "Tags"'), gives(QUEUE),
    ...does(`INSERT INTO "SearchState" ("Part", "Version") VALUES ('checkouts', 1)`, `INSERT INTO "Clients" ("Id", "FirstName", "CreatedAt", "UpdatedAt") VALUES (5, 'a', 'x', 'x')`),
    gives(QUEUE, 'checkouts|client|5'), ...does('DELETE FROM "Clients"', CLEAR),
    ...does(`INSERT INTO "SearchState" ("Part", "Version") VALUES ('items', 1), ('log', 1)`),
    ...WATCHED.flatMap(searchCases),
];

/** A trigger of SQLite as PostgreSQL has it: its name, when it runs, and the body of its function. */
export function triggerOf(sql: string): [name: string, when: string, body: string] {
    const [, name, when, event, condition, does] = /^CREATE TRIGGER ("\w+") ((?:BEFORE|AFTER) (\w+).*? ON "\w+") (?:WHEN (.*) )?BEGIN (.*) END$/.exec(sql)!;
    const body = does!.replace(/^SELECT RAISE\(ABORT, ('[^']+')\);$/, 'RAISE EXCEPTION $1;');
    if (when!.startsWith('AFTER')) return [name!, when!, `${body} RETURN NULL;`];
    return [name!, when!, condition ? `IF ${condition.replaceAll('ifnull(', 'coalesce(')} THEN ${body} END IF; RETURN ${event === 'DELETE' ? 'OLD' : 'NEW'};` : body];
}
