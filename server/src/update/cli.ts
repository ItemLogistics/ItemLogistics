// The commands of itemlogistics-update (docs/offline-updates.md, section 4.2). apply, rollback, resume and prune hold
// the lock (lock.ts) and keep a run log; apply and rollback record each step in state.json (state.ts) and, like
// resume, write status.json (with the certificate warnings): locked.ts. Three commands are not in the usage: `run` takes one
// request of the app from the inbox and `ended` tidies up after a run that was killed, both for the update unit (web-run.ts),
// and `old-names` tells install.sh whether a drop-in has a setting under its old name only (setting-names.ts).
// `web off` and `web on` switch these requests off and on (web-switch.ts). `cert ...` is itemlogistics-cert, the local CA (cert.ts).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { apply } from './apply.ts';
import { certCommand } from './cert.ts';
import { keyLines } from './keys.ts';
import { locked, refusal, resumeCommand, type Context } from './locked.ts';
import { Log, printable } from './log.ts';
import { layout, SERVICE } from './paths.ts';
import { prune } from './prune.ts';
import { rollback } from './rollback.ts';
import { selftest } from './selftest.ts';
import { systemctl } from './service.ts';
import { siteRefusal } from './setting-names.ts';
import { printStatus } from './status.ts';
import { checkPackage, checkSigned, checkVersions, readSignedFile, UpdateRefused } from './verify.ts';
import { webEnded, webRun } from './web-run.ts';
import { webSwitch } from './web-switch.ts';

export type { Context } from './locked.ts';
export { printable, type Io } from './log.ts';

export const USAGE = `usage: itemlogistics-update verify <package.tar.gz> [<package.tar.gz.sig.json>]
       itemlogistics-update apply [--reinstall] <package.tar.gz> [<package.tar.gz.sig.json>]
       itemlogistics-update status
       itemlogistics-update rollback [--keep-data] --yes
       itemlogistics-update resume
       itemlogistics-update prune
       itemlogistics-update web off|on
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
  web       off: takes no request from the browser any more, also after a restart or an update; on: takes them again and
            forgets the pause and the versions that did not succeed
  keys      lists the signing keys this updater trusts`;

/** The installed version, from <root>/opt/itemlogistics/current/VERSION; null when nothing is installed there. */
export async function installedVersion(root: string): Promise<string | null> {
    try {
        return (await readFile(join(root, 'opt/itemlogistics/current/VERSION'), 'utf8')).trim();
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw new UpdateRefused(4, `cannot read the installed version (${(error as NodeJS.ErrnoException).code})`);
    }
}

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
                return await locked(context, 'apply', (env) => apply(env, tarball, sigPath, { reinstall: flags.includes('--reinstall') }), {}, true);
            }
            case 'resume':
                return args.length > 0 ? wrongUse(context) : await resumeCommand(context, layout(context.root));
            case 'rollback': {
                if (files.length > 0 || flags.some((f) => f !== '--yes' && f !== '--keep-data')) return wrongUse(context);
                const options = { yes: flags.includes('--yes'), keepData: flags.includes('--keep-data') };
                return await locked(context, 'rollback', (env) => rollback(env, options), {}, true);
            }
            case 'run':
                return args.length > 0 ? wrongUse(context) : await webRun(context);
            case 'ended':
                return args.length > 0 ? wrongUse(context) : await webEnded(context);
            case 'old-names': {
                // The argument: a folder of drop-ins that install.sh is about to take over
                if (args.length > 1) return wrongUse(context);
                const renamed = siteRefusal(context.root, `${SERVICE}.service`, args[0]);
                if (renamed) io.out(renamed);
                return renamed ? 1 : 0;
            }
            case 'prune':
                if (args.length > 0) return wrongUse(context);
                return await locked(context, 'prune', async (env) => {
                    await prune(env);
                    return { result: 'pruned', message: 'pruned old releases, backup sets and leftovers' };
                });
            case 'web':
                return args.length !== 1 || (args[0] !== 'off' && args[0] !== 'on') ? wrongUse(context) : await webSwitch(context, args[0]);
            case 'status':
                if (args.length > 0) return wrongUse(context);
                const l = layout(context.root);
                return (await printStatus(l, new Log(io), printable, context.systemctl ?? systemctl(l), context.now)) ? 0 : 1;
            case 'keys':
                if (args.length > 0) return wrongUse(context);
                for (const line of keyLines(context.keys)) io.out(line);
                if (context.keys.length === 0) io.err('this updater trusts no signing key');
                return 0;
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
                    healthTimeoutMs: context.healthTimeoutMs, askMs: context.askMs, webWaitMs: context.webWaitMs, systemctl: context.systemctl, httpPort: context.httpPort, prompt: context.prompt,
                });
            default:
                return wrongUse(context);
        }
    } catch (error) {
        if (!(error instanceof UpdateRefused)) throw error;
        io.err(`itemlogistics-update: ${refusal(error)}`);
        return 1;
    }
}
