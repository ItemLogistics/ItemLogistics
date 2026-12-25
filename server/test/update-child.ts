// The updater as a process of its own, for the tests that kill it (docs/offline-updates.md, section 4.4, "Power
// loss"): main.ts run from the sources by this Node, as a test build (the throwaway key as the global the bundle of a
// test build carries), with IL_ROOT and only the test build's variables in its environment. A stand-in systemctl in
// <root>/usr/bin answers from files in a state folder, and the test's /health server answers Healthy while the app is
// marked active. The root is the one makeRoot (update-root.ts) lays out.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Layout } from '../src/update/paths.ts';
import { START_MS } from './helpers.ts';
import type { TestKey } from './update-helpers.ts';

// The stand-in systemctl: logs its calls; start fails for a version marked fail-start-<v>, copies <state>/note-<v> into the data
// folder as the note of the audit history, fails for one marked crash-<v>, else marks the app active,
// copies <state>/migrate-<v> over the database (the new version's migration) and points <root>/proc/4242/exe into
// the current release.
const SYSTEMCTL = `#!/bin/sh
PATH=/usr/bin:/bin
R=@ROOT@; S=@STATE@
echo "$*" >>"$S/calls"
# Only a job is asked for; what it does is not played here.
[ "\${2:-}" != --no-block ] || exit 0
v=$(readlink "$R/opt/itemlogistics/current"); v=\${v##*/}
case $1 in
  stop) rm -f "$S/active" "$R/proc/4242/exe"; rmdir "$R/proc/4242" 2>/dev/null || true ;;
  is-active) [ -e "$S/active" ] ;;
  is-failed) exit 1 ;;
  daemon-reload) ;;
  start)
    [ ! -e "$S/fail-start-$v" ] || { echo "Job for itemlogistics.service failed." >&2; exit 1; }
    [ ! -e "$S/note-$v" ] || cp "$S/note-$v" "$R/var/lib/itemlogistics/audit-head.json"
    [ ! -e "$S/crash-$v" ] || { echo "Job for itemlogistics.service failed." >&2; exit 1; }
    touch "$S/active"
    if [ -e "$S/migrate-$v" ]; then cp "$S/migrate-$v" "$R/var/lib/itemlogistics/inventory.db"; rm -f "$R/var/lib/itemlogistics/inventory.db-wal"; fi
    mkdir -p "$R/proc/4242"; ln -sfn "$R/opt/itemlogistics/releases/$v/InventoryStore.App" "$R/proc/4242/exe" ;;
  show)
    case $3 in
      Environment) echo "INVENTORYSTORE_DATA=/var/lib/itemlogistics INVENTORYSTORE_PROXY_PORT=$(cat "$S/port")" ;;
      MainPID) if [ -e "$S/active" ]; then echo 4242; else echo 0; fi ;;
      TimeoutStartUSec) echo 15min ;;
      SubState) if [ -e "$S/restarting" ]; then echo auto-restart; elif [ -e "$S/active" ]; then echo running; else echo dead; fi ;;
      ActiveState) if [ -e "$S/restarting" ]; then echo activating; elif [ -e "$S/active" ]; then echo active; else echo inactive; fi ;;
    esac ;;
  *) exit 1 ;;
esac
`;

export interface Child {
    readonly code: number | null;
    readonly signal: NodeJS.Signals | null;
    readonly stdout: string;
    readonly stderr: string;
}

export interface Server {
    readonly l: Layout;
    readonly state: string;
    mark(name: string, content?: string | Buffer): void;
    active(): boolean;
    calls(): string;
    /** Runs the updater to its end. */
    run(args: string[], env?: Record<string, string>): Promise<Child>;
    /** Runs it with IL_TEST_PAUSE_AT=<step> and kills it with SIGKILL once it paused there, as a power cut would. */
    killAt(step: string, args: string[], env?: Record<string, string>): Promise<Child>;
    /** Runs it and kills it with SIGKILL once when() says so. */
    killWhen(when: () => boolean, args: string[], env?: Record<string, string>): Promise<Child>;
}

/** Puts the stand-in systemctl into the root, marks the app active and gives the updater a way to run. */
export function childServer(l: Layout, work: string, key: TestKey, port: number): Server {
    const state = join(l.root, '..', `${l.root.split('/').at(-1)!}-state`);
    mkdirSync(state, { recursive: true });
    writeFileSync(join(state, 'port'), String(port));
    writeFileSync(join(state, 'active'), '');
    writeFileSync(l.tool('systemctl'), SYSTEMCTL.replace('@ROOT@', `'${l.root}'`).replace('@STATE@', `'${state}'`), { mode: 0o755 });
    const preload = join(work, `preload-${key.keyId}.mjs`);
    writeFileSync(preload, `globalThis.__TEST_UPDATE_KEYS__ = ${JSON.stringify(`${key.keyId}:${key.publicKey}`)};\n`);
    const main = join(import.meta.dirname, '../src/update/main.ts');

    const start = (args: string[], env: Record<string, string>, pausedAt?: string, when?: () => boolean): Promise<Child> => new Promise((resolve) => {
        const child = spawn(process.execPath, ['--import', pathToFileURL(preload).href, main, ...args], {
            env: { IL_ROOT: l.root, IL_HEALTH_TIMEOUT: '60', ...env, ...(pausedAt ? { IL_TEST_PAUSE_AT: pausedAt } : {}) },
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        const timer = setTimeout(() => child.kill('SIGKILL'), START_MS);
        const look = when && setInterval(() => { if (when()) child.kill('SIGKILL'); }, 20);
        child.stdout.on('data', (chunk: Buffer) => {
            stdout += chunk;
            if (pausedAt && stdout.includes(`paused after the step ${pausedAt} `)) child.kill('SIGKILL');
        });
        child.stderr.on('data', (chunk: Buffer) => { stderr += chunk; });
        child.on('close', (code, signal) => {
            clearTimeout(timer);
            clearInterval(look);
            resolve({ code, signal, stdout, stderr });
        });
    });

    return {
        l, state,
        mark: (name, content = '') => writeFileSync(join(state, name), content),
        active: () => existsSync(join(state, 'active')),
        calls: () => (existsSync(join(state, 'calls')) ? readFileSync(join(state, 'calls'), 'utf8') : ''),
        run: (args, env = {}) => start(args, env),
        killAt: (step, args, env = {}) => start(args, env, step),
        killWhen: (when, args, env = {}) => start(args, env, undefined, when),
    };
}
