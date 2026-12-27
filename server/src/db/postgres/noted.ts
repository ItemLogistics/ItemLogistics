// What the audit history (#236) needs of PostgreSQL alone (#50): the rows a write has changed, which SQLite notes by itself (audit/changeset.ts), and
// how much room the history takes. The triggers of start/audit-triggers.ts note each changed row in the table AuditNoted, while a setting that
// ends with the transaction asks them to: a migration, a copy or a clean-up never sets it, and notes nothing. take() reads the rows and empties the
// table, so that it holds nothing after a write, and gives what SQLite gives: several changes of one row as one, the first value and the last,
// nothing for a row that is as it was, and a new key as a deletion and an insertion.
import { AUDIT_SETTING } from '../start/audit-triggers.ts';
import type { PostgresDb } from './client.ts';

/** A value as audit/changeset.ts has it: undefined is not in the change, null is NULL in the database. */
type Value = string | number | null | undefined;
type Values = readonly Value[];
/** A changed row, its values in the order of the columns in the database. */
export type NotedChange =
    | { readonly table: string; readonly op: 'insert'; readonly old: null; readonly new: Values }
    | { readonly table: string; readonly op: 'delete'; readonly old: Values; readonly new: null }
    | { readonly table: string; readonly op: 'update'; readonly old: Values; readonly new: Values };

type Line = Readonly<Record<string, string | number | null>>;

/** A row as the trigger wrote it, its columns in their order. A number beyond 2^53 is a text, so that no digit is lost. */
function lineOf(text: unknown): Line | null {
    if (text === null) return null;
    // Only for the rare text with such a number, as it is slow
    if (!/\d{16}/.test(String(text))) return JSON.parse(String(text)) as Line;
    return JSON.parse(String(text), ((_name: string, value: unknown, { source }: { source?: string }) =>
        (typeof value === 'number' && !Number.isSafeInteger(value) ? source : value)) as (this: unknown, name: string, value: unknown) => unknown) as Line;
}

/** A row before the write and now; null: it was not there. */
interface Noted { readonly before: Line | null; now: Line | null }

function changeOf(table: string, { before, now }: Noted, keys: readonly string[]): NotedChange | null {
    if (before === null) return now === null ? null : { table, op: 'insert', old: null, new: Object.values(now) };
    if (now === null) return { table, op: 'delete', old: Object.values(before), new: null };
    const names = Object.keys(before), changed = new Set(names.filter((name) => before[name] !== now[name]));
    if (changed.size === 0) return null;
    return {
        table, op: 'update', old: names.map((name) => (changed.has(name) || keys.includes(name) ? before[name] : undefined)),
        new: names.map((name) => (changed.has(name) ? now[name] : undefined)),
    };
}

/** The changes of lines in the order they were noted, those of a table together and the tables in the order they were first written to. */
export function joined(lines: readonly { readonly table: string; readonly old: Line | null; readonly new: Line | null }[], keysOf: (table: string) => readonly string[]): NotedChange[] {
    const tables = new Map<string, Map<string, Noted>>();
    for (const { table, old, new: added } of lines) {
        let rows = tables.get(table);
        if (rows === undefined) tables.set(table, rows = new Map());
        const keyOf = (line: Line): string => {
            const key = keysOf(table).map((name) => line[name]);
            // A table of a later release, whose key nobody here knows: each row stands for itself
            return JSON.stringify(key.includes(undefined) ? line : key);
        };
        const note = (key: string, before: Line | null, now: Line | null): void => {
            const known = rows.get(key);
            if (known === undefined) rows.set(key, { before, now });
            else known.now = now;
        };
        const from = old === null ? null : keyOf(old), to = added === null ? null : keyOf(added);
        if (from !== null && from !== to) note(from, old, null);
        if (to !== null) note(to, from === to ? old : null, added);
    }
    return [...tables].flatMap(([table, rows]) => [...rows.values()].map((row) => changeOf(table, row, keysOf(table))).filter((change) => change !== null));
}

/**
 * From now on the changes of this transaction are noted: all of them, or with the module off only what the history needs all the same
 * (start/audit-triggers.ts). The function it gives ends that and gives the changes; keysOf: the columns of the key of a table. When the work
 * in between fails, nothing is left to do, as its ROLLBACK takes the rows and the setting back.
 */
export function noteChanges(db: PostgresDb, on: boolean): (keysOf: (table: string) => readonly string[]) => NotedChange[] {
    const set = (value: string): string => `SELECT set_config('${AUDIT_SETTING}', '${value}', true)`;
    db.own(set(on ? 'on' : 'off')).run();
    return (keysOf) => joined(db.own(`${set('')}; WITH n AS (DELETE FROM "AuditNoted" RETURNING *) SELECT "Table", "Old", "New" FROM n ORDER BY "Id"`).all()
        .map((row) => ({ table: String(row['Table']), old: lineOf(row['Old']), new: lineOf(row['New']) })), keysOf);
}

/** How many bytes the history takes in the database, with its indexes. */
export const historySize = (db: PostgresDb): number =>
    Number(db.own(`SELECT sum(pg_total_relation_size(c)) AS "Bytes" FROM unnest(ARRAY['"AuditEntries"', '"AuditValues"', '"AuditCuts"']::regclass[]) AS c`).get()!['Bytes']);
