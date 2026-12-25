// Entry point of node/update.mjs, the updater that runs as root (docs/offline-updates.md, sections 4 and 8.1):
//
//   itemlogistics-update verify|apply|status|rollback|prune|keys ...   (the wrapper: env -i <updater>/node/node update.mjs)
//   itemlogistics-cert init|issue|use|import|renew-if-due|rollover|names|status|export-ca|export ...
//                                                                      (the wrapper: ... update.mjs cert ...)
//
// Its own esbuild entry, bundled from Node's built-in modules, this folder and src/tls only, no third-party code
// (server/test/update-cli.test.ts checks the imports). The wrappers run it with an empty environment; it reads none,
// except in a test build (one that trusts test keys): IL_ROOT puts every server path below that folder,
// IL_HEALTH_TIMEOUT (seconds) replaces the unit's TimeoutStartSec for the health wait, IL_TEST_FAIL_AFTER=<step>
// makes the run fail right after that step, to test the way back, and IL_TEST_PAUSE_AT=<step> makes it wait ten minutes
// right after that step is recorded, to be killed there as a power cut would end it (the resume tests), and
// IL_TEST_NOW=<ISO time> sets the certificate tool's clock (itemlogistics-cert, cert.ts; the renewal at 59 days is
// tested that way), and IL_HEALTH_TIMEOUT also bounds its wait for the new certificate.
import { builtInKeys, isTestBuild } from './keys.ts';
import { run } from './cli.ts';

// sudo hands on the caller's umask (at least 022); a hardened host's 027 or 077 would make the folders of a new
// release unreadable for the app's user. Files and folders get explicit modes too (tar.ts), this is the second line.
process.umask(0o022);

// Output into a closed pipe (`... | head`) or a terminal that is gone must not turn a result into a crash.
process.stdout.on('error', () => {});
process.stderr.on('error', () => {});

const keys = builtInKeys();
const test = isTestBuild(keys);
const env = (name: string): string | undefined => (test ? process.env[name] : undefined);
const timeout = Number(env('IL_HEALTH_TIMEOUT'));
const testNow = env('IL_TEST_NOW') ? new Date(env('IL_TEST_NOW')!) : undefined;
if (testNow && Number.isNaN(testNow.getTime())) throw new Error('IL_TEST_NOW is not a time');

let protecting = false;
/**
 * Once the app is stopped, a closed SSH session (SIGHUP), Ctrl-C, Ctrl-Z or SIGTERM must not leave it half switched.
 * systemctl and the self test run in their own process group (service.ts, locked.ts), so the terminal's signals do not
 * reach them either.
 */
const protect = (): void => {
    if (protecting) return;
    protecting = true;
    for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM', 'SIGTSTP'] as const) {
        process.on(signal, () => {
            process.stderr.write(`itemlogistics-update: ${signal} ignored: the update goes on and ends healthy or switched back; `
                + 'see itemlogistics-update status\n');
        });
    }
};

const code = await run(process.argv.slice(2), {
    keys,
    root: env('IL_ROOT') || '/',
    healthTimeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout * 1000 : undefined,
    failAfter: env('IL_TEST_FAIL_AFTER') || undefined,
    pauseAt: env('IL_TEST_PAUSE_AT') || undefined,
    now: testNow,
    protect,
    io: { out: (line) => process.stdout.write(`${line}\n`), err: (line) => process.stderr.write(`${line}\n`) },
});
process.exitCode = code;
// Exit once the output is written, not when the event loop runs dry: after a crash on start, startWatched (service.ts)
// leaves the `systemctl start` client waiting for its job, which on systemd before 254 may never end.
await new Promise<void>((resolve) => process.stdout.write('', () => process.stderr.write('', () => resolve())));
process.exit(code);
