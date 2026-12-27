// `itemlogistics-update resume` (docs/offline-updates.md, section 4.4, "Power loss"): run by the root oneshot
// itemlogistics-update-resume.service before the app starts (the app's unit Requires= it), and by hand. It finishes
// what an apply or rollback left open in state.json when a power cut or a kill ended it, by the step it reached
// (state.ts), and never retries the run itself:
//   before the stop         .incoming-* and staging removed; nothing else had changed
//   stop, backup, switch    current back to <from>, the units of the backup set back (no step recorded: run again
//                           after a cut it does the same, and the run never counts as a failed version)
//   restore, start, back    as step 8: current, units and the data of the set back (idempotent: temporary names)
//                           With PostgreSQL (database.ts) the files of the data folder, never the database
//   healthy                 step 7 finished (self test, updater, prune); never goes back
//   finish, back-done, restored   nothing left to put back
// One exception at `start`: when the database changed long after that step was recorded (more than twice the app's
// TimeoutStartSec and a margin), the new release has served since the run was killed, and going back would silently
// discard what was entered meanwhile. resume then refuses, changes nothing and keeps the app down with the two ways on.
// It never starts the app: at boot systemd starts it right after this, by hand `systemctl start itemlogistics` does
// (and runs the resume unit first). A running app is stopped before files are put back. While apply or rollback holds
// the lock, locked.ts lets the app start only at the steps where that run starts it itself (state.ts, APP_MAY_START).
// Whatever the step, it first removes the scratch copy a carry of sign-ins may have left in a read (sessions-carry.ts).
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DB_FILES, readBackup } from './backup.ts';
import { certificateWords, databaseForWords, databaseOfSet, otherCertificate, staysWords } from './database.ts';
import { lstatOrNull } from './files.ts';
import { DOCS } from './paths.ts';
import { linkedVersion } from './release.ts';
import { activeState, RUNNING, startTimeout, stopService, subState } from './service.ts';
import { removeScratch } from './sessions-carry.ts';
import { BEFORE_STOP, SETTLED, TOUCHED, type RunRecord } from './state.ts';
import { done, finish, putBack, type Env, type Outcome } from './steps.ts';
import { UpdateRefused } from './verify.ts';

/** Beyond twice the app's TimeoutStartSec (systemctl start, then the health wait): the database is the app's since. */
export const SERVED_MARGIN_MS = 10 * 60_000;

/**
 * When the database files changed long after the step `start` was recorded: the time of that change, else null. A
 * clock that stepped back only makes this miss, never fire.
 */
export async function servedSince(env: Env): Promise<Date | null> {
    const recorded = (await lstatOrNull(env.l.stateFile))?.mtimeMs;
    if (recorded === undefined) return null;
    let newest = 0;
    for (const name of DB_FILES) {
        const s = await lstatOrNull(join(env.l.data, name));
        if (s?.isFile()) newest = Math.max(newest, s.mtimeMs);
    }
    const limit = 2 * (env.healthTimeoutMs ?? await startTimeout(env.sc)) + SERVED_MARGIN_MS;
    return newest > recorded + limit ? new Date(newest) : null;
}

/** Removes what an unfinished unpack or staging left: the folders .incoming-<to> and staging/*. */
async function leftovers(env: Env, to: string): Promise<void> {
    await rm(env.l.incoming(to), { recursive: true, force: true });
    await rm(join(env.l.staging, to), { recursive: true, force: true });
}

export async function resume(env: Env, s: RunRecord): Promise<Outcome> {
    const { l, log, sc } = env;
    const what = `${s.command === 'apply' ? 'the update' : 'the rollback'} from ${s.from} to ${s.to}`;
    const cut = `${what} was interrupted after the step ${s.step} (a power cut, or the run was killed)`;
    const pair = { from: s.from, to: s.to, backup: s.set ?? undefined };
    const forward = s.command === 'apply' ? 'updated' as const : 'reverted' as const;
    log.info(`resume: ${cut}`);
    // Only disk space is at stake: a scratch copy that cannot be removed must not keep the app down.
    await removeScratch(l).catch((error: Error) => log.error(`could not remove ${l.carryScratch}: ${error.message}`));

    if (BEFORE_STOP.includes(s.step)) {
        await leftovers(env, s.to);
        return { result: 'interrupted', ...pair, message: `${cut}; the app had not been stopped and nothing was changed` };
    }
    if (s.step === 'healthy') {
        const current = await linkedVersion(l, 'current');
        if (current !== s.to) throw new Error(`state.json says ${s.to} ran healthy, but ${l.current} points at ${current ?? 'nothing'}`);
        await finish(env, s.to);
        return { result: forward, ...pair, message: `${cut}; ${s.to} had run healthy, so it stays and the run was finished` };
    }
    if (SETTLED.includes(s.step)) {
        const result = s.step === 'finish' ? forward : 'rolled-back';
        // A run from the browser that was refused after the stop removes its set at `restored` (web-run.ts).
        const set = s.set === null ? null : await readBackup(l, s.set), what = `${cut}; nothing was left to put back`;
        const database = set ? await databaseOfSet(l, set.info.database) : await databaseForWords(l);
        if (result !== 'rolled-back' || database.kind === 'sqlite') return { result, ...pair, backup: set?.name, message: what };
        // Whether the other version had been started is not known any more; that the data was not put back is true in any case.
        const data = set ? await staysWords(l, database, s.from, set.info.created) : `The database (${database.place}) stays as it is.`;
        return { result, ...pair, backup: set?.name, databaseStays: true, message: `${what}. ${data}` };
    }

    // stop, backup, switch, restore, start, back: back to <from>.
    const set = s.set ? await readBackup(l, s.set) : null;
    // Going back discards nothing that is in PostgreSQL, and an old inventory.db says nothing about it.
    const served = s.step === 'start' && set?.info.database !== 'postgres' ? await servedSince(env) : null;
    if (served) {
        throw new UpdateRefused(0, `${cut}, but ${s.to} has run since: the database changed at ${served.toISOString()}. `
            + `Going back now would discard everything entered since the update, so nothing was changed and the app does `
            + `not start. Choose by hand. To keep ${s.to}: sudo rm ${l.stateFile}; sudo systemctl start itemlogistics. `
            + `To go back to ${s.from} with the data of ${s.set} (what was entered since is kept in a new backup set): `
            + `sudo rm ${l.stateFile}; sudo itemlogistics-update rollback --yes (docs/updating.md, "After a power cut", at ${DOCS})`);
    }
    const state = await activeState(sc);
    const running = RUNNING.includes(state);
    // In auto-restart (Restart=always) its process has ended and the queued restart waits for this resume; a stop would
    // cancel that restart and leave the app down. It ran, though, so its data goes back all the same.
    const restarting = running && (await subState(sc)).startsWith('auto-restart');
    if (running && !restarting) {
        log.info(`itemlogistics is ${state}; stopping it before anything is put back`);
        await stopService(sc);
    }
    if (s.set && !set) throw new Error(`the backup set ${s.set} is missing or incomplete`);
    // The data goes back once it may have changed; an app found running may have changed it too. Only then is `back`
    // recorded (a later resume restores the data again) and `back-done`: without the data, putting back current and
    // the units is done the same by a resume after a cut, and the record keeps the step the run was ended at.
    const restoreData = set !== null && (TOUCHED.includes(s.step) || running);
    // After a cut rollback the set is of minutes ago: its file is the one the password in the database belongs to.
    const certificate = s.command === 'apply' && restoreData && set.info.database === 'postgres' && await otherCertificate(l, set);
    if (restoreData) await done(env, 'back', { current: s.from });
    await putBack(env, { version: s.from, set, restoreData });
    await leftovers(env, s.to);
    if (restoreData) await done(env, 'back-done', { current: s.from });
    const database = await databaseOfSet(l, set?.info.database ?? 'sqlite'), stays = restoreData && database.kind === 'postgres';
    const data = !restoreData ? '' : stays ? ` and the files of the data folder of the backup set ${s.set}. ${await staysWords(l, database, s.from, set.info.created)}${certificate ? ` ${certificateWords(set.info.created)}` : ''}`
        : ` and the data of the backup set ${s.set}`;
    return {
        result: restoreData ? 'rolled-back' : 'interrupted', ...pair, ...(stays ? { databaseStays: true } : {}),
        message: `${cut}; ${s.from} is back in place with its units${data}${stays ? '' : '.'} It starts next (at boot by itself; `
            + 'else: sudo systemctl start itemlogistics)',
    };
}
