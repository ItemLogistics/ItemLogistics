// What an uploaded file must have to be a backup of this app (`migrate --for-restore`), looked at once PRAGMA
// integrity_check found it intact and before its tables are brought up to date, which would make an empty file one too.
import { scalar, type Db } from './sqlite.ts';

/**
 * Why the file is no backup, or null: it lacks the table of the items, or a user, as nobody could sign in then. A table
 * that is missing or cannot be read is a finding, not a crash.
 */
export function notABackup(db: Db): string | null {
    try {
        scalar(db, 'SELECT count(*) FROM InventoryItems');
        return scalar(db, 'SELECT count(*) FROM Users') === 0 ? 'the backup has no user, so nobody could sign in' : null;
    } catch (error) {
        return `not a database of this app: ${(error as Error).message}`;
    }
}

/** Whether the file has the table of the locations; an older one gets it, with new ids, when it is brought up to date. */
export const hasLocations = (db: Db): boolean =>
    scalar(db, "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'Locations'") === 1;
