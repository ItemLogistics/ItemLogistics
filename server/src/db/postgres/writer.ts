// How PostgreSQL is written to (#50). The app relies on what BEGIN IMMEDIATE gives it with SQLite: one writer at a time, so that nothing a
// write has read changes before its COMMIT. PostgreSQL lets writers run side by side, so each of ours takes one lock first and keeps it
// until its end; each statement then sees what was saved before. Reads never wait for it.
//
// A connection that breaks before the COMMIT has saved nothing. One that breaks while it waits for the answer to the COMMIT can have saved
// everything: so another connection asks what became of the transaction, by the number that came with its BEGIN.
import type { PostgresDb, PostgresOptions } from './client.ts';
import { Lost, NotKnown, PostgresError } from './errors.ts';

/** The number of the lock, the same in every version: servers of two versions can be at one database during an update. */
export const WRITER_LOCK = 5_016_042_120;
/** How long it is asked what became of a COMMIT, and the pause between two questions. */
const ASK_MS = 10_000, PAUSE_MS = 100;

/** In one message, so that a write needs no more of them than with BEGIN alone. */
const BEGIN = `BEGIN; SELECT pg_advisory_xact_lock(${WRITER_LOCK}); SELECT CAST(pg_current_xact_id() AS TEXT) AS "Number"`;

const pause = (ms: number): void => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Takes back what was written. Without the connection there is nothing left of it, and the error that is thrown says more than one of this. */
function undo(db: PostgresDb): void {
    if (db.isTransaction) try { db.own('ROLLBACK').run(); } catch { /* close() ends a connection that is still in it */ }
}

/** Begins a write and gives the number of its transaction. While another writer holds the lock it is tried again, up to retries times. */
function begin(db: PostgresDb, retries: number): string {
    for (let attempt = 0; ; attempt++) {
        try {
            return String(db.own(BEGIN).get()!['Number']);
        } catch (error) {
            undo(db);
            if ((error as PostgresError).code !== '55P03' || attempt >= retries) throw error;
        }
    }
}

/** What became of a transaction, asked on other connections, as its own is gone. null: not to be found out in time. */
function outcome(another: (options: PostgresOptions) => PostgresDb, number: string, latest: number): 'committed' | 'aborted' | null {
    const until = Math.min(latest, performance.now() + ASK_MS);
    for (let left = until - performance.now(); left > 0; pause(Math.min(PAUSE_MS, Math.max(0, until - performance.now()))), left = until - performance.now()) {
        try {
            const db = another({ answerMs: left });
            try {
                const said = db.own('SELECT pg_xact_status(CAST(CAST($1 AS TEXT) AS xid8)) AS "Status"').get(number)!['Status'];
                if (said === 'committed' || said === 'aborted') return said;
                // Another server answers, or it was so long ago that nobody knows
                if (said !== 'in progress') return null;
            } finally {
                db.close();
            }
        } catch (error) {
            // PostgreSQL does not know the number; anything else can be over in a moment, such as its restart
            if ((error as PostgresError).code === '22023') return null;
        }
    }
    return null;
}

/**
 * Runs body as the only writer, saved whole or not at all. another: opens a connection for the question what became of it. until: the moment
 * (performance.now()) after which that is not asked any more.
 */
export function write<T>(db: PostgresDb, another: (options: PostgresOptions) => PostgresDb, body: () => T, retries: number, until = Infinity): T {
    const number = begin(db, retries);
    let result: T;
    try {
        result = body();
        // Body went on after the connection broke, or ended the transaction itself. The COMMIT would only be a warning
        if (!db.isTransaction) throw new Lost('LOST', `${String(db.location())}: the transaction ended before its write did`);
    } catch (error) {
        undo(db);
        throw error;
    }
    try {
        db.own('COMMIT').run();
    } catch (error) {
        if (!(error instanceof Lost)) { undo(db); throw error; }
        const became = outcome(another, number, until);
        if (became === 'aborted') throw new PostgresError('BUSY', `nothing was saved: ${error.message}`);
        if (became === null) throw new NotKnown(error.code, `${error.message}, and whether the change was saved could not be found out`);
    }
    return result;
}
