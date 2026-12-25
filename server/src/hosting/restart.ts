// POST /api/admin/restart (#65 step 12, PR 12g): "Restart Service" on the Settings page, for admins. The server ends in
// order, as after a SIGTERM, and systemd starts it again (Restart=always). Where systemd did not start it, nothing would:
// 409. The front has checked the sign-in, the role and the token.
import type { Hono } from 'hono';
import { eventOrWarning, THE_SERVER } from '../audit/events.ts';
import { whoOf } from '../audit/who.ts';
import { empty } from '../lib/answers.ts';
import type { DbAccess } from '../lib/db-access.ts';
import type { Log } from '../signin/store.ts';
import { roles } from '../visitor.ts';

/** Time for the answer to reach the page, which then waits until the server is back. */
const DELAY_MS = 800;
/** The most the restart waits for its entry in the audit history: a database that hangs may be the reason for it. */
const ENTRY_MS = 2_000;

/** The ordered stop of front/start.ts hangs on the signal. */
const endThisProcess = (): void => void process.kill(process.pid, 'SIGTERM');

/** supervised: whether systemd started the server (lib/app-info.ts). stop: the tests set their own. */
export function registerRestart(app: Hono, db: DbAccess | null, supervised: boolean, log: Log, stop: () => void = endThisProcess): void {
    app.post('/api/admin/restart', async (c) => {
        if (!(roles(c) ?? []).includes('Admin')) return empty(c, 403);
        if (!supervised) return empty(c, 409);
        log('info', 'restart asked for on the Settings page', { event: 'restart' });
        if (db !== null) await eventOrWarning(db, whoOf(c), { action: 'RestartRequested', about: THE_SERVER }, log, ENTRY_MS);
        setTimeout(stop, DELAY_MS);
        return empty(c, 200);
    });
}
