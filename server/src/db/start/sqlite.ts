// The start schema (tables.ts) as SQLite text. SQLite keeps each CREATE as it is written, and the migrator compares these texts, so a
// changed letter here is another shape. A table begins with `CREATE TABLE "Name" (`, which rebuild.ts needs.
import { AUDIT_SQLITE } from './audit-triggers.ts';
import { SEARCH_INDEXES, SEARCH_SQLITE } from './search.ts';
import { INDEXES, quoted, START_ROWS, TABLES, type Column, type Index, type Kind, type StartText, type Table } from './tables.ts';

const TYPES: Readonly<Record<Kind, string>> = { int: 'INTEGER', ms: 'INTEGER', flag: 'INTEGER', text: 'TEXT' };

function column({ name, kind, empty, initial, key }: Column): string {
    const rest = key ? ` PRIMARY KEY${key === 'counted' ? ' AUTOINCREMENT' : ''}` : initial === undefined ? '' : ` DEFAULT ${initial}`;
    return `${quoted(name)} ${TYPES[kind]} ${empty ? '' : 'NOT '}NULL${rest}`;
}

const link = ({ name, to, onDelete }: Column): string =>
    `FOREIGN KEY (${quoted(name)}) REFERENCES ${quoted(to!)} ("Id")${onDelete ? ` ON DELETE ${onDelete.toUpperCase()}` : ''}`;

export function sqliteTable({ name, columns, key }: Table): string {
    const lines = [...columns.map(column), ...(key ? [`PRIMARY KEY (${key.map(quoted).join(', ')})`] : []), ...columns.filter((c) => c.to).map(link)];
    return `CREATE TABLE ${quoted(name)} (\n    ${lines.join(',\n    ')}\n)`;
}

export const sqliteIndex = ({ name, table, columns, unique, anyCase, where }: Index): string =>
    `CREATE ${unique ? 'UNIQUE ' : ''}INDEX ${quoted(name)} ON ${quoted(table)} (${columns.map((c) => quoted(c) + (anyCase ? ' COLLATE NOCASE' : '')).join(', ')})${where ? ` WHERE ${where}` : ''}`;

export const SQLITE_START: StartText = {
    tables: [...TABLES.map(sqliteTable), ...Object.values(SEARCH_INDEXES)],
    indexes: INDEXES.map(sqliteIndex),
    triggers: [...AUDIT_SQLITE, ...SEARCH_SQLITE],
    rows: START_ROWS,
};
