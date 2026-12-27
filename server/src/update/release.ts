// The releases in /opt/itemlogistics/releases and the symlinks current (what the app runs) and updater (whose
// node/update.mjs the wrappers and the resume unit run): read, switched atomically as install.sh and the test
// instance's deployer do (a new link under a temporary name renamed over the old one, the folder synced), and the
// units and wrappers a release brings put in place the way install.sh puts them (docs/offline-updates.md, sections
// 4.1 and 4.4, step 5). The site's drop-ins in itemlogistics.service.d/ are never touched here.
import { readdir, readlink, rename, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { hashFile, lstatOrNull, readSmall, syncDir, writeAtomic } from './files.ts';
import { RENEW_TIMER, RENEW_UNIT, RESUME_UNIT, SERVICE, type Layout } from './paths.ts';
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

/**
 * Moves the checked release from .incoming-<version> to releases/<version>. A copy of that version already there (the
 * running one, for apply --reinstall) is renamed aside first and removed only once the new one is in place, so a power
 * cut in between leaves one of them for ensureRelease.
 */
export async function moveIntoPlace(l: Layout, version: string): Promise<void> {
    const target = l.release(version);
    await rm(l.aside(version), { recursive: true, force: true });
    if (await lstatOrNull(target)) await rename(target, l.aside(version));
    await rename(l.incoming(version), target);
    await syncDir(l.releases);
    await rm(l.aside(version), { recursive: true, force: true });
}

/** Makes sure releases/<version> is there before current points at it again: one moved aside comes back. */
export async function ensureRelease(l: Layout, version: string): Promise<void> {
    if ((await lstatOrNull(l.release(version)))?.isDirectory()) return;
    for (const leftover of [l.aside(version), l.incoming(version)]) {
        if (!(await lstatOrNull(leftover))?.isDirectory()) continue;
        await rename(leftover, l.release(version));
        await syncDir(l.releases);
        return;
    }
    throw new Error(`${l.release(version)} is missing`);
}

/** Whether path is missing or holds something else than from. */
export async function differs(from: string, path: string): Promise<boolean> {
    const [want, have] = await Promise.all([hashFile(from), hashFile(path).catch(() => null)]);
    return want.sha256 !== have?.sha256;
}

/** Writes a file of the release to path when it differs (mode as given); true when it changed something. */
export async function put(from: string, path: string, mode: number): Promise<boolean> {
    if (!await differs(from, path)) return false;
    const content = (await readSmall(from, 1024 * 1024)) ?? '';
    await writeAtomic(path, content, mode);
    return true;
}

/**
 * Step 5, the unit refresh: the app unit, the resume unit and the renewal's service and timer of
 * releases/<version>/system/ replace the installed ones where they differ (a unit the release does not have is
 * removed); true when something changed (daemon-reload needed). Whether the timer is enabled stays as it was (cert init
 * enables it). Switching back puts the backup set's units back (backup.ts, restoreUnits).
 */
export async function putUnits(l: Layout, version: string): Promise<boolean> {
    let changed = false;
    const units = [[`${SERVICE}.service`, l.unitFile], [RESUME_UNIT, l.resumeUnitFile], [RENEW_UNIT, l.renewUnitFile],
        [RENEW_TIMER, l.renewTimerFile]] as const;
    for (const [name, path] of units) {
        const from = join(l.release(version), 'system', name);
        if (await lstatOrNull(from)) {
            changed = (await put(from, path, 0o644)) || changed;
        } else if (await lstatOrNull(path)) {
            await rm(path, { force: true });
            await syncDir(l.units);
            changed = true;
        }
    }
    return changed;
}

/** The commands itemlogistics-update, itemlogistics-cert and itemlogistics-server of the release, as install.sh installs them. */
export async function putWrappers(l: Layout, version: string): Promise<void> {
    for (const name of ['itemlogistics-update', 'itemlogistics-cert', 'itemlogistics-server']) {
        await put(join(l.release(version), 'system', name), join(l.sbin, name), 0o755);
    }
}
