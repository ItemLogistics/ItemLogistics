// What apply, rollback and resume share: the run's environment, the named steps (logged, and written to state.json
// for the resume unit through Env.record, state.ts), starting a release and checking it, going back to a release with
// a backup set (docs/offline-updates.md, section 4.4, steps 6 and 8; the sign-ins of the data it replaces are carried
// into it, sessions-carry.ts; with PostgreSQL only files go back, database.ts) and finishing step 7.
import { putNoteBack } from './audit-note.ts';
import type { TrustedKey } from './keys.ts';
import type { Log } from './log.ts';
import type { Layout } from './paths.ts';
import { restoreData, restoreUnits, type BackupSet } from './backup.ts';
import type { Database } from './database.ts';
import { prune } from './prune.ts';
import { ensureRelease, pointAt, putWrappers } from './release.ts';
import {
    daemonReload, mainProcessIn, servicePort, startTimeout, startWatched, stopService, waitHealthy, type Systemctl,
} from './service.ts';
import { restoreCarrying } from './sessions-carry.ts';
import type { FileSystems } from './staging.ts';
import { restoreByHand, type Step } from './state.ts';
import type { Refusal } from './verify.ts';
import { webUnits } from './web-units.ts';

export type { Step } from './state.ts';

export interface Env {
    readonly l: Layout;
    readonly keys: readonly TrustedKey[];
    readonly log: Log;
    readonly sc: Systemctl;
    /** Records that a step is done: writes state.json (locked.ts, a RunState). */
    readonly record?: (step: Step, detail: Record<string, string>) => Promise<void>;
    /** Called once the app is about to stop: from then on a closed terminal or Ctrl-C must not end the run. */
    readonly protect?: () => void;
    /** Not set at the terminal: called last before the stop, with everything checked and unpacked. It may refuse. */
    readonly beforeStop?: () => Promise<void>;
    /** Not set at the terminal: called once the stop is recorded, before the data folder is touched. A refusal starts the old release again. */
    readonly afterStop?: () => Promise<void>;
    /** Test builds only: the health wait instead of the unit's TimeoutStartSec, and a failure injected after a step. */
    readonly healthTimeoutMs?: number;
    readonly healthIntervalMs?: number;
    readonly failAfter?: string;
    /** Test builds only: the run waits ten minutes right after this step is recorded, to be killed there. */
    readonly pauseAt?: string;
    /** Tests only: free space and devices. */
    readonly fs?: FileSystems;
    /** Runs `update.mjs selftest` of a release; true when it passes. */
    readonly selftest: (version: string) => Promise<boolean>;
}

/**
 * planned: a rollback without --yes, which only says what it would do (not kept in status.json). interrupted: a run
 * that a power cut or a kill ended before its new release started, put back by resume. nothing: resume found no
 * open run (not kept in status.json either).
 */
export type Result = 'updated' | 'rolled-back' | 'reverted' | 'failed' | 'refused' | 'pruned' | 'planned' | 'interrupted' | 'nothing';

export interface Outcome {
    readonly result: Result;
    readonly from?: string;
    readonly to?: string;
    readonly message: string;
    readonly backup?: string;
    /** Another version had been started, and the data was not put back as it is in PostgreSQL. Not there otherwise. */
    readonly databaseStays?: true;
    /** With `refused`: the name of the refusal and its numbers, for the caller. Not kept in status.json. */
    readonly refusal?: Refusal;
}

/**
 * Logs and records a finished step. In a test build it waits after the step IL_TEST_PAUSE_AT names (to be killed
 * there, as a power cut would end it) and fails right after the step IL_TEST_FAIL_AFTER names.
 */
export async function done(env: Env, step: Step, detail: Record<string, string> = {}): Promise<void> {
    env.log.info(`step ${step} done${Object.keys(detail).length ? ` ${JSON.stringify(detail)}` : ''}`);
    await env.record?.(step, detail);
    if (env.pauseAt === step) {
        env.log.info(`paused after the step ${step} (test build)`);
        await new Promise((resolve) => setTimeout(resolve, 600_000));
    }
    if (env.failAfter === step) throw new Error(`test failure injected after the step ${step}`);
}

/** Starts the app on the release current points at; null when it is healthy and runs that release, else why not. */
export async function startAndCheck(env: Env, version: string): Promise<string | null> {
    const { l, sc } = env;
    const port = await servicePort(sc);
    const timeoutMs = env.healthTimeoutMs ?? await startTimeout(sc);
    env.log.info(`starting ${version}; waiting for http://127.0.0.1:${port}/health?node=1 (at most ${Math.round(timeoutMs / 1000)} s)`);
    const failed = await startWatched(sc, env.healthIntervalMs);
    if (failed) return failed;
    return await waitHealthy(sc, { port, timeoutMs, intervalMs: env.healthIntervalMs })
        ?? await mainProcessIn(l, sc, l.release(version));
}

export interface Back {
    /** The release to run again. */
    readonly version: string;
    /** The set whose units (and, with restoreData, data) go back; null when nothing was changed yet. */
    readonly set: BackupSet | null;
    readonly restoreData: boolean;
}

/**
 * Stops the app, points current at back.version, puts the set's units and drop-in back, restores its data (database,
 * the rest of the data folder, ca/) when asked, only once the app is surely stopped, starts and checks. Records `back`
 * before the data goes back (without data the step the run reached stays: a resume puts current and the units back
 * the same way, and does not count the version as failed for an interruption) and `back-done` once the files are
 * back. Null when that release runs healthy again, else what went wrong; it goes on as far as it safely can.
 */
export async function goBack(env: Env, back: Back): Promise<string | null> {
    const { l, sc, log } = env;
    log.info(`switching back to ${back.version}`);
    try {
        await stopService(sc);
    } catch (error) {
        return `could not stop the app, so nothing was put back: ${(error as Error).message}`;
    }
    try {
        if (back.restoreData && back.set) await done(env, 'back', { current: back.version });
        await putBack(env, back);
        await done(env, 'back-done', { current: back.version });
    } catch (error) {
        return `could not put ${back.version} back: ${(error as Error).message}`;
    }
    const why = await startAndCheck(env, back.version);
    if (why) return `${back.version} did not get healthy again: ${why}`;
    try {
        await done(env, 'restored', { current: back.version });
    } catch (error) {
        return `${back.version} runs healthy again, but recording that failed: ${(error as Error).message}`;
    }
    return null;
}

/** The files of the way back, with the app stopped: the release, current, the units and, if asked, the data. */
export async function putBack(env: Env, back: Back): Promise<void> {
    const { l, sc, log } = env;
    await ensureRelease(l, back.version);
    await pointAt(l, 'current', back.version);
    if (back.set && await restoreUnits(l, back.set)) {
        log.info(`put back the units of ${back.set.name}`);
        await daemonReload(sc);
    }
    if (back.restoreData && back.set?.info.database === 'postgres') {
        await restoreData(l, back.set, log);
        log.info(`restored the files of the data folder of ${back.set.name} (sha256 checked); the database stays as it is`);
    } else if (back.restoreData && back.set) {
        await restoreCarrying(l, back.set, 'live', log);
        await putNoteBack(l, back.set, log);
        log.info(`restored the data of ${back.set.name} (sha256 checked)`);
    }
}

/**
 * Step 7 once the release `to` ran healthy: the updater link (only when the new updater passes its self test), the units
 * that start it for the browser and the wrappers, then prune. Records `finish`. Errors are logged: the release runs, the
 * rest is tidied by a later run.
 */
export async function finish(env: Env, to: string): Promise<void> {
    const { l, log } = env;
    try {
        if (await env.selftest(to)) {
            await pointAt(l, 'updater', to);
            await webUnits(l, env.sc, to, log);
            await putWrappers(l, to);
            log.info(`the updater is now the one of ${to}`);
        } else {
            log.error(`the self test of ${to}'s updater failed; the updater stays the one that ran this run`);
        }
        await prune(env, { ownRun: true });
        await done(env, 'finish');
    } catch (error) {
        log.error(`after the switch to ${to}: ${(error as Error).message}`);
    }
}

/** The lines for an app that is down after a failed way back. */
export const manualSteps = (l: Layout, version: string, set: BackupSet | null, database: Database): string =>
    `ItemLogistics may be down. By hand: sudo systemctl stop itemlogistics; check that ${l.current} points at `
    + `releases/${version}${set ? `; if the newer version had started: ${restoreByHand(l, set.dir, database)}` : ''}; `
    + 'sudo systemctl start itemlogistics (the resume unit runs first and finishes what it can); see journalctl -u '
    + `itemlogistics and the run log in ${l.state}.`;
