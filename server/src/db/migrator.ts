// The migrator: brings a database file to the shape of this release, or leaves it exactly as it was.
//
// SchemaMigrations(Id, AppliedAt) lists the migrations a database has had. All pending ones run in one BEGIN IMMEDIATE
// transaction with foreign keys off, and before COMMIT the result is checked: PRAGMA integrity_check, no foreign key
// violation that was not there before, every row count as before plus the changes the migrations declared, no id
// sequence lower than before, and sqlite_master equal to the head schema (the result of all migrations on an empty
// database; schema/sqlite/current.sql is the same text). Anything else is a ROLLBACK, a "refused" line and exit 1.
// With nothing pending, an index or a trigger that is missing or differs from the head is made again the same way, and a
// table with the same columns but another text is rebuilt (rebuild.ts); a table or a column that is missing or too many is
// refused. Before a change at start, a checked copy goes to <data>/backups (backup.ts); a run that is refused removes its
// copy again, as the file is as it was.
// PRAGMA integrity_check runs before a change, not at a start with nothing to do (it reads the whole file).
//
// Whose database it is comes first, in every mode, before anything is written: an empty file gets every migration; one with
// this release's ids but for some at the end gets those; one with all of them and more is of a newer release: a start leaves
// it as it is, a restore refuses it. Anything else was made by a version before 1.0 or by another program and is refused:
// tables without SchemaMigrations, an unknown id while one of ours is missing, a gap in ours.
//
// A migration may drop tables (its `drops`): the check accepts them gone when their rows are declared. One with `wipe` has
// the file rebuilt after COMMIT (wipe.ts), so the content it freed leaves the disk; `--wipe` does that once more for
// a database that is up to date, and exits 4 when the rebuild was skipped (always on one of a newer release).
// `--for-restore` rebuilds every copy at its end, also one that was up to date: the restore copies its pages, free ones
// too, into the data in use. A copy that cannot be rebuilt is refused (exit 1; the file may have been brought up to date
// and its sign-ins ended, but it is not rebuilt), and a run again once there is room rebuilds it.
//
// Modes: start (the app's start), restore (an uploaded backup, before it replaces the data: no backup copy, always the
// integrity check, refuses a file that is no backup (upload-check.ts), one of a newer release and views or triggers this
// app never makes, its own ones with another text too; at the end every account gets a new stamp and every sign-in in the
// copy ends, signin-data.ts, its open notifications are dropped, notify-data.ts, the copy is rebuilt, wipe.ts, and the
// line "restore-ready" says it is done)
// and check (the whole migration on an in-memory copy; the file is not touched; names damage it finds without refusing).
// At a start with the database ready (not one of a newer release), the sign-ins the updater carried over a data rollback
// are put in (sessions-carry-file.ts); restore and check never touch that file.
import { lstatSync, rmSync, statSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { backupBeforeMigrate, checkSpace, databaseBytes, isFull, SpaceError, type SpaceProbe } from './backup.ts';
import { forgetRepaired, noteRepaired } from './audit-guard.ts';
import { runSqlite, type Migration, type MigrationContext, type RowChanges } from './migration.ts';
import { MIGRATIONS } from './migrations.ts';
import { forgetMoves } from './moved.ts';
import { dropOpen, logDropped } from './notify-data.ts';
import { converge, RefusedError } from './rebuild.ts';
import { applyCarry } from './sessions-carry-file.ts';
import { endSignIns } from './signin-data.ts';
import {
    columnsOf, compareSchema, describe, foreignKeyViolations, integrityProblem, readSchema, rowCounts, sequences, type SchemaObject,
} from './schema.ts';
import { all, efDate, openDb, run, scalar, withImmediate, type Db } from './sqlite.ts';
import { dropSearchOfUpload, resetSearch } from './search-index.ts';
import { isOfSearch } from './search-names.ts';
import { idsTooHigh, notABackup, strangeCode } from './upload-check.ts';
import { owedWipe, wipe } from './wipe.ts';

export type Mode = 'start' | 'restore' | 'check';
export type Log = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, string | number | boolean>) => void;

export interface MigrateOptions {
    readonly mode: Mode;
    readonly log: Log;
    /** Tests only: another list, e.g. with a migration that fails half way. */
    readonly migrations?: readonly Migration[];
    readonly uid?: number;
    readonly statfs?: SpaceProbe;
    readonly keepBackups?: number;
    /** How long to wait for the write lock of another program; 30 s. */
    readonly timeoutMs?: number;
    /** `migrate --wipe`: rebuild the file at the end of a start also when no migration asks for it (wipe.ts). */
    readonly wipe?: boolean;
}

/** Exit codes of `server.mjs migrate`. */
export const EXIT = { ready: 0, refused: 1, usage: 2, pending: 3, wipeSkipped: 4 } as const;

export class UsageError extends Error {}

const quiet: MigrationContext = { note: () => {} };
const heads = new WeakMap<readonly Migration[], SchemaObject[]>();

/** The shape after every migration, from an empty in-memory database. */
export function headSchema(migrations: readonly Migration[] = MIGRATIONS): SchemaObject[] {
    let head = heads.get(migrations);
    if (!head) {
        const db = openDb(':memory:');
        try {
            for (const migration of migrations) runSqlite(migration, db, quiet);
            head = readSchema(db);
            heads.set(migrations, head);
        } finally {
            db.close();
        }
    }
    return head;
}

const FOREIGN = 'this database was made by a version before 1.0 or by another program';

/** The ids in the file, or the reason why this release leaves it alone; read only. */
function appliedIds(db: Db, migrations: readonly Migration[]): string[] {
    const table = scalar(db, "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'SchemaMigrations'") === 1;
    const applied = table && columnsOf(db, 'SchemaMigrations').includes('Id') ? all(db, 'SELECT Id FROM SchemaMigrations ORDER BY Id').map((r) => String(r.Id)) : [];
    if (applied.length === 0) {
        if (scalar(db, "SELECT count(*) FROM sqlite_master WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\'") !== 0) throw new RefusedError(FOREIGN);
        return applied;
    }
    const has = new Set(applied);
    const missing = migrations.findIndex((m) => !has.has(m.id));
    // Ours that it has, without a gap from the first on; with one missing at the end it has nothing else
    const ours = missing === -1 ? migrations.length : missing;
    if (missing !== -1 && applied.length > ours) throw new RefusedError(FOREIGN);
    return applied;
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
    const applied = appliedIds(db, migrations);
    const known = new Set(migrations.map((m) => m.id));
    return {
        applied, unknown: applied.filter((id) => !known.has(id)), pending: migrations.filter((m) => !applied.includes(m.id)),
        ...compareSchema(readSchema(db), head),
    };
}

const hasWork = (p: Plan): boolean => p.unknown.length === 0 && (p.pending.length > 0 || p.differs.length > 0);

/** Runs the pending migrations, repairs what still differs from the head, and checks the result; inside BEGIN IMMEDIATE. What it repaired. */
function change(db: Db, p: Plan, head: readonly SchemaObject[], log: Log): SchemaObject[] {
    const context: MigrationContext = { note: (event, fields) => log('info', event, fields) };
    const fkBefore = foreignKeyViolations(db);
    for (const [where, rows] of fkBefore) log('warn', 'foreign-key-problem', { where, rows });
    const countsBefore = rowCounts(db);
    const sequenceBefore = sequences(db);
    const declared: RowChanges = new Map();
    const add = (changes: RowChanges): void => {
        for (const [table, rows] of changes) declared.set(table, (declared.get(table) ?? 0) + rows);
    };
    // The tables the pending migrations drop: gone on purpose
    const accepted = new Set(p.pending.flatMap((m) => m.drops ?? []));
    if (p.pending.length > 0) {
        for (const migration of p.pending) {
            const started = performance.now();
            add(runSqlite(migration, db, context));
            log('info', 'migration', { id: migration.id, ms: Math.round(performance.now() - started) });
        }
        for (const migration of p.pending) run(db, 'INSERT INTO SchemaMigrations (Id, AppliedAt) VALUES (?, ?)', migration.id, efDate());
        add(new Map([['SchemaMigrations', p.pending.length]]));
    }
    // What somebody else changed (a migration changes only its own tables)
    const drift = compareSchema(readSchema(db), head).differs;
    if (drift.length) {
        const tables = head.filter((o) => o.type === 'table');
        const indexes = head.filter((o) => o.type === 'index');
        const triggers = head.filter((o) => o.type === 'trigger');
        converge(db, { tables, indexes, triggers }, { note: context.note });
        // While one of its triggers was missing, a change could pass by the search
        if (drift.some(isOfSearch)) resetSearch(db);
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
        if (!counts.has(table)) {
            // A declared drop counts its rows as declared removals, so the table had as many as were declared
            if (!accepted.has(table)) problems.push(`the table ${table} is gone`);
            else if (expected !== 0) {
                problems.push(`the table ${table} went with ${countsBefore.get(table) ?? 0} rows, ${-(declared.get(table) ?? 0)} declared`);
            }
        }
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
    if (problems.length) throw isFull(integrity ?? '') ? new Error(integrity!) : new RefusedError(problems.join('; '));
    return drift;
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

/**
 * The wipe at the end of a start: when a migration asks for it, or `--wipe`; else a reminder of one owed
 * (wipe.ts). False only when `--wipe` was given and the rebuild was skipped: the command's exit code says so.
 */
function finalWipe(db: Db, file: string, options: MigrateOptions, asked: boolean): boolean {
    if (!asked && !options.wipe) {
        owedWipe(file, options.log);
        return true;
    }
    return wipe(db, file, options.log, options.statfs) === null || !options.wipe;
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
    /** `--for-restore` got to its rebuild: the file is up to date and its sign-ins ended, a refusal now is the rebuild's. */
    rebuilding: boolean;
}

/** Removes the backup this run made: the file is as it was (refused), or another program changed it meanwhile. */
function dropBackup(state: State): void {
    if (state.backup) rmSync(state.backup, { force: true });
    state.backup = null;
}

/** Why an uploaded file is no sound backup, or null; read only until it is known whose it is (appliedIds throws for another one's). */
function unfitUpload(db: Db, migrations: readonly Migration[]): string | null {
    try {
        appliedIds(db, migrations);
    } catch (error) {
        if (error instanceof RefusedError) throw error;
        // Not even its list of tables can be read
        return `the database is damaged: ${(error as Error).message}`;
    }
    return dropSearchOfUpload(db, migrations.map((m) => m.id)) ?? damage(db) ?? notABackup(db);
}

/** The migration on an open database: the file itself, or its in-memory copy for --check. */
function migrateOpen(db: Db, file: string, options: MigrateOptions, state: State): number {
    const { mode, log } = options;
    const migrations = options.migrations ?? MIGRATIONS;
    const head = headSchema(migrations);
    const headId = migrations.at(-1)!.id;
    // An upload is checked before anything else is read from it; its search is made again, and not even the check reads it
    const unfit = mode === 'restore' ? unfitUpload(db, migrations) : null;
    if (unfit) throw isFull(unfit) ? new Error(unfit) : new RefusedError(unfit, { code: 'restore-not-intact' });
    let p = plan(db, migrations, head);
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
        if (!options.wipe) return EXIT.ready;
        log('warn', 'wipe-skipped', { reason: 'the database comes from a newer release: run migrate --wipe of that release' });
        return EXIT.wipeSkipped;
    }
    // A view or trigger runs code on reads and writes; an own table or index is only data
    const strange = mode === 'restore' ? strangeCode(db, head) : [];
    if (strange.length) {
        throw new RefusedError(`the backup has objects this app never makes: ${describe(strange)}`);
    }
    const high = mode === 'restore' ? idsTooHigh(db, head) : [];
    if (high.length) throw new RefusedError(`the backup has Ids beyond 2^53, which the app cannot read, in ${high.join(', ')}`);
    // Not the tables a pending migration drops
    const going = new Set(p.pending.flatMap((m) => m.drops ?? []));
    const kept = p.extra.filter((o) => !going.has(o.table));
    if (kept.length) log('warn', 'extra-objects', { objects: describe(kept), note: 'kept as they are' });
    if (!hasWork(p)) {
        const found = mode === 'check' ? damage(db) : null;
        if (found) log('warn', 'damaged', { reason: found });
        const journal = mode === 'check' ? 'unchanged' : useWal(db, log);
        const wiped = mode === 'start' ? finalWipe(db, file, options, false) : true;
        log('info', 'up-to-date', { head: headId, journal });
        return wiped ? EXIT.ready : EXIT.wipeSkipped;
    }
    const damaged = mode === 'restore' ? null : damage(db);
    if (damaged) throw new RefusedError(damaged);
    if (mode !== 'check') checkSpace(dirname(file), databaseBytes(file), options.statfs, mode === 'restore');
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
                const wiped = mode === 'start' ? finalWipe(db, file, options, false) : true;
                log('info', 'up-to-date', { head: headId, note: 'another program did it meanwhile' });
                return wiped ? EXIT.ready : EXIT.wipeSkipped;
            }
            const started = performance.now();
            const repaired = change(db, p, head, log);
            const from = p.applied.at(-1) ?? 'none';
            if (mode === 'check') {
                run(db, 'ROLLBACK');
                log('info', 'would-migrate', { from, to: headId, pending: p.pending.map((m) => m.id).join(',') || 'repair' });
                return EXIT.pending;
            }
            // While a trigger of the audit history was missing, lines could be changed
            const guards = (o: SchemaObject): boolean => o.type === 'trigger' && !isOfSearch(o);
            const triggers = repaired.filter(guards), others = repaired.filter((o) => !guards(o));
            if (triggers.length && mode === 'start') noteRepaired(db, triggers.map((o) => o.name));
            run(db, 'COMMIT');
            state.committed = true;
            if (others.length) log('warn', 'drift-repaired', { objects: describe(others) });
            if (triggers.length) log('warn', 'audit-triggers-repaired', { objects: describe(triggers) });
            const journal = useWal(db, log);
            const asked = p.pending.some((m) => m.wipe);
            const wiped = mode === 'start' ? finalWipe(db, file, options, asked) : true;
            log('info', 'migrated', { from, to: headId, ms: Math.round(performance.now() - started), journal, backup: state.backup ?? 'none' });
            return wiped ? EXIT.ready : EXIT.wipeSkipped;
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
    const done = withImmediate(db, () => {
        forgetRepaired(db);
        forgetMoves(db);
        return { signins: endSignIns(db), dropped: dropOpen(db, 'restore') };
    });
    log('info', 'signins-ended', done.signins);
    logDropped(log, done.dropped);
}

/**
 * The last step of `--for-restore`, whatever ran before: the copy is rebuilt, as the restore copies every page of it, free
 * ones too, into the data in use (wipe.ts). A copy that cannot be rebuilt is refused, with a code for the text of restore/run.ts.
 */
function rebuildCopy(db: Db, file: string, options: MigrateOptions): void {
    const skipped = wipe(db, file, options.log, options.statfs, true);
    if (!skipped) return;
    const fields = skipped.room ? { code: 'restore-wipe-room', ...skipped.room } : { code: skipped.full ? 'restore-full' : 'restore-wipe-failed' };
    throw new RefusedError(`the copy to restore could not be rebuilt, so data removed from it could stay in its free space `
        + `and reach the data in use: ${skipped.reason}`, fields);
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
    const state: State = { backup: null, committed: false, newer: false, rebuilding: false };
    let db: Db | undefined;
    try {
        db = options.mode === 'check'
            ? memoryCopy(file, exists)
            : openDb(file, { timeoutMs: options.timeoutMs ?? 30_000, untrusted: options.mode === 'restore' });
        const code = migrateOpen(db, file, options, state);
        if (code === EXIT.ready && options.mode === 'restore') {
            finishRestore(db, log);
            state.rebuilding = true;
            rebuildCopy(db, file, options);
            log('info', 'restore-ready');
        }
        if ((code === EXIT.ready || code === EXIT.wipeSkipped) && options.mode === 'start' && !state.newer) {
            applyCarry(db, dirname(file), log);
        }
        return code;
    } catch (error) {
        const message = (error as Error).message;
        const known = error instanceof RefusedError || error instanceof SpaceError;
        const full = !known && isFull(error);
        const reason = known ? message : full ? `the disk got full during the migration (${message}): free some space and start again` : `failed: ${message}`;
        if (!state.committed) dropBackup(state);
        // A restore in the app uses the file only after exit 0; one put back by hand must run again
        const again = 'run migrate --for-restore on it again (a restore in the app left the data in use as it was)';
        const note = state.rebuilding ? `the file was brought up to date but not rebuilt: fix the reason, then ${again}`
            : !state.committed ? 'the database was not changed'
            : options.mode === 'restore' ? `the file was brought up to date but not finished: ${again}`
            : 'the migration was committed before this error';
        // For the text of the restore page: restore-refused, when the reason itself can be shown
        const fields = error instanceof RefusedError ? { ...(options.mode === 'restore' ? { code: 'restore-refused' } : {}), ...error.fields }
            : error instanceof SpaceError && options.mode === 'restore' ? { code: 'restore-room', ...error.room }
            : full && options.mode === 'restore' ? { code: 'restore-full' } : {};
        log('error', 'refused', { reason, ...fields, db: file, note });
        return EXIT.refused;
    } finally {
        db?.close();
        // A file this run created and left empty is removed again
        if (!exists && options.mode !== 'check' && databaseBytes(file) === 0) rmSync(file, { force: true });
    }
}
