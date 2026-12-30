// What stays on disk (docs/offline-updates.md, sections 4.4, step 7, and 5): the releases current and updater point
// at and the previous one (the release the newest backup set for current belongs to, so `rollback` can go back to it);
// always that rollback set and the newest other complete sets, five in all, and for each key of a licence.key that the
// one in the data folder lacks the newest set that has it, as that can be its last copy; the newest run logs; and whatever an open
// run in state.json names (its releases, its set, and its leftovers too, for resume, unless it is the caller's own run
// that got healthy). Everything else in releases/, backups/ and staging/ is removed: other releases, incomplete sets,
// .incoming-* and .replaced-* folders and staged copies a broken run left.
// Runs with the lock held (after apply, rollback and resume, or as `itemlogistics-update prune`).
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { keysOnlyIn, listBackups, type BackupSet } from './backup.ts';
import { LICENCE_KEY_FILE } from '../db/licence-key-file.ts';
import type { Log } from './log.ts';
import type { Layout } from './paths.ts';
import { linkedVersion, listReleases } from './release.ts';
import { lstatOrNull, readSmall } from './files.ts';
import { REQUIRED_FILES } from './staging.ts';
import { readState } from './state.ts';
import { UpdateRefused } from './verify.ts';

export const KEEP_SETS = 5;
export const KEEP_LOGS = 20;

/** The files below current/ that a unit's ExecStart names: the program systemd starts, and its script when it is Node. */
export function startedFiles(unit: string): string[] {
    return [...unit.matchAll(/^ExecStart=.*$/gm)]
        .flatMap(([line]) => [...line.matchAll(/\/opt\/itemlogistics\/current\/(\S+)/g)].map((m) => m[1]!));
}

/**
 * Why a release on disk cannot be gone back to, or null when it can (its files are there, VERSION fits). The files
 * its own unit starts are asked for too, as another release may start one that REQUIRED_FILES of this one does not hold.
 */
export async function releaseProblem(l: Layout, version: string): Promise<string | null> {
    const unit = await readSmall(join(l.release(version), 'system/itemlogistics.service')).catch(() => null);
    for (const file of [...REQUIRED_FILES, ...startedFiles(unit ?? '')]) {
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

export interface PruneOptions {
    /**
     * The open record is the caller's own run, which got healthy (step 7 of apply, rollback or resume): its releases
     * and set are still kept, but its leftovers are not needed for a resume any more and go.
     */
    readonly ownRun?: boolean;
}

export async function prune(env: { l: Layout; log: Log }, options: PruneOptions = {}): Promise<void> {
    const { l, log } = env;
    const current = await linkedVersion(l, 'current');
    // Never without current (removed by mistake, or an install.sh that broke off): it would keep only the updater's release.
    if (current === null) throw new UpdateRefused(0, `no installed ItemLogistics found (${l.current} is missing); nothing was removed`);
    const updater = await linkedVersion(l, 'updater');
    const previous = await previousRelease(l, current);
    const open = await readState(l);
    const keep = new Set([current, updater, previous?.version, open?.from, open?.to].filter((v): v is string => !!v));
    const keepLeftovers = open !== null && !options.ownRun;

    for (const version of await listReleases(l)) {
        if (keep.has(version)) continue;
        await rm(l.release(version), { recursive: true, force: true });
        log.info(`removed the release ${version}`);
    }
    for (const name of keepLeftovers ? [] : await readdir(l.releases).catch(() => [] as string[])) {
        if (!name.startsWith('.incoming-') && !name.startsWith('.replaced-')) continue;
        await rm(join(l.releases, name), { recursive: true, force: true });
        log.info(`removed the unfinished ${name}`);
    }

    // The rollback set first, then the newest complete sets up to KEEP_SETS.
    const sets = await listBackups(l);
    const keepSets = new Set([previous?.set.name, open?.set].filter((n): n is string => !!n));
    for (const { set } of sets) if (set && keepSets.size < KEEP_SETS) keepSets.add(set.name);
    const kept = new Set(sets.flatMap(({ set }) => (set && keepSets.has(set.name) ? keysOnlyIn(l, set) : [])));
    for (const { set } of sets) {
        const only = set && !keepSets.has(set.name) ? keysOnlyIn(l, set).filter((id) => !kept.has(id)) : [];
        if (!set || only.length === 0) continue;
        for (const id of only) kept.add(id);
        keepSets.add(set.name);
        log.info(`kept the backup set ${set.name}: its ${LICENCE_KEY_FILE} has a key that the one in ${l.data} lacks`);
    }
    for (const { name, set } of sets) {
        if (keepSets.has(name)) continue;
        await rm(join(l.backups, name), { recursive: true, force: true });
        log.info(`removed the backup set ${name}${set ? '' : ' (incomplete)'}`);
    }

    for (const name of keepLeftovers ? [] : await readdir(l.staging).catch(() => [] as string[])) {
        await rm(join(l.staging, name), { recursive: true, force: true });
    }

    const logs = (await readdir(l.state).catch(() => [] as string[])).filter((n) => /^\d{8}T\d{6}Z-[a-z]+(-\d+)?\.log$/.test(n)).sort();
    for (const name of logs.slice(0, Math.max(0, logs.length - KEEP_LOGS))) await rm(join(l.state, name), { force: true });
}
