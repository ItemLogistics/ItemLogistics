// The session store (#65 step 5): the sign-ins kept in the table Sessions of the shared database file, read and written
// by this server alone. Nothing is cached here, every call opens its own connection, so a sign-out, a new stamp or a deleted account counts at the very next request.
//
// Node opens the file with foreign keys off (db/sqlite.ts), so every insert checks in its own BEGIN IMMEDIATE that the
// account exists and is active. The writes that must happen (start, keep, end) wait up to 2 s for the lock, once, and
// then throw SQLITE_BUSY (the routes answer 503): a longer wait would block Node. The sign-in page (pages/login.ts)
// calls startIn in its own transaction, with its own time limit, and only it queues the login push.
// The renewal inside check waits 50 ms and is left out when another program holds the lock (the request still
// counts, the next one renews). ExpiresAt only ever moves forward, and no write revives a row that has ended or expired.
//
// Tokens never leave this module towards a log: the rows hold only their hashes (rules.ts sessionId).
import { existsSync } from 'node:fs';
import { accentOf, type Accent } from '../accounts/accent.ts';
import { enqueue } from '../db/notify-queue.ts';
import { get, int, openDb, run, scalar, withImmediate, type Db } from '../db/sqlite.ts';
import { toJson } from '../lib/dotnet-json.ts';
import { errorText, type Fields, type Level } from '../log.ts';
import {
    BRIDGE_UNTIL_KEY, counts, csrfToken, displayName, isSameAccount, KEEP_ROWS_MS, lifeMs, MAX_LIVE_PER_USER, newToken,
    renewDue, ROLES, sessionId, type SessionRow, type UserRow,
} from './rules.ts';

/** A sign-in that counts. */
export interface SignedIn {
    readonly sid: string;
    readonly userId: number;
    readonly username: string;
    readonly name: string;
    readonly role: string;
    readonly createdAt: string;
    readonly persistent: boolean;
    readonly csrf: string;
    /** The colour the account chose; petrol without a choice */
    readonly accent: Accent;
}

export interface StartInput {
    readonly userId: number;
    readonly username: string;
    readonly persistent: boolean;
    /** The tokens this browser carried (inv_session, the derived one of its old cookie): they end with the new sign-in. */
    readonly replaces: readonly string[];
    /** A sign-in on the login page: the "User Login" notice (#65 step 6) is queued in the same transaction. */
    readonly login?: boolean;
    /**
     * The account's SecurityStamp as the sign-in page read it with the user (#65 step 8h): a different one in the
     * transaction means the account changed meanwhile (a new password), and nothing is made. Left out: not checked.
     */
    readonly stamp?: string | null;
}

/** The account of a sign-in that was ended. */
export interface Ended {
    readonly userId: number;
    readonly username: string;
}

export interface CleanUpResult {
    readonly deleted: number;
    readonly batches: number;
    /** Another program held the lock: the rest waits for the next run. */
    readonly busy: boolean;
}

export interface SessionStore {
    /** The clock of the store, unix ms (the tests set it). */
    now(): number;
    check(token: string): SignedIn | null;
    /** A new sign-in for the account, if it exists, is active and has exactly this username; its token. */
    start(input: StartInput): string | null;
    /** Moves the sign-in to the account's current stamp, if that is `stamp` (after the user changed their own password). */
    keep(token: string, stamp: string): boolean;
    /** Ends the sign-ins of these tokens; each account that had one which still counted, once. */
    end(tokens: readonly string[]): readonly Ended[];
    cleanUp(): CleanUpResult;
}

export type Log = (level: Level, msg: string, fields?: Fields) => void;

const WRITE_TIMEOUT_MS = 2_000;
const RENEW_TIMEOUT_MS = 50;
const CLEANUP_TIMEOUT_MS = 50;
const CLEANUP_BATCH = 500;
/** An ended row that cannot be derived again is kept a day, so a sign-out can still be seen in the table. */
const ENDED_KEEP_MS = 24 * 3_600_000;

const SQLITE_BUSY = 5;
const errcode = (error: unknown): number | undefined => (error as { errcode?: number }).errcode;
/** Whether an error is SQLITE_BUSY: another program held the lock longer than the busy timeout. */
export const isBusy = (error: unknown): boolean => ((errcode(error) ?? 0) & 0xff) === SQLITE_BUSY;

const USER_COLUMNS = 'Id, Username, FirstName, LastName, Role, IsActive, CreatedAt, SecurityStamp, AccentColor';
type Account = UserRow & { readonly AccentColor: string | null };
const userById = (db: Db, id: number): Account | undefined =>
    get(db, `SELECT ${USER_COLUMNS} FROM Users WHERE Id = ?`, int(id)) as Account | undefined;
const sessionById = (db: Db, id: string): SessionRow | undefined =>
    get(db, 'SELECT * FROM Sessions WHERE Id = ?', id) as SessionRow | undefined;

function answer(row: SessionRow, user: Account, token: string): SignedIn {
    return {
        sid: row.Id,
        userId: user.Id,
        username: user.Username,
        name: displayName(user),
        role: ROLES[user.Role] ?? String(user.Role), // an unknown number as the C# enum writes it
        createdAt: user.CreatedAt,
        persistent: row.Persistent === 1,
        csrf: csrfToken(token),
        accent: accentOf(user.AccentColor),
    };
}

// The check, on an open connection: the row by the token's hash, the account as it is now, the renewal if due.
function checkOn(db: Db, token: string, now: number): SignedIn | null {
    const row = sessionById(db, sessionId(token));
    if (row === undefined) return null;
    const user = userById(db, row.UserId);
    if (user === undefined || !counts(row, user, now)) return null;
    if (renewDue(row, now)) {
        run(db, `PRAGMA busy_timeout = ${RENEW_TIMEOUT_MS}`);
        try {
            run(db, 'UPDATE Sessions SET RenewedAt = ?, ExpiresAt = max(ExpiresAt, ?) WHERE Id = ? AND EndedAt IS NULL AND ExpiresAt > ?',
                int(now), int(now + lifeMs(row.Persistent === 1)), row.Id, int(now));
        } catch (error) {
            if (!isBusy(error)) throw error;
        }
    }
    return answer(row, user, token);
}

function insert(db: Db, id: string, user: UserRow, persistent: boolean, now: number): void {
    run(db, 'INSERT INTO Sessions (Id, UserId, UserCreatedAt, Stamp, Persistent, CreatedAt, ExpiresAt, RenewedAt, EndedAt, Bridged) '
        + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0)',
        id, int(user.Id), user.CreatedAt, user.SecurityStamp ?? '', int(persistent ? 1 : 0), int(now),
        int(now + lifeMs(persistent)), int(now));
}

// The cap: beyond MAX_LIVE_PER_USER live sign-ins of the account, the least recently renewed end. The one just made
// is never among them.
function cap(db: Db, userId: number, newId: string, now: number): void {
    run(db, 'UPDATE Sessions SET EndedAt = ? WHERE Id IN (SELECT Id FROM Sessions WHERE UserId = ? AND Id <> ? AND EndedAt IS NULL '
        + 'AND ExpiresAt > ? ORDER BY RenewedAt DESC, CreatedAt DESC, Id DESC LIMIT -1 OFFSET ?)',
        int(now), int(userId), newId, int(now), int(MAX_LIVE_PER_USER - 1));
}

function endIds(db: Db, ids: readonly string[], now: number): number {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return 0;
    return run(db, `UPDATE Sessions SET EndedAt = ? WHERE Id IN (${unique.map(() => '?').join(', ')}) AND EndedAt IS NULL`,
        int(now), ...unique);
}

// When the first sign-in was made here (INSERT OR IGNORE: later ones never move it). Only a release with .NET reads it: after a
// step back to one (updater, rollback --keep-data) it takes no .AspNetCore.Cookies sign-in issued later than this.
function noOldCookiesFrom(db: Db, now: number): void {
    run(db, 'INSERT OR IGNORE INTO NodeState (Key, Value) VALUES (?, ?)', BRIDGE_UNTIL_KEY, String(now));
}

/**
 * A new sign-in, on a connection inside its BEGIN IMMEDIATE (the caller commits): the token, or null when the account
 * is gone, suspended, has another username or (input.stamp given) another stamp. Used by start and by the sign-in page,
 * which writes LastLoginAt and the activity row in the same transaction (#65 step 8h).
 */
export function startIn(db: Db, { userId, username, persistent, replaces, login, stamp }: StartInput, now: number): string | null {
    const user = userById(db, userId);
    if (user === undefined || user.IsActive !== 1 || user.Username !== username) return null;
    if (stamp !== undefined && (stamp ?? '') !== (user.SecurityStamp ?? '')) return null;
    const token = newToken();
    const id = sessionId(token);
    endIds(db, replaces.map(sessionId), now);
    insert(db, id, user, persistent, now);
    cap(db, user.Id, id, now);
    noOldCookiesFrom(db, now);
    // The push of a sign-in commits with the session, or neither does; the sender sends it (notify/).
    if (login === true) enqueue(db, 'notice', 'login', toJson({ user: displayName(user) }, 'default'), now);
    return token;
}

// Deleted by the clean-up: rows that cannot be derived again once they ended a day ago or expired 31 days ago, and
// bridged rows (made from an old cookie by a release with .NET, which gives the same token again) only when both their expiry and their end lie 31 days back,
// so a tombstone outlives every copy of the old cookie.
const CLEANUP_SQL = 'DELETE FROM Sessions WHERE Id IN (SELECT Id FROM Sessions WHERE '
    + '(Bridged = 0 AND (EndedAt < ? OR ExpiresAt < ?)) '
    + 'OR (Bridged <> 0 AND ExpiresAt < ? AND (EndedAt IS NULL OR EndedAt < ?)) '
    + `LIMIT ${CLEANUP_BATCH})`;

export function createSessionStore(file: string, options: { now?: () => number } = {}): SessionStore {
    const clock = options.now ?? Date.now;
    const using = <T>(timeoutMs: number, body: (db: Db) => T): T => {
        const db = openDb(file, { timeoutMs });
        try {
            return body(db);
        } finally {
            db.close();
        }
    };

    return {
        now: clock,

        check: (token) => {
            const now = clock();
            return using(WRITE_TIMEOUT_MS, (db) => checkOn(db, token, now));
        },

        start: (input) => {
            const now = clock();
            return using(WRITE_TIMEOUT_MS, (db) => withImmediate(db, () => startIn(db, input, now), 0));
        },

        keep: (token, stamp) => {
            const now = clock();
            return using(WRITE_TIMEOUT_MS, (db) => withImmediate(db, () => {
                const row = sessionById(db, sessionId(token));
                if (row === undefined || row.EndedAt !== null || row.ExpiresAt <= now) return false;
                // The stamp given must be the account's current one: a later change by somebody else wins.
                if (!isSameAccount({ UserCreatedAt: row.UserCreatedAt, Stamp: stamp }, userById(db, row.UserId))) return false;
                run(db, 'UPDATE Sessions SET Stamp = ? WHERE Id = ?', stamp, row.Id);
                return true;
            }, 0));
        },

        end: (tokens) => {
            if (tokens.length === 0) return [];
            const now = clock();
            return using(WRITE_TIMEOUT_MS, (db) => withImmediate(db, () => {
                const ids = tokens.map(sessionId), ended = new Map<number, string>();
                for (const id of ids) {
                    const row = sessionById(db, id), user = row === undefined ? undefined : userById(db, row.UserId);
                    if (row !== undefined && counts(row, user, now)) ended.set(row.UserId, user.Username);
                }
                endIds(db, ids, now);
                return [...ended].map(([userId, username]) => ({ userId, username }));
            }, 0));
        },

        cleanUp: () => {
            const now = clock();
            let deleted = 0;
            let batches = 0;
            try {
                using(CLEANUP_TIMEOUT_MS, (db) => {
                    for (;;) {
                        const removed = withImmediate(db, () => run(db, CLEANUP_SQL, int(now - ENDED_KEEP_MS), int(now - KEEP_ROWS_MS),
                            int(now - KEEP_ROWS_MS), int(now - KEEP_ROWS_MS)), 0);
                        deleted += removed;
                        batches += 1;
                        if (removed < CLEANUP_BATCH) break;
                    }
                });
            } catch (error) {
                if (!isBusy(error)) throw error;
                return { deleted, batches, busy: true };
            }
            return { deleted, batches, busy: false };
        },
    };
}

/** How often the clean-up runs: first a minute after the start, then every hour. */
export interface CleanUpTimes {
    readonly firstMs: number;
    readonly everyMs: number;
}
export const CLEANUP_TIMES: CleanUpTimes = { firstMs: 60_000, everyMs: 3_600_000 };

/** Runs the clean-up on its timers, which never keep the process alive; the function stops them. */
export function scheduleCleanUp(store: SessionStore, log: Log, times: CleanUpTimes = CLEANUP_TIMES): () => void {
    const once = (): void => {
        try {
            const { deleted, batches, busy } = store.cleanUp();
            if (deleted > 0 || busy) log(busy ? 'warn' : 'info', busy ? 'session clean-up stopped: the database is busy' : 'sessions cleaned up',
                { event: 'sessions-cleaned', deleted, batches });
        } catch (error) {
            log('error', 'session clean-up failed', { event: 'sessions-cleaned', error: errorText(error) });
        }
    };
    let every: NodeJS.Timeout | undefined;
    const first = setTimeout(() => {
        once();
        every = setInterval(once, times.everyMs);
        every.unref();
    }, times.firstMs);
    first.unref();
    return () => {
        clearTimeout(first);
        if (every !== undefined) clearInterval(every);
    };
}

/**
 * The store of the database file, or null (the session routes then answer 503) when there is no
 * file, or no Sessions table in it (a database the migrator has not brought to m0003). Logs why once, here, and warns
 * when the file is not in WAL mode, in which every write of another program would block the reads.
 */
export function openSessionStore(file: string | undefined, log: Log, options: { now?: () => number } = {}): SessionStore | null {
    if (file === undefined) {
        log('error', 'no database file: the session routes answer 503', { event: 'sessions-unavailable' });
        return null;
    }
    if (!existsSync(file)) {
        log('error', 'the database file does not exist: the session routes answer 503', { event: 'sessions-unavailable', file });
        return null;
    }
    let db: Db | undefined;
    try {
        db = openDb(file, { timeoutMs: WRITE_TIMEOUT_MS });
        const journalMode = String(scalar(db, 'PRAGMA journal_mode'));
        if (journalMode !== 'wal') log('warn', 'the database is not in WAL mode', { event: 'journal-mode', journalMode, file });
        const tables = Number(scalar(db, "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name IN ('Sessions', 'NodeState', 'Users')"));
        if (tables !== 3) {
            log('error', 'the database has no Sessions table: the session routes answer 503', { event: 'sessions-unavailable', file });
            return null;
        }
    } catch (error) {
        log('error', 'the database cannot be read: the session routes answer 503', { event: 'sessions-unavailable', file, error: errorText(error) });
        return null;
    } finally {
        db?.close();
    }
    return createSessionStore(file, options);
}
