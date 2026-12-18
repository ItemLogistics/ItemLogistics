// `itemlogistics-update rollback [--keep-data] --yes` (docs/offline-updates.md, sections 3.3 and 5): back to the
// previous release with the database of its backup set, the set made when the update to the running release began.
// Refused when there is no such set, when the set's pair does not fit (its "to" must be the running release, its
// "from" release must be on disk and whole) or when a file of the set lost its bytes. First a fresh backup set of the
// current data is taken (<current>-to-<previous>-<time>), so the rollback itself can be undone; if the previous
// release does not get healthy, the current one comes back on that fresh set. --keep-data keeps the current database
// (to test that the previous release runs on the newer database; section 5's checklist).
import { checkBackup, databaseSize, takeBackup, type BackupSet } from './backup.ts';
import { requireInstalled } from './apply.ts';
import { previousRelease, prune } from './prune.ts';
import { pointAt } from './release.ts';
import { stopService } from './service.ts';
import { checkSpace } from './staging.ts';
import { done, goBack, manualSteps, type Env, type Outcome } from './steps.ts';
import { UpdateRefused } from './verify.ts';

export interface RollbackOptions {
    readonly yes: boolean;
    readonly keepData: boolean;
}

export async function rollback(env: Env, options: RollbackOptions): Promise<Outcome> {
    const { l, log, sc } = env;
    const current = await requireInstalled(env);
    const previous = await previousRelease(l, current);
    if (!previous) {
        throw new UpdateRefused(0, `there is no backup set of an update to ${current}, so there is nothing to go back to`);
    }
    const { version, set } = previous;
    if (previous.problem) throw new UpdateRefused(0, `cannot go back to ${version} with ${set.name}: ${previous.problem}`);
    await checkBackup(set);

    const data = options.keepData ? 'keeps the current database' : `restores the database of ${set.info.created}`;
    log.info(`rollback: ${current} -> ${version}; ${data} (backup set ${set.dir})`);
    if (!options.yes) {
        if (!options.keepData) log.info(`everything changed in ItemLogistics since ${set.info.created} would be lost.`);
        return { result: 'planned', from: current, to: version, message: 'nothing was changed; to roll back, run it again with --yes' };
    }
    // The fresh backup set of the current data must fit before the app stops.
    await checkSpace([{ path: l.backups, bytes: await databaseSize(l), what: 'the backup of the current database' }], env.fs);

    env.protect?.();
    let fresh: BackupSet | null = null;
    try {
        log.info(`stopping itemlogistics (${current})`);
        await stopService(sc);
        await done(env, 'stop');
        fresh = await takeBackup(l, current, version);
        log.info(`backup set of the current data: ${fresh.dir}`);
        await done(env, 'backup', { set: fresh.name });
    } catch (error) {
        const reason = (error as Error).message;
        log.error(`rollback stopped before anything was switched: ${reason}`);
        const back = await goBack(env, { version: current, set: null, restoreData: false });
        if (back) return { result: 'failed', from: current, to: version, message: `${reason}; ${back}. ${manualSteps(l, current, null)}` };
        return { result: 'rolled-back', from: current, to: version, message: `rollback to ${version} failed (${reason}); ${current} runs again` };
    }

    const why = await goBack(env, { version, set, restoreData: !options.keepData });
    if (why) {
        log.error(`the rollback to ${version} failed: ${why}`);
        const back = await goBack(env, { version: current, set: fresh, restoreData: true });
        if (back) {
            log.error(back);
            return { result: 'failed', from: current, to: version, backup: fresh.name, message: `rollback to ${version} failed (${why}); ${back}. ${manualSteps(l, current, fresh)}` };
        }
        return { result: 'rolled-back', from: current, to: version, backup: fresh.name, message: `rollback to ${version} failed (${why}); ${current} runs again on its data` };
    }

    try {
        // As after an apply: the updater of that release only when it passes its self test.
        if (await env.selftest(version)) await pointAt(l, 'updater', version);
        else log.error(`the self test of ${version}'s updater failed; the updater stays the one that ran this rollback`);
        await prune(env);
    } catch (error) {
        log.error(`after the rollback: ${(error as Error).message}`);
    }
    return {
        result: 'reverted', from: current, to: version, backup: fresh.name,
        message: `rolled back from ${current} to ${version}${options.keepData ? ' (current database kept)' : ` with the database of ${set.info.created}`}; `
            + `the data of ${current} is in ${fresh.dir}`,
    };
}
