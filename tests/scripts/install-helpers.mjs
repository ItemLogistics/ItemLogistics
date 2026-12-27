// Helpers of the install.sh tests (install.test.mjs, install-https.test.mjs): a temporary root (IL_ROOT), stand-ins
// for systemctl, useradd, chown, ldconfig, ldd, ip, ss, curl, id and uname first in PATH that log their calls and
// answer from files in a state folder, and an unpacked package with the real linux/system folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
    chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// IL_TEST_SH=<shell> runs install.sh with another shell, such as Debian's dash on a machine whose sh is bash.
export const SH = process.env.IL_TEST_SH || 'sh';
export const repo = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
export const V1 = '1.9.0';
export const V2 = '1.10.0';
/** The unit of the app. */
export const UNIT = repo('linux/system/itemlogistics.service');
export const LIBS = '\tlibatomic.so.1 (libc6,x86-64) => /lib/x86_64-linux-gnu/libatomic.so.1';

const STUBS = {
    id: '[ "$1" = -u ] && cat "$STATE/uid" || echo root',
    uname: 'cat "$STATE/arch"',
    useradd: 'for a; do n=$a; done; touch "$STATE/user-$n"',
    getent: 'if [ "$1" = ahosts ]; then cat "$STATE/host-$2"; else [ -e "$STATE/user-$2" ]; fi',
    chown: 'exit 0',
    ldconfig: 'cat "$STATE/ldconfig"',
    ldd: 'f="$STATE/ldd-${1##*/}"; if [ -f "$f" ]; then cat "$f"; else echo "	linux-vdso.so.1 (0x00007ffc)"; fi',
    ip: 'cat "$STATE/ip"',
    'systemd-notify': 'exit 0',
    // Asks the release about a PostgreSQL (install-database.sh): what it says, and refuses, is in the state folder.
    'systemd-run': '[ ! -e "$STATE/database-says" ] || { cat "$STATE/database-says"; exit 1; }',
    ss: 'cat "$STATE/ss" 2>/dev/null || true',
    // Healthy unless the release that current points at is marked broken; the port is logged.
    curl: `for a; do url=$a; done; echo "url $url" >>"$STATE/calls"
v=$(readlink "$IL_ROOT/opt/itemlogistics/current"); v=\${v##*/}
[ -e "$STATE/broken-$v" ] && echo Unhealthy || echo Healthy`,
    systemctl: `case $1 in
  is-active) [ -e "$STATE/active-$3" ] ;;
  restart|start) [ ! -e "$STATE/fail-start" ] && touch "$STATE/active-$2" ;;
  show) cat "$STATE/env" 2>/dev/null || true ;;
  *) exit 0 ;;
esac`,
};

// The updater as install.sh's HTTPS setup calls it (cert init, issue, use): it logs its arguments and environment,
// makes ca.json on init and https.pfx on use, and fails a command whose name is in the state folder as fail-<command>.
export const UPDATER = `import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
const root = process.env.IL_ROOT;
const command = process.argv[3];
// PWD and SHLVL come from the test's node/node, a shell script.
const names = Object.keys(process.env).filter((name) => name !== 'PWD' && name !== 'SHLVL');
appendFileSync(root + '/../state/calls', 'update.mjs ' + process.argv.slice(2).join(' ') + ' [' + names + ']\\n');
if (existsSync(root + '/../state/fail-' + command)) process.exit(1);
if (command === 'init') {
    mkdirSync(root + '/var/lib/itemlogistics-update/ca', { recursive: true });
    writeFileSync(root + '/var/lib/itemlogistics-update/ca/ca.json', '{}');
}
if (command === 'use') writeFileSync(root + '/var/lib/itemlogistics/https.pfx', 'pfx');
`;

// The server's own check of a database (`server.mjs migrate`, server/src/migrate-cli.ts), as node/server.mjs of a package
export const MIGRATES = `import { migrateCommand } from ${JSON.stringify(new URL('../../server/src/migrate-cli.ts', import.meta.url).href)};
if (process.argv[2] === 'migrate') process.exitCode = migrateCommand(process.argv.slice(3));
`;

function stubs(dir) {
    mkdirSync(dir);
    for (const [name, body] of Object.entries(STUBS)) {
        const prefix = name === 'curl' ? '' : `echo "${name} $*" >>"$STATE/calls"\n`;
        writeFileSync(join(dir, name), `#!/bin/sh\n${prefix}${body}\n`);
        chmodSync(join(dir, name), 0o755);
    }
}

// Writes an unpacked package (app/ with a stand-in Node and the real system/ folder) and returns app/.
export function makePackage(work, version, commit = 'a'.repeat(40)) {
    const app = join(work, `pkg-${version}-${commit.slice(0, 4)}`, 'app');
    mkdirSync(join(app, 'node'), { recursive: true });
    writeFileSync(join(app, 'node', 'node'), `#!/bin/sh\nexec '${process.execPath}' "$@"\n`, { mode: 0o755 });
    writeFileSync(join(app, 'node', 'server.mjs'), '');
    writeFileSync(join(app, 'node', 'update.mjs'), UPDATER);
    writeFileSync(join(app, 'node', 'postgres.mjs'), '');
    writeFileSync(join(app, 'VERSION'), `${version}\n`);
    writeFileSync(join(app, 'COMMIT'), `${commit}\n`);
    cpSync(repo('linux/system'), join(app, 'system'), { recursive: true });
    return app;
}

export function setup() {
    const work = mkdtempSync(join(tmpdir(), 'il-install-'));
    const root = join(work, 'root');
    const state = join(work, 'state');
    mkdirSync(join(root, 'run/systemd/system'), { recursive: true });
    mkdirSync(join(root, 'proc'));
    mkdirSync(state);
    writeFileSync(join(state, 'uid'), '0\n');
    writeFileSync(join(state, 'arch'), 'x86_64\n');
    writeFileSync(join(state, 'ldconfig'), `${LIBS}\n`);
    writeFileSync(join(state, 'ip'), '1: lo    inet 127.0.0.1/8 scope host lo\n2: eth0    inet 192.168.10.5/24 brd 192.168.10.255 scope global eth0\n');
    stubs(join(work, 'bin'));
    const env = { PATH: `${join(work, 'bin')}:/usr/bin:/bin`, IL_ROOT: root, IL_HEALTH_TRIES: '2', STATE: state };
    const t = {
        work, root, state,
        at: (path) => join(root, path),
        pkg: (version, commit) => makePackage(work, version, commit),
        calls: () => (existsSync(join(state, 'calls')) ? readFileSync(join(state, 'calls'), 'utf8') : ''),
        clearCalls: () => rmSync(join(state, 'calls'), { force: true }),
        run: (app, args = [], options = {}) => spawnSync(SH,
            ['-c', `umask ${options.umask ?? '022'}; exec "$0" "$@"`, SH, join(app, 'system/install.sh'), ...args],
            { env: { ...env, ...options.env }, input: options.input ?? '', encoding: 'utf8' }),
        env,
    };
    return t;
}

export function withSetup(fn) {
    const t = setup();
    try {
        fn(t);
    } finally {
        rmSync(t.work, { recursive: true, force: true });
    }
}

/** A test with a server of its own, below a temporary root. */
export const onServer = (name, fn) => test(name, () => withSetup(fn));

// Every path below the root with its type, mode, link target or content hash.
export function snapshot(root) {
    const out = [];
    const walk = (dir) => {
        for (const name of readdirSync(dir).sort()) {
            const path = join(dir, name);
            const stat = lstatSync(path);
            const mode = (stat.mode & 0o7777).toString(8);
            if (stat.isSymbolicLink()) out.push(`${path} -> ${readlinkSync(path)}`);
            else if (stat.isDirectory()) { out.push(`${path}/ ${mode}`); walk(path); }
            else out.push(`${path} ${mode} ${createHash('sha256').update(readFileSync(path)).digest('hex')}`);
        }
    };
    walk(root);
    return out.join('\n');
}

export const mode = (path) => (lstatSync(path).mode & 0o777).toString(8);
export const ok = (result) => assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
export const refused = (result, pattern) => {
    assert.notEqual(result.status, 0, result.stdout);
    assert.match(result.stderr, pattern);
    assert.match(result.stderr, /nothing was changed/);
};
