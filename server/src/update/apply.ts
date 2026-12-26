// `itemlogistics-update apply [--reinstall] <package.tar.gz> [<sig.json>]` (docs/offline-updates.md, sections 4.2 and
// 4.4), with the lock held, the run log open and every step recorded in state.json. Everything that can refuse runs
// while the old version still serves: no open run, an installed release (check 4 needs one), checks 1 to 4 on the
// .sig.json, a version that failed here before (until --reinstall), free space, the staging copy (check 5), the own tar
// reader and the unpacked tree (check 6). Then: stop, backup set (a database copy that fails its integrity check
// refuses here, before the switch), release moved into place with its units, current switched, start, health. Any
// failure after the stop goes back to the old release, its units and, once the new version may have run, the data of
// the backup set. Success moves the updater link (after the new updater's self test), puts the new wrappers in place
// and prunes. With PostgreSQL the data is in no backup set and does not go back (database.ts). applyPackage does all of
// it for whoever holds the lock and has the signature file and the package; apply is the way from the terminal, with
// two paths. Only what applyPackage finds with the lock held counts.
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { backupBytes, takeBackup, type BackupSet } from './backup.ts';
import { beforeWords, databaseOf, staysWords } from './database.ts';
import { failedEntry, noteOutcome } from './failed.ts';
import { installedRelease, moveIntoPlace, pointAt, putUnits } from './release.ts';
import { daemonReload, stopService } from './service.ts';
import { checkSpace, packageFile, stagePackage, unpackRelease, type PackageSource } from './staging.ts';
import { refuseOpen } from './state.ts';
import { done, finish, goBack, manualSteps, startAndCheck, type Env, type Outcome } from './steps.ts';
import { checkSigned, checkVersions, readSignedFile, refusalOf, UpdateRefused } from './verify.ts';

export interface ApplyOptions {
    /** The same version again, or a version that failed here before. */
    readonly reinstall?: boolean;
}

/** Check 4 needs an installed release; without one the update is refused before anything is read. */
export async function requireInstalled(env: Pick<Env, 'l'>): Promise<string> {
    const installed = await installedRelease(env.l).catch((error: Error) => {
        throw new UpdateRefused(4, error.message);
    });
    if (installed === null) {
        throw new UpdateRefused(4, `no installed ItemLogistics found (${env.l.current} is missing); `
            + 'install the first release with its app/system/install.sh');
    }
    return installed;
}

/** What an update is made from: the text of its .sig.json, and the package, opened only once everything before it fits. */
export interface UpdateFiles {
    readonly sigFile: string;
    readonly tarball: PackageSource;
}

/** apply from the terminal. An open run and a missing install are told before a file that cannot be read. */
export async function apply(env: Env, tarball: string, sigPath: string, options: ApplyOptions = {}): Promise<Outcome> {
    await refuseOpen(env.l);
    await requireInstalled(env);
    return await applyPackage(env, { sigFile: await readSignedFile(sigPath), tarball: packageFile(tarball) }, options);
}

/**
 * The whole update, with the lock held: every check, the switch, the way back. A version that ended rolled back or
 * failed is remembered, an installed one forgotten (failed.ts). Throws an UpdateRefused for a refusal before the stop.
 */
export async function applyPackage(env: Env, files: UpdateFiles, options: ApplyOptions = {}): Promise<Outcome> {
    const outcome = await checkAndSwitch(env, files, options);
    await noteOutcome(env.l, outcome, (line) => env.log.error(line));
    return outcome;
}

async function checkAndSwitch(env: Env, { sigFile, tarball }: UpdateFiles, options: ApplyOptions): Promise<Outcome> {
    const { l, log, sc } = env;
    await refuseOpen(l);
    const from = await requireInstalled(env);
    const { manifest, key } = checkSigned(sigFile, env.keys);
    checkVersions(manifest, from, { reinstall: options.reinstall });
    const to = manifest.version;
    const failed = await failedEntry(l, to);
    if (failed && !options.reinstall) {
        throw new UpdateRefused(4, `${to} was installed here before and ${failed.result === 'failed' ? 'failed' : 'was rolled back'} `
            + `(${failed.at}); to try it again: itemlogistics-update apply --reinstall`, { code: 'failed-before' });
    }
    const database = await databaseOf(l, sc);
    log.info(`verified: ${manifest.product} ${to} (commit ${manifest.commit}), signed with ${key.keyId} (${key.slot} key); `
        + `installed ${from}, the update needs at least ${manifest.minFromVersion}${options.reinstall ? ' (--reinstall)' : ''}`);
    await done(env, 'verify', { from, to });

    try {
        await checkSpace([
            { path: l.staging, bytes: manifest.file.size, what: 'the package copy' },
            { path: l.releases, bytes: manifest.file.unpackedSize, what: 'the release' },
            { path: l.backups, bytes: await backupBytes(l, database.kind), what: 'the backup set' },
        ], env.fs);
        const staged = await stagePackage(l, tarball, manifest);
        log.info(`copied the package to ${staged}: size and sha256 match the manifest`);
        await done(env, 'stage');
        const incoming = await unpackRelease(l, staged, manifest);
        log.info(`unpacked and checked ${incoming}`);
        await done(env, 'unpack');
        if (database.kind === 'postgres') log.info(beforeWords(l, database, from, to));
        await env.beforeStop?.();
    } catch (error) {
        await rm(l.incoming(to), { recursive: true, force: true });
        throw error;
    } finally {
        await rm(join(l.staging, to), { recursive: true, force: true });
    }

    // From here on the app is stopped: the run must end with a release that runs, so signals no longer end it.
    env.protect?.();
    let set: BackupSet | null = null;
    let started = false;
    let startedAt = '';
    try {
        log.info(`stopping itemlogistics (${from})`);
        await stopService(sc);
        await done(env, 'stop');
        await env.afterStop?.();
        set = await takeBackup(l, from, to, new Date(), database.kind);
        const none = database.kind === 'sqlite' ? 'no database yet' : `without the database (${database.place})`;
        log.info(`backup set ${set.dir}: ${set.info.files.map((f) => `${f.name} (${f.size} bytes)`).join(', ') || none}; `
            + `${set.info.data.length} more files and folders of the data folder, ${set.info.ca.length} of ca/`);
        for (const skipped of set.info.skipped) log.error(`not in the backup set: ${skipped}`);
        await done(env, 'backup', { set: set.name });
        if (set.integrity) {
            throw new UpdateRefused(0, `the copy of the database fails PRAGMA integrity_check (${set.integrity}); repair the `
                + 'database before updating', { code: 'database' });
        }
        await moveIntoPlace(l, to);
        if (await putUnits(l, to)) {
            log.info(`the units changed with ${to}; reloading systemd`);
            await daemonReload(sc);
        }
        await pointAt(l, 'current', to);
        await done(env, 'switch', { current: to });
        // Recorded before the start: from here on a resume puts the data of the set back as well.
        await done(env, 'start');
        started = true;
        startedAt = new Date().toISOString();
        const why = await startAndCheck(env, to);
        if (why) throw new Error(why);
        await done(env, 'healthy', { current: to });
    } catch (error) {
        const reason = (error as Error).message;
        log.error(`the update to ${to} failed: ${reason}`);
        const back = await goBack(env, { version: from, set, restoreData: started && set !== null });
        // A release that never got as far as releases/<to> is of no use; one that did stays for prune.
        await rm(l.incoming(to), { recursive: true, force: true }).catch(() => {});
        if (back) {
            log.error(back);
            return { result: 'failed', from, to, backup: set?.name, message: `update to ${to} failed (${reason}); ${back}. ${manualSteps(l, from, set, database)}` };
        }
        if (error instanceof UpdateRefused) {
            return {
                result: 'refused', from, to, backup: set?.name, refusal: refusalOf(error),
                message: `refused: ${reason}; nothing was switched, ${from} runs again`,
            };
        }
        if (started && set && database.kind === 'postgres') {
            return {
                result: 'rolled-back', from, to, backup: set.name, databaseStays: true,
                message: `update to ${to} failed (${reason}); ${from} runs again. ${await staysWords(l, database, from, set.info.created)}`,
            };
        }
        const lost = started ? ` Changes made between ${startedAt} and ${new Date().toISOString()} are lost.` : '';
        return {
            result: 'rolled-back', from, to, backup: set?.name,
            message: `update to ${to} failed (${reason}); ${from} runs again${started ? ' on the data of the backup set' : ''}.${lost}`,
        };
    }

    await finish(env, to);
    return { result: 'updated', from, to, backup: set?.name, message: `updated from ${from} to ${to}` };
}
