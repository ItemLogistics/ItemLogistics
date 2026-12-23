// The commands of itemlogistics-update (docs/offline-updates.md, section 4.2). apply, rollback, resume and prune hold
// the lock (lock.ts) and keep a run log; apply and rollback record each step in state.json (state.ts) and, like
// resume, write status.json (with the certificate warnings). The update unit's run comes with the web upload (P5).
// `cert ...` is itemlogistics-cert, the local CA (cert.ts).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { apply } from './apply.ts';
import { certCommand } from './cert.ts';
import { noteOutcome } from './failed.ts';
import type { HostFacts } from '../tls/names.ts';
import type { Prompt } from './cert-tty.ts';
import type { TrustedKey } from './keys.ts';
import { LockBusy, takeLock } from './lock.ts';
import { Log, type Io } from './log.ts';
import { layout, type Layout } from './paths.ts';
import { prune } from './prune.ts';
import { resume } from './resume.ts';
import { rollback } from './rollback.ts';
import { selftest } from './selftest.ts';
import { runApart, systemctl, type Systemctl } from './service.ts';
import type { FileSystems } from './staging.ts';
import { APP_MAY_START, LEFT_OPEN, readState, RunState, type Command } from './state.ts';
import { printStatus, writeStatus } from './status.ts';
import type { Env, Outcome } from './steps.ts';
import { checkPackage, checkSigned, checkVersions, readSignedFile, UpdateRefused } from './verify.ts';

export type { Io } from './log.ts';

export const USAGE = `usage: itemlogistics-update verify <package.tar.gz> [<package.tar.gz.sig.json>]
       itemlogistics-update apply [--reinstall] <package.tar.gz> [<package.tar.gz.sig.json>]
       itemlogistics-update status
       itemlogistics-update rollback [--keep-data] --yes
       itemlogistics-update resume
       itemlogistics-update prune
       itemlogistics-update keys
  verify    checks the signature, the version order and the package's size and sha256; changes nothing
  apply     verifies, unpacks, stops the app, backs up its data, switches to the new release and starts it;
            if it does not get healthy, the old release comes back with the data as it was. --reinstall: the
            installed version again, or a version that failed here before
  status    shows the installed and previous release, an open run, failed versions, the last run, the backup sets
  rollback  goes back to the previous release with the data of its backup set (--keep-data: keeps the current
            data); without --yes it only says what it would do
  resume    finishes or undoes a run that a power cut or a kill ended; the resume unit runs it before the app starts
  prune     removes old releases, backup sets and leftovers (apply does it after each update)
  keys      lists the signing keys this updater trusts`;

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
    /** Test builds only (IL_TEST_NOW): the clock of the certificate tool. */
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
}

const LATER: Record<string, string> = {
    run: 'the update unit',
};

// Control characters (C0 but tab, DEL, C1), the Arabic letter mark, zero-width characters, the left-to-right and
// right-to-left marks, line and paragraph separators, bidirectional embeddings, overrides and isolates, the word
// joiner and the byte order mark.
const HIDDEN = '\\u007f-\\u009f\\u061c\\u200b-\\u200f\\u2028\\u2029\\u202a-\\u202e\\u2060\\u2066-\\u2069\\ufeff';
const UNSAFE = new RegExp(`[\\u0000-\\u0008\\u000a-\\u001f${HIDDEN}]`, 'g');
const UNSAFE_BUT_NEWLINE = new RegExp(`[\\u0000-\\u0008\\u000b-\\u001f${HIDDEN}]`, 'g');

/**
 * The text as \uXXXX escapes where it could steer the terminal, hide or reorder characters, or start a line of its
 * own. Only the signed notes keep their newlines (newlines: true); every other text, an error message for example,
 * may carry words from an unsigned file and must stay on its one line.
 */
export const printable = (value: string, { newlines = false } = {}): string =>
    value.replace(newlines ? UNSAFE_BUT_NEWLINE : UNSAFE, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** The installed version, from <root>/opt/itemlogistics/current/VERSION; null when nothing is installed there. */
export async function installedVersion(root: string): Promise<string | null> {
    try {
        return (await readFile(join(root, 'opt/itemlogistics/current/VERSION'), 'utf8')).trim();
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw new UpdateRefused(4, `cannot read the installed version (${(error as NodeJS.ErrnoException).code})`);
    }
}

/** A refusal as one line: the check of section 3.2 it failed, or none for the other reasons (space, lock, ...). */
export const refusal = (error: UpdateRefused): string =>
    `refused${error.step > 0 ? ` (check ${error.step} of 6)` : ''}: ${printable(error.message)}`;

async function verify(args: readonly string[], context: Context): Promise<number> {
    const { io, keys } = context;
    const [tarball, sigPath = `${args[0]}.sig.json`] = args as [string, string?];
    const { manifest, key } = checkSigned(await readSignedFile(sigPath), keys);
    const installed = await installedVersion(context.root);
    if (installed !== null) checkVersions(manifest, installed);
    await checkPackage(tarball, manifest);

    io.out(`verified: ${manifest.product} ${manifest.version} (commit ${manifest.commit})`);
    io.out(`  signed with ${key.keyId} (${key.slot} key, fingerprint ${key.fingerprint})`);
    io.out(`  package ${printable(tarball)}: ${manifest.file.size} bytes, sha256 ${manifest.file.sha256}`);
    io.out(installed === null
        ? '  no installed release found here, so the version order was not checked'
        : `  installed ${installed}: the update is newer and needs at least ${manifest.minFromVersion}`);
    for (const lang of ['en', 'de'] as const) {
        if (manifest.notes[lang]) io.out(`  notes (${lang}): ${printable(manifest.notes[lang], { newlines: true })}`);
    }
    return 0;
}

function listKeys(context: Context): number {
    for (const { keyId, slot, fingerprint } of context.keys) context.io.out(JSON.stringify({ keyId, slot, fingerprint }));
    if (context.keys.length === 0) context.io.err('this updater trusts no signing key');
    return 0;
}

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

/**
 * Runs body with the lock held, a run log open and, for apply and rollback, state.json written at each step; records
 * the outcome in status.json (not for prune), then removes state.json unless the run failed half way back or a resume
 * did not end its work. A resume that finds another updater running ends at once (busyResume).
 */
async function locked(context: Context, command: string, body: (env: Env, state: RunState) => Promise<Outcome>): Promise<number> {
    const l = layout(context.root);
    const log = new Log(context.io);
    let lock;
    try {
        lock = await takeLock(l, command, (line) => log.info(line));
    } catch (error) {
        if (!(error instanceof LockBusy) || command !== 'resume') throw error;
        return await busyResume(l, log, error);
    }
    const started = new Date();
    const state = new RunState(l, (command === 'rollback' ? 'rollback' : 'apply') satisfies Command);
    let outcome: Outcome;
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
            if (error instanceof UpdateRefused) outcome = { result: 'refused', message: refusal(error) };
            else {
                // Apply and rollback catch every error once the app is stopped, so this one came before that; resume
                // may have stopped the app and switched current already.
                log.info(`error: ${(error as Error).stack ?? String(error)}`);
                const message = printable((error as Error).message ?? String(error));
                outcome = { result: 'failed', message: command === 'resume' ? message : `${message} (the app was not stopped)` };
            }
        }
        const good = command === 'resume' ? RESUMED : DONE;
        if (outcome.result === 'refused') log.error(outcome.message);
        else if (NOT_KEPT.includes(outcome.result)) log.info(outcome.message);
        else if (good.includes(outcome.result)) log.info(`done: ${outcome.message}`);
        else log.error(outcome.message);
        // The last real run stays what status shows (and the app, later): prune and a dry run do not replace it.
        if (command !== 'prune' && !NOT_KEPT.includes(outcome.result)) {
            await writeStatus(l, { command, ...outcome, started: started.toISOString(), finished: new Date().toISOString(), log: log.name },
                context.now);
        }
        // A run that failed while its files were half put back stays open: the resume unit tries the way back again
        // before the app can start. So does every resume that did not end its work (refused or failed): the next
        // start of the app must not find the record gone. Every other end closes it.
        const step = state.step;
        const keep = command === 'resume'
            ? !RESUMED.includes(outcome.result)
            : outcome.result === 'failed' && step !== null && LEFT_OPEN.includes(step);
        if (step !== null && keep) {
            log.error(`${l.stateFile} stays (step ${step}): the app does not start until itemlogistics-update resume succeeds`);
        } else {
            await state.clear();
        }
    } finally {
        await log.close();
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

/** `resume`: nothing to do without an open run (no lock, no log); an invalid state.json fails, so the app stays down. */
async function resumeCommand(context: Context, l: Layout): Promise<number> {
    if ((await readState(l)) === null) {
        context.io.out('itemlogistics-update: nothing to resume');
        return 0;
    }
    return await locked(context, 'resume', async (env, state) => {
        const open = await readState(l);
        if (open === null) return { result: 'nothing', message: 'nothing to resume: the run ended meanwhile' };
        state.adopt(open);
        env.protect?.();
        const outcome = await resume(env, open);
        if (open.command === 'apply') await noteOutcome(l, outcome, (line) => env.log.error(line));
        return outcome;
    });
}

const wrongUse = (context: Context): number => {
    context.io.err(USAGE);
    return 2;
};

/** Runs one command; the exit code: 0 done, 1 refused or failed (or rolled back), 2 wrong use. */
export async function run(argv: readonly string[], context: Context): Promise<number> {
    const [command = '', ...args] = argv;
    const { io } = context;
    if (context.keys.some((k) => k.slot === 'test')) io.err('itemlogistics-update: THIS IS A TEST BUILD: it trusts test keys');
    const files = args.filter((a) => !a.startsWith('-'));
    const flags = args.filter((a) => a.startsWith('-'));
    try {
        switch (command) {
            case 'verify':
                return files.length < 1 || files.length > 2 || flags.length > 0 ? wrongUse(context) : await verify(files, context);
            case 'apply': {
                if (files.length < 1 || files.length > 2 || flags.some((f) => f !== '--reinstall')) return wrongUse(context);
                const [tarball, sigPath = `${files[0]}.sig.json`] = files as [string, string?];
                return await locked(context, 'apply', async (env) => {
                    const outcome = await apply(env, tarball, sigPath, { reinstall: flags.includes('--reinstall') });
                    await noteOutcome(env.l, outcome, (line) => env.log.error(line));
                    return outcome;
                });
            }
            case 'resume':
                return args.length > 0 ? wrongUse(context) : await resumeCommand(context, layout(context.root));
            case 'rollback': {
                if (files.length > 0 || flags.some((f) => f !== '--yes' && f !== '--keep-data')) return wrongUse(context);
                const options = { yes: flags.includes('--yes'), keepData: flags.includes('--keep-data') };
                return await locked(context, 'rollback', (env) => rollback(env, options));
            }
            case 'prune':
                if (args.length > 0) return wrongUse(context);
                return await locked(context, 'prune', async (env) => {
                    await prune(env);
                    return { result: 'pruned', message: 'pruned old releases, backup sets and leftovers' };
                });
            case 'status':
                if (args.length > 0) return wrongUse(context);
                const l = layout(context.root);
                return (await printStatus(l, new Log(io), printable, context.systemctl ?? systemctl(l), context.now)) ? 0 : 1;
            case 'keys':
                return args.length === 0 ? listKeys(context) : wrongUse(context);
            case 'selftest':
                if (args.length > 0) return wrongUse(context);
                try {
                    for (const line of await selftest()) io.out(`selftest: ${line}: ok`);
                    return 0;
                } catch (error) {
                    io.err(`itemlogistics-update: selftest failed: ${printable((error as Error).message)}`);
                    return 1;
                }
            case 'cert':
                return await certCommand(args, {
                    root: context.root, io, now: context.now, host: context.host, protect: context.protect,
                    healthTimeoutMs: context.healthTimeoutMs, askMs: context.askMs, systemctl: context.systemctl, httpPort: context.httpPort, prompt: context.prompt,
                });
            default:
                if (command in LATER) {
                    io.err(`itemlogistics-update: ${LATER[command]} comes with a later version; use apply, status and rollback.`);
                    return 1;
                }
                return wrongUse(context);
        }
    } catch (error) {
        if (!(error instanceof UpdateRefused)) throw error;
        io.err(`itemlogistics-update: ${refusal(error)}`);
        return 1;
    }
}
