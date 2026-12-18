// What stays on disk (docs/offline-updates.md, sections 4.4, step 7, and 5): the releases current and updater point
// at and the previous one (the release the newest backup set for current belongs to, so `rollback` can go back to it);
// always that rollback set and the newest other complete sets, five in all; the newest run logs. Everything else in
// releases/, backups/ and staging/ is removed: other releases, incomplete sets, .incoming-* folders and staged copies
// a broken run left. Runs with the lock held (after apply and rollback, or as `itemlogistics-update prune`).
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { listBackups, type BackupSet } from './backup.ts';
import type { Log } from './log.ts';
import type { Layout } from './paths.ts';
import { linkedVersion, listReleases } from './release.ts';
import { lstatOrNull, readSmall } from './files.ts';
import { REQUIRED_FILES } from './staging.ts';
import { UpdateRefused } from './verify.ts';

export const KEEP_SETS = 5;
export const KEEP_LOGS = 20;

/** Why a release on disk cannot be gone back to, or null when it can (its files are there, VERSION fits). */
export async function releaseProblem(l: Layout, version: string): Promise<string | null> {
    for (const file of REQUIRED_FILES) {
        if (!(await lstatOrNull(join(l.release(version), file)))?.isFile()) return `releases/${version} lacks ${file}`;
    }
    const written = (await readSmall(join(l.release(version), 'VERSION')))?.trim();
    return written === version ? null : `releases/${version}/VERSION says ${JSON.stringify(written ?? null)}`;
}

export interface Previous {
    readonly version: string;
    readonly set: BackupSet;
    /** Why `rollback` cannot go back to it, or null. */
    readonly problem: string | null;
}

/**
 * The release to go back to from current: the one the newest complete backup set made on the way to current came
 * from. An older set is never taken instead, so a rollback never skips the newest data it could restore.
 */
export async function previousRelease(l: Layout, current: string): Promise<Previous | null> {
    for (const { set } of await listBackups(l)) {
        if (set?.info.to !== current || set.info.from === current) continue;
        return { version: set.info.from, set, problem: await releaseProblem(l, set.info.from) };
    }
    return null;
}

export async function prune(env: { l: Layout; log: Log }): Promise<void> {
    const { l, log } = env;
    const current = await linkedVersion(l, 'current');
    // Never without current (removed by mistake, or an install.sh that broke off): it would keep only the updater's release.
    if (current === null) throw new UpdateRefused(0, `no installed ItemLogistics found (${l.current} is missing); nothing was removed`);
    const updater = await linkedVersion(l, 'updater');
    const previous = await previousRelease(l, current);
    const keep = new Set([current, updater, previous?.version].filter((v): v is string => !!v));

    for (const version of await listReleases(l)) {
        if (keep.has(version)) continue;
        await rm(l.release(version), { recursive: true, force: true });
        log.info(`removed the release ${version}`);
    }
    for (const name of await readdir(l.releases).catch(() => [] as string[])) {
        if (!name.startsWith('.incoming-')) continue;
        await rm(join(l.releases, name), { recursive: true, force: true });
        log.info(`removed the unfinished ${name}`);
    }

    // The rollback set first, then the newest complete sets up to KEEP_SETS.
    const sets = await listBackups(l);
    const keepSets = new Set(previous ? [previous.set.name] : []);
    for (const { set } of sets) if (set && keepSets.size < KEEP_SETS) keepSets.add(set.name);
    for (const { name, set } of sets) {
        if (keepSets.has(name)) continue;
        await rm(join(l.backups, name), { recursive: true, force: true });
        log.info(`removed the backup set ${name}${set ? '' : ' (incomplete)'}`);
    }

    for (const name of await readdir(l.staging).catch(() => [] as string[])) {
        await rm(join(l.staging, name), { recursive: true, force: true });
    }

    const logs = (await readdir(l.state).catch(() => [] as string[])).filter((n) => /^\d{8}T\d{6}Z-[a-z]+(-\d+)?\.log$/.test(n)).sort();
    for (const name of logs.slice(0, Math.max(0, logs.length - KEEP_LOGS))) await rm(join(l.state, name), { force: true });
}
