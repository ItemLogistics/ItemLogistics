// The commands of itemlogistics-update (docs/offline-updates.md, section 4.2). apply, rollback and prune hold the lock
// (lock.ts) and keep a run log; apply and rollback write status.json. The root unit's run and resume, state.json and
// the unit refresh come with phase P3b, the certificate tool with PH1.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { apply } from './apply.ts';
import type { TrustedKey } from './keys.ts';
import { takeLock } from './lock.ts';
import { Log, type Io } from './log.ts';
import { layout } from './paths.ts';
import { prune } from './prune.ts';
import { rollback } from './rollback.ts';
import { selftest } from './selftest.ts';
import { runApart, systemctl, type Systemctl } from './service.ts';
import type { FileSystems } from './staging.ts';
import { printStatus, writeStatus } from './status.ts';
import type { Env, Outcome } from './steps.ts';
import { checkPackage, checkSigned, checkVersions, readSignedFile, UpdateRefused } from './verify.ts';

export type { Io } from './log.ts';

export const USAGE = `usage: itemlogistics-update verify <package.tar.gz> [<package.tar.gz.sig.json>]
       itemlogistics-update apply <package.tar.gz> [<package.tar.gz.sig.json>]
       itemlogistics-update status
       itemlogistics-update rollback [--keep-data] --yes
       itemlogistics-update prune
       itemlogistics-update keys
  verify    checks the signature, the version order and the package's size and sha256; changes nothing
  apply     verifies, unpacks, stops the app, backs up its database, switches to the new release and starts it;
            if it does not get healthy, the old release comes back with the database as it was
  status    shows the installed and previous release, the last run and the backup sets
  rollback  goes back to the previous release with the database of its backup set (--keep-data: keeps the
            current database); without --yes it only says what it would do
  prune     removes old releases, backup sets and leftovers (apply does it after each update)
  keys      lists the signing keys this updater trusts`;

export interface Context {
    readonly keys: readonly TrustedKey[];
    /** "/" on a server; another folder only in a test build (IL_ROOT). */
    readonly root: string;
    readonly io: Io;
    /** Test builds only (main.ts): a shorter health wait, a failure injected after a step. */
    readonly healthTimeoutMs?: number;
    readonly failAfter?: string;
    /** Called when the app is about to stop: signals must not end the run from then on. */
    readonly protect?: () => void;
    /** Tests only. */
    readonly systemctl?: Systemctl;
    readonly fs?: FileSystems;
    readonly selftest?: (version: string) => Promise<boolean>;
}

const LATER: Record<string, string> = {
    run: 'the update unit', resume: 'the resume unit',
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

/** Runs body with the lock held and a run log open; records the outcome in status.json (not for prune). */
async function locked(context: Context, command: string, body: (env: Env) => Promise<Outcome>): Promise<number> {
    const l = layout(context.root);
    const log = new Log(context.io);
    const lock = await takeLock(l, command, (line) => log.info(line));
    const started = new Date();
    let outcome: Outcome;
    try {
        await log.open(l.state, command, started);
        log.info(`itemlogistics-update ${command} (process ${process.pid})`);
        const env: Env = {
            l, log, keys: context.keys, sc: context.systemctl ?? systemctl(l), protect: context.protect,
            healthTimeoutMs: context.healthTimeoutMs, failAfter: context.failAfter, fs: context.fs,
            selftest: context.selftest ?? releaseSelftest(context.root),
        };
        try {
            outcome = await body(env);
        } catch (error) {
            if (error instanceof UpdateRefused) outcome = { result: 'refused', message: refusal(error) };
            else {
                // Apply and rollback catch every error once the app is stopped, so this one came before that.
                log.info(`error: ${(error as Error).stack ?? String(error)}`);
                outcome = { result: 'failed', message: `${printable((error as Error).message ?? String(error))} (the app was not stopped)` };
            }
        }
        if (outcome.result === 'refused') log.error(outcome.message);
        else if (outcome.result === 'planned') log.info(outcome.message);
        else if (DONE.includes(outcome.result)) log.info(`done: ${outcome.message}`);
        else log.error(outcome.message);
        // The last real run stays what status shows (and the app, later): prune and a dry run do not replace it.
        if (command !== 'prune' && outcome.result !== 'planned') {
            await writeStatus(l, { command, ...outcome, started: started.toISOString(), finished: new Date().toISOString(), log: log.name });
        }
    } finally {
        await log.close();
        await lock.release();
    }
    return DONE.includes(outcome.result) || outcome.result === 'planned' ? 0 : 1;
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
                if (files.length < 1 || files.length > 2 || flags.length > 0) return wrongUse(context);
                const [tarball, sigPath = `${files[0]}.sig.json`] = files as [string, string?];
                return await locked(context, 'apply', (env) => apply(env, tarball, sigPath));
            }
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
                return (await printStatus(layout(context.root), new Log(io), printable)) ? 0 : 1;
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
                io.err('itemlogistics-cert: this release has no certificate tool yet; a later version brings it.');
                return 1;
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
