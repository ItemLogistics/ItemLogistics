// A server below a test folder, as install.sh leaves it (IL_ROOT layout of docs/offline-updates.md, section 4.1), with
// a real SQLite database and the rest of a data folder, and signed update packages built with the updater's own tar
// writer. Also a stand-in for systemctl and a /health server on a free port, so apply and rollback run
// in-process without systemd.
import { createServer, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { layout, WEB_PATH_UNIT, WEB_UNIT, type Layout } from '../src/update/paths.ts';
import { assetName, manifestText } from '../src/update/rules.ts';
import type { Result, Systemctl } from '../src/update/service.ts';
import { tarArchive, type TarEntry } from '../src/update/tar-write.ts';
import { PATIENT_MS } from './helpers.ts';
import { portsToTry } from './ports.ts';
import { signed, type TestKey } from './update-helpers.ts';

export const OLD = '1.9.0';
export const NEW = '1.10.0';
export const NEWER = '1.11.0';
export const commitOf = (version: string): string => createHash('sha1').update(version).digest('hex');

/** The files of a release (app/ without the prefix): path -> [content, mode]. */
export function releaseFiles(version: string, commit = commitOf(version)): Record<string, [string, number]> {
    return {
        COMMIT: [`${commit}\n`, 0o644],
        VERSION: [`${version}\n`, 0o644],
        'node/node': [`#!/bin/sh\necho ${version}\n`, 0o755],
        'node/server.mjs': ['// server\n', 0o644],
        'node/update.mjs': ['// updater\n', 0o644],
        'node/postgres.mjs': ['// postgres\n', 0o644],
        'system/install.sh': ['#!/bin/sh\n', 0o755],
        'system/itemlogistics.service': [`[Service]\n# unit of ${version}\nExecStart=/opt/itemlogistics/current/node/node /opt/itemlogistics/current/node/server.mjs start\n`, 0o644],
        'system/itemlogistics-update-resume.service': [`[Service]\n# resume unit of ${version}\n`, 0o644],
        'system/lan-check.mjs': ['// lan\n', 0o644],
        'system/itemlogistics-update': ['#!/bin/sh\n# update wrapper\n', 0o755],
        'system/itemlogistics-cert': ['#!/bin/sh\n# cert wrapper\n', 0o755],
        'system/itemlogistics-server': ['#!/bin/sh\n# server wrapper\n', 0o755],
    };
}

const folders = (files: Record<string, unknown>): string[] =>
    [...new Set(Object.keys(files).flatMap((f) => f.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'))))].sort();

/** The tar entries of a release, folders before their files, as GNU tar --sort=name writes them. */
export function releaseEntries(files: Record<string, [string, number]>): TarEntry[] {
    const entries: TarEntry[] = [{ name: 'app/', type: '5' }];
    for (const dir of folders(files)) entries.push({ name: `app/${dir}/`, type: '5' });
    for (const [path, [data, mode]] of Object.entries(files).sort()) entries.push({ name: `app/${path}`, data, mode });
    return entries.sort((a, b) => a.name.localeCompare(b.name));
}

export interface Built {
    readonly path: string;
    readonly sigPath: string;
    readonly manifest: string;
}

export interface PackageOptions {
    readonly entries?: TarEntry[];
    readonly unpackedSize?: number;
    readonly minFromVersion?: string;
    readonly commit?: string;
}

/** Writes <dir>/<asset name> and its .sig.json, signed by key. */
export function writeSignedPackage(dir: string, version: string, key: TestKey, options: PackageOptions = {}): Built {
    const files = releaseFiles(version, options.commit);
    const entries = options.entries ?? releaseEntries(files);
    const bytes = gzipSync(tarArchive(entries));
    const unpacked = options.unpackedSize
        ?? entries.filter((e) => (e.type ?? '0') === '0').reduce((sum, e) => sum + Buffer.byteLength(e.data ?? ''), 0);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, assetName(version));
    writeFileSync(path, bytes);
    const manifest = manifestText({
        version, commit: options.commit ?? commitOf(version), minFromVersion: options.minFromVersion ?? '1.0.0',
        name: assetName(version), size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
        unpackedSize: unpacked, notes: { en: 'Test update.', de: 'Testupdate.' },
    });
    writeFileSync(`${path}.sig.json`, signed(manifest, key));
    return { path, sigPath: `${path}.sig.json`, manifest };
}

const databases = new Map<string, { db: Buffer; wal: Buffer }>();

/**
 * A real SQLite database in WAL mode whose last row, label, is still in the -wal file (as a stopped app leaves it):
 * the bytes of both files, made once per label. With withWal false the row is checkpointed into the database file.
 */
export function sqliteFiles(label: string, withWal = true): { db: Buffer; wal: Buffer } {
    const key = `${label}\0${withWal}`;
    const made = databases.get(key);
    if (made) return made;
    const folder = mkdtempSync(join(tmpdir(), 'il-sqlite-'));
    try {
        const path = join(folder, 'inventory.db');
        const db = new DatabaseSync(path);
        for (const sql of ['PRAGMA journal_mode = WAL', 'PRAGMA wal_autocheckpoint = 0', 'CREATE TABLE items (name TEXT)',
            "INSERT INTO items VALUES ('first')", 'PRAGMA wal_checkpoint(TRUNCATE)']) db.prepare(sql).all();
        db.prepare('INSERT INTO items VALUES (?)').run(label);
        if (!withWal) db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').all();
        const files = { db: readFileSync(path), wal: readFileSync(`${path}-wal`) };
        db.close();
        databases.set(key, files);
        return files;
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
}

/** The last row of a database whose files are given (copied to a scratch folder first). */
export function lastRow(db: Buffer, wal: Buffer | null = null): string {
    const folder = mkdtempSync(join(tmpdir(), 'il-sqlite-'));
    try {
        writeFileSync(join(folder, 'x.db'), db);
        if (wal) writeFileSync(join(folder, 'x.db-wal'), wal);
        const d = new DatabaseSync(join(folder, 'x.db'));
        const row = d.prepare('SELECT name FROM items ORDER BY rowid DESC LIMIT 1').get() as { name: string };
        d.close();
        return row.name;
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
}

export const { db: DB, wal: WAL } = sqliteFiles('the data before the update');
/** The database file a new version leaves after its migration (no -wal). */
export const migrated = (version: string): Buffer => sqliteFiles(`migrated by ${version}`, false).db;

/** The rest of the data folder: sign-in keys, the HTTPS certificate, the local API key; and what is never saved. */
export const DATA_FILES: Record<string, string> = {
    'keys/key-1.xml': '<key id="1"/>', 'https.pfx': 'pfx bytes', 'local-api.key': 'api key',
    'tools/helper': 'a program somebody put there',
};
export const NOT_SAVED: Record<string, string> = {
    'logs/app.log': 'a log line', 'backups/nightly.tar.gz': 'an archive',
};

/** A root with one installed release, its units and air-gap drop-in, a database with a -wal file, more data, ca/. */
export function makeRoot(dir: string, version = OLD): { root: string; l: Layout } {
    const root = join(dir, `root-${Math.random().toString(16).slice(2)}`);
    const l = layout(root);
    for (const folder of [l.releases, l.data, l.staging, l.backups, l.state, join(l.updateDir, 'ca'), join(l.units, 'itemlogistics.service.d'), l.sbin, l.proc, join(root, 'usr/bin')]) {
        mkdirSync(folder, { recursive: true });
    }
    installRelease(l, version);
    symlinkSync(`releases/${version}`, l.current);
    symlinkSync(`releases/${version}`, l.updater);
    writeFileSync(l.unitFile, releaseFiles(version)['system/itemlogistics.service']![0]);
    writeFileSync(l.resumeUnitFile, releaseFiles(version)['system/itemlogistics-update-resume.service']![0]);
    writeFileSync(l.airgapDropIn, '[Service]\nIPAddressDeny=any\nIPAddressAllow=localhost 192.168.10.0/24\n');
    writeFileSync(join(l.data, 'inventory.db'), DB);
    writeFileSync(join(l.data, 'inventory.db-wal'), WAL);
    for (const [path, content] of Object.entries({ ...DATA_FILES, ...NOT_SAVED })) {
        mkdirSync(join(l.data, path, '..'), { recursive: true });
        writeFileSync(join(l.data, path), content, { mode: 0o600 });
    }
    writeFileSync(join(l.ca, 'ca.key'), 'the CA key', { mode: 0o600 });
    return { root, l };
}

/** Writes releases/<version> with its files. */
export function installRelease(l: Layout, version: string): void {
    for (const [path, [data, mode]] of Object.entries(releaseFiles(version))) {
        mkdirSync(join(l.release(version), path, '..'), { recursive: true });
        writeFileSync(join(l.release(version), path), data, { mode });
    }
}

export interface FakeService {
    readonly sc: Systemctl;
    readonly calls: string[];
    /** Versions whose start fails, and versions that start but never get healthy. */
    readonly failStart: Set<string>;
    readonly unhealthy: Set<string>;
    /** Versions that crash while starting: systemd restarts them again and again, `systemctl start` waits until a stop. */
    readonly crashLoop: Set<string>;
    active: boolean;
    /** The unit that watches the inbox is active, and a start of the app waits in systemd's queue. */
    watching: boolean;
    job: boolean;
    /** The same for the unit that watches the inbox, which the app's Wants= asks for. */
    pathJob: boolean;
    /** Units whose file systemd has not read again. */
    readonly stale: Set<string>;
    /** What the app does when it starts, e.g. write to its database as a migration would. */
    onStart?: (version: string) => void;
}

/** systemctl as far as the updater uses it; start writes <root>/proc/4242/exe pointing into the current release. */
export function fakeService(l: Layout, port: number): FakeService {
    let waiting: ((r: Result) => void) | null = null;
    const fake: FakeService = {
        calls: [], failStart: new Set(), unhealthy: new Set(), crashLoop: new Set(), active: true, watching: false, job: false, pathJob: false, stale: new Set(),
        sc: async (...args) => {
            fake.calls.push(args.join(' '));
            const ok = (stdout = ''): Result => ({ code: 0, stdout, stderr: '' });
            const no = (stderr = ''): Result => ({ code: 3, stdout: '', stderr });
            const current = readlinkSync(l.current).replace('releases/', '');
            if (args.at(-1) === WEB_PATH_UNIT && (args[0] === 'stop' || args[0] === 'start')) {
                fake.watching = args[0] === 'start';
                return ok();
            }
            if (args[0] === 'show' && args.includes('Id')) {
                const state = (unit: string) => (unit === WEB_PATH_UNIT ? fake.watching : unit !== WEB_UNIT && fake.active);
                return ok(args.slice(args.lastIndexOf('-p') + 2).map((unit) => `Id=${unit}\nActiveState=${state(unit) ? 'active' : 'inactive'}\n`
                    + `NeedDaemonReload=${fake.stale.has(unit) ? 'yes' : 'no'}\n${(unit === WEB_PATH_UNIT ? fake.pathJob : unit !== WEB_UNIT && fake.job) ? 'Job=4711\n' : ''}`).join('\n'));
            }
            // Only a job is asked for; what it does is not played here.
            if (args[1] === '--no-block') return ok();
            switch (args[0]) {
                case 'stop':
                    fake.active = false;
                    // The process ended: its folder is gone.
                    rmSync(join(l.proc, '4242'), { recursive: true, force: true });
                    waiting?.({ code: 1, stdout: '', stderr: 'Job for itemlogistics.service canceled.' });
                    waiting = null;
                    return ok();
                case 'is-active': return fake.active ? ok() : no();
                case 'is-failed': return no();
                case 'daemon-reload': fake.stale.clear(); return ok();
                case 'start': {
                    if (fake.failStart.has(current)) return { code: 1, stdout: '', stderr: 'Job for itemlogistics.service failed.' };
                    if (fake.crashLoop.has(current)) return new Promise<Result>((resolve) => { waiting = resolve; });
                    fake.active = true;
                    fake.onStart?.(current);
                    rmSync(join(l.proc, '4242'), { recursive: true, force: true });
                    mkdirSync(join(l.proc, '4242'));
                    symlinkSync(join(l.release(current), 'node/node'), join(l.proc, '4242', 'exe'));
                    return ok();
                }
                case 'show': {
                    const property = args[2];
                    if (property === 'Environment') return ok(`ITEMLOGISTICS_DATA=/var/lib/itemlogistics ITEMLOGISTICS_PROXY_PORT=${port}\n`);
                    if (property === 'TimeoutStartUSec') return ok(`${fake.unhealthy.has(current) ? UNHEALTHY_MS : PATIENT_MS}ms\n`);
                    if (property === 'MainPID') return ok(fake.active ? '4242\n' : '0\n');
                    if (property === 'SubState') return ok(waiting ? 'auto-restart\n' : fake.active ? 'running\n' : 'dead\n');
                    if (property === 'ActiveState') return ok(waiting ? 'activating\n' : fake.active ? 'active\n' : 'inactive\n');
                    return ok('\n');
                }
                default: return no(`unknown: ${args.join(' ')}`);
            }
        },
    };
    return fake;
}

/**
 * How long the updater waits for a version that never answers Healthy (the TimeoutStartSec of its fake unit). The others have
 * PATIENT_MS, also the one a run goes back to, as a machine may stand still.
 */
const UNHEALTHY_MS = 1_500;

/** The answer of /health for a root and its fake service: Healthy unless stopped or the current release is unhealthy. */
export function healthAnswer(l: Layout, fake: FakeService): string {
    const current = readlinkSync(l.current).replace('releases/', '');
    return fake.active && !fake.unhealthy.has(current) ? 'Healthy' : 'Unhealthy';
}

/** A /health server on a free port (ports.ts), answering what answer() says. */
export async function healthServer(answer: () => string): Promise<{ port: number; server: Server }> {
    const server = createServer((_req, res) => res.end(answer()));
    for (const port of portsToTry()) {
        const ok = await new Promise<boolean>((resolve) => {
            server.once('error', () => resolve(false));
            server.listen(port, '127.0.0.1', () => resolve(true));
        });
        if (ok) return { port, server };
    }
    throw new Error('no free port');
}
