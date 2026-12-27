// `database move`: moves the data of a server from its SQLite file into an empty PostgreSQL database (#50), all of it: accounts, sign-ins, open
// checkouts, messages, settings, the history. Only the search is left out, which the app makes again. Files beside the database, such as
// certificates, stay in the data folder, which the server goes on using.
//
// No booking may get lost, so nothing else has the file open from the first look to the end (locking_mode EXCLUSIVE), and no server holds
// the database. The order, in which a stop at any moment leaves the data wholly in one of the two (moved.ts):
//   1. every value of the file is looked at (odd-values.ts); what cannot go along is refused before anything is written
//   2. in one transaction of PostgreSQL: the tables, every row and number, the comparison of all of them, the check of the history on both
//      sides, and the mark that this is the data of that file
//   3. the first change of the file: the mark that it is moving. Then the COMMIT of PostgreSQL
//   4. the mark in the file that it was moved, with which no server starts any more (place-note.ts), and the note of the end of the history
//      is about PostgreSQL (audit-head-file.ts)
// Before the COMMIT the server goes on with its file as if nothing had happened. After it the start with PostgreSQL or the next `database move`
// does what is left of step 4.
import { randomBytes } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { takeNote } from '../audit-head-file.ts';
import { hasTable, isBusy, withImmediate, type Db } from '../db.ts';
import type { Migration } from '../migration.ts';
import { MIGRATIONS } from '../migrations.ts';
import { EXIT, type Log } from '../migrator.ts';
import { dropMark, endMove, markMove, readMove, type Move } from '../moved.ts';
import { placeText, type PostgresPlace } from '../place.ts';
import { RefusedError } from '../rebuild.ts';
import { openDb, run, scalar, type Db as SqliteDb } from '../sqlite.ts';
import { Postgres, type PostgresDb } from './client.ts';
import { COPY_ID, fillFrom, tableNames, tablesOf } from './copy.ts';
import { NotKnown } from './errors.ts';
import { factsOf, sayRefused, unfit } from './migrate.ts';
import { FittingRows } from './odd-values.ts';
import { fits, isEmpty, noServer } from './put-back.ts';
import { mayBeSilent } from './server-lock.ts';
import { compareShapes, expectedShapes, readShape, runParts } from './shape.ts';

export interface MoveOptions {
    /** The absolute path of the file. */
    readonly from: string;
    readonly log: Log;
    /** The check of the history, whose answer must be the same on both sides; it is not here, as src/db knows nothing of the history. */
    readonly check: (db: Db) => object;
    /** The data folder of the server, when it is known. */
    readonly dataDir?: string | undefined;
    /** Tests only: another list. */
    readonly migrations?: readonly Migration[];
    /** How long to wait for a lock of another program in PostgreSQL; 30 s. */
    readonly timeoutMs?: number;
}

const OTHER_RELEASE = { newer: 'move it with that release', older: 'start this release once with the file, or run migrate --db <file>, and move it then' };
const NEXT = 'start the service with the address in /etc/itemlogistics/database.env (sudo systemctl start itemlogistics)';
const NOT_KNOWN = 'whether the data was saved is not known; run the same command again: it finds out, and does what is left';
const NOT_MOVED = 'nothing was moved: the server can go on with the file when the address is taken out of /etc/itemlogistics/database.env';

const NOT_MARKED = 'everything is saved in PostgreSQL, but the file could not be marked as moved: run the same command again';

/** Opens the file so that nobody else has it or gets it until close. Nothing is written into it yet. */
export function openAlone(from: string): SqliteDb {
    let file: SqliteDb | undefined;
    // SQLite would make it
    if (statSync(from, { throwIfNoEntry: false })?.isFile() !== true) throw new RefusedError('there is no such file');
    try {
        file = openDb(from, { untrusted: true });
        run(file, 'PRAGMA locking_mode = EXCLUSIVE');
        for (const sql of ['BEGIN IMMEDIATE', 'COMMIT']) run(file, sql);
        return file;
    } catch (error) {
        file?.close();
        throw new RefusedError(isBusy(error) ? 'a server or another program has the file open: stop it first (sudo systemctl stop itemlogistics)' : `the file cannot be used: ${(error as Error).message}`);
    }
}

/** The path in the server's own data folder when the file is one of it, also through a link to the folder, to the file or in the folder; else null. */
function ownFile({ from, dataDir }: MoveOptions): string | null {
    if (dataDir === undefined) return null;
    try {
        const folder = realpathSync(dataDir), served = join(folder, 'inventory.db');
        if (realpathSync(dirname(from)) === folder) return join(folder, basename(from));
        return realpathSync(from) === realpathSync(served) ? served : null;
    } catch {
        return null;
    }
}

/** In another mode a server that has the file open does not show, and could go on writing into it. */
function asTheAppKeepsIt(file: SqliteDb, options: MoveOptions): void {
    if (ownFile(options) !== null && scalar(file, 'PRAGMA journal_mode') !== 'wal')
        throw new RefusedError('the file is not in WAL mode, in which the app keeps it: start this release once with the file, stop it, and move it then');
}

/** The note of the last entry of the history goes along, for `audit check`. What is not done here the next start does (place-note.ts settleMove). */
function noteGoesAlong(options: MoveOptions, place: PostgresPlace): void {
    const file = ownFile(options);
    if (file !== null) try {
        takeNote(file, place, options.dataDir!);
    } catch (error) {
        options.log('warn', 'audit-note', { note: 'the note of the last entry of the history was not taken along; the next start tries it again', error: (error as Error).message });
    }
}

/** Fills the empty database and marks both, up to the COMMIT of PostgreSQL. unsure: an earlier move to another place, of which nobody knows yet whether it was saved. The rows of each table. */
function fill(target: PostgresDb, file: SqliteDb, move: Move, unsure: Move | null, { from, log, check, migrations = MIGRATIONS }: MoveOptions): ReadonlyMap<string, number> {
    const tables = tablesOf(file, tableNames(migrations)), rows = new FittingRows(file, tables);
    rows.look(log);
    const history = JSON.stringify(check(file)), expected = expectedShapes(target, migrations, []).after;
    log('info', 'move-start', { from, db: move.place, history });
    try {
        return withImmediate(target, () => {
            // Once more, as it can have changed since
            isEmpty(target);
            runParts(target, migrations);
            const counts = fillFrom(target, file, tables, (table) => rows.rows(table)), { wrong } = compareShapes(readShape(target), expected);
            if (wrong !== null) throw new Error(`the tables are not those of this release: ${wrong}`);
            if (JSON.stringify(check(target)) !== history) throw new Error('the check of the history does not say the same in PostgreSQL and in the file');
            markMove(target, 'from', { ...move, place: from });
            withImmediate(file, () => markMove(file, 'moving', move), 0);
            return counts;
        }, 0);
    } catch (error) {
        // The mark says nothing without its counterpart, so it may also stay. That of an earlier move comes back: it can have one
        if (!(error instanceof NotKnown)) try {
            withImmediate(file, () => (unsure === null ? dropMark(file, 'moving') : markMove(file, 'moving', unsure)), 0);
        } catch { /* the start with the file does it */ }
        throw error;
    }
}

/** The exit code: EXIT.ready or EXIT.refused. Every outcome is a log line; a refusal names its reason. */
export function move(server: Postgres, options: MoveOptions): number {
    const { from, log, migrations = MIGRATIONS, timeoutMs = 30_000 } = options, db = placeText(server.place);
    let file: SqliteDb | undefined, target: PostgresDb | undefined;
    // What is true of the data when this run ends with an error; more is known with each step
    let note = 'this run changed nothing';
    try {
        const started = performance.now(), source = file = openAlone(from);
        if (scalar(source, 'PRAGMA application_id') === COPY_ID) throw new RefusedError('this is a copy of a PostgreSQL database: it is read with database put-back');
        const marked = hasTable(source, 'NodeState'), moved = marked ? readMove(source, 'to') : null, begun = moved ?? (marked ? readMove(source, 'moving') : null);
        if (moved !== null) note = `this run changed nothing: the data of this file was moved to ${moved.place} on ${moved.at}, and no server starts with the file`;
        else if (begun !== null) note = `whether an earlier run saved the data in ${begun.place} is not known yet: keep that address in /etc/itemlogistics/database.env and run the same command again`;
        else note = NOT_MOVED;
        target = server.open({ limits: 'command', timeoutMs });
        // While the file is looked at, which can take minutes
        mayBeSilent(target);
        const no = unfit(factsOf(target));
        if (no !== null) throw new RefusedError(no);
        // Until this program ends, also after the COMMIT
        noServer(target, true);
        if (begun !== null && hasTable(target, 'NodeState') && readMove(target, 'from')?.id === begun.id) {
            note = NOT_MARKED;
            if (moved === null) withImmediate(source, () => endMove(source, begun), 0);
            noteGoesAlong(options, server.place);
            log('info', 'moved', { from, db, note: moved === null ? 'an earlier run was stopped after everything was saved; what was left is done now' : 'it was moved already', next: NEXT });
            return EXIT.ready;
        }
        if (moved !== null) throw new RefusedError(`the data of this file was moved to ${moved.place} on ${moved.at}: to work with the file again, run database use --db ${from} first`);
        const unsure = begun === null || begun.place === db ? null : begun;
        if (unsure === null) note = NOT_MOVED;
        fits(source, migrations, log, OTHER_RELEASE);
        asTheAppKeepsIt(source, options);
        isEmpty(target);
        const mine: Move = { id: randomBytes(16).toString('hex'), place: db, at: new Date().toISOString() }, counts = fill(target, source, mine, unsure, options);
        note = NOT_MARKED;
        withImmediate(source, () => endMove(source, mine), 0);
        noteGoesAlong(options, server.place);
        log('info', 'moved', { from, db, rows: [...counts.values()].reduce((sum, n) => sum + n, 0), tables: [...counts].filter(([, n]) => n > 0).map(([name, n]) => `${name} ${n}`).join(', '),
            ms: Math.round(performance.now() - started), note: 'the file is as it was but for the mark that it was moved, and no server uses it any more', next: NEXT });
        return EXIT.ready;
    } catch (error) {
        sayRefused(log, server.place, error, { from }, NOT_KNOWN, note);
        return EXIT.refused;
    } finally {
        try { file?.close(); } finally { target?.close(); }
    }
}

/** The same on connections of its own to this place. */
export function moveTo(place: PostgresPlace, password: string | null, options: MoveOptions): number {
    const server = new Postgres(place, password);
    try {
        return move(server, options);
    } finally {
        server.close();
    }
}

/** `database use`: takes the marks away, for somebody who wants to work with the file again; the exit code. */
export function useAgain(from: string, log: Log): number {
    let file: SqliteDb | undefined;
    try {
        const source = file = openAlone(from), moved = hasTable(source, 'NodeState') ? readMove(source, 'to') : null;
        if (moved === null) throw new RefusedError('the file has no mark that it was moved: a server can start with it as it is');
        withImmediate(source, () => { dropMark(source, 'to'); dropMark(source, 'moving'); }, 0);
        log('warn', 'in-use-again', { db: from, note: `the data in it is of ${moved.at}; what was entered in ${moved.place} since is not in it`,
            next: 'take the address out of /etc/itemlogistics/database.env and start the service (sudo systemctl start itemlogistics)' });
        return EXIT.ready;
    } catch (error) {
        log('error', 'refused', { reason: error instanceof RefusedError ? error.message : `failed: ${(error as Error).message}`, db: from, note: 'the file was not changed' });
        return EXIT.refused;
    } finally {
        file?.close();
    }
}
