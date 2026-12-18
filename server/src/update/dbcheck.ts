// The integrity check of a backup set's database (docs/offline-updates.md, section 4.4, step 4): the set keeps the
// exact bytes of inventory.db and its -wal and -journal, so a restore gives back what was there; a scratch copy of
// them in the set's folder (root 0700) is opened with node:sqlite, checkpointed and checked with
// PRAGMA integrity_check, then removed. SQLite never opens the live database as root. The database was written by the
// service user, so it is opened in defensive mode, without trusting its schema and with cell size checks.
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { copyHashed } from './files.ts';

/** The files a check needs, of those the set holds: -shm is rebuilt by SQLite, a -journal is rolled back. */
const CHECKED = ['inventory.db', 'inventory.db-wal', 'inventory.db-journal'];

/** Null when the copy of the database in dir is sound (or there is none), else what SQLite reports (shortened). */
export async function checkDatabaseCopy(dir: string, names: readonly string[]): Promise<string | null> {
    if (!names.includes('inventory.db')) return null;
    const scratch = join(dir, '.check');
    await rm(scratch, { recursive: true, force: true });
    await mkdir(scratch, { mode: 0o700 });
    try {
        for (const name of CHECKED.filter((n) => names.includes(n))) await copyHashed(join(dir, name), join(scratch, name), 0o600);
        const db = new DatabaseSync(join(scratch, 'inventory.db'), { defensive: true, allowExtension: false });
        try {
            for (const pragma of ['trusted_schema = OFF', 'cell_size_check = ON', 'wal_checkpoint(TRUNCATE)']) {
                db.prepare(`PRAGMA ${pragma}`).all();
            }
            const said = db.prepare('PRAGMA integrity_check(20)').all().map((row) => String(Object.values(row)[0]));
            return said.length === 1 && said[0] === 'ok' ? null : said.slice(0, 5).join('; ').slice(0, 400);
        } finally {
            db.close();
        }
    } catch (error) {
        return (error as Error).message.slice(0, 400);
    } finally {
        await rm(scratch, { recursive: true, force: true });
    }
}
