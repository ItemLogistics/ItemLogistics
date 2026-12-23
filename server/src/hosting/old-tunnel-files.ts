// What the tunnels of earlier releases left in the data folder: the program cloudflared (tools/), also half of a download,
// the key files of Serveo, and the host key of serveo.net that ssh noted for the service account, whose home is the data
// folder. Removed at the start, by these names only. A link is never followed, and a folder goes only when it is empty.
// The public base URL is the admin's own setting and stays; while it names a tunnel, every start says so.
import { lstatSync, readdirSync, readFileSync, rmdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { openDb } from '../db/sqlite.ts';
import { setting } from '../lib/settings.ts';
import { errorText } from '../log.ts';
import { PUBLIC_BASE_URL_KEY } from '../signin/reset-mail.ts';
import type { Log } from '../signin/store.ts';

const KEYS = ['serveo_ed25519', 'serveo_ed25519.pub', 'serveo_key'];
/** cloudflared, or a download that was cut off: cloudflared.<uuid>, with or without its hyphens */
const PROGRAM = /^cloudflared(\.[0-9a-f]{8}(-?[0-9a-f]{4}){3}-?[0-9a-f]{12})?$/;
/** A known_hosts with nothing but serveo.net in it */
const ONLY_SERVEO = /^(serveo\.net[ ,][^\n]*\n)+$/;

/** The hosts under which the tunnels gave out addresses */
const TUNNEL_HOST = /\.(loca\.lt|serveousercontent\.com|serveo\.net|trycloudflare\.com)\.?$/;

const stat = (path: string) => lstatSync(path, { throwIfNoEntry: false });
const isFolder = (path: string): boolean => stat(path)?.isDirectory() === true;

function* found(dataDir: string): Generator<string> {
    yield* KEYS;
    if (isFolder(join(dataDir, 'tools')))
        for (const name of readdirSync(join(dataDir, 'tools'))) if (PROGRAM.test(name)) yield join('tools', name);
    const hosts = join('.ssh', 'known_hosts');
    if (isFolder(join(dataDir, '.ssh')) && stat(join(dataDir, hosts))?.isFile() && ONLY_SERVEO.test(readFileSync(join(dataDir, hosts), 'utf8'))) yield hosts;
}

/** Removes them, with one line when there were any. What cannot be removed is a warning; the start goes on. */
export function removeTunnelFiles(dataDir: string, log: Log): void {
    const removed: string[] = [];
    try {
        for (const name of found(dataDir)) {
            if (!stat(join(dataDir, name))?.isFile()) continue;
            unlinkSync(join(dataDir, name));
            removed.push(name);
        }
        for (const folder of ['tools', '.ssh'])
            if (removed.some((name) => name.startsWith(`${folder}/`)) && readdirSync(join(dataDir, folder)).length === 0) rmdirSync(join(dataDir, folder));
    } catch (error) {
        log('warn', 'files of the tunnels of an earlier release could not be removed', { event: 'tunnel-files', folder: dataDir, error: errorText(error) });
    }
    if (removed.length > 0) log('info', 'the files of the tunnels of an earlier release are removed', { event: 'tunnel-files', files: removed.join(', ') });
}

/** The host of an address that a tunnel gave out, else null. */
export function tunnelHost(address: string | null | undefined): string | null {
    const host = URL.parse((address ?? '').trim())?.hostname ?? '';
    return TUNNEL_HOST.test(host) ? host : null;
}

/** One warning while the public base URL still names a tunnel. An error in it is a warning too; the start goes on. */
export function reportTunnelAddress(file: string, log: Log): void {
    try {
        const db = openDb(file, { readOnly: true, timeoutMs: 2_000 });
        try {
            const host = tunnelHost(setting(db, PUBLIC_BASE_URL_KEY));
            if (host !== null) log('warn', 'the Public Base URL is the address of a tunnel, which this release no longer opens: unless a tunnel of your own serves it, enter the new address in Settings > General, as links in emails start with it', { event: 'tunnel-address', host });
        } finally {
            db.close();
        }
    } catch (error) {
        log('warn', 'the Public Base URL cannot be read', { event: 'tunnel-address', error: errorText(error) });
    }
}
