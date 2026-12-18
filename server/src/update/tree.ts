// The rest of the data folder (sign-in keys, https.pfx, local-api.key, ...) and the CA folder in a backup set, and
// putting them back (docs/offline-updates.md, section 4.4, steps 4 and 8). Root walks folders the service user owns
// only while the app is stopped, and never follows a link: every name is looked at with lstat, a symbolic link or a
// special file is skipped and reported, files are read with O_NOFOLLOW and written new with O_EXCL|O_NOFOLLOW, owner
// and mode set on the open file. A restore writes each file under a temporary name and renames it over the old one,
// so it can run again after a power cut and end with the same bytes.
import { type Stats } from 'node:fs';
import { constants } from 'node:fs';
import { mkdir, open, readdir, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { copyHashed, lstatOrNull, syncDir } from './files.ts';
import { UpdateRefused } from './verify.ts';

export const MAX_ENTRIES = 10_000;
export const MAX_DEPTH = 16;

export interface TreeEntry {
    /** Relative to the folder, "/" between the names. */
    readonly path: string;
    readonly type: 'dir' | 'file';
    readonly mode: number;
    readonly uid: number;
    readonly gid: number;
    /** Files only. */
    readonly size?: number;
    readonly sha256?: string;
}

export interface TreeCopy {
    readonly entries: TreeEntry[];
    /** What was not copied and why, e.g. "evil (a symbolic link, not followed)". */
    readonly skipped: string[];
}

type Exclude = (path: string) => boolean;

/** Visits every folder and regular file below root (folders before what they hold), in name order. */
async function walk(root: string, exclude: Exclude, visit: (path: string, stat: Stats) => Promise<void>, skipped: string[]): Promise<void> {
    let count = 0;
    const go = async (prefix: string, depth: number): Promise<void> => {
        for (const name of (await readdir(prefix ? join(root, prefix) : root)).sort()) {
            const path = prefix ? `${prefix}/${name}` : name;
            if (exclude(path)) continue;
            const stat = await lstatOrNull(join(root, path));
            if (stat === null) continue;
            if (stat.isSymbolicLink()) skipped.push(`${path} (a symbolic link, not followed)`);
            else if (!stat.isDirectory() && !stat.isFile()) skipped.push(`${path} (not a regular file)`);
            else {
                if (++count > MAX_ENTRIES) throw new UpdateRefused(0, `${root} holds more than ${MAX_ENTRIES} files and folders`);
                if (stat.isDirectory() && depth >= MAX_DEPTH) throw new UpdateRefused(0, `${join(root, path)} is nested too deep`);
                await visit(path, stat);
                if (stat.isDirectory()) await go(path, depth + 1);
            }
        }
    };
    await go('', 0);
}

/** The folder itself must be a folder, not a link; false when it is not there. */
async function isFolder(root: string): Promise<boolean> {
    const s = await lstatOrNull(root);
    if (s === null) return false;
    if (!s.isDirectory()) throw new UpdateRefused(0, `${root} is not a folder (or is a link); the updater does not follow it`);
    return true;
}

/** The bytes of the regular files below root, for the free-space check (read-only, while the app still runs). */
export async function treeBytes(root: string, exclude: Exclude = () => false): Promise<number> {
    if (!(await isFolder(root))) return 0;
    let bytes = 0;
    await walk(root, exclude, async (_path, stat) => {
        if (stat.isFile()) bytes += stat.size;
    }, []);
    return bytes;
}

/** Copies the folders and regular files below root into the new folder to (root 0700/0600), with what was copied. */
export async function copyTree(root: string, to: string, exclude: Exclude = () => false): Promise<TreeCopy> {
    await mkdir(to, { mode: 0o700 });
    const entries: TreeEntry[] = [];
    const skipped: string[] = [];
    if (!(await isFolder(root))) return { entries, skipped };
    await walk(root, exclude, async (path, stat) => {
        const owner = { mode: stat.mode & 0o777, uid: stat.uid, gid: stat.gid };
        if (stat.isDirectory()) {
            await mkdir(join(to, path), { mode: 0o700 });
            entries.push({ path, type: 'dir', ...owner });
        } else {
            const { size, sha256 } = await copyHashed(join(root, path), join(to, path), 0o600);
            entries.push({ path, type: 'file', ...owner, size, sha256 });
        }
    }, skipped);
    await syncDir(to);
    return { entries, skipped };
}

const SEGMENT_BAD = (s: string): boolean => s === '' || s === '.' || s === '..' || s.includes('\0');

/** A tree entry as backup.json holds it; the path never leads out of its folder. */
export function isTreeEntry(value: unknown): value is TreeEntry {
    const e = value as TreeEntry;
    if (typeof e !== 'object' || e === null || typeof e.path !== 'string' || e.path.split('/').some(SEGMENT_BAD)) return false;
    if (![e.mode, e.uid, e.gid].every((n) => Number.isSafeInteger(n) && n >= 0) || e.mode > 0o777) return false;
    if (e.type === 'dir') return e.size === undefined && e.sha256 === undefined;
    return e.type === 'file' && Number.isSafeInteger(e.size) && e.size! >= 0 && /^[0-9a-f]{64}$/.test(e.sha256 ?? '');
}

const asRoot = (): boolean => process.getuid?.() === 0;

/** Gives an existing folder its mode and owner, through a handle opened without following a link. */
async function setFolder(path: string, entry: TreeEntry): Promise<void> {
    const handle = await open(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    try {
        await handle.chmod(entry.mode);
        if (asRoot()) await handle.chown(entry.uid, entry.gid);
    } finally {
        await handle.close();
    }
}

/**
 * Puts the saved entries (in from, as copyTree wrote them) back below root: each folder made or kept (a link or file
 * in its place removed), each file written under a temporary name and renamed over whatever is at its name, with its
 * mode and owner. Files that were not saved stay. The app must be stopped.
 */
export async function restoreTree(from: string, root: string, entries: readonly TreeEntry[]): Promise<void> {
    if (entries.length === 0) return;
    if (!(await isFolder(root))) await mkdir(root, { mode: 0o700 });
    const touched = new Set<string>([root]);
    for (const entry of entries) {
        const path = join(root, entry.path);
        const parent = dirname(path);
        if ((await lstatOrNull(parent))?.isDirectory() !== true) throw new Error(`${parent} is not a folder; nothing below it was restored`);
        const now = await lstatOrNull(path);
        if (entry.type === 'dir') {
            if (now && !now.isDirectory()) await rm(path, { force: true });
            if (!now?.isDirectory()) await mkdir(path, { mode: 0o700 });
            await setFolder(path, entry);
            touched.add(path);
        } else {
            if (now?.isDirectory()) await rm(path, { recursive: true, force: true });
            const temp = join(parent, `.${basename(path)}.restore`);
            await rm(temp, { force: true });
            const copied = await copyHashed(join(from, entry.path), temp, entry.mode, asRoot() ? { owner: { uid: entry.uid, gid: entry.gid } } : {});
            if (copied.sha256 !== entry.sha256) {
                await rm(temp, { force: true });
                throw new Error(`${entry.path} in the backup set does not have the bytes it had`);
            }
            await rename(temp, path);
        }
        touched.add(parent);
    }
    for (const folder of touched) await syncDir(folder);
}
