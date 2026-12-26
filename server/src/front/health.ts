// GET /health (#65 step 12, PR 12b-1): what the updater, the deployer, install.sh and the pages ask. A server that cannot
// reach its database never answers 200, so an update to it is taken back. ?node=1, with which the installed updaters ask,
// answers the same: there is one process now.
import type { Hono } from 'hono';
import { hasTable, isBusy } from '../db/db.ts';
import { openDb } from '../db/open.ts';
import type { At } from '../db/place.ts';
import type { DbAccess } from '../lib/db-access.ts';

/** Whether the database can be read; a file that is not there or is none cannot, and one that another program has locked is. Never waits for the lock. */
export function reachable(at: At): boolean {
    try {
        const db = openDb(at, { readOnly: true, timeoutMs: 0 });
        try {
            // A file is only read with the first question: without it one that is no database would do. The answer does not matter
            hasTable(db, 'Users');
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
        const healthy = db !== null && reachable(db.place);
        return c.body(healthy ? 'Healthy' : 'Database unavailable', healthy ? 200 : 503,
            { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    });
}
