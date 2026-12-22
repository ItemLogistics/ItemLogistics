// POST /internal/pause {"on": true} or {"on": false} (#65 step 10): the .NET app holds every write through DbAccess.write
// (lib/db-access.ts) back while it restores a backup (DatabaseBackup.RestoreAsync), all stock changes among them, so no booking
// gets lost between the safety copy and the restored data. Writers with a connection of their own go on: the sign-ins
// (signin/store.ts), the notification sender and its clean-up (notify/). 200 without a body once no held write is under way, 400
// for any other body. It needs no database, so it works while the live file is damaged. The hold ends by itself after
// HOLD_MS. Until step 11, when the restore moves here.
import type { Hono } from 'hono';
import { empty } from '../lib/answers.ts';
import { holdWrites, releaseWrites } from '../lib/db-access.ts';

export const PAUSE_PATH = '/internal/pause';
export const HOLD_MS = 5 * 60_000;

export function registerPauseRoute(app: Hono, holdMs = HOLD_MS): void {
    app.post(PAUSE_PATH, async (c) => {
        let body: unknown;
        try {
            body = await c.req.json();
        } catch {
            return empty(c, 400);
        }
        const on = typeof body === 'object' && body !== null ? (body as Record<string, unknown>)['on'] : undefined;
        if (typeof on !== 'boolean') return empty(c, 400);
        if (on) holdWrites(holdMs);
        else releaseWrites();
        return empty(c, 200);
    });
}
