// A server below a test folder, as install.sh leaves it (IL_ROOT layout of docs/offline-updates.md, section 4.1), and
// signed update packages built with the updater's own tar writer. Also a stand-in for systemctl and a /health server
// on a port from 7500 to 7549, so apply and rollback run in-process without systemd.
import { createServer, type Server } from 'node:http';
import { mkdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { layout, type Layout } from '../src/update/paths.ts';
import { assetName, manifestText } from '../src/update/rules.ts';
import type { Result, Systemctl } from '../src/update/service.ts';
import { tarArchive, type TarEntry } from '../src/update/tar-write.ts';
import { signed, type TestKey } from './update-helpers.ts';

export const OLD = '27.0101.1200-plus';
export const NEW = '27.0115.0930-plus';
export const NEWER = '27.0201.0800-plus';
export const commitOf = (version: string): string => createHash('sha1').update(version).digest('hex');

/** The files of a release (app/ without the prefix): path -> [content, mode]. */
export function releaseFiles(version: string, commit = commitOf(version)): Record<string, [string, number]> {
    return {
        'InventoryStore.App': [`#!/bin/sh\necho ${version}\n`, 0o755],
        COMMIT: [`${commit}\n`, 0o644],
        VERSION: [`${version}\n`, 0o644],
        'node/node': ['#!/bin/sh\n', 0o755],
        'node/server.mjs': ['// server\n', 0o644],
        'node/update.mjs': ['// updater\n', 0o644],
        'system/install.sh': ['#!/bin/sh\n', 0o755],
        'system/itemlogistics.service': [`[Service]\n# unit of ${version}\n`, 0o644],
        'system/lan-check.mjs': ['// lan\n', 0o644],
        'system/itemlogistics-update': ['#!/bin/sh\n# update wrapper\n', 0o755],
        'system/itemlogistics-cert': ['#!/bin/sh\n# cert wrapper\n', 0o755],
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
        version, commit: options.commit ?? commitOf(version), minFromVersion: options.minFromVersion ?? '26.1218.0014-plus',
        name: assetName(version), size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
        unpackedSize: unpacked, notes: { en: 'Test update.', de: 'Testupdate.' },
    });
    writeFileSync(`${path}.sig.json`, signed(manifest, key));
    return { path, sigPath: `${path}.sig.json`, manifest };
}

export const DB = Buffer.from('SQLite format 3\0 the database of the test, page one');
export const WAL = Buffer.from('the write-ahead log of the test');

/** A root with one installed release, its unit and air-gap drop-in, and a database with a -wal file. */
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
    writeFileSync(l.airgapDropIn, '[Service]\nIPAddressDeny=any\nIPAddressAllow=localhost 192.168.10.0/24\n');
    writeFileSync(join(l.data, 'inventory.db'), DB);
    writeFileSync(join(l.data, 'inventory.db-wal'), WAL);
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
    /** What the app does when it starts, e.g. write to its database as a migration would. */
    onStart?: (version: string) => void;
}

/** systemctl as far as the updater uses it; start writes <root>/proc/4242/exe pointing into the current release. */
export function fakeService(l: Layout, port: number): FakeService {
    let waiting: ((r: Result) => void) | null = null;
    const fake: FakeService = {
        calls: [], failStart: new Set(), unhealthy: new Set(), crashLoop: new Set(), active: true,
        sc: async (...args) => {
            fake.calls.push(args.join(' '));
            const ok = (stdout = ''): Result => ({ code: 0, stdout, stderr: '' });
            const no = (stderr = ''): Result => ({ code: 3, stdout: '', stderr });
            const current = readlinkSync(l.current).replace('releases/', '');
            switch (args[0]) {
                case 'stop':
                    fake.active = false;
                    waiting?.({ code: 1, stdout: '', stderr: 'Job for itemlogistics.service canceled.' });
                    waiting = null;
                    return ok();
                case 'is-active': return fake.active ? ok() : no();
                case 'is-failed': return no();
                case 'daemon-reload': return ok();
                case 'start': {
                    if (fake.failStart.has(current)) return { code: 1, stdout: '', stderr: 'Job for itemlogistics.service failed.' };
                    if (fake.crashLoop.has(current)) return new Promise<Result>((resolve) => { waiting = resolve; });
                    fake.active = true;
                    fake.onStart?.(current);
                    rmSync(join(l.proc, '4242'), { recursive: true, force: true });
                    mkdirSync(join(l.proc, '4242'));
                    symlinkSync(join(l.release(current), 'InventoryStore.App'), join(l.proc, '4242', 'exe'));
                    return ok();
                }
                case 'show': {
                    const property = args[2];
                    if (property === 'Environment') return ok(`INVENTORYSTORE_DATA=/var/lib/itemlogistics INVENTORYSTORE_PROXY_PORT=${port}\n`);
                    if (property === 'TimeoutStartUSec') return ok('15min\n');
                    if (property === 'MainPID') return ok(fake.active ? '4242\n' : '0\n');
                    if (property === 'SubState') return ok(waiting ? 'auto-restart\n' : fake.active ? 'running\n' : 'dead\n');
                    return ok('\n');
                }
                default: return no(`unknown: ${args.join(' ')}`);
            }
        },
    };
    return fake;
}

/** The answer of /health for a root and its fake service: Healthy unless stopped or the current release is unhealthy. */
export function healthAnswer(l: Layout, fake: FakeService): string {
    const current = readlinkSync(l.current).replace('releases/', '');
    return fake.active && !fake.unhealthy.has(current) ? 'Healthy' : 'Unhealthy';
}

/** A /health server on the first free port from 7500 to 7549, answering what answer() says. */
export async function healthServer(answer: () => string): Promise<{ port: number; server: Server }> {
    const server = createServer((_req, res) => res.end(answer()));
    for (let port = 7500; port < 7550; port++) {
        const ok = await new Promise<boolean>((resolve) => {
            server.once('error', () => resolve(false));
            server.listen(port, '127.0.0.1', () => resolve(true));
        });
        if (ok) return { port, server };
    }
    throw new Error('no free port from 7500 to 7549');
}
