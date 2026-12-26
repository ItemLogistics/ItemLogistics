// The same test on both databases (#50): on a SQLite file always, on PostgreSQL when tests/postgres/run.sh started one.
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { run, type Db } from '../src/db/db.ts';
import { openDb } from '../src/db/open.ts';
import type { At } from '../src/db/place.ts';
import { currentDb, tempFolder } from './db-helpers.ts';
import { onPostgres, ourDatabase } from './postgres-helpers.ts';

/** A new database with our tables, and what openDb takes for it. */
export const NEW: Readonly<Record<'sqlite' | 'postgres', (t: TestContext) => At>> = {
    sqlite: (t) => { const file = join(tempFolder(t), 'inventory.db'); currentDb(file, false); const db = openDb(file); run(db, 'PRAGMA journal_mode = WAL'); db.close(); return file; },
    postgres: (t) => ourDatabase(t).place,
};
export function onBoth(name: string, body: (at: At, open: (options?: { readOnly?: boolean; timeoutMs?: number }) => Db) => void | Promise<void>): void {
    for (const kind of ['sqlite', 'postgres'] as const) test(`${name} (${kind})`, kind === 'postgres' ? onPostgres : {}, async (t) => {
        const at = NEW[kind](t), opened: Db[] = [];
        try {
            await body(at, (options) => { const db = openDb(at, options); opened.push(db); return db; });
        } finally { for (const db of opened) db.close(); }
    });
}
