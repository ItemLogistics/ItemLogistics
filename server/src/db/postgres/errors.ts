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

const REASONS: Readonly<Record<string, string>> = {
    '28P01': 'it does not take this account with this password', '28000': 'it does not let this account in from here (pg_hba.conf)', '3D000': 'it has no such database',
    '42501': 'this account may not use the database', '53300': 'it has no connection left', '57P03': 'it is starting or stopping',
    ECONNREFUSED: 'nothing answers there', ENOENT: 'nothing answers there', EACCES: 'this account may not open the socket', ENOTFOUND: 'there is no computer with this name',
    EAI_AGAIN: 'the name of the computer cannot be looked up', ETIMEDOUT: 'it does not answer', EHOSTUNREACH: 'there is no way to this computer', ENETUNREACH: 'there is no way to this computer',
    NO_TLS: 'it has no TLS', ERR_TLS_CERT_ALTNAME_INVALID: 'its certificate is for another name',
};
/** Why a connection could not be opened, in words. */
export const reasonOf = (code: string): string =>
    REASONS[code] ?? (isCertificate(code) ? `its certificate is not trusted (${code})` : `the connection failed (${code || 'no reason given'})`);
const isCertificate = (code: string): boolean => /CERT|SIGNED|UNABLE_TO_/.test(code);

/** What a person has to put right: the account, its password or its rights, the name of the database, TLS. */
const TO_PUT_RIGHT: ReadonlySet<string> = new Set(['28P01', '28000', '3D000', '42501', 'EACCES', 'NO_PASSWORD', 'NO_TLS']);
/**
 * Whether the database can be there in a moment, so that a start waits for it: it does not answer, starts or has no connection left. Not so
 * when only a person can put it right, when it refuses a statement, or when the file of the thread is missing from the package.
 */
export const passes = (error: unknown): boolean => isAway(error) && !(error instanceof ConnectError
    ? TO_PUT_RIGHT.has(error.code) || isCertificate(error.code) : (error as Lost).code === 'ENOENT');
