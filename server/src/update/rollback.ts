// `itemlogistics-update rollback [--keep-data] --yes` (docs/offline-updates.md, sections 3.3 and 5): back to the
// previous release with the data of its backup set, the set made when the update to the running release began.
// Refused while a run is open, when there is no such set, when the set's pair does not fit (its "to" must be the
// running release, its "from" release must be on disk and whole) or when a file of the set lost its bytes. First a
// fresh backup set of the current data is taken (<current>-to-<previous>-<time>), so the rollback itself can be undone;
// if the previous release does not get healthy (or a power cut ends the run), the current one comes back on that fresh
// set. The steps are those of apply (state.ts): stop, backup, switch (current and the units of the older set),
// restore (recorded before its data goes back, unless --keep-data, which keeps the current data: section 5's
// checklist), start, healthy, finish. The sign-ins of the current data, read from the fresh set, are carried into the
// restored data (sessions-carry.ts); the entries of the audit history since then are not, they stay in the fresh set
// (audit-note.ts).
// With PostgreSQL (database.ts) the database stays as it is, and only the files of the data folder, ca/ and the units go back. A set from the
// time of the other database is refused without --keep-data: its data is not that of now, or it has none.
import { hasHistory, keepNote, nameSetInNote } from './audit-note.ts';
import { backupBytes, checkBackup, restoreData, restoreUnits, takeBackup, type BackupSet } from './backup.ts';
import { certificateWords, databaseOf, otherCertificate, planWords, type Database } from './database.ts';
import { requireInstalled } from './apply.ts';
import { previousRelease } from './prune.ts';
import type { Layout } from './paths.ts';
import { pointAt } from './release.ts';
import { daemonReload, stopService } from './service.ts';
import { checkSpace } from './staging.ts';
import { restoreCarrying } from './sessions-carry.ts';
import { refuseOpen } from './state.ts';
import { done, finish, goBack, manualSteps, startAndCheck, type Env, type Outcome } from './steps.ts';
import { UpdateRefused } from './verify.ts';

export interface RollbackOptions {
    readonly yes: boolean;
    readonly keepData: boolean;
}

/** Why the data of the set cannot take the place of the data of now, or null. */
function otherDatabase({ data }: Layout, set: BackupSet, database: Database): string | null {
    if (set.info.database === database.kind) return null;
    return database.kind === 'postgres'
        ? `the backup set ${set.name} holds the data of ${set.info.created}, when it was in inventory.db, and now it is in the database (${database.place})`
        : `the backup set ${set.name} has no database, as the data of ${set.info.created} was in PostgreSQL, and now it is in ${data}/inventory.db`;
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
    const database = await databaseOf(l, sc), postgres = database.kind === 'postgres';
    const other = options.keepData ? null : otherDatabase(l, set, database);
    if (other) throw new UpdateRefused(0, `${other}. To go back to ${version} and keep the current data: itemlogistics-update rollback --keep-data --yes`);

    const data = options.keepData ? 'keeps the current data'
        : postgres ? `puts back the files of the data folder of ${set.info.created}, not the database` : `restores the data of ${set.info.created}`;
    log.info(`rollback: ${current} -> ${version}; ${data} (backup set ${set.dir})`);
    const certificate = postgres && !options.keepData && await otherCertificate(l, set);
    // Also with --yes, before the app stops: without HTTPS the app is healthy too.
    if (certificate) {
        log.info(`the certificate file was changed since ${set.info.created}: the one of that time goes back, but its password is a setting in the `
            + 'database and stays, so HTTPS may not start. --keep-data leaves the files as they are too.');
    }
    if (!options.yes) {
        if (postgres) log.info(await planWords(l, database, set.info.created));
        else if (!options.keepData) {
            log.info(`everything changed in ItemLogistics since ${set.info.created} would be gone from the running data; the rollback first keeps it in a new backup set.`);
            if (await hasHistory(l)) log.info('the entries of the audit history since then would stay only in the backup set that the rollback makes first.');
        }
        return { result: 'planned', from: current, to: version, message: 'nothing was changed; to roll back, run it again with --yes' };
    }
    // The fresh backup set of the current data must fit before the app stops.
    await checkSpace([{ path: l.backups, bytes: await backupBytes(l, database.kind), what: 'the backup of the current data' }], env.fs);

    env.protect?.();
    let fresh: BackupSet | null = null;
    let touched = false;
    try {
        log.info(`stopping itemlogistics (${current})`);
        await stopService(sc);
        await done(env, 'stop', { from: current, to: version });
        fresh = await takeBackup(l, current, version, new Date(), database.kind);
        log.info(`backup set of the current data${postgres ? ', without the database' : ''}: ${fresh.dir}`);
        for (const skipped of fresh.info.skipped) log.error(`not in the backup set: ${skipped}`);
        // The current data goes away only with --keep-data unset; a damaged copy of it is kept, not a reason to stay.
        if (fresh.integrity) log.error(`the copy of the current database fails PRAGMA integrity_check (${fresh.integrity})`);
        if (!options.keepData && !postgres) await keepNote(l, fresh, log);
        await done(env, 'backup', { set: fresh.name });
        await pointAt(l, 'current', version);
        if (await restoreUnits(l, set)) await daemonReload(sc);
        await done(env, 'switch', { current: version });
        touched = true;
        if (!options.keepData) {
            // Recorded before the first file changes: a cut in the middle of the restore puts the fresh set back.
            await done(env, 'restore');
            if (postgres) {
                await restoreData(l, set, log);
                log.info(`restored the files of the data folder of ${set.name} (sha256 checked); the database stays as it is`);
            } else {
                await restoreCarrying(l, set, fresh, log);
                log.info(`restored the data of ${set.name} (sha256 checked)`);
                await nameSetInNote(l, fresh.name, log);
            }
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
            return { result: 'failed', from: current, to: version, backup: fresh?.name, message: `rollback to ${version} failed (${reason}); ${back}. ${manualSteps(l, current, fresh, database)}` };
        }
        return {
            result: 'rolled-back', from: current, to: version, backup: fresh?.name, ...(postgres && touched ? { databaseStays: true } : {}),
            message: `rollback to ${version} failed (${reason}); ${current} runs again on its data`,
        };
    }

    // As after an apply: the updater of that release only when it passes its self test.
    await finish(env, version);
    if (postgres) {
        return {
            result: 'reverted', from: current, to: version, backup: fresh.name,
            message: `rolled back from ${current} to ${version}${options.keepData ? ' (current data kept)' : ` with the files of the data folder of ${set.info.created}`}; `
                + `the database (${database.place}) stays as it is, the files of the data folder of ${current} are in ${fresh.dir}${certificate ? `. ${certificateWords(set.info.created)}` : ''}`,
        };
    }
    return {
        result: 'reverted', from: current, to: version, backup: fresh.name,
        message: `rolled back from ${current} to ${version}${options.keepData ? ' (current data kept)' : ` with the data of ${set.info.created}`}; `
            + `the data of ${current} is in ${fresh.dir}`,
    };
}
