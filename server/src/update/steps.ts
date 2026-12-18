// What apply and rollback share: the run's environment, the named steps (logged now; P3b records them in state.json
// for the resume unit through Env.record), starting a release and checking it, and going back to a release with a
// backup set (docs/offline-updates.md, section 4.4, steps 6 and 8).
import type { TrustedKey } from './keys.ts';
import type { Log } from './log.ts';
import type { Layout } from './paths.ts';
import { restoreDatabase, restoreUnits, type BackupSet } from './backup.ts';
import { pointAt } from './release.ts';
import {
    daemonReload, mainProcessIn, servicePort, startTimeout, startWatched, stopService, waitHealthy, type Systemctl,
} from './service.ts';
import type { FileSystems } from './staging.ts';

export type Step =
    | 'verify' | 'stage' | 'unpack' | 'stop' | 'backup' | 'switch' | 'start' | 'healthy' | 'finish'
    | 'switch-back' | 'restore' | 'start-old' | 'restored';

export interface Env {
    readonly l: Layout;
    readonly keys: readonly TrustedKey[];
    readonly log: Log;
    readonly sc: Systemctl;
    /** Records that a step is done; P3b writes state.json here. */
    readonly record?: (step: Step, detail: Record<string, string>) => Promise<void>;
    /** Called once the app is about to stop: from then on a closed terminal or Ctrl-C must not end the run. */
    readonly protect?: () => void;
    /** Test builds only: the health wait instead of the unit's TimeoutStartSec, and a failure injected after a step. */
    readonly healthTimeoutMs?: number;
    readonly healthIntervalMs?: number;
    readonly failAfter?: string;
    /** Tests only: free space and devices. */
    readonly fs?: FileSystems;
    /** Runs `update.mjs selftest` of a release; true when it passes. */
    readonly selftest: (version: string) => Promise<boolean>;
}

/** planned: a rollback without --yes, which only says what it would do (not kept in status.json). */
export type Result = 'updated' | 'rolled-back' | 'reverted' | 'failed' | 'refused' | 'pruned' | 'planned';

export interface Outcome {
    readonly result: Result;
    readonly from?: string;
    readonly to?: string;
    readonly message: string;
    readonly backup?: string;
}

/** Logs and records a finished step; in a test build fails right after the step IL_TEST_FAIL_AFTER names. */
export async function done(env: Env, step: Step, detail: Record<string, string> = {}): Promise<void> {
    env.log.info(`step ${step} done${Object.keys(detail).length ? ` ${JSON.stringify(detail)}` : ''}`);
    await env.record?.(step, detail);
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
    /** The set whose units (and, with restoreData, database files) go back; null when nothing was changed yet. */
    readonly set: BackupSet | null;
    readonly restoreData: boolean;
}

/**
 * Stops the app, points current at back.version, puts the set's unit and drop-in back, restores its database files
 * when asked (only once the app is surely stopped), starts and checks. Null when that release runs healthy again,
 * else what went wrong; it goes on as far as it safely can.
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
        await pointAt(l, 'current', back.version);
        if (back.set && await restoreUnits(l, back.set)) await daemonReload(sc);
        await done(env, 'switch-back', { current: back.version });
        if (back.restoreData && back.set) {
            await restoreDatabase(l, back.set);
            log.info(`restored the database files of ${back.set.name} (sha256 checked)`);
            await done(env, 'restore', { set: back.set.name });
        }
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

/** The lines for an app that is down after a failed way back. */
export const manualSteps = (l: Layout, version: string, set: BackupSet | null): string =>
    `ItemLogistics may be down. By hand: sudo systemctl stop itemlogistics; check that ${l.current} points at `
    + `releases/${version}${set ? `; copy the inventory.db* files of ${set.dir} into ${l.data} (owner itemlogistics)` : ''}; `
    + 'sudo systemctl start itemlogistics; see journalctl -u itemlogistics and the run log in '
    + `${l.state}.`;
