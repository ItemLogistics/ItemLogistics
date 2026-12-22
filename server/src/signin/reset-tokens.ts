// The rows of PasswordResetTokens (#65 step 8i), written by Node only since 8i: one per link, its raw code (base64url
// of 32 random bytes) only in the mail, the row holding the upper-case hex SHA-256 of it, valid 30 minutes, ended by
// UsedAt. Dates in EF's text form (sqlite.ts efDate), so a compare with ExpiresAt is EF's text compare.
import { createHash, randomBytes } from 'node:crypto';
import { efDate, get, int, run, type Db } from '../db/sqlite.ts';

export const TOKEN_LIFETIME_MS = 30 * 60_000;

export const tokenHash = (raw: string): string => createHash('sha256').update(raw, 'utf8').digest('hex').toUpperCase();

/** SignInRules.NewStamp: 16 random bytes as upper-case hex. */
export const newStamp = (): string => randomBytes(16).toString('hex').toUpperCase();

/** In one transaction (the caller's): ends the user's open links and writes a new one; the raw code for the mail. */
export function issueToken(db: Db, userId: number, now: number): string {
    const at = efDate(new Date(now));
    run(db, 'UPDATE PasswordResetTokens SET UsedAt = ? WHERE UserId = ? AND UsedAt IS NULL', at, int(userId));
    const raw = randomBytes(32).toString('base64url');
    run(db, 'INSERT INTO PasswordResetTokens (UserId, TokenHash, ExpiresAt, CreatedAt, UsedAt) VALUES (?, ?, ?, ?, NULL)',
        int(userId), tokenHash(raw), efDate(new Date(now + TOKEN_LIFETIME_MS)), at);
    return raw;
}

/** Whether the code names an open, unexpired link of an active user (a read; the use decides again in useToken). */
export const isOpen = (db: Db, raw: string, now: number): boolean =>
    get(db, `SELECT 1 FROM PasswordResetTokens t JOIN Users u ON u.Id = t.UserId
        WHERE t.TokenHash = ? AND t.UsedAt IS NULL AND t.ExpiresAt > ? AND u.IsActive = 1 LIMIT 1`, tokenHash(raw), efDate(new Date(now))) !== undefined;

/** The account a link was used for. */
export interface ResetDone {
    readonly userId: number;
    readonly username: string;
}

/**
 * In one transaction (the caller's BEGIN IMMEDIATE, so nothing changes between its statements): if the link is still
 * open and its user active, marks the link used and writes the new hash, a new stamp (every session ends at its next
 * check) and the PasswordResetCompleted row. null: the link was used or ended meanwhile, or its user is suspended;
 * nothing is written.
 */
export function useToken(db: Db, raw: string, passwordHash: string, now: number): ResetDone | null {
    const at = efDate(new Date(now));
    const hash = tokenHash(raw);
    const row = get(db, `SELECT t.UserId, u.Username FROM PasswordResetTokens t JOIN Users u ON u.Id = t.UserId
        WHERE t.TokenHash = ? AND t.UsedAt IS NULL AND t.ExpiresAt > ? AND u.IsActive = 1`, hash, at);
    if (row === undefined) return null;
    if (run(db, 'UPDATE PasswordResetTokens SET UsedAt = ? WHERE TokenHash = ? AND UsedAt IS NULL AND ExpiresAt > ?', at, hash, at) !== 1) return null;
    const userId = Number(row['UserId']);
    const username = String(row['Username']);
    run(db, 'UPDATE Users SET PasswordHash = ?, SecurityStamp = ? WHERE Id = ?', passwordHash, newStamp(), int(userId));
    run(db, `INSERT INTO ActivityLogs (UserId, Username, Action, EntityType, EntityId, Details, Timestamp)
        VALUES (?, ?, 'PasswordResetCompleted', NULL, NULL, 'Password reset via emailed link', ?)`, int(userId), username, at);
    return { userId, username };
}
