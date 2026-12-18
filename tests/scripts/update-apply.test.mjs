// itemlogistics-update apply, status and rollback end to end (docs/offline-updates.md, sections 4.2 and 4.4): the
// updater bundle of a test build (a throwaway test key, made here and never stored) runs with only the test build's
// variables in its environment, as the wrapper runs it with env -i, against a server below a temporary root (IL_ROOT).
// Packages are packed with GNU tar the way package-linux.sh packs them; a stand-in systemctl in <root>/usr/bin logs
// its calls and starts a pretend app, and this test answers /health?node=1 on a port from 7500 to 7549. Where server/
// has no node_modules (CI's script job), the updater's sources run instead of the bundle, with the test key as the
// global the bundle would carry. What only a real systemd shows is left to the container tests (section 8.2).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import {
    chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync,
    symlinkSync, writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assetName, manifestText } from '../../server/src/update/rules.ts';

const repo = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
const V1 = '27.0101.1200-plus';
const V2 = '27.0115.0930-plus';
const DB = 'SQLite format 3\0 the data before the update';
const WAL = 'the write-ahead log before the update';

const work = mkdtempSync(join(tmpdir(), 'il-update-e2e-'));
after(() => rmSync(work, { recursive: true, force: true }));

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

/** The unpacked package of a version: a pretend app, the Node wrapper, the updater and the real system/ folder. */
function tree(version) {
    const app = join(work, `tree-${version}`, 'app');
    if (existsSync(app)) return app;
    mkdirSync(join(app, 'node'), { recursive: true });
    writeFileSync(join(app, 'InventoryStore.App'), `#!/bin/sh\necho ${version}\n`, { mode: 0o755 });
    writeFileSync(join(app, 'node/node'), nodeWrapper, { mode: 0o755 });
    writeFileSync(join(app, 'node/server.mjs'), '');
    cpSync(updater, join(app, 'node/update.mjs'));
    writeFileSync(join(app, 'VERSION'), `${version}\n`);
    writeFileSync(join(app, 'COMMIT'), `${createHash('sha1').update(version).digest('hex')}\n`);
    cpSync(repo('linux/system'), join(app, 'system'), { recursive: true });
    writeFileSync(join(app, 'system/itemlogistics.service'), `${readFileSync(repo('linux/system/itemlogistics.service'), 'utf8')}# ${version}\n`);
    for (const f of ['install.sh', 'itemlogistics-update', 'itemlogistics-cert']) chmodSync(join(app, 'system', f), 0o755);
    return app;
}

/** Packs a version as package-linux.sh does and signs its manifest with the test key: { path, sig }. */
function pack(version, { minFrom = '26.1218.0014-plus', name } = {}) {
    const app = tree(version);
    const out = join(work, `pkg-${version}-${minFrom}`);
    mkdirSync(out, { recursive: true });
    const path = join(out, name ?? assetName(version));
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

// The stand-in systemctl: logs its calls; start fails for a version marked fail-start-<v>, takes 2 s with slow-start
// (touching starting first), crash-loops with crash-loop (SubState auto-restart, the start client waits 20 s, as an old
// systemd's does for a Type=notify unit), else marks the app active,
// lets a version marked migrate-<v> rewrite the database, and points <root>/proc/4242/exe into the current release.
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
    [ ! -e "$S/fail-start-$v" ] || { echo "Job for itemlogistics.service failed." >&2; exit 1; }
    if [ -e "$S/crash-loop" ]; then touch "$S/looping"; exec sleep 20; fi
    if [ -e "$S/slow-start" ]; then touch "$S/starting"; sleep 2; fi
    touch "$S/active"
    if [ -e "$S/migrate-$v" ]; then printf 'migrated by %s' "$v" >"$R/var/lib/itemlogistics/inventory.db"; rm -f "$R/var/lib/itemlogistics/inventory.db-wal"; fi
    mkdir -p "$R/proc/4242"; ln -sfn "$R/opt/itemlogistics/releases/$v/InventoryStore.App" "$R/proc/4242/exe" ;;
  show)
    case $3 in
      Environment) echo "INVENTORYSTORE_DATA=/var/lib/itemlogistics INVENTORYSTORE_PROXY_PORT=$(cat "$S/port")" ;;
      MainPID) if [ -e "$S/active" ]; then echo 4242; else echo 0; fi ;;
      TimeoutStartUSec) echo 15min ;;
      SubState) if [ -e "$S/looping" ]; then echo auto-restart; elif [ -e "$S/active" ]; then echo running; else echo dead; fi ;;
    esac ;;
  *) exit 1 ;;
esac
`;

let current;
const server = createServer((_req, res) => {
    const s = current;
    const v = s && readlinkSync(join(s.root, 'opt/itemlogistics/current')).split('/').pop();
    res.end(s && existsSync(join(s.state, 'active')) && !existsSync(join(s.state, `unhealthy-${v}`)) ? 'Healthy' : 'Unhealthy');
});
let port = 7500;
for (; port < 7550; port++) {
    if (await new Promise((resolve) => { server.once('error', () => resolve(false)); server.listen(port, '127.0.0.1', () => resolve(true)); })) break;
}
assert.ok(port < 7550, 'a free port from 7500 to 7549');
after(() => server.close());

/** A server with V1 installed as install.sh leaves it, a database with a -wal file, the app running. */
function setup() {
    const base = mkdtempSync(join(work, 'server-'));
    const root = join(base, 'root');
    const state = join(base, 'state');
    const at = (p) => join(root, p);
    for (const p of ['opt/itemlogistics/releases', 'var/lib/itemlogistics', 'etc/systemd/system/itemlogistics.service.d', 'usr/local/sbin', 'usr/bin', 'proc']) {
        mkdirSync(at(p), { recursive: true });
    }
    for (const p of ['staging', 'backups', 'state', 'ca']) mkdirSync(at(`var/lib/itemlogistics-update/${p}`), { recursive: true, mode: 0o700 });
    mkdirSync(state);
    cpSync(tree(V1), at(`opt/itemlogistics/releases/${V1}`), { recursive: true });
    symlinkSync(`releases/${V1}`, at('opt/itemlogistics/current'));
    symlinkSync(`releases/${V1}`, at('opt/itemlogistics/updater'));
    cpSync(at(`opt/itemlogistics/releases/${V1}/system/itemlogistics.service`), at('etc/systemd/system/itemlogistics.service'));
    writeFileSync(at('etc/systemd/system/itemlogistics.service.d/airgap.conf'), '[Service]\nIPAddressDeny=any\nIPAddressAllow=localhost 10.0.0.0/24\n');
    writeFileSync(at('var/lib/itemlogistics/inventory.db'), DB);
    writeFileSync(at('var/lib/itemlogistics/inventory.db-wal'), WAL);
    writeFileSync(at('usr/bin/systemctl'), SYSTEMCTL.replace('@ROOT@', `'${root}'`).replace('@STATE@', `'${state}'`), { mode: 0o755 });
    writeFileSync(join(state, 'port'), String(port));
    writeFileSync(join(state, 'active'), '');
    const s = {
        root, state, at,
        mark: (name) => writeFileSync(join(state, name), ''),
        calls: () => (existsSync(join(state, 'calls')) ? readFileSync(join(state, 'calls'), 'utf8') : ''),
        current: () => readlinkSync(at('opt/itemlogistics/current')),
        db: () => [readFileSync(at('var/lib/itemlogistics/inventory.db'), 'utf8'),
            existsSync(at('var/lib/itemlogistics/inventory.db-wal')) ? readFileSync(at('var/lib/itemlogistics/inventory.db-wal'), 'utf8') : null],
        status: () => JSON.parse(readFileSync(at('var/lib/itemlogistics-update/status.json'), 'utf8')),
        // As the wrapper runs it: the updater link's Node and update.mjs, an environment with the test build's variables only.
        run: (args, env = {}) => new Promise((resolve) => {
            const node = at('opt/itemlogistics/updater/node');
            execFile(join(node, 'node'), [join(node, 'update.mjs'), ...args],
                { env: { IL_ROOT: root, IL_HEALTH_TIMEOUT: '2', ...env }, encoding: 'utf8' },
                (error, stdout, stderr) => resolve({ status: error ? error.code : 0, stdout, stderr }));
        }),
    };
    current = s;
    return s;
}

const ok = (r) => assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
const good = pack(V2);

test('apply, status and rollback: the update runs, keeps the old data in a set, and goes back to its bytes', async () => {
    const s = setup();
    s.mark(`migrate-${V2}`);
    const applied = await s.run(['apply', good.path]);
    ok(applied);
    assert.match(applied.stderr, /THIS IS A TEST BUILD/);
    assert.match(applied.stdout, /done: updated from 27\.0101\.1200-plus to 27\.0115\.0930-plus/);
    assert.equal(s.current(), `releases/${V2}`);
    assert.equal(readlinkSync(s.at('opt/itemlogistics/updater')), `releases/${V2}`, 'the new updater passed its self test');
    assert.deepEqual(s.db(), [`migrated by ${V2}`, null]);
    assert.match(readFileSync(s.at('etc/systemd/system/itemlogistics.service'), 'utf8'), /# 27\.0115\.0930-plus\n$/);
    assert.match(s.calls(), /^stop itemlogistics\nis-active --quiet itemlogistics\ndaemon-reload\nshow -p Environment --value itemlogistics\nstart itemlogistics\n/m);
    const release = s.at(`opt/itemlogistics/releases/${V2}`);
    assert.equal((readFileSync(join(release, 'VERSION'), 'utf8')), `${V2}\n`);
    assert.deepEqual(readdirSync(s.at('var/lib/itemlogistics-update/staging')), []);

    const status = await s.run(['status']);
    ok(status);
    assert.match(status.stdout, /installed: 27\.0115\.0930-plus/);
    assert.match(status.stdout, /previous:  27\.0101\.1200-plus \(rollback with backup set 27\.0101\.1200-plus-to-27\.0115\.0930-plus-\d{8}T\d{6}Z\)/);
    assert.match(status.stdout, /last run:  apply 27\.0101\.1200-plus -> 27\.0115\.0930-plus: updated/);

    // Without --yes rollback only tells; the apply stays the last run.
    const dry = await s.run(['rollback']);
    ok(dry);
    assert.match(dry.stdout, /nothing was changed; to roll back, run it again with --yes/);
    assert.equal(s.status().result, 'updated');

    ok(await s.run(['rollback', '--yes']));
    assert.equal(s.current(), `releases/${V1}`);
    assert.deepEqual(s.db(), [DB, WAL], 'the database has the bytes it had before the update');
    assert.equal(s.status().result, 'reverted');
});

test('health failing: rolled back to the old release with identical database bytes', async () => {
    const s = setup();
    s.mark(`migrate-${V2}`);
    s.mark(`unhealthy-${V2}`);
    const r = await s.run(['apply', good.path]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /the update to 27\.0115\.0930-plus failed: \/health\?node=1 on port \d+ was not Healthy within 2 s/);
    assert.equal(s.current(), `releases/${V1}`);
    assert.equal(readlinkSync(s.at('opt/itemlogistics/updater')), `releases/${V1}`);
    assert.deepEqual(s.db(), [DB, WAL]);
    assert.equal(s.status().result, 'rolled-back');
    assert.ok(existsSync(join(s.state, 'active')), 'the old version runs again');
});

test('a failure mid-way (after the backup, after the switch, a failing start) ends on the old release and data', async () => {
    for (const [env, mark] of [[{ IL_TEST_FAIL_AFTER: 'backup' }], [{ IL_TEST_FAIL_AFTER: 'switch' }], [{}, `fail-start-${V2}`]]) {
        const s = setup();
        s.mark(`migrate-${V2}`);
        if (mark) s.mark(mark);
        const r = await s.run(['apply', good.path], env);
        assert.equal(r.status, 1, JSON.stringify(env));
        assert.equal(s.current(), `releases/${V1}`);
        assert.deepEqual(s.db(), [DB, WAL]);
        assert.equal(s.status().result, 'rolled-back');
        assert.match(s.calls(), /start itemlogistics\n(is-failed --quiet itemlogistics\n|show -p (MainPID|SubState) --value itemlogistics\n)*$/);
    }
});

test('when both versions crash-loop, the updater reports it and exits at once, not when the start client ends', async () => {
    const s = setup();
    s.mark('crash-loop');
    const began = Date.now();
    const r = await s.run(['apply', good.path]);
    assert.equal(r.status, 1, `${r.stdout}\n${r.stderr}`);
    assert.ok(Date.now() - began < 15_000, `exited after ${Date.now() - began} ms`);
    assert.match(r.stderr, /crashes while starting/);
    assert.equal(s.current(), `releases/${V1}`);
    assert.equal(s.status().result, 'failed');
});

test('refused before anything stops: a second apply, a symlinked package, an older one, minFromVersion', async () => {
    const s = setup();
    const refused = async (args, pattern) => {
        const before = s.calls();
        const r = await s.run(args);
        assert.equal(r.status, 1);
        assert.match(r.stderr, pattern);
        assert.doesNotMatch(s.calls().slice(before.length), /^(stop|start)/m, 'nothing was stopped');
        assert.equal(s.current(), `releases/${V1}`);
        assert.deepEqual(s.db(), [DB, WAL]);
        assert.deepEqual(readdirSync(s.at('opt/itemlogistics/releases')), [V1]);
    };
    // Another apply holds the lock (its process runs update.mjs).
    mkdirSync(s.at('proc/777'), { recursive: true });
    writeFileSync(s.at('proc/777/cmdline'), '/opt/itemlogistics/updater/node/node\0/opt/itemlogistics/updater/node/update.mjs\0apply\0');
    writeFileSync(s.at('var/lib/itemlogistics-update/state/apply.lock'), '777 apply\n');
    await refused(['apply', good.path], /refused: another itemlogistics-update runs \(process 777, apply\)/);
    rmSync(s.at('var/lib/itemlogistics-update/state/apply.lock'));

    const stick = join(work, 'stick');
    mkdirSync(stick, { recursive: true });
    symlinkSync(good.path, join(stick, assetName(V2)));
    await refused(['apply', join(stick, assetName(V2)), good.sig], /check 5 of 6\): .* is a symbolic link/);

    const older = pack('26.1230.1000-plus');
    await refused(['apply', older.path], /check 4 of 6\): 26\.1230\.1000-plus is older than the installed 27\.0101\.1200-plus/);
    const far = pack(V2, { minFrom: '27.0110.0000-plus' });
    await refused(['apply', far.path], /check 4 of 6\): 27\.0115\.0930-plus updates only from 27\.0110\.0000-plus or newer/);
    assert.equal(existsSync(s.at('var/lib/itemlogistics-update/status.json')), true);
    assert.equal(s.status().result, 'refused');
});

test('a strict umask, and Ctrl-C and a hangup at the terminal while the app starts: the update ends healthy and readable', async () => {
    const s = setup();
    s.mark('slow-start');
    const node = s.at('opt/itemlogistics/updater/node');
    // As at a terminal: the updater leads its process group, and the terminal signals the whole group.
    const child = spawn('/bin/sh', ['-c', 'umask 077; exec "$0" "$@"', join(node, 'node'), join(node, 'update.mjs'), 'apply', good.path],
        { env: { IL_ROOT: s.root, IL_HEALTH_TIMEOUT: '5' }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const exited = new Promise((resolve) => child.on('exit', resolve));
    for (let i = 0; i < 200 && !existsSync(join(s.state, 'starting')); i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(existsSync(join(s.state, 'starting')), `${stdout}\n${stderr}`);
    process.kill(-child.pid, 'SIGINT');
    await new Promise((r) => setTimeout(r, 200));
    process.kill(-child.pid, 'SIGHUP');
    assert.equal(await exited, 0, `${stdout}\n${stderr}`);
    assert.match(stderr, /SIGINT ignored/);
    assert.match(stderr, /SIGHUP ignored/);
    assert.match(stdout, /done: updated from 27\.0101\.1200-plus to 27\.0115\.0930-plus/);
    assert.equal(s.current(), `releases/${V2}`);
    assert.equal(readlinkSync(s.at('opt/itemlogistics/updater')), `releases/${V2}`, 'the self test was not ended by the signals');
    // Every folder of the release can be read by the app's user, every file too.
    const modes = spawnSync('find', [s.at(`opt/itemlogistics/releases/${V2}`), '-printf', '%y %m %p\n'], { encoding: 'utf8' }).stdout.trim().split('\n');
    assert.deepEqual(modes.filter((m) => m.startsWith('d ') && !m.startsWith('d 755 ')), []);
    assert.deepEqual(modes.filter((m) => m.startsWith('f ') && !/^f (755|644) /.test(m)), []);
});
