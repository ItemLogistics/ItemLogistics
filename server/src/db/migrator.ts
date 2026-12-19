// The migrator: brings a database file to the shape of this release, or leaves it exactly as it was.
//
// SchemaMigrations(Id, AppliedAt) lists the migrations a database has had. All pending ones run in one BEGIN IMMEDIATE
// transaction with foreign keys off, and before COMMIT the result is checked: PRAGMA integrity_check, no foreign key
// violation that was not there before, every row count as before plus the changes the migrations declared, no id
// sequence lower than before, and sqlite_master equal to the head schema (the result of all migrations on an empty
// database; schema/sqlite/current.sql is the same text). Anything else is a ROLLBACK, a "refused" line and exit 1.
// With nothing pending, a shape that differs from the head (the previous release adds InventoryItems.MetadataSource
// again) is repaired the same way, also after pending migrations; the sign-ins kept in the database then lose their live
// rows (signin-data.ts) and the open notifications are dropped (notify-data.ts). Before a change at start, a checked
// copy goes to <data>/backups (backup.ts); a run that is refused removes its copy again, as the file is as it was.
// PRAGMA integrity_check runs before a change, not at a start with nothing to do (it reads the whole file).
//
// Modes: start (the app's start), restore (an uploaded backup, before it replaces the data: no backup copy, always the
// integrity check, refuses a database of a newer release and views or triggers this app never makes; at the end every
// account gets a new stamp and every sign-in in the copy ends, signin-data.ts, and its open notifications are dropped,
// notify-data.ts) and check (the whole migration on an in-memory copy; the file is not touched; names damage it finds
// without refusing). At a start with the database ready (not one of a newer release), the sign-ins the updater carried
// over a data rollback are put in (sessions-carry-file.ts), only the ended ones when this start found that an older
// release had run on the database; restore and check never touch that file.
import { lstatSync, rmSync, statSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { backupBeforeMigrate, checkSpace, databaseBytes, SpaceError, type SpaceProbe } from './backup.ts';
import { MIGRATIONS } from './migrations/index.ts';
import { MAY_DROP, ORPHANS_TO_NULL } from './migrations/m0002-normalize.ts';
import type { Migration, MigrationContext, RowChanges } from './migrations/types.ts';
import { dropOpen, logDropped, type Dropped } from './notify-data.ts';
import { converge, RefusedError } from './rebuild.ts';
import { applyCarry } from './sessions-carry-file.ts';
import { clearLiveSessions, endSignIns, olderReleaseRan } from './signin-data.ts';
import {
    compareSchema, describe, foreignKeyViolations, integrityProblem, readSchema, rowCounts, sequences, type SchemaObject,
} from './schema.ts';
import { all, efDate, openDb, run, scalar, withImmediate, type Db } from './sqlite.ts';

export type Mode = 'start' | 'restore' | 'check';
export type Log = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, string | number>) => void;

export interface MigrateOptions {
    readonly mode: Mode;
    readonly log: Log;
    /** Tests only: another list, e.g. with a migration that fails half way. */
    readonly migrations?: readonly Migration[];
    readonly uid?: number;
    readonly statfs?: SpaceProbe;
    readonly keepBackups?: number;
    /** How long to wait for the write lock of another program; 30 s, as the .NET app waits. */
    readonly timeoutMs?: number;
}

/** Exit codes of `server.mjs migrate`. */
export const EXIT = { ready: 0, refused: 1, usage: 2, pending: 3 } as const;

export class UsageError extends Error {}

const BOOKKEEPING = `CREATE TABLE "SchemaMigrations" (
    "Id" TEXT NOT NULL CONSTRAINT "PK_SchemaMigrations" PRIMARY KEY,
    "AppliedAt" TEXT NOT NULL
)`;

const quiet: MigrationContext = { note: () => {} };
const heads = new WeakMap<readonly Migration[], SchemaObject[]>();

/** The shape after every migration, from an empty in-memory database. */
export function headSchema(migrations: readonly Migration[] = MIGRATIONS): SchemaObject[] {
    let head = heads.get(migrations);
    if (!head) {
        const db = openDb(':memory:');
        try {
            for (const migration of migrations) migration.run(db, quiet);
            db.prepare(BOOKKEEPING).run();
            head = readSchema(db);
            heads.set(migrations, head);
        } finally {
            db.close();
        }
    }
    return head;
}

interface Plan {
    readonly applied: string[];
    /** Rows a newer release wrote. */
    readonly unknown: string[];
    readonly pending: Migration[];
    readonly differs: SchemaObject[];
    readonly extra: SchemaObject[];
}

function plan(db: Db, migrations: readonly Migration[], head: readonly SchemaObject[]): Plan {
    const kept = scalar(db, "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'SchemaMigrations'") === 1;
    const applied = kept ? all(db, 'SELECT Id FROM SchemaMigrations ORDER BY Id').map((r) => String(r.Id)) : [];
    const known = new Set(migrations.map((m) => m.id));
    const { differs, extra } = compareSchema(readSchema(db), head);
    return {
        applied, unknown: applied.filter((id) => !known.has(id)), pending: migrations.filter((m) => !applied.includes(m.id)),
        differs, extra,
    };
}

const hasWork = (p: Plan): boolean => p.unknown.length === 0 && (p.pending.length > 0 || p.differs.length > 0);

interface Changed {
    /** The objects it repaired, empty when the migrations alone gave the head. */
    readonly repaired: SchemaObject[];
    /** The notifications dropped because an older release ran (logged once committed), or null. */
    readonly dropped: Dropped | null;
}

/** Runs the pending migrations, repairs what still differs from the head, and checks the result; inside BEGIN IMMEDIATE. */
function change(db: Db, p: Plan, head: readonly SchemaObject[], log: Log): Changed {
    const context: MigrationContext = { note: (event, fields) => log('info', event, fields) };
    const fkBefore = foreignKeyViolations(db);
    for (const [where, rows] of fkBefore) log('warn', 'foreign-key-problem', { where, rows });
    const countsBefore = rowCounts(db);
    const sequenceBefore = sequences(db);
    const declared: RowChanges = new Map();
    const add = (changes: RowChanges): void => {
        for (const [table, rows] of changes) declared.set(table, (declared.get(table) ?? 0) + rows);
    };
    let dropped: Dropped | null = null;
    if (olderReleaseRan(db)) {
        add(clearLiveSessions(db, context.note));
        dropped = dropOpen(db, 'older-release');
        if (dropped) add(dropped.rows);
    }
    if (p.pending.length > 0) {
        for (const migration of p.pending) {
            const started = performance.now();
            add(migration.run(db, context));
            log('info', 'migration', { id: migration.id, ms: Math.round(performance.now() - started) });
        }
        if (!countsBefore.has('SchemaMigrations')) db.prepare(BOOKKEEPING).run();
        for (const migration of p.pending) run(db, 'INSERT INTO SchemaMigrations (Id, AppliedAt) VALUES (?, ?)', migration.id, efDate());
        add(new Map([['SchemaMigrations', p.pending.length]]));
    }
    // What an older release changed (a migration changes only its own tables)
    const drift = compareSchema(readSchema(db), head).differs;
    if (drift.length) {
        const tables = head.filter((o) => o.type === 'table');
        const indexes = head.filter((o) => o.type === 'index');
        converge(db, { tables, indexes }, { mayDrop: MAY_DROP, orphansToNull: ORPHANS_TO_NULL, note: context.note });
    }

    const problems: string[] = [];
    const integrity = integrityProblem(db);
    if (integrity) problems.push(`integrity_check: ${integrity}`);
    for (const [where, rows] of foreignKeyViolations(db)) {
        if (rows > (fkBefore.get(where) ?? 0)) problems.push(`${rows} row(s) break the foreign key ${where}`);
    }
    const counts = rowCounts(db);
    for (const table of new Set([...countsBefore.keys(), ...counts.keys()])) {
        const expected = (countsBefore.get(table) ?? 0) + (declared.get(table) ?? 0);
        if (!counts.has(table)) problems.push(`the table ${table} is gone`);
        else if (counts.get(table) !== expected) problems.push(`${table} has ${counts.get(table)} rows, ${expected} expected`);
    }
    const sequenceAfter = sequences(db);
    for (const [table, seq] of sequenceBefore) {
        if (counts.has(table) && (sequenceAfter.get(table) ?? -1n) < seq) problems.push(`the id sequence of ${table} went down`);
    }
    const after = compareSchema(readSchema(db), head);
    if (after.differs.length) problems.push(`the result is not the shape of this release: ${describe(after.differs)}`);
    const extraBefore = new Set(p.extra.map((o) => `${o.type} ${o.name}`));
    const added = after.extra.filter((o) => !extraBefore.has(`${o.type} ${o.name}`));
    if (added.length) problems.push(`the result has objects this release does not make: ${describe(added)}`);
    if (problems.length) throw new RefusedError(problems.join('; '));
    return { repaired: drift, dropped };
}

/** Switches to WAL. A failure (another program reads the file just then) is a warning: the data is ready either way. */
function useWal(db: Db, log: Log): string {
    let mode: string;
    try {
        mode = String(scalar(db, 'PRAGMA journal_mode = WAL'));
    } catch (error) {
        mode = `unchanged (${(error as Error).message})`;
    }
    if (mode !== 'wal') log('warn', 'wal', { mode, note: 'not in WAL mode, so readers and writers wait for each other' });
    return mode;
}

/** The integrity check's finding as a reason that says what to do, or null. */
function damage(db: Db): string | null {
    const problem = integrityProblem(db);
    return problem && `the database is damaged: integrity_check says ${problem}. An index problem is repaired with `
        + 'sqlite3 <file> "REINDEX" while the app is stopped; otherwise restore a backup';
}

interface State {
    backup: string | null;
    committed: boolean;
    /** The database was made by a newer release: nothing is changed. */
    newer: boolean;
    /** An older release had run on the database when this run began: its live sign-ins are deleted (signin-data.ts). */
    olderReleaseRan: boolean;
}

/** Removes the backup this run made: the file is as it was (refused), or another program changed it meanwhile. */
function dropBackup(state: State): void {
    if (state.backup) rmSync(state.backup, { force: true });
    state.backup = null;
}

/** The migration on an open database: the file itself, or its in-memory copy for --check. */
function migrateOpen(db: Db, file: string, options: MigrateOptions, state: State): number {
    const { mode, log } = options;
    const migrations = options.migrations ?? MIGRATIONS;
    const head = headSchema(migrations);
    const headId = migrations.at(-1)!.id;
    // An upload is checked before anything is read from it
    const uploadDamage = mode === 'restore' ? damage(db) : null;
    if (uploadDamage) throw new RefusedError(uploadDamage);
    let p = plan(db, migrations, head);
    state.olderReleaseRan = olderReleaseRan(db);
    log('info', 'migrate-start', {
        db: file, mode, applied: p.applied.join(',') || 'none', pending: p.pending.map((m) => m.id).join(',') || 'none',
    });
    if (p.unknown.length) {
        if (mode === 'restore') {
            throw new RefusedError(`the backup comes from a newer release (it has ${p.unknown.join(', ')}): restore it with that release`);
        }
        log('warn', 'newer', { unknown: p.unknown.join(','), note: 'made by a newer release: nothing is changed' });
        state.newer = true;
        if (mode === 'start') useWal(db, log);
        return EXIT.ready;
    }
    // A view or trigger runs code on reads and writes; an own table or index is only data
    const strange = p.extra.filter((o) => o.type === 'view' || o.type === 'trigger');
    if (mode === 'restore' && strange.length) {
        throw new RefusedError(`the backup has objects this app never makes: ${describe(strange)}`);
    }
    if (p.extra.length) log('warn', 'extra-objects', { objects: describe(p.extra), note: 'kept as they are' });
    if (!hasWork(p)) {
        const found = mode === 'check' ? damage(db) : null;
        if (found) log('warn', 'damaged', { reason: found });
        const journal = mode === 'check' ? 'unchanged' : useWal(db, log);
        log('info', 'up-to-date', { head: headId, journal });
        return EXIT.ready;
    }
    const damaged = mode === 'restore' ? null : damage(db);
    if (damaged) throw new RefusedError(damaged);
    if (mode !== 'check') checkSpace(dirname(file), databaseBytes(file), options.statfs);
    const bytes = mode === 'start' ? databaseBytes(file) : 0;
    for (let attempt = 1; ; attempt++) {
        const version = scalar(db, 'PRAGMA data_version');
        if (bytes > 0) {
            state.backup = backupBeforeMigrate(db, file, headId, new Date(), options.keepBackups ?? 3);
            log('info', 'backup', { file: state.backup, bytes: statSync(state.backup).size });
        }
        run(db, 'BEGIN IMMEDIATE');
        try {
            // Planned again under the write lock: another program may have written since the backup.
            if (scalar(db, 'PRAGMA data_version') !== version && attempt < 3) {
                run(db, 'ROLLBACK');
                dropBackup(state);
                continue;
            }
            p = plan(db, migrations, head);
            if (!hasWork(p)) {
                run(db, 'ROLLBACK');
                dropBackup(state);
                log('info', 'up-to-date', { head: headId, note: 'another program did it meanwhile' });
                return EXIT.ready;
            }
            const started = performance.now();
            const { repaired, dropped } = change(db, p, head, log);
            const from = p.applied.at(-1) ?? 'none';
            if (mode === 'check') {
                run(db, 'ROLLBACK');
                log('info', 'would-migrate', { from, to: headId, pending: p.pending.map((m) => m.id).join(',') || 'repair' });
                return EXIT.pending;
            }
            run(db, 'COMMIT');
            state.committed = true;
            logDropped(log, dropped);
            if (repaired.length) log('warn', 'drift-repaired', { objects: describe(repaired) });
            const journal = useWal(db, log);
            log('info', 'migrated', { from, to: headId, ms: Math.round(performance.now() - started), journal, backup: state.backup ?? 'none' });
            return EXIT.ready;
        } catch (error) {
            if (db.isTransaction) run(db, 'ROLLBACK');
            throw error;
        }
    }
}

/** Checks the file and its folder; throws UsageError for a call that cannot be right. */
function checkPath(file: string, uid: number, log: Log): boolean {
    if (!isAbsolute(file)) throw new UsageError(`--db ${JSON.stringify(file)} is not an absolute path`);
    const folder = dirname(file);
    let folderStat;
    try {
        folderStat = statSync(folder);
    } catch {
        throw new UsageError(`the folder ${folder} does not exist`);
    }
    if (!folderStat.isDirectory()) throw new UsageError(`${folder} is not a folder`);
    // Root would leave root-owned -wal and -shm files that the service user cannot open.
    if (uid === 0 && folderStat.uid !== 0) {
        throw new UsageError(`runs as the user that owns ${folder} (runuser -u <service user> -- ...), never as root`);
    }
    let exists = true;
    try {
        if (lstatSync(file).isSymbolicLink()) log('warn', 'linked', { db: file, note: 'the database file is a link' });
        if (!statSync(file).isFile()) throw new UsageError(`${file} is not a regular file`);
    } catch (error) {
        if (error instanceof UsageError) throw error;
        exists = false;
    }
    return exists;
}

/** An in-memory copy of the file (or an empty database), for --check. */
function memoryCopy(file: string, exists: boolean): Db {
    const copy = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false, allowExtension: false });
    if (!exists) return copy;
    const source = openDb(file, { readOnly: true, timeoutMs: 30_000 });
    let image: Uint8Array;
    try {
        image = source.serialize();
    } finally {
        source.close();
    }
    // Bytes 18 and 19 say "WAL" in a WAL database, which an in-memory database cannot open: say "rollback journal".
    if (image.length >= 100) image[18] = image[19] = 1;
    copy.deserialize(image);
    return copy;
}

/**
 * The end of a restore: every sign-in of the copy ends and its open notifications are dropped, in one transaction, so
 * neither happens without the other; the log lines once it committed.
 */
export function finishRestore(db: Db, log: Log): void {
    const done = withImmediate(db, () => ({ signins: endSignIns(db), dropped: dropOpen(db, 'restore') }));
    log('info', 'signins-ended', done.signins);
    logDropped(log, done.dropped);
}

/** `migrate`: the exit code (EXIT). Every outcome is a log line; a refusal names its reason. */
export function migrate(file: string, options: MigrateOptions): number {
    const { log } = options;
    let exists: boolean;
    try {
        exists = checkPath(file, options.uid ?? process.getuid?.() ?? -1, log);
    } catch (error) {
        if (!(error instanceof UsageError)) throw error;
        log('error', 'usage', { reason: error.message });
        return EXIT.usage;
    }
    const state: State = { backup: null, committed: false, newer: false, olderReleaseRan: false };
    let db: Db | undefined;
    try {
        db = options.mode === 'check'
            ? memoryCopy(file, exists)
            : openDb(file, { timeoutMs: options.timeoutMs ?? 30_000, untrusted: options.mode === 'restore' });
        const code = migrateOpen(db, file, options, state);
        if (code === EXIT.ready && options.mode === 'restore') {
            finishRestore(db, log);
        }
        if (code === EXIT.ready && options.mode === 'start' && !state.newer) {
            applyCarry(db, dirname(file), log, { olderReleaseRan: state.olderReleaseRan });
        }
        return code;
    } catch (error) {
        const message = (error as Error).message;
        const known = error instanceof RefusedError || error instanceof SpaceError;
        const full = !known && /disk is full|ENOSPC/i.test(message);
        const reason = known ? message : full ? `the disk got full during the migration (${message}): free some space and start again`
            : `failed: ${message}`;
        if (!state.committed) dropBackup(state);
        const note = state.committed ? 'the migration was committed before this error' : 'the database was not changed';
        log('error', 'refused', { reason, db: file, note });
        return EXIT.refused;
    } finally {
        db?.close();
        // A file this run created and left empty is removed again
        if (!exists && options.mode !== 'check' && databaseBytes(file) === 0) rmSync(file, { force: true });
    }
}
