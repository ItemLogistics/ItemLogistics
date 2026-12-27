// Reads a SQLite file with the data of the app into an empty PostgreSQL database (#50): `database put-back` with a copy that migrate wrote before
// it changed tables (copy.ts), for the release whose tables it has. Everything runs in one transaction, behind the lock of the writer
// and while no server holds the database: the tables of this release, every row, the comparison. So after any error the database is as empty as before.
//
// A copy that comes back is older than what was sent and signed in since. So it ends as a restore does (migrator.ts finishRestore), in the same
// transaction and after the comparison: every account gets a new stamp, every sign-in ends, and open notifications are never sent again.
//
// how 'as-it-is' takes any database file of this release and leaves all of it as it is, for the tests in the browser. The command does not offer
// that: what moves the data of a server is move.ts.
import { forgetRepaired } from '../audit-guard.ts';
import { all, hasTable, withImmediate } from '../db.ts';
import { MIGRATIONS } from '../migrations.ts';
import type { Migration } from '../migration.ts';
import { EXIT, headSchema, type Log } from '../migrator.ts';
import { dropOpen, logDropped } from '../notify-data.ts';
import { placeText, type PostgresPlace } from '../place.ts';
import { RefusedError } from '../rebuild.ts';
import { compareSchema, describe, integrityProblem, readSchema } from '../schema.ts';
import { endSignIns } from '../signin-data.ts';
import { openDb, run, scalar, type Db as SqliteDb } from '../sqlite.ts';
import { Postgres, type PostgresDb } from './client.ts';
import { COPY_ID, fillFrom, tableNames, tablesOf } from './copy.ts';
import { factsOf, sayRefused, unfit } from './migrate.ts';
import { SERVER_LOCK } from './server-lock.ts';
import { compareShapes, expectedShapes, look, readShape, runParts } from './shape.ts';

export interface PutBackOptions {
    /** The absolute path of the file, which is only read. */
    readonly from: string;
    readonly log: Log;
    /** restore: only a copy that migrate wrote, and it ends as a restore; as-it-is: any file of this release, and nothing is ended. */
    readonly how?: 'restore' | 'as-it-is';
    /** Tests only: another list. */
    readonly migrations?: readonly Migration[];
    /** How long to wait for a lock of another program; 30 s. */
    readonly timeoutMs?: number;
}

/** It is one transaction, and a second run would refuse the database that the first one filled. */
const NOT_KNOWN = 'whether the data was saved is not known; it is all there or not at all: `database check` says "those of the app" when it is, and there is nothing left to do, or "none yet": then start again';
const NO_COPY = 'this is not a copy of a PostgreSQL database';

/** Opens the file to read it, all of it in one state. What it is has not been looked at yet. */
function open(from: string, how: PutBackOptions['how']): SqliteDb {
    let file: SqliteDb | undefined;
    try {
        file = openDb(from, { readOnly: true, untrusted: true, timeoutMs: 30_000 });
        run(file, 'BEGIN');
        const id = scalar(file, 'PRAGMA application_id');
        if (how === 'restore' && id !== COPY_ID) throw new RefusedError(NO_COPY);
        return file;
    } catch (error) {
        file?.close();
        if (error instanceof RefusedError) throw error;
        // SQLITE_NOTADB
        throw new RefusedError((error as { errcode?: number }).errcode === 26 ? NO_COPY : `the file cannot be read: ${(error as Error).message}`);
    }
}

/** What to do with a file of a newer release, and with one of an older one. */
const OTHER_RELEASE = {
    newer: 'put it back with that release',
    older: 'put it back with the release that made these tables, or bring the file up to date first (migrate --db <file>)',
};
/** Refuses a file that is damaged or has not exactly the tables of this release; what somebody has beside them is named and left out. */
export function fits(file: SqliteDb, migrations: readonly Migration[], log: Log, { newer: withNewer, older } = OTHER_RELEASE): void {
    const head = migrations.at(-1)!.id, known = migrations.map(({ id }) => id);
    const applied = hasTable(file, 'SchemaMigrations') ? all(file, 'SELECT Id FROM SchemaMigrations ORDER BY Id').map((row) => String(row['Id'])) : [];
    if (applied.join() !== known.join()) {
        const newer = applied.filter((id) => !known.includes(id));
        throw new RefusedError(applied.length === 0 ? 'the file has no tables of the app'
            : newer.length > 0 ? `the file was made by a newer release (it has ${newer.join(', ')}): ${withNewer}`
            : `the file has the tables of ${applied.at(-1)}, and this release those of ${head}: ${older}`);
    }
    const damaged = integrityProblem(file);
    if (damaged !== null) throw new RefusedError(`the file is damaged: ${damaged}`);
    const { differs, extra } = compareSchema(readSchema(file), headSchema(migrations));
    if (differs.length > 0) throw new RefusedError(`the tables of the file are not those of this release: ${describe(differs)}`);
    if (extra.length > 0) log('warn', 'extra-objects', { objects: describe(extra), note: 'left out' });
}

/** Refuses while a server holds the database; else none can until the transaction ends. Outside of one it only looks. session: until the end of the connection. */
export function noServer(db: PostgresDb, session = false): void {
    if (db.own(`SELECT pg_try_advisory_${session ? '' : 'xact_'}lock(${SERVER_LOCK}) AS "Free"`).get()!['Free'] !== 1)
        throw new RefusedError('a server is using this database: stop it first (sudo systemctl stop itemlogistics)');
}
export function isEmpty(db: PostgresDb): void {
    const there = look(db).shape.filter(({ kind }) => ['table', 'view', 'sequence'].includes(kind)), names = there.slice(0, 5).map(({ kind, name }) => `${kind} ${name}`);
    if (there.length > 0) throw new RefusedError(`the database is not empty (${names.join(', ')}${there.length > 5 ? ` and ${there.length - 5} more` : ''}): nothing is ever overwritten, make a new one`);
}

/** The exit code: EXIT.ready or EXIT.refused. Every outcome is a log line; a refusal names its reason. */
export function putBack(server: Postgres, { from, log, how = 'restore', migrations = MIGRATIONS, timeoutMs = 30_000 }: PutBackOptions): number {
    let file: SqliteDb | undefined, db: PostgresDb | undefined;
    try {
        const started = performance.now(), source = file = open(from, how);
        fits(source, migrations, log);
        const target = db = server.open({ limits: 'command', timeoutMs }), no = unfit(factsOf(target));
        if (no !== null) throw new RefusedError(no);
        noServer(target);
        isEmpty(target);
        const expected = expectedShapes(target, migrations, []).after;
        const { counts, ended } = withImmediate(target, () => {
            // Once more, as both can have changed since
            noServer(target);
            isEmpty(target);
            runParts(target, migrations);
            const counts = fillFrom(target, source, tablesOf(source, tableNames(migrations)));
            const { wrong } = compareShapes(readShape(target), expected);
            if (wrong !== null) throw new Error(`the tables are not those of this release: ${wrong}`);
            if (how === 'as-it-is') return { counts, ended: null };
            forgetRepaired(target);
            return { counts, ended: { signins: endSignIns(target), dropped: dropOpen(target, 'restore') } };
        }, 0);
        log('info', 'put-back', { from, db: placeText(server.place), rows: [...counts.values()].reduce((sum, n) => sum + n, 0),
            tables: [...counts].filter(([, n]) => n > 0).map(([name, n]) => `${name} ${n}`).join(', '), ms: Math.round(performance.now() - started) });
        if (ended !== null) {
            log('info', 'signins-ended', ended.signins);
            logDropped(log, ended.dropped);
        }
        return EXIT.ready;
    } catch (error) {
        sayRefused(log, server.place, error, { from }, NOT_KNOWN);
        return EXIT.refused;
    } finally {
        try { file?.close(); } finally { db?.close(); }
    }
}

/** The same on connections of its own to this place. */
export function putBackAt(place: PostgresPlace, password: string | null, options: PutBackOptions): number {
    const server = new Postgres(place, password);
    try {
        return putBack(server, options);
    } finally {
        server.close();
    }
}
