// `itemlogistics-update status` and status.json (docs/offline-updates.md, section 4.1): the running and previous
// release, the updater, the releases on disk, an open run (state.json), the versions that failed here, the last run's
// result, the served HTTPS certificate with the certificate warnings (cert-served.ts), whether requests from the browser
// are taken (web-switch.ts) and the backup sets. status.json
// (/var/lib/itemlogistics-update/status.json, root 0644) holds the last run's result and the certificate warnings for
// the CLI and, later, the app; the status commands only print, they never write it.
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { listBackups, readBackup } from './backup.ts';
import { databaseForWords } from './database.ts';
import type { HostFacts } from '../tls/names.ts';
import { certReport, type CertDetails, type CertReport } from './cert-served.ts';
import { readFailed } from './failed.ts';
import { lstatOrNull, readSmall, writeAtomic } from './files.ts';
import type { Log } from './log.ts';
import { DOCS, type Layout } from './paths.ts';
import { previousRelease } from './prune.ts';
import { liveHolder } from './lock.ts';
import { installedRelease, linkedVersion, listReleases } from './release.ts';
import { activeState, RUNNING, type Systemctl } from './service.ts';
import { LEFT_OPEN, readState, type RunRecord } from './state.ts';
import type { Outcome } from './steps.ts';
import { MAX_STATUS } from './web-files.ts';
import { webLine } from './web-switch.ts';

/** The certificate part of status.json: when it was looked at, the served certificate and the warnings in words, and the details for the app. */
export interface CertNote {
    readonly checked: string;
    readonly served: string;
    readonly warnings: readonly string[];
    /** Missing in a file of an older updater; null when the certificates cannot be read. */
    readonly details?: CertDetails | null;
}

export interface Status extends Outcome {
    readonly command: string;
    readonly started: string;
    readonly finished: string;
    readonly log: string | null;
    readonly certificates?: CertNote;
}

/** status.json as read: a run's status, or only the certificate part before the first run. */
export type StatusFile = Partial<Status> & { readonly certificates?: CertNote };

const note = ({ served, warnings, details }: CertReport, now: Date): CertNote => ({ checked: now.toISOString(), served, warnings, details });

/** Writes the run's status, all but the name of a refusal, with the certificate warnings of now (a failure to read them is a warning itself). */
export async function writeStatus(l: Layout, { refusal, ...status }: Status, now = new Date(), host?: HostFacts): Promise<void> {
    const certificates = await certReport(l, now, host).then((r) => note(r, now),
        (error: Error): CertNote => ({ checked: now.toISOString(), served: 'unknown', warnings: [`the certificates cannot be read: ${error.message}`], details: null }));
    await writeAtomic(l.statusFile, `${JSON.stringify({ ...status, certificates }, null, 2)}\n`, 0o644);
}

/**
 * Puts the certificates into status.json and keeps the last run there: the certificate tool's commands that change
 * something (cert-lock.ts), while they hold the update lock (unlocked, an apply's writeStatus could be lost).
 */
export async function noteCertificates(l: Layout, report: CertReport, now: Date): Promise<void> {
    const old = await readStatus(l);
    await writeAtomic(l.statusFile, `${JSON.stringify({ ...(old ?? {}), certificates: note(report, now) }, null, 2)}\n`, 0o644);
}

export async function readStatus(l: Layout): Promise<StatusFile | null> {
    try {
        return JSON.parse((await readSmall(l.statusFile, MAX_STATUS)) ?? 'null') as StatusFile | null;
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

/**
 * The warning for a run that is open while the app runs and no updater does: it was ended while it started the app (or
 * someone started the app). The next start of the app runs resume, which goes back to the data of the set and discards
 * what was entered meanwhile (unless the new release served long enough that resume refuses instead: resume.ts).
 */
const runningWhileOpen = (l: Layout, open: RunRecord, stays: boolean): string =>
    `WARNING:  itemlogistics runs while the ${open.command} ${open.from} -> ${open.to} is open (step ${open.step}). `
    + `The next start of the app runs resume: it goes back to ${open.from}${stays ? ` with the files of the data folder of ${open.set}; the database stays as it is. `
        : `${open.set ? ` with the data of ${open.set}` : ''} and discards what was entered since. `}`
    + 'Decide now: sudo itemlogistics-update resume goes back at once'
    + `${open.step === 'start' ? `; to keep ${open.to}: sudo rm ${l.stateFile}` : ''} (docs/updating.md, "After a power cut", at ${DOCS}).`;

export async function printStatus(
    l: Layout, log: Log, printable: (text: string) => string, sc?: Systemctl, now = new Date(),
): Promise<boolean> {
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
    const database = await databaseForWords(l);
    if (database.kind === 'postgres') log.info(`database:  ${database.place}; it is in no backup set, and no way back changes it`);
    log.info(`releases:  ${(await listReleases(l)).join(', ') || 'none'}`);
    try {
        const open = await readState(l);
        if (open) {
            log.info(`open run:  ${open.command} ${open.from} -> ${open.to}, stopped after the step ${open.step}; `
                + 'the resume unit finishes it before the app starts (or: sudo itemlogistics-update resume)');
            if (LEFT_OPEN.includes(open.step) && sc && !(await liveHolder(l)) && RUNNING.includes(await activeState(sc))) {
                const set = open.set ? await readBackup(l, open.set) : null;
                log.error(runningWhileOpen(l, open, set?.info.database === 'postgres'));
            }
        }
    } catch (error) {
        log.error(`open run:  ${printable((error as Error).message)}`);
    }
    try {
        const failed = await readFailed(l);
        if (failed.length > 0) {
            log.info(`failed:    ${failed.map((f) => `${f.version} (${f.result}, ${f.at})`).join(', ')}; `
                + 'apply refuses these until --reinstall');
        }
    } catch (error) {
        log.error(`failed:    ${printable((error as Error).message)}`);
    }

    const last = await readStatus(l);
    if (last?.command) {
        const pair = last.from && last.to ? ` ${last.from} -> ${last.to}` : '';
        log.info(`last run:  ${last.command}${pair}: ${last.result}, ${last.finished}`);
        log.info(`           ${printable(last.message ?? '')}`);
        if (last.log) log.info(`           log: ${join(l.state, last.log)}`);
    } else {
        log.info('last run:  none recorded');
    }

    // The certificate the app serves and the warnings of itemlogistics-cert status, also kept in status.json.
    const report = await certReport(l, now);
    log.info(`https:     ${printable(report.served)}`);
    for (const line of report.warnings) log.error(`WARNING:  ${printable(line)}`);

    log.info(`browser:   ${await webLine(l, sc, now)}`);

    const lock = await readSmall(l.lockFile).catch(() => null);
    if (lock) log.info(`lock:      ${printable(lock.trim())} (an update may be running)`);

    const sets = await listBackups(l);
    log.info(`backup sets in ${l.backups}:${sets.length === 0 ? ' none' : ''}`);
    for (const { name, set } of sets) {
        const what = set
            ? `${set.info.database === 'postgres' ? 'without the database (PostgreSQL)' : `${set.info.files.length} database file(s)`}, ${size(await folderBytes(join(l.backups, name)))}, made ${set.info.created}`
                + `${set.info.skipped.length ? `; skipped: ${printable(set.info.skipped.join(', '))}` : ''}`
            : 'incomplete';
        log.info(`  ${name}: ${what}`);
    }
    return true;
}
