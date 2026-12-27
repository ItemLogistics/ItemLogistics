// A server below a test folder for the certificate tool's switch (use, import, renew-if-due, rollover --activate): the
// data folder with an app database (AppSettings as EF Core makes it), the CA folder, a release whose node/node starts this
// Node and whose node/server.mjs runs server/src/main.ts (so `https use-local` is the real code), stand-ins for
// runuser and systemd-run that record what they are given and run the rest, and a stand-in for systemctl whose `start` serves <data>/https.pfx
// over TLS on a free port (ports.ts), beside a /health server on another one.
// Runs on both databases: appDatabase takes a database of PostgreSQL when the tests run on one, and makes the file otherwise
import { createServer as createHttpServer, type Server } from 'node:http';
import { createServer as createTlsServer, type Server as TlsServer } from 'node:tls';
import { chmodSync, chownSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { run, type Context } from '../src/update/cli.ts';
import { layout, type Layout } from '../src/update/paths.ts';
import type { Result, Systemctl } from '../src/update/service.ts';
import { commandFor, openDb, POSTGRES, testPlace, type At } from './any-db.ts';
import { PATIENT_MS } from './helpers.ts';
import { portsToTry } from './ports.ts';

const VERSION = '1.9.0';
export const NOW = new Date('2026-12-18T10:00:00Z');
export const DAY = 86_400_000;
export const HOST = {
    hostname: 'inventar',
    hosts: '127.0.1.1 inventar.lager.example inventar\n',
    interfaces: { eth0: [{ address: '192.168.10.5', family: 'IPv4', internal: false }] },
};
const mainTs = fileURLToPath(new URL('../src/main.ts', import.meta.url));

/** The table as EF Core created it for AppSetting. There is no other one but the values of the audit history, so makeDatabase switches that off. */
export const APP_SETTINGS_DDL = [
    'CREATE TABLE "AppSettings" ("Id" INTEGER NOT NULL CONSTRAINT "PK_AppSettings" PRIMARY KEY AUTOINCREMENT, '
        + '"Key" TEXT NOT NULL, "Value" TEXT NULL, "UpdatedAt" TEXT NOT NULL)',
    'CREATE UNIQUE INDEX "IX_AppSettings_Key" ON "AppSettings" ("Key")',
    'CREATE TABLE "AuditValues" ("EntryId" INTEGER NOT NULL PRIMARY KEY, "Data" TEXT NOT NULL)',
];

export function makeDatabase(path: string, settings: Record<string, string | null> = {}): void {
    const db = openDb(path);
    db.prepare('PRAGMA journal_mode = WAL').get();
    for (const sql of APP_SETTINGS_DDL) db.prepare(sql).run();
    db.close();
    addSettings(path, { 'module.audit.enabled': 'false', ...settings });
}

export function addSettings(at: At, settings: Record<string, string | null>): void {
    const db = openDb(at);
    for (const [key, value] of Object.entries(settings)) db.prepare('INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, ?)').run(key, value, '2026-01-01 00:00:00');
    db.close();
}

export function settingsOf(at: At): Record<string, string | null> {
    const db = openDb(at);
    const rows = db.prepare("SELECT Key, Value FROM AppSettings WHERE lower(Key) LIKE lower('https.%') ORDER BY Key").all() as { Key: string; Value: string | null }[];
    db.close();
    return Object.fromEntries(rows.map((r) => [r.Key, r.Value]));
}

/** A free port, listened on by server. */
async function listen(server: Server | TlsServer, not: number[] = []): Promise<number> {
    for (const port of portsToTry()) {
        if (not.includes(port)) continue;
        const ok = await new Promise<boolean>((resolve) => {
            const failed = () => {
                server.removeAllListeners('listening');
                resolve(false);
            };
            server.once('error', failed);
            server.listen(port, '127.0.0.1', () => {
                server.off('error', failed);
                resolve(true);
            });
        });
        if (ok) return port;
    }
    throw new Error('no free port');
}

export interface CertServer {
    readonly root: string;
    readonly l: Layout;
    /** The database of the app: inventory.db in the data folder, or the one that /etc/itemlogistics/database.env names. */
    readonly place: At;
    readonly calls: string[];
    /** The HTTPS port the tests pass with --port; the stand-in serves https.pfx there after a start. */
    readonly httpsPort: number;
    readonly httpPort: number;
    active: boolean;
    /** Makes start fail, or serve these bytes instead of https.pfx (an app that kept an old certificate). */
    failStart: boolean;
    servePfx: Buffer | null;
    /** The Environment of the unit (a hosted.conf's proxy port, for example). */
    environment: string;
    readonly sc: Systemctl;
    readonly out: string[];
    readonly err: string[];
    cert(args: string[], extra?: Partial<Context>): Promise<number>;
    update(args: string[], extra?: Partial<Context>): Promise<number>;
    close(): Promise<void>;
}

/**
 * The stand-in for runuser. As a normal user it runs the rest as that user. As root (CI containers) it really drops to
 * nobody with setpriv, as the real runuser drops to the service user: server.mjs https use-local refuses root.
 * record names a file that gets the user asked for, one per line.
 */
export function runuserStub(record?: string): string {
    return '#!/bin/sh\n[ "$1" = -u ] && [ "$2" = itemlogistics ] && [ "$3" = -- ] || exit 64\n'
        + (record ? `echo "$2" >>'${record}'\n` : '')
        + 'shift 3\n'
        + `[ "$(id -u)" = 0 ] && exec /usr/bin/setpriv --reuid=${NOBODY} --regid=${NOBODY} --clear-groups -- "$@"\n`
        + 'exec "$@"\n';
}

/**
 * The stand-in for systemd-run: runs what follows `--` in the same way, and writes its arguments to the file record, one per line. A file of
 * --property=EnvironmentFile= gives the environment, one NAME=value a line without quotes; without it nothing starts, as with systemd.
 */
export function systemdRunStub(record?: string): string {
    return '#!/bin/sh\n'
        + (record ? `printf '%s\\n' "$@" >'${record}'\n` : '')
        + 'while [ "$1" != -- ]; do\n  case $1 in --property=EnvironmentFile=*)\n    [ -f "${1#*=*=}" ] || { echo "Failed to load environment files" >&2; exit 1; }\n'
        + '    while IFS= read -r line; do export "$line"; done <"${1#*=*=}" ;;\n  esac\n  shift\ndone\nshift\n'
        + `[ "$(id -u)" = 0 ] && exec /usr/bin/setpriv --reuid=${NOBODY} --regid=${NOBODY} --clear-groups -- "$@"\n`
        + 'exec "$@"\n';
}

const NOBODY = 65534;

/**
 * As root, hands the data folder and what is in it to nobody, as install.sh hands it to the service user, and opens
 * the folders above it up to the test folder, so that the stand-in runuser's nobody reaches the database. Does nothing for a normal user.
 */
export function forServiceUser(data: string): void {
    if (process.getuid?.() !== 0) return;
    // Up to the test folder below the temporary folder, never the temporary folder itself or anything above it.
    for (let up = data; up.startsWith(`${tmpdir()}/`); up = dirname(up)) chmodSync(up, 0o755);
    const own = (path: string): void => {
        chownSync(path, NOBODY, NOBODY);
        for (const entry of readdirSync(path, { withFileTypes: true })) {
            if (entry.isDirectory()) own(join(path, entry.name));
            else chownSync(join(path, entry.name), NOBODY, NOBODY);
        }
    };
    own(data);
}

/**
 * The database of a release in l.current with these settings: inventory.db in the data folder, or one of PostgreSQL that database.env names, as
 * install.sh writes it. In the CI the stand-in's nobody may not reach the socket: there the command runs as root and is told otherwise.
 */
export function appDatabase(l: Layout, settings: Record<string, string | null>): At {
    if (!POSTGRES) {
        makeDatabase(join(l.data, 'inventory.db'), settings);
        return join(l.data, 'inventory.db');
    }
    const place = testPlace({ after });
    addSettings(place, settings);
    mkdirSync(dirname(l.databaseFile), { recursive: true });
    writeFileSync(l.databaseFile, Object.entries(commandFor(place).env).map(([name, value]) => `${name}=${value}\n`).join(''), { mode: 0o600 });
    if (process.getuid?.() !== 0) return place;
    writeFileSync(l.tool('systemd-run'), readFileSync(l.tool('systemd-run'), 'utf8').replace(/^.*setpriv.*\n/m, ''));
    writeFileSync(join(l.current, 'node', 'server.mjs'), `process.getuid = () => 1000; await import(${JSON.stringify(mainTs)});\n`);
    return place;
}
/** Whom each call of the app's part ran as beside or after the app, by the stand-in that ran it: with PostgreSQL that is systemd-run each time. */
export const ranAs = (s: CertServer): string => (POSTGRES ? /^--property=User=(.*\n)/m.exec(readFileSync(join(s.root, 'systemd-run-args'), 'utf8'))![1]! : readFileSync(join(s.root, 'runuser-users'), 'utf8'));

let count = 0;

export async function certServer(dir: string, { database = true } = {}): Promise<CertServer> {
    const root = join(dir, `server-${++count}`);
    const l = layout(root);
    for (const folder of [l.state, l.data, l.proc, join(root, 'usr/sbin'), join(root, 'usr/bin'), join(l.release(VERSION), 'node')]) mkdirSync(folder, { recursive: true });
    mkdirSync(l.ca, { mode: 0o700 });
    chmodSync(l.updateDir, 0o755);
    chmodSync(l.state, 0o700);
    // No link: under the name node it would come last on a computer that sorts programs by their names (ananicy), for minutes when that is busy
    writeFileSync(join(l.release(VERSION), 'node', 'node'), `#!/bin/sh\nexec '${process.execPath}' "$@"\n`, { mode: 0o755 });
    writeFileSync(join(l.release(VERSION), 'node', 'server.mjs'), `await import(${JSON.stringify(mainTs)});\n`);
    writeFileSync(join(l.release(VERSION), 'VERSION'), `${VERSION}\n`);
    symlinkSync(`releases/${VERSION}`, l.current);
    writeFileSync(l.tool('runuser'), runuserStub(join(root, 'runuser-users')), { mode: 0o755 });
    writeFileSync(l.tool('systemd-run'), systemdRunStub(join(root, 'systemd-run-args')), { mode: 0o755 });
    symlinkSync('/usr/bin/env', l.tool('env'));
    const place = database ? appDatabase(l, { 'https.enabled': 'false', 'https.cert.password': 'old secret' }) : join(l.data, 'inventory.db');
    forServiceUser(l.data);

    const health = createHttpServer((_req, res) => res.end(t.active ? 'Healthy' : 'Unhealthy'));
    const httpPort = await listen(health);
    // The HTTPS port stays taken by this one TLS server, so that tests run side by side cannot take it while the app
    // is stopped: a stopped app drops every connection, a started one serves the .pfx it read at its start.
    let serving = false;
    const tls = createTlsServer({}, (socket) => socket.end());
    tls.on('connection', (socket) => {
        if (!serving) socket.destroy();
    });
    const httpsPort = await listen(tls, [httpPort]);
    const ok = (stdout = ''): Result => ({ code: 0, stdout, stderr: '' });
    const t: CertServer = {
        root, l, place, calls: [], httpsPort, httpPort, active: true, failStart: false, servePfx: null, environment: '', out: [], err: [],
        sc: async (...args) => {
            t.calls.push(args.join(' '));
            switch (args[0]) {
                case 'stop':
                    t.active = false;
                    serving = false;
                    return ok();
                case 'start': {
                    if (t.failStart) return { code: 1, stdout: '', stderr: 'Job for itemlogistics.service failed.' };
                    t.active = true;
                    const pfx = t.servePfx ?? (() => {
                        try {
                            return readFileSync(join(l.data, 'https.pfx'));
                        } catch {
                            return null;
                        }
                    })();
                    if (pfx) {
                        try {
                            tls.setSecureContext({ pfx });
                        } catch (error) {
                            t.active = false;
                            return { code: 1, stdout: '', stderr: `the app did not start: ${(error as Error).message}` };
                        }
                        serving = true;
                    }
                    return ok();
                }
                case 'is-active': return t.active ? ok() : { code: 3, stdout: '', stderr: '' };
                case 'is-failed': return { code: 1, stdout: '', stderr: '' };
                case 'enable': return ok();
                case 'show': {
                    const property = args[2];
                    if (property === 'Environment') return ok(`${t.environment}\n`);
                    if (property === 'TimeoutStartUSec') return ok('15min\n');
                    if (property === 'SubState') return ok(t.active ? 'running\n' : 'dead\n');
                    if (property === 'ActiveState') return ok(t.active ? 'active\n' : 'inactive\n');
                    return ok('\n');
                }
                default: return { code: 1, stdout: '', stderr: `unknown: ${args.join(' ')}` };
            }
        },
        cert: (args, extra) => t.update(['cert', ...args], extra),
        update: (args, extra = {}) => run(args, {
            // A question has no limit of its own: when this process stands still, its timer would come before the answer that is there
            keys: [], root, now: NOW, host: HOST, systemctl: t.sc, httpPort, healthTimeoutMs: PATIENT_MS, askMs: 0,
            io: { out: (line) => t.out.push(line), err: (line) => t.err.push(line) }, ...extra,
        }),
        close: async () => {
            await new Promise<void>((resolve) => tls.close(() => resolve()));
            await new Promise<void>((resolve) => health.close(() => resolve()));
        },
    };
    return t;
}

/** The answers a test gives to the passphrase prompts, in order; null: no terminal. */
export const answers = (...given: (string | null)[]): (() => Promise<string | null>) => {
    const queue = [...given];
    return async () => (queue.length > 0 ? queue.shift()! : null);
};
