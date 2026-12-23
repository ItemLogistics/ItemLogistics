// What the .NET app keeps in memory and has to read again after a save of the Settings page (#65 step 11): it is told by the
// header X-Internal-Reload of an answer it forwards, and takes it off before the visitor gets the answer.
//   timezone   the time zone was changed: read it again
//   tunnels    tunnels were switched off: stop a running one, before the answer goes on
//   updates    the update check was switched off: take the notice about a newer version away
//
// The signal does not hang on one answer. The visitor, or a proxy in front, may have given up a long request (a restore) by the time
// it ends, and then nobody would see its header. So a value asked for waits here, and every forwarded answer carries it until one
// was sent completely ('finish' of the server's response). Two of them may tell the same, which does no harm. Whether tunnels
// are still switched off is looked up before each sending: switched on again meanwhile, the value is dropped.
import type { ServerResponse } from 'node:http';
import type { Context, Hono } from 'hono';
import type { DbAccess } from './db-access.ts';
import { switchOn } from './settings.ts';

export const RELOAD_HEADER = 'X-Internal-Reload';
export type ReloadValue = 'timezone' | 'tunnels' | 'updates';
/** The switch of the tunnels on the tab "General" (InternetSwitches.Tunnels) */
export const TUNNELS_KEY = 'privacy.tunnels';

// Each value with the number of its last asking, so an answer sent before that does not take it away
const waiting = new Map<ReloadValue, number>();
let asked = 0;

/** Called after the commit of what the .NET app has to read. */
export function askReload(value: ReloadValue): void {
    waiting.set(value, ++asked);
}

export const waitingReloads = (): ReloadValue[] => [...waiting.keys()];

/** Whether tunnels may still not run; null while the database cannot be read (then the value waits for the next answer). */
function tunnelsOff(db: DbAccess | null): boolean | null {
    try {
        return db === null ? null : !db.read((d) => switchOn(d, TUNNELS_KEY));
    } catch {
        return null;
    }
}

function due(db: DbAccess | null): Map<ReloadValue, number> {
    const now = new Map(waiting);
    if (now.has('tunnels')) {
        const off = tunnelsOff(db);
        if (off !== true) now.delete('tunnels');
        if (off === false) waiting.delete('tunnels');
    }
    return now;
}

/** Adds the waiting values to every answer the .NET app forwards; it does not look for them on /internal/. */
export function registerReload(app: Hono, db: DbAccess | null): void {
    app.use('*', async (c: Context, next) => {
        await next();
        if (waiting.size === 0 || c.req.path.startsWith('/internal/')) return;
        const sent = due(db);
        if (sent.size === 0) return;
        const own = (c.res.headers.get(RELOAD_HEADER) ?? '').split(',').map((v) => v.trim()).filter((v) => v !== '');
        c.header(RELOAD_HEADER, [...new Set([...own, ...sent.keys()])].join(', '));
        const outgoing = (c.env as { outgoing?: ServerResponse } | undefined)?.outgoing;
        outgoing?.once('finish', () => {
            for (const [value, number] of sent) if (waiting.get(value) === number) waiting.delete(value);
        });
    });
}
