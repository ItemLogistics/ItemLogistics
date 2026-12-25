// Before anything stops (docs/offline-updates.md, sections 3.2 and 4.4, steps 1 and 2): enough free space, the
// root-only staging copy of the package with its size and sha256 (check 5, on the copy that is unpacked, never on the
// stick), the package unpacked by the own tar reader into releases/.incoming-<version>, and the unpacked tree
// (check 6). The release is renamed to releases/<version> later, by the switch.
import { createHash } from 'node:crypto';
import { chmod, mkdir, rm, stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { createNew, lstatOrNull, openForReading, readSmall, syncDir, writeAll } from './files.ts';
import type { Layout } from './paths.ts';
import { assetName, type Manifest } from './rules.ts';
import { extractTarGz } from './tar.ts';
import { MAX_PACKAGE, openRegular, UpdateRefused, type OpenFile } from './verify.ts';

/** On top of what is needed: a tenth more, and at least this much (logs, the database growing during the run). */
export const SPACE_MARGIN = 64 * 1024 * 1024;

export interface SpaceNeed {
    /** A folder on the file system that must hold the bytes. */
    readonly path: string;
    readonly bytes: number;
    readonly what: string;
}

export interface FileSystems {
    device(path: string): Promise<number>;
    free(path: string): Promise<number>;
}

export const realFileSystems: FileSystems = {
    device: async (path) => (await stat(path)).dev,
    free: async (path) => {
        const s = await statfs(path);
        return Number(s.bavail) * Number(s.bsize);
    },
};

const inMb = (bytes: number): number => Math.ceil(bytes / 1024 / 1024);
const mb = (bytes: number): string => `${inMb(bytes)} MB`;

/** Refuses when a file system lacks room for what goes on it, the needs of one file system added up. */
export async function checkSpace(needs: readonly SpaceNeed[], fs: FileSystems = realFileSystems): Promise<void> {
    const byDevice = new Map<number, { path: string; bytes: number; what: string[] }>();
    for (const need of needs) {
        const device = await fs.device(need.path);
        const entry = byDevice.get(device) ?? { path: need.path, bytes: 0, what: [] };
        entry.bytes += need.bytes;
        entry.what.push(`${need.what} ${mb(need.bytes)}`);
        byDevice.set(device, entry);
    }
    for (const { path, bytes, what } of byDevice.values()) {
        const wanted = bytes + Math.ceil(bytes / 10) + SPACE_MARGIN;
        const free = await fs.free(path);
        if (free < wanted) {
            throw new UpdateRefused(0, `not enough free space on the file system of ${path}: it needs ${mb(wanted)} `
                + `(${what.join(', ')}, plus a margin), ${mb(free)} are free`, { code: 'space', needMb: inMb(wanted), freeMb: inMb(free) });
        }
    }
}

/** Where the bytes of a package come from. */
export interface PackageSource {
    /** What messages call it. */
    readonly name: string;
    /** Opens the package, a regular file and nothing else; whoever calls this closes the handle. */
    open(): Promise<OpenFile>;
}

/** A package by its path: opened without following a link, a regular file only. */
export const packageFile = (path: string): PackageSource => ({ name: path, open: () => openRegular(path, MAX_PACKAGE, 5) });

/**
 * Check 5 on the copy: opens the package, compares its size with the signed manifest, copies it into
 * staging/<version>/, hashing while it copies, and compares the size and sha256 of what was read.
 */
export async function stagePackage(l: Layout, source: PackageSource, manifest: Manifest): Promise<string> {
    const dir = join(l.staging, manifest.version);
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { mode: 0o700 });
    const target = join(dir, assetName(manifest.version));
    const { handle, size } = await source.open();
    try {
        if (size !== manifest.file.size) {
            throw new UpdateRefused(5, `${source.name} has ${size} bytes, the manifest says ${manifest.file.size}`);
        }
        const out = await createNew(target, 0o600);
        try {
            const hash = createHash('sha256');
            const buffer = Buffer.alloc(1024 * 1024);
            let total = 0;
            for (;;) {
                const { bytesRead } = await handle.read(buffer, 0, buffer.length, total);
                if (bytesRead === 0) break;
                total += bytesRead;
                if (total > manifest.file.size) break;
                hash.update(buffer.subarray(0, bytesRead));
                await writeAll(out, buffer.subarray(0, bytesRead));
            }
            if (total !== manifest.file.size) throw new UpdateRefused(5, `${source.name} changed its size while it was copied`);
            if (hash.digest('hex') !== manifest.file.sha256) {
                throw new UpdateRefused(5, `the sha256 of ${source.name} is not the one the manifest names: the package was changed`);
            }
            await out.sync();
        } finally {
            await out.close();
        }
    } finally {
        await handle.close();
    }
    await syncDir(dir);
    return target;
}

/**
 * The files install.sh needs in a release; node/node must be executable. Up to 26.1222.0735-il the list also held
 * InventoryStore.App, executable, and those updaters refuse a package without it. So the start script of that name
 * (linux/start/InventoryStore.App) stays in the product package until .forgejo/min-from-version is at least the first
 * release without the old list. Only the commit that raises that file may drop it. The old lists are kept in
 * tests/fixtures/old-updaters.json; a release tagged with the old list is added there by hand.
 */
export const REQUIRED_FILES = [
    'node/node', 'node/server.mjs', 'node/update.mjs', 'VERSION', 'COMMIT',
    'system/install.sh', 'system/itemlogistics.service', 'system/itemlogistics-update-resume.service',
    'system/lan-check.mjs', 'system/itemlogistics-update', 'system/itemlogistics-cert',
];
const EXECUTABLE = ['node/node'];

/** Check 6 on an unpacked release: VERSION and COMMIT as signed, every file install.sh needs, the programs runnable. */
export async function checkTree(dir: string, manifest: Manifest): Promise<void> {
    const refuse = (message: string): never => {
        throw new UpdateRefused(6, message);
    };
    for (const file of REQUIRED_FILES) {
        const s = await lstatOrNull(join(dir, file));
        if (!s?.isFile()) refuse(`the package lacks app/${file}`);
        if (EXECUTABLE.includes(file) && !(s!.mode & 0o100)) refuse(`app/${file} in the package is not executable`);
    }
    const version = (await readSmall(join(dir, 'VERSION')))?.trim();
    if (version !== manifest.version) refuse(`app/VERSION says ${JSON.stringify(version)}, the manifest ${manifest.version}`);
    const commit = (await readSmall(join(dir, 'COMMIT')))?.trim();
    if (commit !== manifest.commit) refuse(`app/COMMIT says ${JSON.stringify(commit)}, the manifest ${manifest.commit}`);
}

/**
 * Unpacks the staged package into releases/.incoming-<version> (root-only while it is written, 0755 once checked)
 * and checks the tree. A refused package leaves nothing behind.
 */
export async function unpackRelease(l: Layout, staged: string, manifest: Manifest): Promise<string> {
    const incoming = l.incoming(manifest.version);
    await rm(incoming, { recursive: true, force: true });
    await mkdir(incoming, { mode: 0o700 });
    try {
        const { handle } = await openForReading(staged);
        try {
            await extractTarGz(handle.createReadStream({ autoClose: false }), incoming, { maxBytes: manifest.file.unpackedSize, exact: true });
        } finally {
            await handle.close();
        }
        await checkTree(incoming, manifest);
        await chmod(incoming, 0o755);
        await syncDir(incoming);
        await syncDir(l.releases);
    } catch (error) {
        await rm(incoming, { recursive: true, force: true });
        throw error;
    }
    return incoming;
}
