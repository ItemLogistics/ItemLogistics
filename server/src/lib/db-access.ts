// Reads and writes of the shared database file for the routes Node answers (#65 steps 6 and 7), each on a connection of
// its own, opened and closed around the work.
//
// The rule for every route that goes online: never hold a transaction across a network call. Fetch first, then open
// the write, check the parent rows again inside BEGIN IMMEDIATE (a restore may have replaced the data meanwhile) and
// write. A write blocks the event loop while it waits for the lock, so each try waits at most TRY_MS, and the tries go
// on with the event loop free in between, up to the deadline: 12 s by default, below the forwarder's 15 s
// (NodeForwarding), so every wait the forwarder still lets through is kept. EF waited 30 s (SharedDatabase).
import { setTimeout as sleep } from 'node:timers/promises';
import { openDb, withImmediate, type Db } from '../db/sqlite.ts';
import { isBusy } from '../signin/store.ts';

/** One try for the write lock, as the notification sender's (sender.ts LOCK_TRY_MS). */
export const TRY_MS = 5;
/** How long a read waits for a lock of another connection. */
export const READ_TIMEOUT_MS = 2_000;
export const WRITE_DEADLINE_MS = 12_000;

export interface DbAccess {
    readonly file: string;
    /** Runs body on a connection that waits up to 2 s for a lock. */
    read<T>(body: (db: Db) => T): T;
    /** Runs body in BEGIN IMMEDIATE; while busy, tried again until the deadline, then the busy error is thrown. */
    write<T>(body: (db: Db) => T, options?: { readonly deadlineMs?: number }): Promise<T>;
}

export function dbAccess(file: string): DbAccess {
    return {
        file,
        read<T>(body: (db: Db) => T): T {
            const db = openDb(file, { timeoutMs: READ_TIMEOUT_MS });
            try {
                return body(db);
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
