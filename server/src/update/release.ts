// The releases in /opt/itemlogistics/releases and the symlinks current (what the app runs) and updater (whose
// node/update.mjs the wrappers run): read, switched atomically as install.sh and the test instance's deployer do
// (a new link under a temporary name renamed over the old one, the folder synced), and the unit and wrappers a
// release brings put in place the way install.sh puts them (docs/offline-updates.md, sections 4.1 and 4.4, step 5).
import { readdir, readlink, rename, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { hashFile, lstatOrNull, readSmall, syncDir, writeAtomic } from './files.ts';
import type { Layout } from './paths.ts';
import { compareVersions, isVersion } from './rules.ts';

export type Link = 'current' | 'updater';

/** The version a link points at (releases/<version>), or null when the link is missing; anything else is an error. */
export async function linkedVersion(l: Layout, link: Link): Promise<string | null> {
    let target: string;
    try {
        target = await readlink(l[link]);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw new Error(`${l[link]} is not a symbolic link`);
    }
    const version = target.replace(/^(\/opt\/itemlogistics\/)?releases\//, '');
    if (!isVersion(version) || !/^(\/opt\/itemlogistics\/)?releases\/[^/]+$/.test(target)) {
        throw new Error(`${l[link]} points at ${JSON.stringify(target)}, which is not a release`);
    }
    return version;
}

/** The release that runs, checked: current points at releases/<v>, whose VERSION says v. Null when none is installed. */
export async function installedRelease(l: Layout): Promise<string | null> {
    const version = await linkedVersion(l, 'current');
    if (version === null) return null;
    const written = (await readSmall(join(l.release(version), 'VERSION')))?.trim();
    if (written !== version) throw new Error(`${l.current} points at ${version}, but its VERSION says ${JSON.stringify(written ?? null)}`);
    return version;
}

/** Points link at releases/<version>: a new link under a temporary name, renamed over the old one, the folder synced. */
export async function pointAt(l: Layout, link: Link, version: string): Promise<void> {
    const temp = join(l.opt, `.${link}.new`);
    await rm(temp, { force: true });
    await symlink(`releases/${version}`, temp);
    await rename(temp, l[link]);
    await syncDir(l.opt);
}

/** The versions in releases/, oldest first (temporary .incoming-* folders and anything else left out). */
export async function listReleases(l: Layout): Promise<string[]> {
    const names = await readdir(l.releases).catch(() => [] as string[]);
    const versions: string[] = [];
    for (const name of names) {
        if (isVersion(name) && (await lstatOrNull(join(l.releases, name)))?.isDirectory()) versions.push(name);
    }
    return versions.sort(compareVersions);
}

/** Moves the checked release from .incoming-<version> to releases/<version>; an older copy of that version goes first. */
export async function moveIntoPlace(l: Layout, version: string): Promise<void> {
    const target = l.release(version);
    await rm(target, { recursive: true, force: true });
    await rename(l.incoming(version), target);
    await syncDir(l.releases);
}

/** Writes a file of the release to path when it differs (mode as given); true when it changed something. */
async function put(from: string, path: string, mode: number): Promise<boolean> {
    const [want, have] = await Promise.all([hashFile(from), hashFile(path).catch(() => null)]);
    if (want.sha256 === have?.sha256) return false;
    const content = (await readSmall(from, 1024 * 1024)) ?? '';
    await writeAtomic(path, content, mode);
    return true;
}

/** The app unit of the release, as install.sh installs it; true when it differed (daemon-reload needed). */
export const putUnit = (l: Layout, version: string): Promise<boolean> =>
    put(join(l.release(version), 'system/itemlogistics.service'), l.unitFile, 0o644);

/** The wrappers itemlogistics-update and itemlogistics-cert of the release, as install.sh installs them. */
export async function putWrappers(l: Layout, version: string): Promise<void> {
    for (const name of ['itemlogistics-update', 'itemlogistics-cert']) {
        await put(join(l.release(version), 'system', name), join(l.sbin, name), 0o755);
    }
}
