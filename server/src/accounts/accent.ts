// The accent colour of an account (#199): one of seven, chosen under "My Account" (pages/account.ts) and kept in
// Users.AccentColor, so that it goes with the account to every device. The colours themselves are in
// wwwroot/css/accents.css; here are their keys, the one list a choice is checked against. NULL in the database is petrol,
// and so is a value this release does not know. A choice does not touch the security stamp, so it signs nobody out.
import { int, run, type Db } from '../db/sqlite.ts';

export const ACCENTS = ['petrol', 'blue', 'violet', 'berry', 'copper', 'green', 'slate'] as const;
export type Accent = (typeof ACCENTS)[number];
export const DEFAULT_ACCENT = 'petrol' as const;

/** The colour with exactly this key, or null. */
export const accentNamed = (key: unknown): Accent | null => ACCENTS.find((accent) => accent === key) ?? null;

/** What is stored for an account, as the colour to show. */
export const accentOf = (stored: unknown): Accent => accentNamed(stored) ?? DEFAULT_ACCENT;

/** Writes the choice of one account, in the caller's transaction; false when it is gone or suspended. */
export const saveAccent = (db: Db, userId: number, accent: Accent): boolean =>
    run(db, 'UPDATE Users SET AccentColor = ? WHERE Id = ? AND IsActive = 1', accent === DEFAULT_ACCENT ? null : accent, int(userId)) === 1;
