// Tests for linux/system/install.sh (app/system/install.sh in the package). Every path goes below a temporary root
// (IL_ROOT), and stand-ins for systemctl, useradd, chown, ldconfig, ldd, ip, ss, curl, id and uname come first in
// PATH; they log their calls and answer from files in a state folder. What only a real systemd shows (the service
// user, the unit's sandbox, ports 80/443) is left to the container test of docs/offline-updates.md, section 8.2.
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
const SH = process.env.IL_TEST_SH || 'sh';
const repo = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
const V1 = '26.1218.1000-il';
const V2 = '26.1219.0800-il';
const CPUINFO = 'flags\t\t: fpu sse4_1 sse4_2 popcnt avx\n';
const LIBS = ['libicuuc.so.76', 'libicui18n.so.76', 'libssl.so.3', 'libatomic.so.1']
    .map((lib) => `\t${lib} (libc6,x86-64) => /lib/x86_64-linux-gnu/${lib}`).join('\n');

const STUBS = {
    id: '[ "$1" = -u ] && cat "$STATE/uid" || echo root',
    uname: 'cat "$STATE/arch"',
    useradd: 'for a; do n=$a; done; touch "$STATE/user-$n"',
    getent: '[ -e "$STATE/user-$2" ]',
    chown: 'exit 0',
    ldconfig: 'cat "$STATE/ldconfig"',
    ldd: 'f="$STATE/ldd-${1##*/}"; if [ -f "$f" ]; then cat "$f"; else echo "	linux-vdso.so.1 (0x00007ffc)"; fi',
    ip: 'cat "$STATE/ip"',
    ss: 'cat "$STATE/ss" 2>/dev/null || true',
    // Healthy unless the release that current points at is marked broken; the port is logged.
    curl: `for a; do url=$a; done; echo "url $url" >>"$STATE/calls"
v=$(readlink "$IL_ROOT/opt/itemlogistics/current"); v=\${v##*/}
[ -e "$STATE/broken-$v" ] && echo Unhealthy || echo Healthy`,
    // A unit marked stuck keeps running after disable --now.
    systemctl: `case $1 in
  is-active) [ -e "$STATE/active-$3" ] ;;
  is-enabled) [ -e "$STATE/enabled-$3" ] ;;
  restart|start) [ ! -e "$STATE/fail-start" ] && touch "$STATE/active-$2" ;;
  disable) rm -f "$STATE/enabled-$3"; [ -e "$STATE/stuck-$3" ] || rm -f "$STATE/active-$3" ;;
  show) cat "$STATE/env" 2>/dev/null || true ;;
  *) exit 0 ;;
esac`,
};

function stubs(dir) {
    mkdirSync(dir);
    for (const [name, body] of Object.entries(STUBS)) {
        const prefix = name === 'curl' ? '' : `echo "${name} $*" >>"$STATE/calls"\n`;
        writeFileSync(join(dir, name), `#!/bin/sh\n${prefix}${body}\n`);
        chmodSync(join(dir, name), 0o755);
    }
}

// Writes an unpacked package (app/ with a stand-in program, Node and the real system/ folder) and returns app/.
function makePackage(work, version, commit = 'a'.repeat(40)) {
    const app = join(work, `pkg-${version}-${commit.slice(0, 4)}`, 'app');
    mkdirSync(join(app, 'node'), { recursive: true });
    writeFileSync(join(app, 'InventoryStore.App'), '#!/bin/sh\necho app\n', { mode: 0o755 });
    writeFileSync(join(app, 'node', 'node'), `#!/bin/sh\nexec '${process.execPath}' "$@"\n`, { mode: 0o755 });
    writeFileSync(join(app, 'node', 'server.mjs'), '');
    writeFileSync(join(app, 'node', 'update.mjs'), '');
    writeFileSync(join(app, 'VERSION'), `${version}\n`);
    writeFileSync(join(app, 'COMMIT'), `${commit}\n`);
    cpSync(repo('linux/system'), join(app, 'system'), { recursive: true });
    return app;
}

function setup() {
    const work = mkdtempSync(join(tmpdir(), 'il-install-'));
    const root = join(work, 'root');
    const state = join(work, 'state');
    mkdirSync(join(root, 'run/systemd/system'), { recursive: true });
    mkdirSync(join(root, 'proc'));
    mkdirSync(state);
    writeFileSync(join(root, 'proc/cpuinfo'), CPUINFO);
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

function withSetup(fn) {
    const t = setup();
    try {
        fn(t);
    } finally {
        rmSync(t.work, { recursive: true, force: true });
    }
}

// Every path below the root with its type, mode, link target or content hash.
function snapshot(root) {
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

const mode = (path) => (lstatSync(path).mode & 0o777).toString(8);
const ok = (result) => assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
const refused = (result, pattern) => {
    assert.notEqual(result.status, 0, result.stdout);
    assert.match(result.stderr, pattern);
    assert.match(result.stderr, /nothing was changed/);
};

test('a fresh install lays out releases, symlinks, unit, drop-in, wrappers and data folders', () => withSetup((t) => {
    const app = t.pkg(V1);
    ok(t.run(app, ['--lan', '192.168.10.0/24']));

    assert.equal(readlinkSync(t.at('opt/itemlogistics/current')), `releases/${V1}`);
    assert.equal(readlinkSync(t.at('opt/itemlogistics/updater')), `releases/${V1}`);
    const release = t.at(`opt/itemlogistics/releases/${V1}`);
    assert.equal(mode(join(release, 'InventoryStore.App')), '755');
    assert.equal(mode(join(release, 'VERSION')), '644');
    assert.equal(mode(join(release, 'system/install.sh')), '755');
    assert.deepEqual(readdirSync(t.at('opt/itemlogistics/releases')), [V1], 'no .incoming folder is left');
    assert.equal(readFileSync(t.at('etc/systemd/system/itemlogistics.service'), 'utf8'),
        readFileSync(repo('linux/system/itemlogistics.service'), 'utf8'));
    // The resume unit runs the updater before the app starts; the app's unit requires it.
    assert.equal(readFileSync(t.at('etc/systemd/system/itemlogistics-update-resume.service'), 'utf8'),
        readFileSync(repo('linux/system/itemlogistics-update-resume.service'), 'utf8'));
    assert.match(readFileSync(t.at('etc/systemd/system/itemlogistics.service'), 'utf8'), /^Requires=itemlogistics-update-resume\.service$/m);
    // Finishing a healthy run puts the new wrappers in place: /usr/local/sbin must be writable under ProtectSystem=strict.
    assert.match(readFileSync(repo('linux/system/itemlogistics-update-resume.service'), 'utf8'), /^ReadWritePaths=.* -\/usr\/local\/sbin$/m);
    assert.match(readFileSync(t.at('etc/systemd/system/itemlogistics.service.d/airgap.conf'), 'utf8'),
        /^\[Service\]\nIPAddressDeny=any\nIPAddressAllow=localhost 192\.168\.10\.0\/24\n$/m);
    for (const wrapper of ['itemlogistics-update', 'itemlogistics-cert']) {
        assert.equal(mode(t.at(`usr/local/sbin/${wrapper}`)), '755');
        assert.match(readFileSync(t.at(`usr/local/sbin/${wrapper}`), 'utf8'), /exec env -i "\$u\/node" "\$u\/update\.mjs"/);
    }
    assert.equal(mode(t.at('var/lib/itemlogistics')), '750');
    assert.equal(mode(t.at('var/lib/itemlogistics-update')), '755');
    for (const dir of ['staging', 'backups', 'state', 'ca']) assert.equal(mode(t.at(`var/lib/itemlogistics-update/${dir}`)), '700');

    const calls = t.calls();
    assert.match(calls, /^useradd --system --user-group --home-dir \/var\/lib\/itemlogistics --no-create-home --shell \/usr\/sbin\/nologin itemlogistics$/m);
    assert.match(calls, /^chown -R root:root .*\.incoming-26\.1218\.1000-il$/m, 'the release belongs to root');
    assert.match(calls, /^chown itemlogistics:itemlogistics .*\/var\/lib\/itemlogistics$/m);
    assert.match(calls, /^systemctl daemon-reload$/m);
    assert.match(calls, /^systemctl enable --quiet itemlogistics$/m);
    assert.match(calls, /^systemctl restart itemlogistics$/m);
    assert.match(calls, /^url http:\/\/127\.0\.0\.1:5050\/health\?node=1$/m);

    // The unit and the drop-in as systemd reads them, where systemd-analyze is installed and new enough for --root
    // with verify (older ones say "--root is only supported for cat-config").
    const verify = spawnSync('systemd-analyze', ['verify', `--root=${t.root}`, 'itemlogistics.service', 'itemlogistics-update-resume.service'], { encoding: 'utf8' });
    if (!verify.error && !/unrecognized option|unknown option|only supported for/i.test(verify.stderr)) {
        assert.equal(`${verify.status} ${verify.stderr}`, '0 ', 'systemd-analyze verify');
    }
}));

test('what it writes is readable for systemd and the app under a strict umask', () => withSetup((t) => {
    ok(t.run(t.pkg(V1), ['--lan', '192.168.10.0/24'], { umask: '077' }));
    for (const path of ['etc/systemd/system/itemlogistics.service.d', 'usr/local/sbin', 'opt/itemlogistics/releases']) {
        assert.equal(mode(t.at(path)), '755', path);
    }
    assert.equal(mode(t.at('etc/systemd/system/itemlogistics.service.d/airgap.conf')), '644');
}));

test('running it again with the same package changes nothing and restarts nothing', () => withSetup((t) => {
    const app = t.pkg(V1);
    ok(t.run(app, ['--lan', '192.168.10.0/24']));
    const before = snapshot(t.root);
    t.clearCalls();

    const again = t.run(app);
    ok(again);
    assert.match(again.stdout, /release 26\.1218\.1000-il is installed already/);
    assert.equal(snapshot(t.root), before);
    assert.doesNotMatch(t.calls(), /useradd|restart|daemon-reload/);

    // Also from the installed copy, as the README's repair step does.
    const installed = t.run(t.at(`opt/itemlogistics/releases/${V1}`));
    ok(installed);
    assert.match(installed.stdout, /runs from the installed release/);
    assert.equal(snapshot(t.root), before);
}));

test('a newer package goes in beside the old one and both symlinks move after health', () => withSetup((t) => {
    ok(t.run(t.pkg(V1), ['--no-airgap']));
    t.clearCalls();
    const result = t.run(t.pkg(V2));
    ok(result);
    assert.match(result.stdout, /updated from 26\.1218\.1000-il/);
    assert.equal(readlinkSync(t.at('opt/itemlogistics/current')), `releases/${V2}`);
    assert.equal(readlinkSync(t.at('opt/itemlogistics/updater')), `releases/${V2}`);
    assert.ok(existsSync(t.at(`opt/itemlogistics/releases/${V1}/InventoryStore.App`)), 'the old release stays');
    assert.match(t.calls(), /^systemctl restart itemlogistics$/m);
    assert.doesNotMatch(t.calls(), /useradd/);
}));

test('a test install of the earlier -plus versions counts as older by its digits (D8)', () => withSetup((t) => {
    const plus = '26.1218.1000-plus';
    ok(t.run(t.pkg(plus), ['--no-airgap']));
    const result = t.run(t.pkg(V2));
    ok(result);
    assert.match(result.stdout, /updated from 26\.1218\.1000-plus/);
    assert.equal(readlinkSync(t.at('opt/itemlogistics/current')), `releases/${V2}`);
    refused(t.run(t.pkg(plus)), /ItemLogistics 26\.1219\.0800-il is installed; this package \(26\.1218\.1000-plus\) is older/);
}));

test('a newer package that does not get healthy is switched back', () => withSetup((t) => {
    ok(t.run(t.pkg(V1), ['--no-airgap']));
    writeFileSync(join(t.state, `broken-${V2}`), '');
    const result = t.run(t.pkg(V2));
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /26\.1219\.0800-il did not get healthy on port 5050; 26\.1218\.1000-il runs again/);
    assert.equal(readlinkSync(t.at('opt/itemlogistics/current')), `releases/${V1}`);
    assert.equal(readlinkSync(t.at('opt/itemlogistics/updater')), `releases/${V1}`);
}));

test('a switch back also puts back the units, the updater and the air-gap drop-in of the old release', () => withSetup((t) => {
    const unit = t.at('etc/systemd/system/itemlogistics.service');
    const resume = t.at('etc/systemd/system/itemlogistics-update-resume.service');
    const dropin = t.at('etc/systemd/system/itemlogistics.service.d/airgap.conf');
    ok(t.run(t.pkg(V1), ['--lan', '192.168.10.0/24']));
    // An install from before the resume unit: the switch back removes it again.
    rmSync(resume);
    const before = [readFileSync(unit, 'utf8'), readFileSync(dropin, 'utf8')];
    const app = t.pkg(V2);
    writeFileSync(join(app, 'system/itemlogistics.service'), `${before[0]}# changed in ${V2}\n`);
    writeFileSync(join(t.state, `broken-${V2}`), '');
    t.clearCalls();
    mkdirSync(join(t.work, 'tmp'));
    const result = t.run(app, ['--lan', '192.168.10.0/24 10.20.0.0/16'], { env: { TMPDIR: join(t.work, 'tmp') } });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /26\.1218\.1000-il runs again with its units and air-gap drop-in/);
    assert.deepEqual([readFileSync(unit, 'utf8'), readFileSync(dropin, 'utf8')], before);
    assert.equal(existsSync(resume), false);
    assert.equal(readlinkSync(t.at('opt/itemlogistics/updater')), `releases/${V1}`);
    assert.equal(mode(unit), '644');
    assert.match(t.calls(), /daemon-reload\n(.*\n)*systemctl daemon-reload\nsystemctl restart itemlogistics\n(.*\n)*$/,
        'reloaded after the files went back, then restarted');
    assert.deepEqual(readdirSync(join(t.work, 'tmp')), [], 'the saved copies are removed');
}));

test('an older package and another build of the same version are refused', () => withSetup((t) => {
    ok(t.run(t.pkg(V2), ['--no-airgap']));
    const before = snapshot(t.root);
    refused(t.run(t.pkg(V1)), /ItemLogistics 26\.1219\.0800-il is installed; this package \(26\.1218\.1000-il\) is older/);
    refused(t.run(t.pkg(V2, 'b'.repeat(40))), /holds another build of 26\.1219\.0800-il/);
    assert.equal(snapshot(t.root), before);
}));

test('the health check uses the proxy port of a drop-in', () => withSetup((t) => {
    writeFileSync(join(t.state, 'env'), 'INVENTORYSTORE_DATA=/var/lib/itemlogistics Proxy__Port=8080\n');
    ok(t.run(t.pkg(V1), ['--no-airgap']));
    assert.match(t.calls(), /^url http:\/\/127\.0\.0\.1:8080\/health\?node=1$/m);
}));

test('--no-airgap empties the air-gap drop-in, --lan rewrites it, and the choice is kept', () => withSetup((t) => {
    const app = t.pkg(V1);
    ok(t.run(app, ['--lan', '192.168.10.0/24']));
    const dropin = t.at('etc/systemd/system/itemlogistics.service.d/airgap.conf');
    ok(t.run(app, ['--lan=192.168.10.0/24 10.20.0.0/16']));
    assert.match(readFileSync(dropin, 'utf8'), /^IPAddressAllow=localhost 192\.168\.10\.0\/24 10\.20\.0\.0\/16$/m);
    t.clearCalls();
    ok(t.run(app, ['--no-airgap']));
    assert.doesNotMatch(readFileSync(dropin, 'utf8'), /^[^#]/m, 'comments only');
    assert.match(t.calls(), /^systemctl daemon-reload$/m);
    assert.match(t.calls(), /^systemctl restart itemlogistics$/m, 'the app restarts without the rules');
    const before = snapshot(t.root);
    ok(t.run(app));
    assert.equal(snapshot(t.root), before, 'a run without options keeps the choice');
}));

test('an install of the README\'s earlier steps is moved over with --move-old', () => withSetup((t) => {
    mkdirSync(t.at('etc/systemd/system/inventorystore.service.d'), { recursive: true });
    writeFileSync(t.at('etc/systemd/system/inventorystore.service'), '[Service]\n');
    // The old hosted.conf.sample names the old path in its comments; comments do not count.
    writeFileSync(t.at('etc/systemd/system/inventorystore.service.d/hosted.conf'),
        '# Copy to:\n#   sudo mkdir -p /etc/systemd/system/inventorystore.service.d\n[Service]\nEnvironment=Proxy__Port=8080\n');
    mkdirSync(t.at('var/lib/inventorystore/keys'), { recursive: true });
    writeFileSync(t.at('var/lib/inventorystore/inventory.db'), 'db');
    writeFileSync(t.at('var/lib/inventorystore/keys/key-1.xml'), 'key');
    writeFileSync(join(t.state, 'active-inventorystore'), '');
    writeFileSync(join(t.state, 'enabled-inventorystore'), '');
    writeFileSync(join(t.state, 'ss'), 'LISTEN 0 512 *:5050 *:*\n');
    // The nightly backup of the earlier setup-autobackup.sh.
    writeFileSync(t.at('etc/systemd/system/inventorystore-backup.timer'), '[Timer]\n');
    writeFileSync(join(t.state, 'enabled-inventorystore-backup.timer'), '');
    const app = t.pkg(V1);

    refused(t.run(app, ['--no-airgap']), /--move-old to move its data to .*--keep-old/s);
    refused(t.run(app, ['--no-airgap', '--keep-old']),
        /inventorystore\.service is enabled and would take port 5050 .*'systemctl disable --now inventorystore'/s);
    rmSync(join(t.state, 'enabled-inventorystore'));
    refused(t.run(app, ['--no-airgap', '--keep-old']), /port 5050 is taken/);
    writeFileSync(join(t.state, 'enabled-inventorystore'), '');

    const result = t.run(app, ['--no-airgap', '--move-old']);
    ok(result);
    assert.match(t.calls(), /^systemctl disable --now inventorystore-backup\.timer\n(.*\n)*systemctl disable --now inventorystore$/m,
        'the backup timer first, as it starts the earlier service again');
    assert.equal(existsSync(join(t.state, 'enabled-inventorystore-backup.timer')), false);
    assert.match(result.stdout, /sudo rm -f \/etc\/systemd\/system\/inventorystore-backup\.\* \/usr\/local\/bin\/inventorystore-autobackup/);
    assert.match(result.stdout, /nightly backup is disabled too.*\n.*sudo sh \/opt\/itemlogistics\/current\/system\/setup-autobackup\.sh/);
    assert.equal(readFileSync(t.at('var/lib/itemlogistics/inventory.db'), 'utf8'), 'db');
    assert.equal(readFileSync(t.at('var/lib/itemlogistics/keys/key-1.xml'), 'utf8'), 'key');
    assert.match(t.calls(), /^chown -R itemlogistics:itemlogistics .*\/var\/lib\/itemlogistics$/m);
    assert.match(readFileSync(t.at('etc/systemd/system/itemlogistics.service.d/hosted.conf'), 'utf8'), /Proxy__Port=8080/);
    assert.equal(readFileSync(t.at('var/lib/inventorystore/inventory.db'), 'utf8'), 'db', 'the old data stays');
    assert.match(result.stdout, /Once all is well, remove it/);

    // Once moved, the earlier install is no reason to ask again.
    ok(t.run(app));
}));

test('a drop-in with the earlier paths or a user is not taken over', () => withSetup((t) => {
    mkdirSync(t.at('etc/systemd/system/inventorystore.service.d'), { recursive: true });
    mkdirSync(t.at('var/lib/inventorystore'), { recursive: true });
    const conf = t.at('etc/systemd/system/inventorystore.service.d/site.conf');
    const app = t.pkg(V1);
    for (const line of ['Environment=INVENTORYSTORE_DATA=/var/lib/inventorystore', 'User=inventorystore', ' Group = staff']) {
        writeFileSync(conf, `[Service]\nEnvironment=Proxy__Port=8080\n${line}\n`);
        refused(t.run(app, ['--no-airgap', '--move-old']), new RegExp(`site\\.conf is to be taken over.*\\n    3:${line}\\n`, 's'));
    }
    assert.equal(existsSync(t.at('etc/systemd/system/itemlogistics.service')), false);
}));

test('the data is not copied while the earlier service still runs, and failures name the way back', () => withSetup((t) => {
    mkdirSync(t.at('etc/systemd/system'), { recursive: true });
    writeFileSync(t.at('etc/systemd/system/inventorystore.service'), '[Service]\n');
    mkdirSync(t.at('var/lib/inventorystore'), { recursive: true });
    writeFileSync(t.at('var/lib/inventorystore/inventory.db'), 'db');
    writeFileSync(join(t.state, 'active-inventorystore'), '');
    writeFileSync(join(t.state, 'stuck-inventorystore'), '');
    const app = t.pkg(V1);
    const stuck = t.run(app, ['--no-airgap', '--move-old']);
    assert.notEqual(stuck.status, 0);
    assert.match(stuck.stderr, /inventorystore\.service still runs, so its data was not copied/);
    assert.match(stuck.stderr, /To go back to it:\n  sudo systemctl disable --now itemlogistics; sudo systemctl enable --now inventorystore\n/);
    assert.equal(existsSync(t.at('var/lib/itemlogistics/inventory.db')), false);

    rmSync(join(t.state, 'stuck-inventorystore'));
    writeFileSync(join(t.state, `broken-${V1}`), '');
    const unhealthy = t.run(app, ['--no-airgap', '--move-old']);
    assert.notEqual(unhealthy.status, 0);
    assert.match(unhealthy.stderr, /did not get healthy.*\n.*To go back to it:\n.*systemctl enable --now inventorystore\n/s);
}));

test('a database in the new data folder is never overwritten by the move', () => withSetup((t) => {
    mkdirSync(t.at('var/lib/inventorystore'), { recursive: true });
    mkdirSync(t.at('var/lib/itemlogistics'), { recursive: true });
    writeFileSync(t.at('var/lib/inventorystore/inventory.db'), 'old');
    writeFileSync(t.at('var/lib/itemlogistics/inventory.db'), 'new');
    refused(t.run(t.pkg(V1), ['--no-airgap', '--move-old']), /already holds a database/);
    assert.equal(readFileSync(t.at('var/lib/itemlogistics/inventory.db'), 'utf8'), 'new');
}));

test('refusals come before any change', () => withSetup((t) => {
    const app = t.pkg(V1);
    const base = snapshot(t.root);
    const state = (name, text) => writeFileSync(join(t.state, name), text);
    const cases = [
        [() => state('uid', '1000\n'), /run it as root/, () => state('uid', '0\n')],
        [() => state('arch', 'aarch64\n'), /for x86-64 \(x86_64\); this computer is aarch64/, () => state('arch', 'x86_64\n')],
        [() => rmSync(t.at('run/systemd'), { recursive: true }), /systemd does not run this computer/,
            () => mkdirSync(t.at('run/systemd/system'), { recursive: true })],
        [() => writeFileSync(t.at('proc/cpuinfo'), 'flags : fpu sse4_1\n'), /lacks SSE4\.2 or POPCNT/,
            () => writeFileSync(t.at('proc/cpuinfo'), CPUINFO)],
        [() => state('ldconfig', LIBS.split('\n').filter((l) => !/icu|atomic/.test(l)).join('\n')),
            /libraries are missing: libicuuc\.so\.<n> libicui18n\.so\.<n> libatomic\.so\.1\n.*sudo apt install libicu76 libssl3t64 libatomic1/s,
            () => state('ldconfig', LIBS)],
        [() => state('ldd-node', "\tlibc.so.6 => /lib/libc.so.6\n\t/lib/libc.so.6: version `GLIBC_2.99' not found (required by node)\n"),
            /libraries are missing:.*GLIBC_2\.99.*\(node\/node\)/, () => rmSync(join(t.state, 'ldd-node'))],
        [() => state('ss', 'LISTEN 0 512 *:5050 *:*\n'), /port 5050 is taken/, () => rmSync(join(t.state, 'ss'))],
        // An updater holds its lock and still runs.
        [() => {
            mkdirSync(t.at('var/lib/itemlogistics-update/state'), { recursive: true });
            writeFileSync(t.at('var/lib/itemlogistics-update/state/apply.lock'), '4711 apply\n');
            mkdirSync(t.at('proc/4711'));
            writeFileSync(t.at('proc/4711/cmdline'), '/opt/itemlogistics/updater/node/node\0/opt/itemlogistics/updater/node/update.mjs\0apply\0');
        }, /itemlogistics-update runs \(process 4711\)/, () => {
            rmSync(t.at('var'), { recursive: true });
            rmSync(t.at('proc/4711'), { recursive: true });
        }],
        // An update that a power cut ended is open: its resume comes first.
        [() => {
            mkdirSync(t.at('var/lib/itemlogistics-update/state'), { recursive: true });
            writeFileSync(t.at('var/lib/itemlogistics-update/state/state.json'), '{}');
        }, /an update did not end .*state\.json\); run\n.*itemlogistics-update resume/s, () => rmSync(t.at('var'), { recursive: true })],
        [() => rmSync(join(app, 'node/server.mjs')), /node\/server\.mjs is missing/, () => writeFileSync(join(app, 'node/server.mjs'), '')],
        [() => rmSync(join(app, 'node/update.mjs')), /node\/update\.mjs is missing/, () => writeFileSync(join(app, 'node/update.mjs'), '')],
        // As on a file system mounted noexec, where the kernel refuses to run it.
        [() => writeFileSync(join(app, 'node/node'), '#!/bin/sh\nexit 126\n'), /package's Node .* does not run here.*noexec/s,
            () => writeFileSync(join(app, 'node/node'), `#!/bin/sh\nexec '${process.execPath}' "$@"\n`)],
    ];
    for (const [before, pattern, after] of cases) {
        before();
        refused(t.run(app, ['--lan', '192.168.10.0/24']), pattern);
        after();
        assert.equal(snapshot(t.root), base, String(pattern));
    }
    assert.doesNotMatch(t.calls(), /useradd|systemctl (restart|daemon-reload|enable)/);
}));

test('the air-gap ranges are checked against the server\'s own addresses first', () => withSetup((t) => {
    const app = t.pkg(V1);
    const base = snapshot(t.root);
    refused(t.run(app), /decide on the air-gap drop-in: run it again with --lan .*this server's networks: 192\.168\.10\.0\/24/s);
    refused(t.run(app, ['--lan', '10.0.0.0/8']),
        /none of this server's addresses \(192\.168\.10\.5\) lies in these ranges.*add this server's own network as well/);
    refused(t.run(app, ['--lan', '192.168.10.5']), /'192\.168\.10\.5\/32' holds only this server's own address, no client/);
    refused(t.run(app, ['--lan', '2000::/7 192.168.10.0/24']), /'2000::\/7' is too wide/);
    refused(t.run(app, ['--lan', '0.0.0.0/0']), /'0\.0\.0\.0\/0' is too wide/);
    refused(t.run(app, ['--lan', '192.168.10.300/24']), /is not an address or a range/);
    // Container and VM bridges are not offered and do not count; neither does a /32 network.
    writeFileSync(join(t.state, 'ip'), ['1: lo    inet 127.0.0.1/8 scope host lo', '2: eth0    inet 203.0.113.5/32 scope global eth0',
        '3: docker0    inet 172.17.0.1/16 scope global docker0', '4: br-1a2b    inet 172.18.0.1/16 scope global br-1a2b',
        '5: virbr0    inet 192.168.122.1/24 scope global virbr0', '6: veth9@if5    inet6 fd99::1/64 scope global'].join('\n'));
    refused(t.run(app), /this server's networks: none found\), or with --no-airgap/);
    refused(t.run(app, ['--lan', '172.17.0.0/16']), /none of this server's addresses \(203\.0\.113\.5\)/);
    writeFileSync(join(t.state, 'ip'), '1: lo    inet 127.0.0.1/8 scope host lo\n');
    refused(t.run(app, ['--lan', '192.168.10.0/24']), /none of this server's addresses \(none\)/);
    writeFileSync(join(t.state, 'ip'), '');
    refused(t.run(app, ['--lan', '192.168.10.0/24']), /ip -o addr shows no address of this server/);
    writeFileSync(join(t.state, 'ip'), '3: docker0    inet 172.17.0.1/16 scope global docker0\n');
    refused(t.run(app, ['--lan', '172.17.0.0/16']), /ip -o addr shows no address of this server outside container bridges/);
    assert.equal(snapshot(t.root), base);
}));

test('on a terminal it asks, and Enter takes the server\'s own networks', () => withSetup((t) => {
    const script = spawnSync('script', ['--version'], { encoding: 'utf8' });
    if (script.error || script.status !== 0) return; // no util-linux script here: nothing gives the run a terminal
    const app = t.pkg(V1);
    const env = Object.entries(t.env).map(([k, v]) => `${k}='${v}'`).join(' ');
    const result = spawnSync('script', ['-qec', `env ${env} ${SH} '${join(app, 'system/install.sh')}'`, '/dev/null'],
        { input: '\n', encoding: 'utf8' });
    assert.equal(result.status, 0, result.stdout);
    assert.match(result.stdout, /This server's networks: 192\.168\.10\.0\/24/);
    assert.match(readFileSync(t.at('etc/systemd/system/itemlogistics.service.d/airgap.conf'), 'utf8'),
        /^IPAddressAllow=localhost 192\.168\.10\.0\/24$/m);

    // The end of input (Ctrl-D) is no answer: it stops instead of choosing "none".
    rmSync(t.at('etc/systemd/system/itemlogistics.service.d/airgap.conf'));
    const eof = spawnSync('script', ['-qec', `env ${env} ${SH} '${join(app, 'system/install.sh')}'`, '/dev/null'],
        { input: '', encoding: 'utf8' });
    assert.match(eof.stdout, /no answer for the air-gap drop-in \(end of input\)/);
    assert.equal(existsSync(t.at('etc/systemd/system/itemlogistics.service.d/airgap.conf')), false);

    // A server with only a /32 address offers nothing, so Enter is no answer either.
    writeFileSync(join(t.state, 'ip'), '2: eth0    inet 203.0.113.5/32 scope global eth0\n');
    const none = spawnSync('script', ['-qec', `env ${env} ${SH} '${join(app, 'system/install.sh')}'`, '/dev/null'],
        { input: '\n\n\n', encoding: 'utf8' });
    assert.match(none.stdout, /This server's networks: none found, type the networks of the clients/);
    assert.match(none.stdout, /no network range given[^]*no usable network ranges/);
}));
