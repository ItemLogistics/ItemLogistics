// GET /health (#65 step 12, PR 12b-1): what the updater, the deployer, install.sh and the pages ask. A server that cannot
// reach its database never answers 200, so an update to it is taken back. ?node=1, with which the installed updaters ask,
// answers the same: there is one process now. With PostgreSQL (#50) it is the state of the connection that holds the server's lock, so nothing is asked and nothing waited for.
import type { Hono } from 'hono';
import { hasTable, isBusy } from '../db/db.ts';
import { openDb } from '../db/open.ts';
import { placeAt, type At } from '../db/place.ts';
import { holdsDatabase } from '../db/postgres/server-lock.ts';
import type { DbAccess } from '../lib/db-access.ts';

/** Whether the database can be read; a file that is not there or is none cannot, and one that another program has locked is. Never waits for the lock. */
export function reachable(at: At): boolean {
    const holds = placeAt(at).kind === 'postgres' ? holdsDatabase() : null;
    if (holds !== null) return holds;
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

export const healthAnswer = (healthy: boolean): Response => new Response(healthy ? 'Healthy' : 'Database unavailable',
    { status: healthy ? 200 : 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });

export function registerHealth(app: Hono, db: DbAccess | null): void {
    app.get('/health', () => healthAnswer(db !== null && reachable(db.place)));
}
