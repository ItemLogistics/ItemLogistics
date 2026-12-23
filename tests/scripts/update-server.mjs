// A server below a temporary root (IL_ROOT) for the end-to-end tests of itemlogistics-update (update-apply.test.mjs,
// update-resume.test.mjs; docs/offline-updates.md, sections 4.2 and 4.4): the updater bundle of a test build (a
// throwaway test key, made here and never stored) runs with only the test build's variables in its environment, as the
// wrapper runs it with env -i. Packages are packed with GNU tar the way package-linux.sh packs them; a stand-in
// systemctl in <root>/usr/bin logs its calls, runs the resume unit's `update.mjs resume` before each start (the app's
// unit Requires= it) and starts a pretend app; this module answers /health?node=1 on a port from 7550 to 7599. Where
// server/ has no node_modules (CI's script job), the updater's sources run instead of the bundle, with the test key as
// the global the bundle would carry. What only a real systemd shows is left to the container tests (section 8.2).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import {
    chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assetName, manifestText } from '../../server/src/update/rules.ts';
import { unitOf } from './install-helpers.mjs';

const repo = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
export const V1 = '27.0101.1200-il';
export const V2 = '27.0115.0930-il';

export const work = mkdtempSync(join(tmpdir(), 'il-update-e2e-'));
after(() => rmSync(work, { recursive: true, force: true }));

/** A real SQLite database in WAL mode whose last row, label, is still in the -wal file unless checkpointed. */
function database(label, withWal) {
    const folder = mkdtempSync(join(work, 'db-'));
    const path = join(folder, 'inventory.db');
    const db = new DatabaseSync(path);
    for (const sql of ['PRAGMA journal_mode = WAL', 'PRAGMA wal_autocheckpoint = 0', 'CREATE TABLE items (name TEXT)',
        "INSERT INTO items VALUES ('first')", 'PRAGMA wal_checkpoint(TRUNCATE)']) db.prepare(sql).all();
    db.prepare('INSERT INTO items VALUES (?)').run(label);
    if (!withWal) db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').all();
    const files = [readFileSync(path), readFileSync(`${path}-wal`)];
    db.close();
    return files;
}
export const [DB, WAL] = database('the data before the update', true);
const migratedDb = new Map();
/** The database file a version leaves after its migration (no -wal). */
export const migrated = (version) => {
    if (!migratedDb.has(version)) migratedDb.set(version, database(`migrated by ${version}`, false)[0]);
    return migratedDb.get(version);
};

// The throwaway test key: its private half lives in this process only.
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const rawPublic = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
const KEY_ID = 'test-e2e';

// The updater: the bundle of a test build, or the sources with the test key as a preloaded global.
const esbuild = repo('server/node_modules/.bin/esbuild');
const bundled = existsSync(esbuild);
const updater = join(work, 'update.mjs');
const preload = join(work, 'preload.mjs');
if (bundled) {
    const script = JSON.parse(readFileSync(repo('server/package.json'), 'utf8')).scripts['build:update'].split(' ').slice(1)
        .map((a) => (a.startsWith('--outfile=') ? `--outfile=${updater}` : a));
    const built = spawnSync(esbuild, [...script, `--define:__TEST_UPDATE_KEYS__="${KEY_ID}:${rawPublic}"`, '--log-level=warning'],
        { cwd: repo('server'), encoding: 'utf8' });
    assert.equal(built.status, 0, built.stderr);
} else {
    writeFileSync(preload, `globalThis.__TEST_UPDATE_KEYS__ = ${JSON.stringify(`${KEY_ID}:${rawPublic}`)};\n`);
    writeFileSync(updater, `import ${JSON.stringify(pathToFileURL(repo('server/src/update/main.ts')).href)};\n`);
}
const nodeArgs = bundled ? [] : ['--import', pathToFileURL(preload).href];
const nodeWrapper = `#!/bin/sh\nexec '${process.execPath}'${nodeArgs.map((a) => ` '${a}'`).join('')} "$@"\n`;

// The packages of the installed version and of every other one: with the .NET app, or without it (package-linux.sh, FRONT)
let fronts = ['dotnet', 'dotnet'];
const frontOf = (version) => fronts[version === V1 ? 0 : 1];
/** A test that runs with each pair of packages there is: fn gets the package of V2. */
export const each = (name, fn) => {
    for (const pair of [['dotnet', 'dotnet'], ['dotnet', 'node'], ['node', 'node']]) {
        test(`${name} (${pair.join(' to ')})`, () => {
            fronts = pair;
            return fn(pack(V2));
        });
    }
};

/** The unpacked package of a version: a pretend app, the Node wrapper, the updater and the real system/ folder. */
export function tree(version) {
    const front = frontOf(version);
    const app = join(work, `tree-${version}-${front}`, 'app');
    if (existsSync(app)) return app;
    mkdirSync(join(app, 'node'), { recursive: true });
    writeFileSync(join(app, 'InventoryStore.App'), `#!/bin/sh\necho ${version}\n`, { mode: 0o755 });
    if (front === 'dotnet') writeFileSync(join(app, 'appsettings.json'), '{}\n');
    writeFileSync(join(app, 'node/node'), nodeWrapper, { mode: 0o755 });
    writeFileSync(join(app, 'node/server.mjs'), '');
    cpSync(updater, join(app, 'node/update.mjs'));
    writeFileSync(join(app, 'VERSION'), `${version}\n`);
    writeFileSync(join(app, 'COMMIT'), `${createHash('sha1').update(version).digest('hex')}\n`);
    cpSync(repo('linux/system'), join(app, 'system'), { recursive: true });
    for (const [unit, file] of [['itemlogistics.service', unitOf(front)], ['itemlogistics-update-resume.service', repo('linux/system/itemlogistics-update-resume.service')]]) {
        writeFileSync(join(app, 'system', unit), `${readFileSync(file, 'utf8')}# ${version}\n`);
    }
    for (const f of ['install.sh', 'itemlogistics-update', 'itemlogistics-cert']) chmodSync(join(app, 'system', f), 0o755);
    return app;
}

/** Packs a version as package-linux.sh does and signs its manifest with the test key: { path, sig }. */
export function pack(version, { minFrom = '26.1218.0014-il', name } = {}) {
    const app = tree(version);
    const out = join(work, `pkg-${version}-${frontOf(version)}-${minFrom}`);
    mkdirSync(out, { recursive: true });
    const path = join(out, name ?? assetName(version));
    if (existsSync(`${path}.sig.json`)) return { path, sig: `${path}.sig.json` };
    const packed = spawnSync('sh', ['-c', 'tar -C "$1" --sort=name --format=pax --pax-option=exthdr.name=%d/PaxHeaders/%f,delete=atime,delete=ctime --mtime=@1700000000 --owner=0 --group=0 --numeric-owner -cf - app | gzip -n > "$2"', 'sh', join(app, '..'), path], { encoding: 'utf8' });
    assert.equal(packed.status, 0, packed.stderr);
    const bytes = readFileSync(path);
    const sizes = spawnSync('find', [app, '-type', 'f', '-printf', '%s\n'], { encoding: 'utf8' }).stdout.trim().split('\n').map(Number);
    const manifest = manifestText({
        version, commit: readFileSync(join(app, 'COMMIT'), 'utf8').trim(), minFromVersion: minFrom, name: assetName(version),
        size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
        unpackedSize: sizes.reduce((a, b) => a + b, 0), notes: { en: 'Test.', de: 'Test.' },
    });
    const sig = sign(null, Buffer.from(manifest), privateKey).toString('base64');
    writeFileSync(`${path}.sig.json`, JSON.stringify({ manifest, keyId: KEY_ID, sig }));
    return { path, sig: `${path}.sig.json` };
}

// The stand-in systemctl: logs its calls. start first runs the resume unit's command (as Requires= does; the updater
// that runs and calls start is made visible in <root>/proc for its lock), then fails for a version marked
// fail-start-<v>, waits with slow-start for go-on, at most 60 s (touching starting first), crash-loops with crash-loop (SubState
// auto-restart, the start client waits 90 s, as an old systemd's does for a Type=notify unit), else marks the app
// active, copies <state>/migrate-<v> over the database and points <root>/proc/4242/exe to the program of the installed
// unit in the current release.
const SYSTEMCTL = `#!/bin/sh
PATH=/usr/bin:/bin
R=@ROOT@; S=@STATE@
echo "$*" >>"$S/calls"
v=$(readlink "$R/opt/itemlogistics/current"); v=\${v##*/}
case $1 in
  stop) rm -f "$S/active" "$S/looping" ;;
  is-active) [ -e "$S/active" ] ;;
  is-failed) exit 1 ;;
  daemon-reload) ;;
  start)
    ln -sfn "/proc/$PPID" "$R/proc/$PPID"
    u="$R/opt/itemlogistics/updater/node"
    env -i IL_ROOT="$R" "$u/node" "$u/update.mjs" resume >>"$S/resume.log" 2>&1 \\
      || { echo "Dependency failed for itemlogistics.service." >&2; exit 1; }
    [ ! -e "$S/fail-start-$v" ] || { echo "Job for itemlogistics.service failed." >&2; exit 1; }
    if [ -e "$S/crash-loop" ]; then touch "$S/looping"; exec sleep 90; fi
    if [ -e "$S/slow-start" ]; then touch "$S/starting"; i=0; while [ ! -e "$S/go-on" ] && [ $i -lt 600 ]; do sleep 0.1; i=$((i + 1)); done; fi
    touch "$S/active"
    if [ -e "$S/migrate-$v" ]; then cp "$S/migrate-$v" "$R/var/lib/itemlogistics/inventory.db"; rm -f "$R/var/lib/itemlogistics/inventory.db-wal"; fi
    p=$(sed -n 's#^ExecStart=/opt/itemlogistics/current/\\([^ ]*\\).*#\\1#p' "$R/etc/systemd/system/itemlogistics.service")
    mkdir -p "$R/proc/4242"; ln -sfn "$R/opt/itemlogistics/releases/$v/$p" "$R/proc/4242/exe" ;;
  show)
    case $3 in
      Environment) echo "INVENTORYSTORE_DATA=/var/lib/itemlogistics INVENTORYSTORE_PROXY_PORT=$(cat "$S/port")" ;;
      MainPID) if [ -e "$S/active" ]; then echo 4242; else echo 0; fi ;;
      TimeoutStartUSec) echo 15min ;;
      SubState) if [ -e "$S/looping" ]; then echo auto-restart; elif [ -e "$S/active" ]; then echo running; else echo dead; fi ;;
      ActiveState) if [ -e "$S/looping" ]; then echo activating; elif [ -e "$S/active" ]; then echo active; else echo inactive; fi ;;
    esac ;;
  *) exit 1 ;;
esac
`;

// How long the updater waits for a healthy app, in seconds: long, for a busy computer. Only a test of an app that does not
// get healthy waits it out, and gives a short one.
const HEALTH = '60';

let current;
const server = createServer((_req, res) => {
    const s = current;
    const v = s && readlinkSync(join(s.root, 'opt/itemlogistics/current')).split('/').pop();
    res.end(s && existsSync(join(s.state, 'active')) && !existsSync(join(s.state, `unhealthy-${v}`)) ? 'Healthy' : 'Unhealthy');
});
let port = 7550;
for (; port < 7600; port++) {
    if (await new Promise((resolve) => { server.once('error', () => resolve(false)); server.listen(port, '127.0.0.1', () => resolve(true)); })) break;
}
assert.ok(port < 7600, 'a free port from 7550 to 7599');
after(() => server.close());

/** The rest of the data folder and the CA folder, which every backup set holds too. */
export const DATA = { 'keys/key-1.xml': '<key/>', 'https.pfx': 'pfx', 'local-api.key': 'api key' };

/** A server with V1 installed as install.sh leaves it, a database with a -wal file and more data, the app running. */
export function setup() {
    const base = mkdtempSync(join(work, 'server-'));
    const root = join(base, 'root');
    const state = join(base, 'state');
    const at = (p) => join(root, p);
    for (const p of ['opt/itemlogistics/releases', 'var/lib/itemlogistics/keys', 'etc/systemd/system/itemlogistics.service.d', 'usr/local/sbin', 'usr/bin', 'proc']) {
        mkdirSync(at(p), { recursive: true });
    }
    for (const p of ['staging', 'backups', 'state', 'ca']) mkdirSync(at(`var/lib/itemlogistics-update/${p}`), { recursive: true, mode: 0o700 });
    mkdirSync(state);
    cpSync(tree(V1), at(`opt/itemlogistics/releases/${V1}`), { recursive: true });
    symlinkSync(`releases/${V1}`, at('opt/itemlogistics/current'));
    symlinkSync(`releases/${V1}`, at('opt/itemlogistics/updater'));
    for (const unit of ['itemlogistics.service', 'itemlogistics-update-resume.service']) {
        cpSync(at(`opt/itemlogistics/releases/${V1}/system/${unit}`), at(`etc/systemd/system/${unit}`));
    }
    writeFileSync(at('etc/systemd/system/itemlogistics.service.d/airgap.conf'), '[Service]\nIPAddressDeny=any\nIPAddressAllow=localhost 10.0.0.0/24\n');
    writeFileSync(at('var/lib/itemlogistics/inventory.db'), DB);
    writeFileSync(at('var/lib/itemlogistics/inventory.db-wal'), WAL);
    for (const [path, content] of Object.entries(DATA)) writeFileSync(at(`var/lib/itemlogistics/${path}`), content);
    writeFileSync(at('var/lib/itemlogistics-update/ca/ca.key'), 'the CA key');
    writeFileSync(at('usr/bin/systemctl'), SYSTEMCTL.replace('@ROOT@', `'${root}'`).replace('@STATE@', `'${state}'`), { mode: 0o755 });
    writeFileSync(join(state, 'port'), String(port));
    writeFileSync(join(state, 'active'), '');
    const read = (p) => (existsSync(at(p)) ? readFileSync(at(p)) : null);
    const s = {
        root, state, at,
        mark: (name, content = '') => writeFileSync(join(state, name), content),
        calls: () => (existsSync(join(state, 'calls')) ? readFileSync(join(state, 'calls'), 'utf8') : ''),
        resumeLog: () => (existsSync(join(state, 'resume.log')) ? readFileSync(join(state, 'resume.log'), 'utf8') : ''),
        current: () => readlinkSync(at('opt/itemlogistics/current')),
        db: () => [read('var/lib/itemlogistics/inventory.db'), read('var/lib/itemlogistics/inventory.db-wal')],
        data: () => Object.fromEntries(Object.keys(DATA).map((p) => [p, read(`var/lib/itemlogistics/${p}`)?.toString()])),
        status: () => JSON.parse(readFileSync(at('var/lib/itemlogistics-update/status.json'), 'utf8')),
        // As the wrapper runs it: the updater link's Node and update.mjs, an environment with the test build's variables only.
        run: (args, env = {}) => new Promise((resolve) => {
            const node = at('opt/itemlogistics/updater/node');
            execFile(join(node, 'node'), [join(node, 'update.mjs'), ...args],
                { env: { IL_ROOT: root, IL_HEALTH_TIMEOUT: HEALTH, ...env }, encoding: 'utf8' },
                (error, stdout, stderr) => resolve({ status: error ? error.code : 0, stdout, stderr }));
        }),
        // Runs it with IL_TEST_PAUSE_AT=<step> and kills it with SIGKILL once it paused there, as a power cut would.
        killAt: (step, args, env = {}) => new Promise((resolve) => {
            const node = at('opt/itemlogistics/updater/node');
            const child = spawn(join(node, 'node'), [join(node, 'update.mjs'), ...args],
                { env: { IL_ROOT: root, IL_HEALTH_TIMEOUT: HEALTH, IL_TEST_PAUSE_AT: step, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
            let stdout = '';
            let stderr = '';
            const timer = setTimeout(() => child.kill('SIGKILL'), 180_000);
            child.stdout.on('data', (chunk) => {
                stdout += chunk;
                if (stdout.includes(`paused after the step ${step} `)) child.kill('SIGKILL');
            });
            child.stderr.on('data', (chunk) => { stderr += chunk; });
            child.on('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal, stdout, stderr }); });
        }),
    };
    current = s;
    return s;
}
