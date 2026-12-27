// The migrator for PostgreSQL (#50): brings a database to the shape of this release, or leaves it exactly as it was, like migrator.ts does with
// a SQLite file; only numbers for new rows may be skipped, as PostgreSQL never takes those back. An empty database gets every migration, one of an earlier release those that it needs. All of them run in one transaction,
// behind the lock of the writer (writer.ts), as PostgreSQL takes changes of tables back too.
//
// Whose database it is comes first, by the ids in SchemaMigrations and the same rules as with SQLite. Then its tables are compared with what
// they should be (shape.ts): before the first migration, after the last, and at a start with nothing to do. Anything that is not right is
// refused with its name, and nothing is repaired: no older release ever wrote here. Before COMMIT no table has fewer rows than before, no link
// points to nothing that did not do so before, and no next Id is one that was given out already.
//
// Before the first change of a database that has data, a copy of it goes as a SQLite file into the folder backups (copy.ts), and it goes away again
// when the migration is taken back. The release before reads it with `database put-back`.
//
// Two of them at the same time: the second one waits for the lock, for up to 30 s, and then finds nothing to do. One that is killed leaves nothing.
// Modes: start, and check, which does all of it and takes it back; others wait for the tables meanwhile.
import { SpaceError, type SpaceProbe } from '../backup.ts';
import { efDate, hasTable, ident, isBusy, run, withImmediate } from '../db.ts';
import type { Migration } from '../migration.ts';
import { MIGRATIONS } from '../migrations.ts';
import { EXIT, type Log } from '../migrator.ts';
import { COPY, placeText, type PostgresPlace } from '../place.ts';
import { RefusedError } from '../rebuild.ts';
import { isDerived } from '../search-names.ts';
import { linksOf } from '../start/tables.ts';
import { Postgres, type PostgresDb } from './client.ts';
import { copyBeforeMigrate, removeCopy } from './copy.ts';
import { isAway, NotKnown } from './errors.ts';
import { compareShapes, expectedShapes, look, readShape, runParts, type Found, type Part } from './shape.ts';

export interface PostgresMigrateOptions {
    readonly mode: 'start' | 'check';
    readonly log: Log;
    /** Tests only: another list. */
    readonly migrations?: readonly Migration[];
    /** How long to wait for a lock of another program; 30 s. */
    readonly timeoutMs?: number;
    /** The data folder for the copy before a change; null: no copy is wanted. Without either such a change is refused (place.ts copyFolder). */
    readonly copyTo?: string | null | undefined;
    readonly statfs?: SpaceProbe;
}

const FOREIGN = 'this database was made by a version before 1.0 or by another program';
/** The oldest version with everything the app uses: that of Debian 12. */
const OLDEST = 15;

/** What a server says about itself and about the account. */
export interface ServerFacts {
    readonly version: number;
    readonly shown: string;
    readonly encoding: string;
    /** The schema new tables go into; null without one. */
    readonly schema: string | null;
    readonly user: string;
    readonly maySchema: boolean;
    readonly mayTable: boolean;
}

/** Why the app cannot work with this server, or null. */
export function unfit({ version, shown, encoding, schema, user, maySchema, mayTable }: ServerFacts): string | null {
    if (version < OLDEST * 10_000) return `this is PostgreSQL ${shown}; version ${OLDEST} or later is needed`;
    if (encoding !== 'UTF8') return `the encoding of the database is ${encoding}; it must be UTF8 (CREATE DATABASE ... ENCODING 'UTF8' TEMPLATE template0)`;
    if (schema === null || !mayTable) return `the account ${user} may not create tables in this database: make it the owner of the database`;
    if (!maySchema) return `the account ${user} may not create a schema in this database, which every start needs to compare the tables: make it the owner of the database`;
    return null;
}

export function factsOf(db: PostgresDb): ServerFacts {
    const row = db.own(`SELECT CAST(current_setting('server_version_num') AS int) AS "version", current_setting('server_version') AS "shown", pg_encoding_to_char(encoding) AS "encoding",
        current_schema()::text AS "schema", current_user::text AS "user", has_database_privilege(oid, 'CREATE') AS "maySchema",
        coalesce(has_schema_privilege(current_schema()::text, 'CREATE'), false) AS "mayTable" FROM pg_database WHERE datname = current_database()`).get()!;
    return { ...(row as unknown as ServerFacts), maySchema: row['maySchema'] === 1, mayTable: row['mayTable'] === 1 };
}

interface Plan {
    readonly done: readonly Migration[];
    readonly pending: readonly Migration[];
    /** Ids a newer release wrote. */
    readonly unknown: readonly string[];
}
/** What is left to do; refused when it is not a database of ours. */
function planOf({ applied, shape }: Found, migrations: readonly Migration[]): Plan {
    const has = new Set(applied), missing = migrations.findIndex(({ id }) => !has.has(id)), ours = missing === -1 ? migrations.length : missing;
    // Without an id there is nothing of anybody; with one of ours missing at the end there is nothing but those before it
    if (applied.length === 0 ? shape.some(({ kind }) => ['table', 'view', 'sequence'].includes(kind)) : missing !== -1 && applied.length > ours) throw new RefusedError(FOREIGN);
    const known = new Set(migrations.map(({ id }) => id));
    return { done: migrations.slice(0, ours), pending: migrations.slice(ours), unknown: applied.filter((id) => !known.has(id)) };
}

interface TableFacts {
    readonly rows: number;
    /** The highest Id, and the last one that was given out; 0 without any. */
    readonly top: number;
    readonly last: number;
}
const text = (value: string): string => `'${value.replaceAll("'", "''")}'`;

/** The rows and Ids of every table but those of the search, which is made from the others. */
function tableFacts(db: PostgresDb, shape: readonly Part[]): Map<string, TableFacts> {
    const counted = new Set(shape.filter(({ kind, name, text }) => kind === 'column' && name.endsWith('.Id') && text.includes('AS IDENTITY')).map(({ table }) => table));
    const each = shape.filter(({ kind, name }) => kind === 'table' && !isDerived(name)).map(({ name }) => `SELECT ${text(name)} AS "Table", count(*) AS "Rows", ${counted.has(name)
        ? `max("Id") AS "Top", (SELECT pg_sequence_last_value(CAST(pg_get_serial_sequence(${text(ident(name))}, 'Id') AS regclass))) AS "Last"` : '0 AS "Top", 0 AS "Last"'} FROM ${ident(name)}`);
    if (each.length === 0) return new Map();
    return new Map(db.own(each.join(' UNION ALL ')).all().map((row) => [String(row['Table']), { rows: Number(row['Rows']), top: Number(row['Top']), last: Number(row['Last']) }]));
}

/** Of a shape, the tables of the expected one with their parts: what somebody else has beside them is neither read nor counted. */
function oursOf(shape: readonly Part[], expected: readonly Part[]): Part[] {
    const ours = new Set(expected.filter(({ kind }) => kind === 'table').map(({ name }) => name));
    return shape.filter(({ kind, name, table }) => ours.has(table ?? (kind === 'table' ? name : '')));
}

/**
 * How many rows name one that is not there, by the column that does; PostgreSQL has no links that would refuse it (start/tables.ts). When the
 * whole table is gone, that is every row that names one, as SQLite counts it too.
 */
function linksToNothing(db: PostgresDb, shape: readonly Part[]): Map<string, number> {
    const columns = new Set(shape.filter(({ kind }) => kind === 'column').map(({ name }) => name));
    const each = linksOf().filter(({ table, column, to }) => columns.has(`${table}.${column}`)).map(({ table, column, to }) =>
        `SELECT ${text(`${table}.${column} -> ${to}`)} AS "Link", count(*) AS "Rows" FROM ${ident(table)} AS c WHERE c.${ident(column)} IS NOT NULL${columns.has(`${to}.Id`)
            ? ` AND NOT EXISTS (SELECT 1 FROM ${ident(to)} AS p WHERE p."Id" = c.${ident(column)})` : ''}`);
    if (each.length === 0) return new Map();
    return new Map(db.own(`SELECT * FROM (${each.join(' UNION ALL ')}) AS q WHERE "Rows" > 0 ORDER BY 1`).all().map((row) => [String(row['Link']), Number(row['Rows'])]));
}

/** What the migrations did to the rows that they should not have done. */
function lostRows(before: ReadonlyMap<string, TableFacts>, after: ReadonlyMap<string, TableFacts>, drops: ReadonlySet<string>): string[] {
    const problems: string[] = [];
    for (const [table, was] of before) {
        const is = after.get(table);
        if (drops.has(table)) continue;
        if (is === undefined) problems.push(`the table ${table} is gone`);
        else {
            if (is.rows < was.rows) problems.push(`${table} has ${is.rows} rows, at least ${was.rows} expected`);
            if (is.last < was.last) problems.push(`the id sequence of ${table} went down`);
        }
    }
    for (const [table, { top, last }] of after) {
        const was = before.get(table);
        // Rows that somebody put in with their own Id before are no fault of the migration
        if (top > last && !(was !== undefined && was.top > was.last)) problems.push(`the next Id of ${table} would be one that is there already`);
    }
    return problems;
}

/** Thrown to take everything back that a check did. */
class TakenBack extends Error {}
/** Another program changed the database since it was looked at. */
class Changed extends Error {}

/** Gives out no number again after a migration that was taken back: setval() counts at once and stays, also after ROLLBACK. */
function numbersBack(db: PostgresDb, before: ReadonlyMap<string, TableFacts>): void {
    for (const [table, { last }] of before) if (last > 0)
        db.own('SELECT setval(CAST(s AS regclass), $2) FROM pg_get_serial_sequence($1, \'Id\') AS s WHERE coalesce(pg_sequence_last_value(CAST(s AS regclass)), 0) < $2').all(ident(table), last);
}

/** The copy before the first change, or null when none is needed or wanted. A check writes none, but says when the change would be refused without its place. */
function copied(db: PostgresDb, done: readonly Migration[], pending: readonly Migration[], shape: readonly Part[], { mode, log, copyTo, statfs }: PostgresMigrateOptions): string | null {
    if (done.length === 0 || copyTo === null) return null;
    if (copyTo === undefined) throw new RefusedError(`ITEMLOGISTICS_DATA does not name the data folder, where the copy goes before the tables are changed; ${COPY}=off does it without one`);
    if (mode === 'check') return null;
    const { file, bytes } = copyBeforeMigrate(db, pending.at(-1)!.id, done, shape, { dataDir: copyTo, ...(statfs && { statfs }) });
    log('info', 'backup', { file, bytes });
    return file;
}

/** Runs the pending migrations behind the lock of the writer; the path of the copy from before them. */
function change(db: PostgresDb, found: Found, { done, pending }: Plan, expected: ReturnType<typeof expectedShapes>, options: PostgresMigrateOptions): string | null {
    const { mode, log } = options;
    let before: ReadonlyMap<string, TableFacts> = new Map(), copy: string | null = null;
    const work = (): void => {
        const now = look(db);
        if (now.applied.join() !== found.applied.join()) throw new Changed();
        const first = compareShapes(now.shape, expected.before);
        if (first.wrong !== null) throw new RefusedError(`the tables are not those that ${done.at(-1)?.id ?? 'an empty database'} left: ${first.wrong}`);
        if (first.beside.length > 0) log('warn', 'extra-objects', { objects: first.beside.join(', '), note: 'kept as they are' });
        // Every part of ours is as expected
        before = tableFacts(db, expected.before);
        const links = linksToNothing(db, expected.before);
        for (const [where, rows] of links) log('warn', 'foreign-key-problem', { where, rows });
        copy = copied(db, done, pending, expected.before, options);

        runParts(db, pending, ({ id }, ms) => log('info', 'migration', { id, ms }));
        for (const { id } of pending) run(db, 'INSERT INTO SchemaMigrations (Id, AppliedAt) VALUES (?, ?)', id, efDate());

        const shape = readShape(db), ours = oursOf(shape, expected.after), problems = lostRows(before, tableFacts(db, ours), new Set(pending.flatMap(({ drops }) => drops ?? [])));
        for (const [where, rows] of linksToNothing(db, ours)) if (rows > (links.get(where) ?? 0)) problems.push(`${rows} row(s) break the link ${where}`);
        const { wrong } = compareShapes(shape, expected.after);
        if (wrong !== null) problems.push(`the result is not the shape of this release: ${wrong}`);
        if (problems.length > 0) throw new RefusedError(problems.join('; '));
        if (mode === 'check') throw new TakenBack();
    };
    try {
        withImmediate(db, work, 0);
        return copy;
    } catch (error) {
        // When nobody knows whether the change was saved, the copy can be the only one from before it
        if (copy !== null && !(error instanceof NotKnown)) removeCopy(copy);
        if (!isAway(error)) numbersBack(db, before);
        throw error;
    }
}

/** One try: the exit code, or null when another program changed the database meanwhile. */
function attempt(server: Postgres, options: PostgresMigrateOptions, first: boolean): number | null {
    const { mode, log, migrations = MIGRATIONS, timeoutMs = 30_000 } = options, head = migrations.at(-1)!.id;
    const db = server.open({ limits: 'command', timeoutMs });
    try {
        const no = first ? unfit(factsOf(db)) : null;
        if (no !== null) throw new RefusedError(no);
        const found = look(db), plan = planOf(found, migrations), { done, pending, unknown } = plan;
        if (first) log('info', 'migrate-start', { db: placeText(server.place), mode, applied: found.applied.join(',') || 'none', pending: pending.map(({ id }) => id).join(',') || 'none' });
        if (unknown.length > 0) {
            log('warn', 'newer', { unknown: unknown.join(','), note: 'made by a newer release: nothing is changed' });
            return EXIT.ready;
        }
        const started = performance.now(), expected = expectedShapes(db, done, pending);
        if (pending.length === 0) {
            const { wrong, beside } = compareShapes(found.shape, expected.after);
            if (wrong !== null) throw new RefusedError(`the tables are not those of this release: ${wrong}`);
            if (beside.length > 0) log('warn', 'extra-objects', { objects: beside.join(', '), note: 'kept as they are' });
            log('info', 'up-to-date', { head, ...(first ? {} : { note: 'another program did it meanwhile' }) });
            return EXIT.ready;
        }
        const from = done.at(-1)?.id ?? 'none';
        let copy: string | null;
        try {
            copy = change(db, found, plan, expected, options);
        } catch (error) {
            if (error instanceof Changed) return null;
            if (!(error instanceof TakenBack)) throw error;
            log('info', 'would-migrate', { from, to: head, pending: pending.map(({ id }) => id).join(',') });
            return EXIT.pending;
        }
        log('info', 'migrated', { from, to: head, ms: Math.round(performance.now() - started), backup: copy ?? 'none' });
        return EXIT.ready;
    } finally {
        db.close();
    }
}

/** The log line of a refusal, with its reason. notKnown: what to do when nobody knows whether the change was saved; note: what became of the data otherwise. */
export function sayRefused(log: Log, place: PostgresPlace, error: unknown, fields: Record<string, string> = {}, notKnown = 'whether the tables were changed is not known: start again',
    note = 'the database was not changed'): void {
    const { message } = error as Error;
    log('error', 'refused', {
        reason: error instanceof RefusedError || error instanceof SpaceError ? message : isBusy(error) ? `another program holds the database: ${message}` : `failed: ${message}`, db: placeText(place), ...fields,
        note: error instanceof NotKnown ? notKnown : note,
    });
}

/** `migrate` on PostgreSQL: the exit code (EXIT of migrator.ts). Every outcome is a log line; a refusal names its reason. */
export function migratePostgres(server: Postgres, options: PostgresMigrateOptions): number {
    try {
        for (let tries = 1; tries <= 3; tries++) {
            const code = attempt(server, options, tries === 1);
            if (code !== null) return code;
        }
        throw new RefusedError('another program changes the tables at the same time: start again');
    } catch (error) {
        sayRefused(options.log, server.place, error);
        return EXIT.refused;
    }
}

/** The same on connections of its own to this place. */
export function migratePlace(place: PostgresPlace, password: string | null, options: PostgresMigrateOptions): number {
    const server = new Postgres(place, password);
    try {
        return migratePostgres(server, options);
    } finally {
        server.close();
    }
}

/** Whether the app can work with this database, tried out and taken back; the exit code. copyTo: as a start would have it. What it is stands in a line of its own at the end. */
export function checkPlace(place: PostgresPlace, password: string | null, log: Log, copyTo: PostgresMigrateOptions['copyTo']): number {
    const server = new Postgres(place, password);
    try {
        const code = migratePostgres(server, { mode: 'check', log, copyTo });
        if (code === EXIT.refused) return code;
        const db = server.open();
        try {
            // The name of the order is in another column since version 17
            const row = db.own(`SELECT current_setting('server_version') AS "version", current_user::text AS "user", coalesce(d->>'datlocale', d->>'daticulocale', d->>'datcollate') AS "order"
                FROM (SELECT to_jsonb(p) AS d FROM pg_database AS p WHERE datname = current_database()) AS q`).get()!;
            log('info', 'database-ready', { db: placeText(place), version: String(row['version']), user: String(row['user']), order: String(row['order']), tables: hasTable(db, 'SchemaMigrations') ? 'those of the app' : 'none yet' });
        } finally {
            db.close();
        }
        return EXIT.ready;
    } catch (error) {
        sayRefused(log, place, error);
        return EXIT.refused;
    } finally {
        server.close();
    }
}
