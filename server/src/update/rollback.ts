// `itemlogistics-update rollback [--keep-data] --yes` (docs/offline-updates.md, sections 3.3 and 5): back to the
// previous release with the data of its backup set, the set made when the update to the running release began.
// Refused while a run is open, when there is no such set, when the set's pair does not fit (its "to" must be the
// running release, its "from" release must be on disk and whole), when a file of the set lost its bytes or when a
// drop-in has a setting only under a name that release does not know (setting-names.ts). First a
// fresh backup set of the current data is taken (<current>-to-<previous>-<time>), so the rollback itself can be undone;
// if the previous release does not get healthy (or a power cut ends the run), the current one comes back on that fresh
// set. The steps are those of apply (state.ts): stop, backup, switch (current and the units of the older set),
// restore (recorded before its data goes back, unless --keep-data, which keeps the current data: section 5's
// checklist), start, healthy, finish. The sign-ins of the current data, read from the fresh set, are carried into the
// restored data (sessions-carry.ts); the entries of the audit history since then are not, they stay in the fresh set
// (audit-note.ts).
import { join } from 'node:path';
import { hasHistory, keepNote, nameSetInNote } from './audit-note.ts';
import { backupBytes, checkBackup, restoreUnits, takeBackup, type BackupSet } from './backup.ts';
import { requireInstalled } from './apply.ts';
import { previousRelease } from './prune.ts';
import { SERVICE } from './paths.ts';
import { pointAt } from './release.ts';
import { daemonReload, stopService } from './service.ts';
import { wayBackRefusal } from './setting-names.ts';
import { checkSpace } from './staging.ts';
import { restoreCarrying } from './sessions-carry.ts';
import { refuseOpen } from './state.ts';
import { done, finish, goBack, manualSteps, startAndCheck, type Env, type Outcome } from './steps.ts';
import { UpdateRefused } from './verify.ts';

export interface RollbackOptions {
    readonly yes: boolean;
    readonly keepData: boolean;
}

export async function rollback(env: Env, options: RollbackOptions): Promise<Outcome> {
    const { l, log, sc } = env;
    await refuseOpen(l);
    const current = await requireInstalled(env);
    const previous = await previousRelease(l, current);
    if (!previous) {
        throw new UpdateRefused(0, `there is no backup set of an update to ${current}, so there is nothing to go back to`);
    }
    const { version, set } = previous;
    if (previous.problem) throw new UpdateRefused(0, `cannot go back to ${version} with ${set.name}: ${previous.problem}`);
    await checkBackup(set);
    const unknown = wayBackRefusal(l.root, `${SERVICE}.service`, join(l.release(version), 'system', `${SERVICE}.service`));
    if (unknown) throw new UpdateRefused(0, `cannot go back to ${version} with the settings of this server: ${unknown}`);

    const data = options.keepData ? 'keeps the current data' : `restores the data of ${set.info.created}`;
    log.info(`rollback: ${current} -> ${version}; ${data} (backup set ${set.dir})`);
    if (!options.yes) {
        if (!options.keepData) {
            log.info(`everything changed in ItemLogistics since ${set.info.created} would be lost.`);
            if (await hasHistory(l)) log.info('the entries of the audit history since then would stay only in the backup set that the rollback makes first.');
        }
        return { result: 'planned', from: current, to: version, message: 'nothing was changed; to roll back, run it again with --yes' };
    }
    // The fresh backup set of the current data must fit before the app stops.
    await checkSpace([{ path: l.backups, bytes: await backupBytes(l), what: 'the backup of the current data' }], env.fs);

    env.protect?.();
    let fresh: BackupSet | null = null;
    let touched = false;
    try {
        log.info(`stopping itemlogistics (${current})`);
        await stopService(sc);
        await done(env, 'stop', { from: current, to: version });
        fresh = await takeBackup(l, current, version);
        log.info(`backup set of the current data: ${fresh.dir}`);
        for (const skipped of fresh.info.skipped) log.error(`not in the backup set: ${skipped}`);
        // The current data goes away only with --keep-data unset; a damaged copy of it is kept, not a reason to stay.
        if (fresh.integrity) log.error(`the copy of the current database fails PRAGMA integrity_check (${fresh.integrity})`);
        if (!options.keepData) await keepNote(l, fresh, log);
        await done(env, 'backup', { set: fresh.name });
        await pointAt(l, 'current', version);
        if (await restoreUnits(l, set)) await daemonReload(sc);
        await done(env, 'switch', { current: version });
        touched = true;
        if (!options.keepData) {
            // Recorded before the first file changes: a cut in the middle of the restore puts the fresh set back.
            await done(env, 'restore');
            await restoreCarrying(l, set, fresh, log);
            log.info(`restored the data of ${set.name} (sha256 checked)`);
            await nameSetInNote(l, fresh.name, log);
        }
        await done(env, 'start');
        const why = await startAndCheck(env, version);
        if (why) throw new Error(why);
        await done(env, 'healthy', { current: version });
    } catch (error) {
        const reason = (error as Error).message;
        log.error(`the rollback to ${version} failed: ${reason}`);
        const back = await goBack(env, { version: current, set: fresh, restoreData: touched && fresh !== null });
        if (back) {
            log.error(back);
            return { result: 'failed', from: current, to: version, backup: fresh?.name, message: `rollback to ${version} failed (${reason}); ${back}. ${manualSteps(l, current, fresh)}` };
        }
        return { result: 'rolled-back', from: current, to: version, backup: fresh?.name, message: `rollback to ${version} failed (${reason}); ${current} runs again on its data` };
    }

    // As after an apply: the updater of that release only when it passes its self test.
    await finish(env, version);
    return {
        result: 'reverted', from: current, to: version, backup: fresh.name,
        message: `rolled back from ${current} to ${version}${options.keepData ? ' (current data kept)' : ` with the data of ${set.info.created}`}; `
            + `the data of ${current} is in ${fresh.dir}`,
    };
}
