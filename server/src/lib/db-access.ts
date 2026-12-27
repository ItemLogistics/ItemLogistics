// Reads and writes of the database for the routes Node answers (#65 steps 6 and 7), each on a connection of
// its own, opened and closed around the work.
//
// The rule for every route that goes online: never hold a transaction across a network call. Fetch first, then open
// the write, check the parent rows again inside BEGIN IMMEDIATE (a restore may have replaced the data meanwhile) and
// write. A write blocks the event loop while it waits for the lock, so each try waits at most TRY_MS, and the tries go
// on with the event loop free in between, up to the deadline: 12 s by default. Then the
// visitor gets an answer instead of waiting on, as nothing after it does: the front has no time limit for an answer of the app.
//
// Every write runs in the recorder of the audit history (audit/record.ts), so its entries are committed with it or not at all. It ends
// with the index of the full-text search (modules/search/keep.ts), which is made from what was written and in no entry.
//
// Reads open the file read-only, so a read never creates a missing file (a write would; stepDbAccess keeps the step-7 routes
// away from a file that is missing or has no tables at the start).
//
// While a backup is restored (restore/run.ts), these writes are held back: a write waits as for a busy lock. A write that got
// past the check has ended before anything else runs in this process, because nothing is awaited between the check and the
// COMMIT. So once holdWrites has returned, none of these writes is under way and none starts, and every one that was answered
// is in the restore's safety copy. A writer that opens the file itself (signin/store.ts, notify/) is not held back: a stock
// change must never be one.
//
// A write that carries the signal of its request (every stock change, stock/change.ts) is not made for a request whose
// client has left or has waited too long: it may send the request again. Node can stand still anywhere, for many seconds, so
// the deadline counts from the time the front sent the request on (guard.ts bookingTime) and is looked at before every try and
// once more before the COMMIT; the signal ends the wait for a client that left.
import { setTimeout as sleep } from 'node:timers/promises';
import { audited } from '../audit/record.ts';
import { SERVER, type Writer } from '../audit/who.ts';
import { hasTable, readTogether, run, withImmediate, type Db } from '../db/db.ts';
import { openDb, readWaiting } from '../db/open.ts';
import { folderOf, placeAt, type At, type Place } from '../db/place.ts';
import { isAway, NotKnown, PostgresError } from '../db/postgres/errors.ts';
import { errorText } from '../log.ts';
import { goOn, refreshSearch, writesWith } from '../modules/search/keep.ts';
import { isBusy, type Log, type SessionStore } from '../signin/store.ts';
import { settingsTogether } from './settings.ts';

/** One try for the write lock, as the notification sender's (sender.ts LOCK_TRY_MS). */
export const TRY_MS = 5;
/** How long a read waits for a lock of another connection. */
export const READ_TIMEOUT_MS = 2_000;
export const WRITE_DEADLINE_MS = 12_000;

let held = false;
/**
 * Holds every write of DbAccess back until releaseWrites. There is no time limit: after a standstill of Node it could end
 * before the copy has begun, and a booking would go into the data that is about to be replaced.
 */
export function holdWrites(): void {
    held = true;
}
export function releaseWrites(): void {
    held = false;
}
/** The error of a write that was not made in time: busy, as isBusy (signin/store.ts) reads it. */
const notMade = (why: string): Error => Object.assign(new Error(why), { errcode: 5 });

const N = (text: string): string => text;
/** While PostgreSQL cannot be reached: at the start (front/waiting.ts), and until the server has ended because of it (front/stop.ts). */
export const AWAY = N('The database cannot be reached just now. Try again in a minute.');
/**
 * The text of a 503 for an error of PostgreSQL that nobody expected: another one held it up, or the connection is gone. A new one is opened for
 * the next request. null for every other error, and always with SQLite.
 */
export function notNow(error: unknown): string | null {
    if (error instanceof NotKnown) return N('The connection to the database broke while saving. Check whether the change was saved before repeating it.');
    if (isAway(error)) return AWAY;
    return error instanceof PostgresError && isBusy(error) ? N('The data is in use right now. Try again.') : null;
}

const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/**
 * Whether the end of the request's connection has come. After a standstill it can arrive together with the request, and it is
 * read in the second turn of the event loop.
 */
async function givenUp(signal: AbortSignal): Promise<boolean> {
    for (let i = 0; i < 2; i++) await turn();
    return signal.aborted;
}

export interface WriteOptions {
    readonly deadlineMs?: number;
    /** The request's signal: once it is given up, or the deadline has passed, nothing is written. */
    readonly signal?: AbortSignal | null;
}

export interface DbAccess {
    readonly place: Place;
    /** The folder of the files that belong to the data, such as the certificate */
    readonly dataDir: string;
    /** Runs body on a read-only connection that waits up to 2 s for a lock. */
    read<T>(body: (db: Db) => T): T;
    /**
     * Runs body in one read transaction on a read-only connection, so all its reads see one state of the file (WAL:
     * writers go on meanwhile); body may await between its reads, which keeps a long read from holding the event loop.
     * Never one inside another: with PostgreSQL 16 of them run at a time, the next one waits up to 10 s for its turn
     * and then gets the busy error, and an inner one could wait for its outer one.
     */
    readPaged<T>(body: (db: Db) => Promise<T>): Promise<T>;
    /**
     * Runs body in BEGIN IMMEDIATE; while busy or held back (holdWrites), tried again until the deadline, then the busy error is
     * thrown. No try starts after the deadline but the first, with a signal not even that; one that was given up
     * gets the busy error too.
     *
     * who made the change, for the audit history (#236), whose entries belong to the same transaction: never left out, so that no
     * change is without a name. A function is asked after body: the first account has no Id before body has made it.
     */
    write<T>(who: Writer, body: (db: Db) => T, options?: WriteOptions): Promise<T>;
}

/** version: of the server, for the entry a history begins with (audit/updated.ts). dataDir: needed for a database that is no file. */
export function dbAccess(at: At, version: string | null = null, dataDir?: string): DbAccess {
    const place = placeAt(at);
    const more = (body: (db: Db) => boolean): Promise<boolean> => access.write(SERVER, body);
    const access: DbAccess = {
        place,
        get dataDir() { return folderOf(place, dataDir); },
        read<T>(body: (db: Db) => T): T {
            const db = openDb(place, { readOnly: true, timeoutMs: READ_TIMEOUT_MS });
            try {
                writesWith(db, more);
                settingsTogether(db);
                return body(db);
            } finally {
                db.close();
            }
        },
        async readPaged<T>(body: (db: Db) => Promise<T>): Promise<T> {
            return readWaiting(place, READ_TIMEOUT_MS, async (db) => {
                writesWith(db, more);
                settingsTogether(db);
                readTogether(db);
                const result = await body(db);
                // After an error the end of the connection ends the transaction: a COMMIT would fail then, and hide the error
                if (db.isTransaction) run(db, 'COMMIT');
                return result;
            });
        },
        async write<T>(who: Writer, body: (db: Db) => T, { deadlineMs = WRITE_DEADLINE_MS, signal = null }: WriteOptions = {}): Promise<T> {
            const until = performance.now() + deadlineMs;
            for (;;) {
                if (signal !== null) {
                    if (await givenUp(signal)) throw notMade('the request was given up');
                    if (performance.now() >= until) throw notMade('the deadline of the request has passed');
                }
                try {
                    if (held) throw notMade('writes are held back while a backup is restored');
                    const db = openDb(place, { timeoutMs: TRY_MS });
                    const path = db.location() ?? '';
                    let left = false;
                    try {
                        writesWith(db, more);
                        return withImmediate(db, () => {
                            const result = audited(db, who, new Date(), () => body(db), version);
                            left = refreshSearch(db);
                            // Node may have stood still while BEGIN waited for the lock
                            if (signal !== null && performance.now() >= until) throw notMade('the deadline passed during the write');
                            return result;
                        }, 0);
                    } finally {
                        db.close();
                        if (left) goOn(path);
                    }
                } catch (error) {
                    if (!isBusy(error) || performance.now() >= until) throw error;
                    await sleep(TRY_MS);
                    if (performance.now() >= until) throw error; // it stood still during the sleep
                }
            }
        },
    };
    return access;
}

/**
 * One connection that does nothing, held open while the server runs: SQLite writes the
 * -wal file back and deletes it when the last connection closes, so without it nearly every request would pay for that. It
 * is in no transaction, so it holds up no writer, checkpoint or restore. Returns what closes it, the last of all: the -wal file
 * is written back then. With PostgreSQL there is nothing to hold.
 */
export function holdOpen(at: At, log: Log): () => void {
    if (placeAt(at).kind === 'postgres') return () => {};
    try {
        const db = openDb(at, { timeoutMs: READ_TIMEOUT_MS });
        // The file is opened with the first read
        hasTable(db, 'Users');
        return () => db.close();
    } catch (error) {
        log('warn', 'no connection to the database is held open, so the server is slower', { error: errorText(error) });
        return () => {};
    }
}

/**
 * The database access of the step-7 routes, or null (guard.ts: they answer 503). It is there only when
 * the session store opened (openSessionStore): the file exists and has the tables. Otherwise no route opens the file,
 * so none answers 500 or creates an empty file at the path.
 */
export function stepDbAccess(at: At | undefined, sessions: SessionStore | null, version: string | null = null, dataDir?: string): DbAccess | null {
    return at === undefined || sessions === null ? null : dbAccess(at, version, dataDir);
}
