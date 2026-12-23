// GET /health (#65 step 12, PR 12b-1): what the updater, the deployer, install.sh and the pages ask. A server that cannot
// reach its database never answers 200, so an update to it is taken back. ?node=1, with which the installed updaters ask,
// answers the same: there is one process now.
import type { Hono } from 'hono';
import { get, openDb } from '../db/sqlite.ts';
import type { DbAccess } from '../lib/db-access.ts';
import { isBusy } from '../signin/store.ts';

/** Whether the file is there and is a database; one that another program has locked is. Never waits for the lock. */
export function reachable(file: string): boolean {
    try {
        const db = openDb(file, { readOnly: true, timeoutMs: 0 });
        try {
            get(db, 'SELECT count(*) FROM sqlite_schema');
            return true;
        } finally {
            db.close();
        }
    } catch (error) {
        return isBusy(error);
    }
}

export function registerHealth(app: Hono, db: DbAccess | null): void {
    app.get('/health', (c) => {
        const healthy = db !== null && reachable(db.file);
        return c.body(healthy ? 'Healthy' : 'Database unavailable', healthy ? 200 : 503,
            { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    });
}
