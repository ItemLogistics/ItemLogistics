// The errors of PostgreSQL as a Db (client.ts, writer.ts). Imports nothing, so that everybody can ask which one it is. db.ts does not take
// them, as it is part of the updater, which knows no PostgreSQL.

/** What SQLite's errors have, and the app asks for (isBusy in db.ts). */
const BUSY = 5;

/** A statement PostgreSQL refused, or no connection was free. code: the one of PostgreSQL, such as 23505. */
export class PostgresError extends Error {
    readonly code: string;
    readonly errcode?: number;
    constructor(code: string, text: string) {
        super(text);
        this.code = code;
        // 55P03: another connection held the lock for longer than timeoutMs
        if (code === '55P03' || code === 'BUSY') this.errcode = BUSY;
    }
}
/** The connection could not be opened. code: the one of PostgreSQL or of Node, such as 28P01 or ECONNREFUSED. */
export class ConnectError extends PostgresError {}
/** The connection broke, or no answer came in time: whether the last statement was done is not known. A write before its COMMIT saved nothing. */
export class Lost extends PostgresError {}
/** The connection broke at the COMMIT, and whether the write was saved could not be found out. */
export class NotKnown extends Lost {}

/** Whether the database cannot be reached: the connection broke or could not be opened. What was written may be saved only with NotKnown. */
export const isAway = (error: unknown): boolean => error instanceof Lost || error instanceof ConnectError;
