// Switching a certificate into the app (docs/offline-updates.md, section 7.2; docs/https-local-ca.md): the app's
// manual HTTPS mode (hosting/settings.ts) loads <data>/https.pfx with the password https.cert.password at its start. So,
// with the update lock held by the caller and the app's database made by its first start:
//   1. stop the app;
//   2. keep the old https.pfx as https.pfx.prev and write the new one, and ca.crt (each under a temporary name made
//      with O_EXCL|O_NOFOLLOW in the data folder, handed to the service user, synced, renamed into place; a link or
//      anything but a regular file at either name refuses before the stop);
//   3. `runuser -u itemlogistics -- <current>/node/node <current>/node/server.mjs https use-local` sets the settings
//      as the service user (src/https-cli.ts), never as root. With PostgreSQL (database.ts) systemd starts it in a unit of its own,
//      which gets the address and the password from database.env and reaches the database whatever the caller's unit may;
//   4. start the app; a TLS probe on 127.0.0.1:<https port> must see the new certificate's fingerprint.
// If any of 2 to 4 fails, what changed goes back, each step on its own: the old files, the old settings (`https
// restore`; a PostgreSQL that is away is tried again for up to 2 minutes), start, health. Only an unreadable reply of
// use-local leaves the app stopped (its old settings are unknown); for a request from the browser web-run.ts starts it then.
import { connect } from 'node:tls';
import { X509Certificate } from 'node:crypto';
import { rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { CertContext } from './cert-args.ts';
import { CertRefused } from './cert-store.ts';
import { databaseOf, type Database } from './database.ts';
import { createNew, lstatOrNull, openForReading, syncDir, type Owner } from './files.ts';
import { printable } from './log.ts';
import { SERVICE_USER, type Layout } from './paths.ts';
import {
    ASK_MS, crashed, runApart, runAsService, servicePort, settingIn, startTimeout, startWatched, stopService, systemctl, waitHealthy, type Result, type Systemctl,
} from './service.ts';
import { UpdateRefused } from './verify.ts';

/** The settings `https use-local` reports (server/src/https-cli.ts; the updater bundle takes no code from outside). */
const HTTPS_KEYS = ['https.enabled', 'https.mode', 'https.port', 'https.cert.password'];

/** A switch that failed after the stop of the app; the message says what failed and how the way back went. */
export class SwitchFailed extends Error {
    /** The earlier certificate and settings are back and the app is healthy. */
    readonly back: boolean;
    /** The app had been started with the new certificate. */
    readonly started: boolean;
    /** What refused it right after the stop (afterStop). */
    readonly refusal: UpdateRefused | null;
    constructor(message: string, { back, started, refusal }: Pick<SwitchFailed, 'back' | 'started' | 'refusal'>) {
        super(message);
        this.back = back;
        this.started = started;
        this.refusal = refusal;
    }
}

export interface SwitchIn {
    /** The new https.pfx: leaf, its key and the chain, no password. */
    readonly pfx: Buffer;
    /** The leaf certificate in it (DER). */
    readonly leaf: Buffer;
    /** The CA certificate for <data>/ca.crt; null: no ca.crt (an imported certificate without --ca). */
    readonly caCert: Buffer | null;
    /** --port: the HTTPS port to set; null keeps the app's setting (443 when none). */
    readonly port: string | null;
}

/** Reads a file of the data folder whole, never through a link; null when it is not there. */
async function readData(path: string): Promise<{ bytes: Buffer; mode: number } | null> {
    const found = await lstatOrNull(path);
    if (found === null) return null;
    if (!found.isFile()) {
        throw new CertRefused(`${path} is ${found.isSymbolicLink() ? 'a symbolic link' : 'not a regular file'}; it is not followed. `
            + 'Find out who put it there and remove it, then run this again');
    }
    const { handle, stat: s } = await openForReading(path);
    try {
        if (s.size > 1024 * 1024) throw new CertRefused(`${path} is bigger than 1 MB`);
        return { bytes: await handle.readFile(), mode: s.mode & 0o777 };
    } finally {
        await handle.close();
    }
}

/** Writes a file of the data folder whole: a new temporary file (O_EXCL|O_NOFOLLOW), the owner and mode, renamed. */
export async function writeData(path: string, content: Buffer, mode: number, owner: Owner, placed?: () => void): Promise<void> {
    const temp = join(dirname(path), `.${basename(path)}.new-${process.pid}`);
    await rm(temp, { force: true });
    try {
        const handle = await createNew(temp, mode);
        try {
            await handle.writeFile(content);
            await handle.chmod(mode);
            await handle.chown(owner.uid, owner.gid);
            await handle.sync();
        } finally {
            await handle.close();
        }
        await rename(temp, path);
    } catch (error) {
        // A full disk or a read-only folder: no half-written temporary file stays behind.
        await rm(temp, { force: true }).catch(() => {});
        throw error;
    }
    placed?.();
    await syncDir(dirname(path));
}

/** Puts a data file in place as given: these bytes and mode, or no file; placed is called once the name changed. */
async function putData(path: string, want: { bytes: Buffer; mode: number } | null, owner: Owner, placed?: () => void): Promise<void> {
    if (want) await writeData(path, want.bytes, want.mode, owner, placed);
    else {
        await rm(path, { force: true });
        placed?.();
        await syncDir(dirname(path));
    }
}

/** The SHA-256 fingerprint of the certificate served on 127.0.0.1:port, as node:tls gives it; null when none within askMs (0: no limit). */
function servedFingerprint(port: number, askMs = ASK_MS): Promise<string | null> {
    return new Promise((resolve) => {
        const socket = connect({ host: '127.0.0.1', port, rejectUnauthorized: false, timeout: askMs });
        const end = (value: string | null): void => {
            socket.destroy();
            resolve(value);
        };
        socket.on('secureConnect', () => end(socket.getPeerCertificate()?.fingerprint256 ?? null));
        socket.on('timeout', () => end(null));
        socket.on('error', () => end(null));
    });
}

/** Waits until the new certificate is served; the reason when it is not within timeoutMs, else null. */
async function waitServed(sc: Systemctl, port: number, want: string, timeoutMs: number, askMs?: number): Promise<string | null> {
    const deadline = Date.now() + timeoutMs;
    let seen: string | null = null;
    for (;;) {
        seen = await servedFingerprint(port, askMs);
        if (seen === want) return null;
        const down = await crashed(sc);
        if (down) return down;
        if (Date.now() >= deadline) {
            return seen === null
                ? `nothing answered TLS on port ${port} within ${Math.round(timeoutMs / 1000)} s`
                : `port ${port} serves another certificate (${seen}), not the new one`;
        }
        await new Promise((r) => setTimeout(r, Math.min(1000, Math.max(0, deadline - Date.now()))));
    }
}

/** The proxy mode of a hosted.conf turns the app's own HTTPS off (front/config.ts): then a switch makes no sense. */
export async function refuseProxyMode(sc: Systemctl): Promise<void> {
    const environment = (await sc('show', '-p', 'Environment', '--value', 'itemlogistics')).stdout;
    const on = [['ITEMLOGISTICS_PROXY_PORT', /^\d+$/], ['ITEMLOGISTICS_PROXY_ENABLED', /^true$/i]] as const;
    const set = on.map(([name, value]) => ({ name, value: settingIn(environment, name), on: value })).find((s) => s.value !== null && s.on.test(s.value));
    if (set) {
        throw new CertRefused(`the app runs behind a reverse proxy (${set.name}=${set.value} in its unit or a drop-in such as hosted.conf), which owns TLS; `
            + 'the app\'s own HTTPS is off in that mode');
    }
}

/** How long, and after which pause again, the settings of before are put back into a PostgreSQL that does not answer. */
const RESTORE_MS = 120_000, PAUSE_MS = 2_000;

interface Settings {
    readonly before: Record<string, string | null>;
    readonly port: number;
}

/** Runs server.mjs https <command> of the current release as the service user while the app is stopped. */
function runHttps(l: Layout, database: Database, command: string, args: string[], input?: string): Promise<Result> {
    const node = join(l.current, 'node');
    const server = [join(node, 'server.mjs'), 'https', command, '--data', l.data, ...args];
    if (database.kind === 'postgres') {
        return runAsService(l, join(node, 'node'), ['--disable-sigusr1', '--use-system-ca', ...server], { postgres: true, seconds: 110, input });
    }
    return runApart(l.tool('runuser'), ['-u', SERVICE_USER, '--', join(node, 'node'), ...server], {}, 120_000, input);
}

/** What a program that failed said on stderr, or its exit code. Never what it printed: the settings from before are there, with the password of a certificate. */
const words = (r: Result): string => r.stderr.trim() || `exit code ${r.code}`;
const lastWords = (r: Result): string => words(r).split('\n').at(-1)!;

/**
 * What the app's settings say about HTTPS, read as the service user beside the running app (`https status`); null when the
 * current release does not know the command. The answer is a hint, not a proof: the settings belong to the app.
 */
export async function httpsStatus(l: Layout, sc: Systemctl): Promise<{ readonly enabled: boolean; readonly mode: string } | null> {
    const node = join(l.current, 'node');
    // As in the app's unit, no signal opens the debugger: a process of the app has the same user and could send it
    const postgres = (await databaseOf(l, sc)).kind === 'postgres';
    const r = await runAsService(l, join(node, 'node'), ['--disable-sigusr1', ...(postgres ? ['--use-system-ca'] : []),
        join(node, 'server.mjs'), 'https', 'status', '--data', l.data], { postgres });
    if (r.code === 2) return null;
    if (r.code !== 0) {
        // SQLite's messages can hold text out of the database file
        throw new Error(`the HTTPS settings cannot be read: ${lastWords(r).replace(/[^\x20-\x7e]/g, '?')}`);
    }
    try {
        const o = JSON.parse(r.stdout.trim().split('\n').at(-1) ?? '') as { event?: unknown; enabled?: unknown; mode?: unknown };
        if (o.event === 'https-status' && typeof o.enabled === 'boolean' && (o.mode === 'manual' || o.mode === 'letsencrypt')) {
            return { enabled: o.enabled, mode: o.mode };
        }
    } catch { /* no JSON */ }
    throw new Error('the HTTPS settings cannot be read: server.mjs https status did not report them');
}

function parseUseLocal(stdout: string): Settings {
    const line = stdout.trim().split('\n').at(-1) ?? '';
    const o = JSON.parse(line) as { event?: string; before?: Record<string, string | null>; port?: number };
    if (o.event !== 'https-use-local' || !o.before || !HTTPS_KEYS.every((k) => k in o.before!) || !Number.isInteger(o.port)) {
        throw new Error('server.mjs https use-local did not report the settings');
    }
    return { before: o.before, port: o.port! };
}

export interface Switched {
    readonly port: number;
    readonly fingerprint: string;
    /** Whether an earlier https.pfx was kept as https.pfx.prev (not on a first switch). */
    readonly keptPrev: boolean;
}

/**
 * Steps 1 to 4 above. Throws a CertRefused, or what beforeStop refused, before the stop (nothing changed), and a
 * SwitchFailed after it.
 */
export async function switchIn(s: SwitchIn, context: CertContext, l: Layout): Promise<Switched> {
    const sc = context.systemctl ?? systemctl(l);
    const data = await lstatOrNull(l.data);
    if (!data?.isDirectory()) throw new CertRefused(`${l.data} is not a folder (or is a link): is ItemLogistics installed?`);
    const database = await databaseOf(l, sc), postgres = database.kind === 'postgres';
    const db = postgres ? null : await lstatOrNull(join(l.data, 'inventory.db'));
    if (!postgres && !db?.isFile()) throw new CertRefused(`${join(l.data, 'inventory.db')} is missing: start the app once first, then run this again`);
    const owner = { uid: data.uid, gid: data.gid };
    const files = { pfx: join(l.data, 'https.pfx'), prev: join(l.data, 'https.pfx.prev'), ca: join(l.data, 'ca.crt') };
    const old = { pfx: await readData(files.pfx), ca: await readData(files.ca) };
    // A link at https.pfx.prev is replaced, not followed (rename); a folder there would stop the switch half way.
    if ((await lstatOrNull(files.prev))?.isDirectory()) throw new CertRefused(`${files.prev} is a folder; remove it first`);
    const server = join(l.current, 'node', 'server.mjs');
    if (!(await stat(server).catch(() => null))?.isFile()) throw new CertRefused(`${server} is missing`);
    const starter = postgres ? 'systemd-run' : 'runuser';
    if (!(await lstatOrNull(l.tool(starter)))) throw new CertRefused(`${l.tool(starter)} is missing (${postgres ? 'systemd' : 'util-linux'})`);
    await refuseProxyMode(sc);
    // A database that cannot be reached, or has no tables yet, is better found while the app still runs
    if (postgres) await httpsStatus(l, sc).catch((error: Error) => { throw new CertRefused(printable(error.message)); });
    const want = new X509Certificate(s.leaf).fingerprint256;
    const timeoutMs = context.healthTimeoutMs ?? await startTimeout(sc);
    const say = (line: string) => context.io.out(`  ${line}`);

    await context.beforeStop?.();
    say('stopping the app');
    await stopService(sc);
    context.protect?.();
    // What really changed, so that the way back puts back only that: a write that failed renamed nothing.
    const placed = { prev: false, pfx: false, ca: false };
    let settings: Settings | null = null;
    /** use-local changed the settings, but its reply could not be read: what they were is not known. */
    let settingsUnknown = false;
    let why: string | null;
    let started = false;
    let refusal: UpdateRefused | null = null;
    try {
        await context.afterStop?.();
        if (old.pfx) await writeData(files.prev, old.pfx.bytes, old.pfx.mode, owner, () => { placed.prev = true; });
        await writeData(files.pfx, s.pfx, 0o600, owner, () => { placed.pfx = true; });
        await putData(files.ca, s.caCert ? { bytes: s.caCert, mode: 0o644 } : null, owner, () => { placed.ca = true; });
        const r = await runHttps(l, database, 'use-local', s.port ? ['--port', s.port] : []);
        if (r.code !== 0) {
            // It names the settings from before when they may have been changed, also when it was ended in the middle: then they go back in any case
            try { settings = parseUseLocal(r.stdout); } catch { /* nothing was saved: its last line is another one, or there is none */ }
            throw new Error(`server.mjs https use-local: ${lastWords(r)}`);
        }
        try {
            settings = parseUseLocal(r.stdout);
        } catch (error) {
            settingsUnknown = true;
            throw error;
        }
        say(`settings: manual HTTPS on port ${settings.port}, no certificate password; starting the app`);
        started = true;
        why = await startWatched(sc) ?? await waitServed(sc, settings.port, want, timeoutMs, context.askMs);
    } catch (error) {
        // It can hold words of the app's programs and out of its database: one line, without control characters
        why = printable((error as Error).message);
        if (error instanceof UpdateRefused) refusal = error;
    }
    if (why === null) return { port: settings!.port, fingerprint: want, keptPrev: placed.prev };

    // The way back: each step on its own, so that one that fails does not keep the app from starting again.
    context.io.err(`itemlogistics-cert: the switch failed: ${why}; putting the earlier certificate and settings back`);
    const back: string[] = [];
    const step = async (body: () => Promise<string | null | void>): Promise<boolean> => {
        try {
            const problem = await body();
            if (problem) back.push(printable(problem));
            return !problem;
        } catch (error) {
            back.push(printable((error as Error).message));
            return false;
        }
    };
    await step(() => stopService(sc));
    if (placed.pfx) await step(() => putData(files.pfx, old.pfx, owner));
    if (placed.ca) await step(() => putData(files.ca, old.ca, owner));
    if (settings) {
        const before = settings.before, until = Date.now() + Math.min(timeoutMs, RESTORE_MS);
        await step(async () => {
            for (;;) {
                const r = await runHttps(l, database, 'restore', [], JSON.stringify(before));
                if (r.code === 0) return null;
                if (postgres && Date.now() < until) {
                    await new Promise((go) => setTimeout(go, PAUSE_MS));
                    continue;
                }
                return `the settings were not put back (${words(r)})${before['https.cert.password'] === null ? ''
                    : '; the password of the earlier certificate may be missing in them now: then upload that certificate with its password again on the Settings page'}`;
            }
        });
    }
    if (settingsUnknown) {
        // The old https.pfx with settings meant for the new one (no password) may not load: better stopped than wrong.
        back.push(`server.mjs https use-local changed the HTTPS settings, but its reply could not be read, so they were not put back${
            context.startsAgain ? '; the app is started with the earlier certificate and the settings as they are now; check the HTTPS settings'
                : ' and the app was left stopped: run this again, or sudo systemctl start itemlogistics and check the HTTPS settings'}`);
    } else if (await step(() => startWatched(sc))) {
        await step(async () => waitHealthy(sc, { port: context.httpPort ?? await servicePort(sc), timeoutMs, askMs: context.askMs }));
    }
    const kept = placed.prev ? `; the earlier certificate is kept as ${files.prev}` : '';
    throw new SwitchFailed(`${why}. ${back.length === 0
        ? 'The earlier certificate and settings are back and the app is healthy'
        : `The way back did not finish: ${back.join('; ')}. See journalctl -u itemlogistics${kept}`}`, { back: back.length === 0, started, refusal });
}
