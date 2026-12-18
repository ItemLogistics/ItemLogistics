// `itemlogistics-update apply <package.tar.gz> [<sig.json>]` (docs/offline-updates.md, sections 4.2 and 4.4), with the
// lock held and the run log open. Everything that can refuse runs while the old version still serves: an installed
// release (check 4 needs one), checks 1 to 4 on the .sig.json, free space, the staging copy (check 5), the own tar
// reader and the unpacked tree (check 6). Then: stop, backup set, release moved into place with its unit, current
// switched, start, health. Any failure after the stop goes back to the old release, its unit and, once the new
// version was started, the database bytes of the backup set. Success moves the updater link (after the new
// updater's self test), puts the new wrappers in place and prunes.
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { databaseSize, takeBackup, type BackupSet } from './backup.ts';
import { prune } from './prune.ts';
import { installedRelease, moveIntoPlace, pointAt, putUnit, putWrappers } from './release.ts';
import { daemonReload, stopService } from './service.ts';
import { checkSpace, stagePackage, unpackRelease } from './staging.ts';
import { done, goBack, manualSteps, startAndCheck, type Env, type Outcome } from './steps.ts';
import { checkSigned, checkVersions, readSignedFile, UpdateRefused } from './verify.ts';

/** Check 4 needs an installed release; without one the update is refused before anything is read. */
export async function requireInstalled(env: Env): Promise<string> {
    const installed = await installedRelease(env.l).catch((error: Error) => {
        throw new UpdateRefused(4, error.message);
    });
    if (installed === null) {
        throw new UpdateRefused(4, `no installed ItemLogistics found (${env.l.current} is missing); `
            + 'install the first release with its app/system/install.sh');
    }
    return installed;
}

export async function apply(env: Env, tarball: string, sigPath: string): Promise<Outcome> {
    const { l, log, sc } = env;
    const from = await requireInstalled(env);
    const { manifest, key } = checkSigned(await readSignedFile(sigPath), env.keys);
    checkVersions(manifest, from);
    const to = manifest.version;
    log.info(`verified: ${manifest.product} ${to} (commit ${manifest.commit}), signed with ${key.keyId} (${key.slot} key); `
        + `installed ${from}, the update needs at least ${manifest.minFromVersion}`);
    await done(env, 'verify', { from, to });

    try {
        const dbBytes = await databaseSize(l);
        await checkSpace([
            { path: l.staging, bytes: manifest.file.size, what: 'the package copy' },
            { path: l.releases, bytes: manifest.file.unpackedSize, what: 'the release' },
            { path: l.backups, bytes: dbBytes, what: 'the database backup' },
        ], env.fs);
        const staged = await stagePackage(l, tarball, manifest);
        log.info(`copied the package to ${staged}: size and sha256 match the manifest`);
        await done(env, 'stage');
        const incoming = await unpackRelease(l, staged, manifest);
        log.info(`unpacked and checked ${incoming}`);
        await done(env, 'unpack');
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
        set = await takeBackup(l, from, to);
        log.info(`backup set ${set.dir}: ${set.info.files.map((f) => `${f.name} (${f.size} bytes)`).join(', ') || 'no database yet'}`);
        await done(env, 'backup', { set: set.name });
        await moveIntoPlace(l, to);
        if (await putUnit(l, to)) {
            log.info(`the unit changed with ${to}; reloading systemd`);
            await daemonReload(sc);
        }
        await pointAt(l, 'current', to);
        await done(env, 'switch', { current: to });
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
            return { result: 'failed', from, to, backup: set?.name, message: `update to ${to} failed (${reason}); ${back}. ${manualSteps(l, from, set)}` };
        }
        const lost = started ? ` Changes made between ${startedAt} and ${new Date().toISOString()} are lost.` : '';
        return {
            result: 'rolled-back', from, to, backup: set?.name,
            message: `update to ${to} failed (${reason}); ${from} runs again${started ? ' on the database of the backup set' : ''}.${lost}`,
        };
    }

    await finish(env, to);
    return { result: 'updated', from, to, backup: set?.name, message: `updated from ${from} to ${to}` };
}

/** Step 7 after the app is healthy: the updater link (only when the new updater passes its self test), wrappers, prune. */
async function finish(env: Env, to: string): Promise<void> {
    const { l, log } = env;
    try {
        if (await env.selftest(to)) {
            await pointAt(l, 'updater', to);
            await putWrappers(l, to);
            log.info(`the updater is now the one of ${to}`);
        } else {
            log.error(`the self test of ${to}'s updater failed; the updater stays the one that ran this update`);
        }
        await prune(env);
        await done(env, 'finish');
    } catch (error) {
        // The update itself is done and healthy; what is left over is tidied by the next run or `prune`.
        log.error(`after the update: ${(error as Error).message}`);
    }
}
