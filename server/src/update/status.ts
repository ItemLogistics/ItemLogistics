// `itemlogistics-update status` and status.json (docs/offline-updates.md, section 4.1): the running and previous
// release, the updater, the releases on disk, the last run's result and the backup sets. status.json
// (/var/lib/itemlogistics-update/status.json, root 0644) holds the last run's result for the CLI and, later, the app.
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { listBackups } from './backup.ts';
import { lstatOrNull, readSmall, writeAtomic } from './files.ts';
import type { Log } from './log.ts';
import type { Layout } from './paths.ts';
import { previousRelease } from './prune.ts';
import { installedRelease, linkedVersion, listReleases } from './release.ts';
import type { Outcome } from './steps.ts';

export interface Status extends Outcome {
    readonly command: string;
    readonly started: string;
    readonly finished: string;
    readonly log: string | null;
}

export async function writeStatus(l: Layout, status: Status): Promise<void> {
    await writeAtomic(l.statusFile, `${JSON.stringify(status, null, 2)}\n`, 0o644);
}

export async function readStatus(l: Layout): Promise<Status | null> {
    try {
        return JSON.parse((await readSmall(l.statusFile)) ?? 'null') as Status | null;
    } catch {
        return null;
    }
}

async function folderBytes(dir: string): Promise<number> {
    let total = 0;
    for (const name of await readdir(dir).catch(() => [] as string[])) {
        const s = await lstatOrNull(join(dir, name));
        if (s?.isFile()) total += s.size;
        else if (s?.isDirectory()) total += await folderBytes(join(dir, name));
    }
    return total;
}

const size = (bytes: number): string => (bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

export async function printStatus(l: Layout, log: Log, printable: (text: string) => string): Promise<boolean> {
    const current = await installedRelease(l).catch((error: Error) => {
        log.error(error.message);
        return null;
    });
    if (current === null) {
        log.info(`installed: none found (${l.current})`);
        return false;
    }
    const commit = (await readSmall(join(l.release(current), 'COMMIT')))?.trim() ?? 'unknown';
    log.info(`installed: ${current} (commit ${commit})`);
    log.info(`updater:   ${(await linkedVersion(l, 'updater').catch(() => null)) ?? 'missing'}`);
    const previous = await previousRelease(l, current);
    log.info(previous === null
        ? 'previous:  none (no backup set of an update to this release)'
        : `previous:  ${previous.version} (rollback with backup set ${previous.set.name}`
            + `${previous.problem ? `; not possible: ${previous.problem}` : ''})`);
    log.info(`releases:  ${(await listReleases(l)).join(', ') || 'none'}`);

    const last = await readStatus(l);
    if (last) {
        const pair = last.from && last.to ? ` ${last.from} -> ${last.to}` : '';
        log.info(`last run:  ${last.command}${pair}: ${last.result}, ${last.finished}`);
        log.info(`           ${printable(last.message)}`);
        if (last.log) log.info(`           log: ${join(l.state, last.log)}`);
    } else {
        log.info('last run:  none recorded');
    }

    const lock = await readSmall(l.lockFile).catch(() => null);
    if (lock) log.info(`lock:      ${printable(lock.trim())} (an update may be running)`);

    const sets = await listBackups(l);
    log.info(`backup sets in ${l.backups}:${sets.length === 0 ? ' none' : ''}`);
    for (const { name, set } of sets) {
        const what = set
            ? `${set.info.files.length} database file(s), ${size(await folderBytes(join(l.backups, name)))}, made ${set.info.created}`
            : 'incomplete';
        log.info(`  ${name}: ${what}`);
    }
    return true;
}
