// The commands that hold the lock (docs/offline-updates.md, section 4): apply, rollback, resume and prune, and a run
// asked for in the browser (web-run.ts). locked() takes the lock, opens the run log, records each step in state.json
// (state.ts), keeps the outcome in status.json and ends the record. resume finishes what a run left open; it also ends
// the answer for the browser that such a run left (web-close.ts).
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { HostFacts } from '../tls/names.ts';
import { noteKilled } from './cert-request.ts';
import type { Prompt } from './cert-tty.ts';
import { noteOutcome } from './failed.ts';
import type { TrustedKey } from './keys.ts';
import { LockBusy, nobodyChanges, takeLock, takeLockAfterWeb } from './lock.ts';
import { Log, printable, type Io } from './log.ts';
import { layout, type Layout } from './paths.ts';
import { resume } from './resume.ts';
import { runApart, systemctl, type Systemctl } from './service.ts';
import type { FileSystems } from './staging.ts';
import { APP_MAY_START, LEFT_OPEN, readState, RunState, type Command, type RunRecord } from './state.ts';
import { writeStatus } from './status.ts';
import type { Env, Outcome } from './steps.ts';
import { refusalOf, UpdateRefused } from './verify.ts';
import { closeLeft, closeResumed, endedBeforeStop } from './web-close.ts';
import { repairWebUnits } from './web-units.ts';

export interface Context {
    readonly keys: readonly TrustedKey[];
    /** "/" on a server; another folder only in a test build (IL_ROOT). */
    readonly root: string;
    readonly io: Io;
    /** Test builds only (main.ts): a shorter health wait, a failure injected after a step. */
    readonly healthTimeoutMs?: number;
    /** Tests only: how long one question of the certificate tool to the app may take, 0 for no limit (else ASK_MS, service.ts). */
    readonly askMs?: number;
    readonly failAfter?: string;
    readonly pauseAt?: string;
    /** Test builds only (IL_TEST_NOW): the clock of the certificate tool and of the pause between two requests (web-state.ts). */
    readonly now?: Date;
    /** Tests only: the host facts the certificate tool takes its default names from. */
    readonly host?: HostFacts;
    /** Tests only: the app's plain HTTP port and the passphrases of the certificate tool (cert-args.ts). */
    readonly httpPort?: number;
    readonly prompt?: Prompt;
    /** Called when the app is about to stop: signals must not end the run from then on. */
    readonly protect?: () => void;
    /** Tests only. */
    readonly systemctl?: Systemctl;
    readonly fs?: FileSystems;
    readonly selftest?: (version: string) => Promise<boolean>;
    /** Tests only: how long a run from the browser waits for something to end (else WAIT_MS, web-run.ts). */
    readonly waitMs?: number;
    /** Tests only: how long apply, rollback and the renewal wait for a run from the browser (else WEB_WAIT_MS, lock.ts). */
    readonly webWaitMs?: number;
}

/** A refusal as one line: the check of section 3.2 it failed, or none for the other reasons (space, lock, ...). */
export const refusal = (error: UpdateRefused): string =>
    `refused${error.step > 0 ? ` (check ${error.step} of 6)` : ''}: ${printable(error.message)}`;

/**
 * Runs `update.mjs selftest` of a release with that release's own Node and an empty environment, in a process group
 * of its own (as systemctl, service.ts), so a Ctrl-C at the terminal does not fail it.
 */
const releaseSelftest = (root: string) => (version: string): Promise<boolean> => {
    const node = join(layout(root).release(version), 'node');
    return runApart(join(node, 'node'), [join(node, 'update.mjs'), 'selftest'], {}, 60_000).then((r) => r.code === 0);
};

const DONE: readonly string[] = ['updated', 'reverted', 'pruned'];
/** resume did its work when the old release is back in place too: the app may start. */
const RESUMED: readonly string[] = [...DONE, 'rolled-back', 'interrupted', 'nothing'];
/** Not kept in status.json: a dry run, and a resume that found nothing to do. */
const NOT_KEPT: readonly string[] = ['planned', 'nothing'];

/** What is different at the end of a run that nobody started at the terminal, and of a resume. All with the lock held. */
export interface Ending {
    /** With the outcome, before anything of it is kept. keep: false leaves status.json as it is and removes the run log. */
    readonly settle?: (env: Env, outcome: Outcome) => Promise<{ readonly outcome: Outcome; readonly keep: boolean }>;
    /** Last of all: status.json is written, state.json gone or left open. */
    readonly closed?: (outcome: Outcome, log: Log) => Promise<void>;
}

/**
 * Runs body with the lock held, a run log open and, for apply and rollback, state.json written at each step; records
 * the outcome in status.json (not for prune), then removes state.json unless the run failed half way back or a resume
 * did not end its work. A resume that finds another updater running ends at once (busyResume). afterWeb: a run from the
 * browser is waited for.
 */
export async function locked(
    context: Context, command: string, body: (env: Env, state: RunState) => Promise<Outcome>, ending: Ending = {}, afterWeb = false,
): Promise<number> {
    const l = layout(context.root);
    const log = new Log(context.io);
    let lock;
    try {
        lock = afterWeb ? await takeLockAfterWeb(l, command, (line) => log.info(line), context.webWaitMs)
            : await takeLock(l, command, (line) => log.info(line));
    } catch (error) {
        if (!(error instanceof LockBusy) || command !== 'resume') throw error;
        return await busyResume(l, log, error);
    }
    const started = new Date();
    const state = new RunState(l, (command === 'rollback' ? 'rollback' : 'apply') satisfies Command);
    let outcome: Outcome;
    let keep = true;
    try {
        await log.open(l.state, command, started);
        log.info(`itemlogistics-update ${command} (process ${process.pid})`);
        const env: Env = {
            l, log, keys: context.keys, sc: context.systemctl ?? systemctl(l), protect: context.protect,
            healthTimeoutMs: context.healthTimeoutMs, failAfter: context.failAfter, pauseAt: context.pauseAt, fs: context.fs,
            selftest: context.selftest ?? releaseSelftest(context.root),
            record: command === 'prune' ? undefined : (step, detail) => state.write(step, detail),
        };
        try {
            outcome = await body(env, state);
        } catch (error) {
            if (error instanceof UpdateRefused) outcome = { result: 'refused', message: refusal(error), refusal: refusalOf(error) };
            else {
                // Apply and rollback catch every error once the app is stopped, so this one came before that; resume
                // may have stopped the app and switched current already.
                log.info(`error: ${(error as Error).stack ?? String(error)}`);
                const message = printable((error as Error).message ?? String(error));
                outcome = { result: 'failed', message: command === 'resume' ? message : `${message} (the app was not stopped)` };
            }
        }
        if (ending.settle) ({ outcome, keep } = await ending.settle(env, outcome));
        const good = command === 'resume' ? RESUMED : DONE;
        if (outcome.result === 'refused') log.error(outcome.message);
        else if (NOT_KEPT.includes(outcome.result)) log.info(outcome.message);
        else if (good.includes(outcome.result)) log.info(`done: ${outcome.message}`);
        else log.error(outcome.message);
        // The last real run stays what status shows (and the app, later): prune and a dry run do not replace it.
        if (keep && command !== 'prune' && !NOT_KEPT.includes(outcome.result)) {
            await writeStatus(l, { command, ...outcome, started: started.toISOString(), finished: new Date().toISOString(), log: log.name },
                context.now, context.host);
        }
        // A run that failed while its files were half put back stays open: the resume unit tries the way back again
        // before the app can start. So does every resume that did not end its work (refused or failed): the next
        // start of the app must not find the record gone. Every other end closes it.
        const step = state.step;
        const leaveOpen = command === 'resume'
            ? !RESUMED.includes(outcome.result)
            : outcome.result === 'failed' && step !== null && LEFT_OPEN.includes(step);
        if (step !== null && leaveOpen) {
            log.error(`${l.stateFile} stays (step ${step}): the app does not start until itemlogistics-update resume succeeds`);
        } else {
            await state.clear();
        }
        await ending.closed?.(outcome, log);
    } finally {
        await log.close();
        if (!keep && log.name) await rm(join(l.state, log.name), { force: true });
        await lock.release();
    }
    return (command === 'resume' ? RESUMED : DONE).includes(outcome.result) || outcome.result === 'planned' ? 0 : 1;
}

/**
 * resume while another updater holds the lock. The app's start during an apply or rollback pulls in the resume unit;
 * it may go on only at a step where the run starts the app itself or the app runs anyway (APP_MAY_START). While files
 * are being changed, or the holder is a resume or prune with a run open, the app must not start: exit 1.
 */
async function busyResume(l: Layout, log: Log, error: LockBusy): Promise<number> {
    const open = await readState(l);
    if (open === null) {
        log.info(`nothing to resume: ${printable(error.message)}`);
        return 0;
    }
    if ((error.holder === 'apply' || error.holder === 'rollback') && APP_MAY_START.includes(open.step)) {
        log.info(`nothing to resume now: the ${error.holder} that runs is at the step ${open.step} and starts the app itself`);
        return 0;
    }
    log.error(`the app must not start now: ${printable(error.message)}; the open ${open.command} ${open.from} -> ${open.to} `
        + `is at the step ${open.step}, where files are being changed`);
    return 1;
}

/**
 * `resume`: nothing to do without an open run (no lock, no log); an invalid state.json fails, so the app stays down.
 * The answer for the browser that a run left as running is ended too; whatever goes wrong there is one line, as it
 * must not keep the app from starting. The same for the units that watch the inbox, which are repaired here (web-units.ts).
 */
export async function resumeCommand(context: Context, l: Layout): Promise<number> {
    const clock = () => context.now ?? new Date();
    const answered = (work: Promise<unknown>, error: (line: string) => void) => work.then(() => {}, (e: Error) =>
        error(`could not end the answer for the browser in ${l.webFile}: ${printable(e.message)}`));
    if ((await readState(l)) === null) {
        context.io.out('itemlogistics-update: nothing to resume');
        const log = new Log(context.io);
        await noteKilled(l, context, true).catch((e: Error) => log.error(`the certificates were not noted: ${printable(e.message)}`));
        await answered(closeLeft(l, clock), (line) => log.error(line));
        // While another updater or install.sh runs, the units are its business. Looking for them takes a walk through all
        // processes, so not at every start of the app.
        await repairWebUnits(l, context.systemctl ?? systemctl(l), log, () => nobodyChanges(l));
        return 0;
    }
    let open: RunRecord | null = null;
    return await locked(context, 'resume', async (env, state) => {
        open = await readState(l);
        if (open === null) return { result: 'nothing', message: 'nothing to resume: the run ended meanwhile' };
        state.adopt(open);
        env.protect?.();
        const outcome = await resume(env, open);
        if (open.command === 'apply') await noteOutcome(l, outcome, (line) => env.log.error(line));
        return outcome;
    }, {
        settle: async (_env, outcome) => ({ outcome, keep: !await endedBeforeStop(l, open, outcome) }),
        closed: async (outcome, log) => {
            if (RESUMED.includes(outcome.result)) await answered(closeResumed(l, open, outcome, clock), (line) => log.error(line));
        },
    });
}
