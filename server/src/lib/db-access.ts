// Reads and writes of the shared database file for the routes Node answers (#65 steps 6 and 7), each on a connection of
// its own, opened and closed around the work.
//
// The rule for every route that goes online: never hold a transaction across a network call. Fetch first, then open
// the write, check the parent rows again inside BEGIN IMMEDIATE (a restore may have replaced the data meanwhile) and
// write. A write blocks the event loop while it waits for the lock, so each try waits at most TRY_MS, and the tries go
// on with the event loop free in between, up to the deadline: 12 s by default, below the forwarder's 15 s
// (NodeForwarding), so every wait the forwarder still lets through is kept. EF waited 30 s (SharedDatabase).
//
// Reads open the file read-only, so a read never creates a missing file (a write would; stepDbAccess keeps the step-7 routes
// away from a file that is missing or has no tables at the start).
import { setTimeout as sleep } from 'node:timers/promises';
import { openDb, run, withImmediate, type Db } from '../db/sqlite.ts';
import { isBusy, type SessionStore } from '../signin/store.ts';

/** One try for the write lock, as the notification sender's (sender.ts LOCK_TRY_MS). */
export const TRY_MS = 5;
/** How long a read waits for a lock of another connection. */
export const READ_TIMEOUT_MS = 2_000;
export const WRITE_DEADLINE_MS = 12_000;

export interface DbAccess {
    readonly file: string;
    /** Runs body on a read-only connection that waits up to 2 s for a lock. */
    read<T>(body: (db: Db) => T): T;
    /**
     * Runs body in one read transaction on a read-only connection, so all its reads see one state of the file (WAL:
     * writers go on meanwhile); body may await between its reads, which keeps a long read from holding the event loop
     * (#65 step 7e, 18.5).
     */
    readPaged<T>(body: (db: Db) => Promise<T>): Promise<T>;
    /** Runs body in BEGIN IMMEDIATE; while busy, tried again until the deadline, then the busy error is thrown. */
    write<T>(body: (db: Db) => T, options?: { readonly deadlineMs?: number }): Promise<T>;
}

export function dbAccess(file: string): DbAccess {
    return {
        file,
        read<T>(body: (db: Db) => T): T {
            const db = openDb(file, { readOnly: true, timeoutMs: READ_TIMEOUT_MS });
            try {
                return body(db);
            } finally {
                db.close();
            }
        },
        async readPaged<T>(body: (db: Db) => Promise<T>): Promise<T> {
            const db = openDb(file, { readOnly: true, timeoutMs: READ_TIMEOUT_MS });
            try {
                run(db, 'BEGIN');
                try {
                    return await body(db);
                } finally {
                    if (db.isTransaction) run(db, 'COMMIT');
                }
            } finally {
                db.close();
            }
        },
        async write<T>(body: (db: Db) => T, options: { readonly deadlineMs?: number } = {}): Promise<T> {
            const until = performance.now() + (options.deadlineMs ?? WRITE_DEADLINE_MS);
            for (;;) {
                try {
                    const db = openDb(file, { timeoutMs: TRY_MS });
                    try {
                        return withImmediate(db, () => body(db), 0);
                    } finally {
                        db.close();
                    }
                } catch (error) {
                    if (!isBusy(error) || performance.now() >= until) throw error;
                    await sleep(TRY_MS);
                }
            }
        },
    };
}

/**
 * The database access of the step-7 routes for `serve --db file`, or null (guard.ts: they answer 503). It is there only when
 * the session store opened (openSessionStore): the file exists and has the tables. Otherwise no route opens the file,
 * so none answers 500 or creates an empty file at the path.
 */
export function stepDbAccess(file: string | undefined, sessions: SessionStore | null): DbAccess | null {
    return file === undefined || sessions === null ? null : dbAccess(file);
}
