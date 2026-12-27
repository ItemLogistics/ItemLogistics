// The shape of a PostgreSQL database (#50): its tables, columns, keys, indexes, triggers, rules, policies and functions, each with a
// text that says what it is, as schema.ts reads it from SQLite. What it should be is not written down anywhere: the statements of the migrations run in a schema of
// their own on the same server, that is read in the same way, and then it is all rolled back. So two versions of PostgreSQL may each
// describe a thing in their own words.
//
// What belongs to an extension is not looked at. Constraints NOT NULL are read with their column, as only version 18 has them as constraints too.
import { randomBytes } from 'node:crypto';
import { all, columnsOf, type Db } from '../db.ts';
import { postgresOf, type Migration } from '../migration.ts';
import type { PostgresDb } from './client.ts';

export type Kind = 'table' | 'column' | 'constraint' | 'index' | 'trigger' | 'rule' | 'policy' | 'function' | 'view' | 'sequence';
export interface Part {
    readonly kind: Kind;
    readonly name: string;
    /** The table it is a part of; null: it stands alone. */
    readonly table: string | null;
    readonly text: string;
}

const NOT_OF_EXTENSION = (catalog: string, oid: string): string =>
    `NOT EXISTS (SELECT 1 FROM pg_depend AS e WHERE e.classid = '${catalog}'::regclass AND e.objid = ${oid} AND e.deptype = 'e')`;

/**
 * Everything in the current schema. "Prefix" is its name as PostgreSQL writes it in front of a table. No migration makes a rule or a policy: they
 * are read as somebody can add one by hand, and a rule can make a write to the history do nothing.
 */
const PARTS = `WITH s AS (SELECT oid, quote_ident(nspname) || '.' AS prefix FROM pg_namespace WHERE nspname = current_schema()),
r AS (SELECT c.oid, c.relname, c.relkind, c.relpersistence, c.relrowsecurity FROM pg_class AS c, s WHERE c.relnamespace = s.oid AND ${NOT_OF_EXTENSION('pg_class', 'c.oid')}),
t AS (SELECT * FROM r WHERE relkind IN ('r', 'p', 'f'))
SELECT 'table' AS "Kind", relname::text AS "Name", NULL AS "Table", '' AS "Prefix", concat_ws(' ', relkind, relpersistence, relrowsecurity, (SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum)
    FROM pg_attribute WHERE attrelid = t.oid AND attnum > 0 AND NOT attisdropped)) AS "Text" FROM t
UNION ALL SELECT 'column', t.relname || '.' || a.attname, t.relname::text, '', concat_ws(' ', format_type(a.atttypid, a.atttypmod), 'COLLATE ' || quote_ident(o.collname),
    CASE WHEN a.attnotnull THEN 'NOT NULL' END, CASE a.attidentity WHEN 'd' THEN 'BY DEFAULT AS IDENTITY' WHEN 'a' THEN 'ALWAYS AS IDENTITY' END,
    CASE WHEN a.attgenerated <> '' THEN 'GENERATED' END, 'DEFAULT ' || pg_get_expr(d.adbin, d.adrelid))
    FROM t JOIN pg_attribute AS a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped LEFT JOIN pg_collation AS o ON o.oid = a.attcollation
    LEFT JOIN pg_attrdef AS d ON d.adrelid = t.oid AND d.adnum = a.attnum
UNION ALL SELECT 'constraint', c.conname::text, t.relname::text, '', pg_get_constraintdef(c.oid) FROM t JOIN pg_constraint AS c ON c.conrelid = t.oid WHERE c.contype IN ('c', 'f', 'p', 'u', 'x')
UNION ALL SELECT 'index', i.relname::text, t.relname::text, s.prefix, concat_ws(' ', pg_get_indexdef(x.indexrelid), CASE WHEN NOT x.indisvalid THEN 'INVALID' END)
    FROM s, t JOIN pg_index AS x ON x.indrelid = t.oid JOIN pg_class AS i ON i.oid = x.indexrelid WHERE NOT EXISTS (SELECT 1 FROM pg_constraint AS c WHERE c.conindid = x.indexrelid AND c.conrelid = t.oid)
UNION ALL SELECT 'trigger', g.tgname::text, t.relname::text, s.prefix, concat_ws(' ', pg_get_triggerdef(g.oid), CASE WHEN g.tgenabled <> 'O' THEN 'switched ' || g.tgenabled::text END)
    FROM s, t JOIN pg_trigger AS g ON g.tgrelid = t.oid WHERE NOT g.tgisinternal
UNION ALL SELECT 'rule', w.rulename::text, t.relname::text, '', concat_ws(' ', pg_get_ruledef(w.oid), w.ev_enabled) FROM t JOIN pg_rewrite AS w ON w.ev_class = t.oid
UNION ALL SELECT 'policy', y.polname::text, t.relname::text, '', concat_ws(' ', y.polcmd, y.polpermissive, pg_get_expr(y.polqual, y.polrelid), pg_get_expr(y.polwithcheck, y.polrelid))
    FROM t JOIN pg_policy AS y ON y.polrelid = t.oid
UNION ALL SELECT 'function', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', NULL, '', concat_ws(' ', p.prokind, l.lanname, format_type(p.prorettype, NULL), p.provolatile,
    CASE WHEN p.prosecdef THEN 'SECURITY DEFINER' END, array_to_string(p.proconfig, ', '), p.prosrc)
    FROM s JOIN pg_proc AS p ON p.pronamespace = s.oid JOIN pg_language AS l ON l.oid = p.prolang WHERE ${NOT_OF_EXTENSION('pg_proc', 'p.oid')}
UNION ALL SELECT CASE relkind WHEN 'S' THEN 'sequence' ELSE 'view' END, relname::text, NULL, '', '' FROM r
    WHERE relkind IN ('v', 'm') OR relkind = 'S' AND NOT EXISTS (SELECT 1 FROM pg_depend AS d WHERE d.classid = 'pg_class'::regclass AND d.objid = r.oid AND d.deptype IN ('a', 'i'))
ORDER BY 1, 3 NULLS FIRST, 2`;

/** Every part of the schema this connection works in. */
export const readShape = (db: PostgresDb): Part[] => db.own(PARTS).all().map((row) => {
    const prefix = String(row['Prefix']), text = String(row['Text']);
    return {
        kind: row['Kind'] as Kind, name: String(row['Name']), table: row['Table'] as string | null,
        // The first of each is the one PostgreSQL wrote; behind it could stand a text that only looks like it
        text: prefix === '' ? text : text.replace(` ON ${prefix}`, ' ON ').replace(` EXECUTE FUNCTION ${prefix}`, ' EXECUTE FUNCTION '),
    };
});

/** Runs the parts of migrations for PostgreSQL, each in one message; said: after each of them. */
export function runParts(db: PostgresDb, migrations: readonly Migration[], said: (migration: Migration, ms: number) => void = () => {}): void {
    for (const migration of migrations) {
        const started = performance.now(), statements = postgresOf(migration);
        if (statements.length > 0) db.own(statements.join(';\n')).run();
        said(migration, Math.round(performance.now() - started));
    }
}

/** The beginning of the name of the schema that is thrown away. */
export const THROWN_AWAY = 'il_shape_';

/**
 * The shape after the migrations a database has had, and the one after those that it still needs. db: a connection in no transaction. Nothing of
 * it is ever saved, also when this program is killed.
 */
export function expectedShapes(db: PostgresDb, done: readonly Migration[], pending: readonly Migration[]): { readonly before: Part[]; readonly after: Part[] } {
    const name = `${THROWN_AWAY}${randomBytes(8).toString('hex')}`;
    db.own(`BEGIN; CREATE SCHEMA ${name}; SET LOCAL search_path TO ${name}`).run();
    try {
        runParts(db, done);
        const before = readShape(db);
        if (pending.length === 0) return { before, after: before };
        runParts(db, pending);
        return { before, after: readShape(db) };
    } finally {
        if (db.isTransaction) db.own('ROLLBACK').run();
    }
}

export interface Difference {
    /** What is wrong with our tables, in words; null: nothing. */
    readonly wrong: string | null;
    /** What stands beside them and is not ours, by name. */
    readonly beside: readonly string[];
}

const key = ({ kind, table, name }: Part): string => JSON.stringify([kind, table, name]);
const NAMED = 10;
const named = (parts: readonly Part[]): string => parts.slice(0, NAMED).map(({ kind, name }) => `${kind} ${name}`).join(', ') + (parts.length > NAMED ? ` and ${parts.length - NAMED} more` : '');

/**
 * What tells a database from the shape it should have. A part that is missing, is another one, or was added to one of our tables is
 * wrong. A table, view, function or sequence of somebody else is only named, as with SQLite.
 */
export function compareShapes(actual: readonly Part[], expected: readonly Part[]): Difference {
    const have = new Map(actual.map((part) => [key(part), part])), want = new Set(expected.map(key));
    const ours = new Set(expected.filter((part) => part.kind === 'table').map((part) => part.name)), gone = new Set([...ours].filter((name) => !have.has(key({ kind: 'table', table: null, name, text: '' }))));
    const missing = expected.filter((part) => !have.has(key(part)) && !(part.table !== null && gone.has(part.table)));
    const extra = actual.filter((part) => !want.has(key(part))), added = extra.filter((part) => part.table !== null && ours.has(part.table));
    // The text of a table has the names of its columns, so one that is missing or added is named only once
    const columns = new Set([...missing, ...added].filter((part) => part.kind === 'column').map((part) => part.table));
    const changed = expected.filter((part) => have.has(key(part)) && have.get(key(part))!.text !== part.text && !(part.kind === 'table' && columns.has(part.name)));
    const said = [['missing', missing], ['changed', changed], ['added', added]] as const;
    return {
        wrong: said.filter(([, parts]) => parts.length > 0).map(([what, parts]) => `${what}: ${named(parts)}`).join('; ') || null,
        beside: extra.filter((part) => part.table === null).map(({ kind, name }) => `${kind} ${name}`),
    };
}

/** The ids of the migrations a database has had; none when it has no table for them. */
const appliedIds = (db: Db): string[] =>
    (columnsOf(db, 'SchemaMigrations').includes('Id') ? all(db, 'SELECT Id FROM SchemaMigrations ORDER BY Id').map((row) => String(row['Id'])) : []);

export interface Found {
    readonly applied: readonly string[];
    readonly shape: readonly Part[];
}
/** The ids and the shape that belong together. The shape can wait for a migration of another program to end, and then is still the one before it. */
export function look(db: PostgresDb): Found {
    for (let applied = appliedIds(db); ;) {
        const shape = readShape(db), after = appliedIds(db);
        if (after.join() === applied.join()) return { applied, shape };
        applied = after;
    }
}
