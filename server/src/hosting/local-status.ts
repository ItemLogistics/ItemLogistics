// The local API of the hosting (#65 step 12, PR 12g): the key file that lets the programs of this computer in, and
// GET /api/local/status, which tells them under which address the server is reached and what the tunnel does. No sign-in:
// the request has to come from this computer and with the key (accounts/local-key.ts), else 403.
import { randomBytes } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Hono } from 'hono';
import { LOCAL_KEY_FILE, LOCAL_KEY_HEADER, localKeyFits, readLocalKey } from '../accounts/local-key.ts';
import { empty, ok } from '../lib/answers.ts';
import type { DbAccess } from '../lib/db-access.ts';
import { errorText } from '../log.ts';
import { requestShell } from '../pages/context.ts';
import type { Log } from '../signin/store.ts';
import type { HostState } from './host-state.ts';

/**
 * Makes the key file when it is missing or does not hold a key, readable for this user only; a key that is there stays. When
 * that does not work, one warning: the local API stays closed, everything else works.
 */
export function makeLocalKey(dataDir: string, log: Log): void {
    if (readLocalKey(dataDir) !== null) return;
    const file = join(dataDir, LOCAL_KEY_FILE);
    const draft = `${file}.new`;
    try {
        mkdirSync(dataDir, { recursive: true });
        rmSync(draft, { force: true });
        const fd = openSync(draft, 'wx', 0o600);
        try {
            writeFileSync(fd, randomBytes(32).toString('hex').toUpperCase());
            fsyncSync(fd);
        } finally {
            closeSync(fd);
        }
        renameSync(draft, file);
    } catch (error) {
        try {
            rmSync(draft, { force: true });
        } catch {
            // what stood in the way still does
        }
        log('warn', 'the local API (reset-admin-password.sh) is closed, its key file could not be made', { file, error: errorText(error) });
    }
}

/**
 * The address of this computer in its network: the one the system would send from to the internet, "localhost" when it has no
 * way there. Naming the other end of a UDP socket sends nothing.
 */
export function networkAddress(): Promise<string> {
    return new Promise((resolve) => {
        const socket = createSocket('udp4');
        const done = (address: string): void => {
            socket.close();
            resolve(address);
        };
        socket.once('error', () => done('localhost'));
        // Node gives an error to this function too, which its types do not say
        socket.connect(80, '8.8.8.8', (error?: Error) => done(error ? 'localhost' : socket.address().address));
    });
}

/** The key is in the folder of the database file. The front says in the shell context which address the request came from. */
export function registerLocalStatus(app: Hono, db: DbAccess | null, host: HostState, address: () => Promise<string> = networkAddress): void {
    app.get('/api/local/status', async (c) => {
        if (db === null) return empty(c, 503);
        if (!localKeyFits(requestShell(c).client, c.req.header(LOCAL_KEY_HEADER), dirname(db.file))) return empty(c, 403);
        const { state, url } = host.tunnel();
        return ok(c, { networkUrl: `http://${await address()}:${host.app.httpPort}`, tunnelState: state, tunnelUrl: url });
    });
}
