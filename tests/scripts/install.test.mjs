// Tests for linux/system/install.sh (app/system/install.sh in the package). Every path goes below a temporary root
// (IL_ROOT), and stand-ins for systemctl, useradd, chown, ldconfig, ldd, ip, ss, curl, id and uname come first in
// PATH; they log their calls and answer from files in a state folder. What only a real systemd shows (the service
// user, the unit's sandbox, ports 80/443) is left to the container test of docs/offline-updates.md, section 8.2.
// What it finds without an installed release: install-anew.test.mjs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startedFiles } from '../../server/src/update/prune.ts';
import {
    LIBS, mode, ok, onServer, refused, repo, SH, snapshot, UNIT, UPDATER, V1, V2,
} from './install-helpers.mjs';

/** The units for requests from the browser (#103). */
const WEB = ['itemlogistics-update.path', 'itemlogistics-update.service'];

onServer('a fresh install lays out releases, symlinks, unit, drop-in, wrappers and data folders', (t) => {
    const app = t.pkg(V1);
    ok(t.run(app, ['--lan', '192.168.10.0/24']));

    assert.equal(readlinkSync(t.at('opt/itemlogistics/current')), `releases/${V1}`);
    assert.equal(readlinkSync(t.at('opt/itemlogistics/updater')), `releases/${V1}`);
    const release = t.at(`opt/itemlogistics/releases/${V1}`);
    for (const file of startedFiles(readFileSync(UNIT, 'utf8')).filter((path) => !path.endsWith('.mjs'))) assert.equal(mode(join(release, file)), '755', file);
    assert.equal(mode(join(release, 'VERSION')), '644');
    assert.equal(mode(join(release, 'system/install.sh')), '755');
    assert.deepEqual(readdirSync(t.at('opt/itemlogistics/releases')), [V1], 'no .incoming folder is left');
    assert.equal(readFileSync(t.at('etc/systemd/system/itemlogistics.service'), 'utf8'), readFileSync(UNIT, 'utf8'));
    // The resume unit runs the updater before the app starts; the app's unit requires it.
    assert.equal(readFileSync(t.at('etc/systemd/system/itemlogistics-update-resume.service'), 'utf8'),
        readFileSync(repo('linux/system/itemlogistics-update-resume.service'), 'utf8'));
    assert.match(readFileSync(t.at('etc/systemd/system/itemlogistics.service'), 'utf8'), /^Requires=itemlogistics-update-resume\.service$/m);
    // The certificate renewal and its timer are installed (only `itemlogistics-cert init` enables the timer), and the two
    // units for requests from the browser.
    for (const unit of ['itemlogistics-cert-renew.service', 'itemlogistics-cert-renew.timer', ...WEB]) {
        assert.equal(readFileSync(t.at(`etc/systemd/system/${unit}`), 'utf8'), readFileSync(repo(`linux/system/${unit}`), 'utf8'));
        assert.equal(mode(t.at(`etc/systemd/system/${unit}`)), '644');
    }
    // Finishing a healthy run puts the new wrappers in place: /usr/local/sbin must be writable under ProtectSystem=strict.
    assert.match(readFileSync(repo('linux/system/itemlogistics-update-resume.service'), 'utf8'), /^ReadWritePaths=.* -\/usr\/local\/sbin$/m);
    assert.match(readFileSync(t.at('etc/systemd/system/itemlogistics.service.d/airgap.conf'), 'utf8'),
        /^\[Service\]\nIPAddressDeny=any\nIPAddressAllow=localhost 192\.168\.10\.0\/24\n$/m);
    for (const wrapper of ['itemlogistics-update', 'itemlogistics-cert']) {
        assert.equal(mode(t.at(`usr/local/sbin/${wrapper}`)), '755');
        assert.match(readFileSync(t.at(`usr/local/sbin/${wrapper}`), 'utf8'), /exec env -i "\$u\/node" "\$u\/update\.mjs"/);
    }
    assert.equal(mode(t.at('usr/local/sbin/itemlogistics-server')), '755');
    assert.equal(readFileSync(t.at('usr/local/sbin/itemlogistics-server'), 'utf8'), readFileSync(repo('linux/system/itemlogistics-server'), 'utf8'));
    assert.equal(mode(t.at('var/lib/itemlogistics')), '750');
    assert.equal(mode(t.at('var/lib/itemlogistics-update')), '755');
    for (const dir of ['staging', 'backups', 'state', 'ca']) assert.equal(mode(t.at(`var/lib/itemlogistics-update/${dir}`)), '700');

    const calls = t.calls();
    assert.match(calls, /^useradd --system --user-group --home-dir \/var\/lib\/itemlogistics --no-create-home --shell \/usr\/sbin\/nologin itemlogistics$/m);
    assert.match(calls, /^chown -R root:root .*\.incoming-1\.9\.0$/m, 'the release belongs to root');
    assert.match(calls, /^chown itemlogistics:itemlogistics .*\/var\/lib\/itemlogistics$/m);
    assert.match(calls, /^systemctl daemon-reload$/m);
    assert.match(calls, /^systemctl enable --quiet itemlogistics$/m);
    assert.match(calls, /^systemctl restart itemlogistics$/m);
    assert.match(calls, /^url http:\/\/127\.0\.0\.1:5050\/health\?node=1$/m);
    // They run the program behind updater: not before the app is healthy
    assert.match(calls, /^url .*\n(.*\n)*systemctl daemon-reload\nsystemctl start itemlogistics-update\.path\n/m);
    assert.doesNotMatch(calls, /enable .*cert-renew|update\.mjs/, 'no timer and no HTTPS without --https-local');

    // The unit and the drop-in as systemd reads them, where systemd-analyze is installed and new enough for --root
    // with verify (older ones say "--root is only supported for cat-config").
    const verify = spawnSync('systemd-analyze', ['verify', `--root=${t.root}`, 'itemlogistics.service', 'itemlogistics-update-resume.service',
        'itemlogistics-cert-renew.service', 'itemlogistics-cert-renew.timer', ...WEB], { encoding: 'utf8' });
    if (!verify.error && !/unrecognized option|unknown option|only supported for/i.test(verify.stderr)) {
        assert.equal(`${verify.status} ${verify.stderr}`, '0 ', 'systemd-analyze verify');
    }
});

onServer('what it writes is readable for systemd and the app under a strict umask', (t) => {
    ok(t.run(t.pkg(V1), ['--lan', '192.168.10.0/24'], { umask: '077' }));
    for (const path of ['etc/systemd/system/itemlogistics.service.d', 'usr/local/sbin', 'opt/itemlogistics/releases']) {
        assert.equal(mode(t.at(path)), '755', path);
    }
    assert.equal(mode(t.at('etc/systemd/system/itemlogistics.service.d/airgap.conf')), '644');
});

onServer('running it again with the same package changes nothing and restarts nothing', (t) => {
    const app = t.pkg(V1);
    ok(t.run(app, ['--lan', '192.168.10.0/24']));
    const before = snapshot(t.root);
    t.clearCalls();

    const again = t.run(app);
    ok(again);
    assert.match(again.stdout, /release 1\.9\.0 is installed already/);
    assert.equal(snapshot(t.root), before);
    assert.doesNotMatch(t.calls(), /useradd|restart|daemon-reload/);

    // Also from the installed copy, as the repair step of docs/install.md does.
    const installed = t.run(t.at(`opt/itemlogistics/releases/${V1}`));
    ok(installed);
    assert.match(installed.stdout, /runs from the installed release/);
    assert.equal(snapshot(t.root), before);
});

onServer('a newer package goes in beside the old one and both symlinks move after health', (t) => {
    ok(t.run(t.pkg(V1), ['--no-airgap']));
    t.clearCalls();
    const result = t.run(t.pkg(V2));
    ok(result);
    assert.match(result.stdout, /updated from 1\.9\.0/);
    assert.equal(readlinkSync(t.at('opt/itemlogistics/current')), `releases/${V2}`);
    assert.equal(readlinkSync(t.at('opt/itemlogistics/updater')), `releases/${V2}`);
    assert.ok(existsSync(t.at(`opt/itemlogistics/releases/${V1}/node/server.mjs`)), 'the old release stays');
    assert.match(t.calls(), /^systemctl restart itemlogistics$/m);
    assert.doesNotMatch(t.calls(), /useradd/);
});

onServer('a server with a version from before 1.0 is refused with nothing changed', (t) => {
    ok(t.run(t.pkg(V1), ['--no-airgap']));
    for (const [old, pattern] of [
        ['26.1223.2006-il', /26\.1223\.2006-il is installed, a version from before 1\.0; no release updates it\.\n {2}Install 1\.10\.0 anew: 'Installing anew' in docs\/install\.md at https:\/\/github\.com\/ItemLogistics\/ItemLogistics has the steps/],
        ['1.9.1-dev.3.g0be5171e', /current points at '1\.9\.1-dev\.3\.g0be5171e', which is not a release/],
    ]) {
        for (const link of ['current', 'updater']) {
            rmSync(t.at(`opt/itemlogistics/${link}`));
            symlinkSync(`releases/${old}`, t.at(`opt/itemlogistics/${link}`));
        }
        const before = snapshot(t.root);
        t.clearCalls();
        for (const args of [[], ['--no-airgap']]) refused(t.run(t.pkg(V2), args), pattern);
        assert.equal(snapshot(t.root), before);
        assert.doesNotMatch(t.calls(), /^(useradd|chown|systemctl (stop|start|restart|enable|disable|daemon-reload))/m);
    }
});

onServer('a package that is no release is refused with nothing changed', (t) => {
    const before = snapshot(t.root);
    for (const version of ['1.0.1-dev.12.g0be5171e', '26.1223.2006-il', '26.1208.1127', '1.0', '01.0.0', '1.0.1000', 'v1.0.0']) {
        refused(t.run(t.pkg(version), ['--no-airgap']), /app\/VERSION is not the version of a release: '/);
    }
    assert.equal(snapshot(t.root), before);
});

onServer('versions are ordered by their numbers, not as text', (t) => {
    for (const [version, before] of [['1.0.9', null], ['1.0.10', '1.0.9'], ['1.9.0', '1.0.10'], ['1.10.0', '1.9.0'], ['9.0.0', '1.10.0'], ['10.0.0', '9.0.0']]) {
        const app = t.pkg(version), result = t.run(app, ['--no-airgap']);
        ok(result);
        if (before === null) continue;
        assert.match(result.stdout, new RegExp(`updated from ${before.replaceAll('.', '\\.')};`));
        refused(t.run(t.pkg(before)), new RegExp(`ItemLogistics ${version} is installed; this package \\(${before}\\) is older`));
    }
});

onServer('a newer package that does not get healthy is switched back', (t) => {
    ok(t.run(t.pkg(V1), ['--no-airgap']));
    writeFileSync(join(t.state, `broken-${V2}`), '');
    const result = t.run(t.pkg(V2));
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /1\.10\.0 did not get healthy on port 5050; 1\.9\.0 runs again/);
    assert.equal(readlinkSync(t.at('opt/itemlogistics/current')), `releases/${V1}`);
    assert.equal(readlinkSync(t.at('opt/itemlogistics/updater')), `releases/${V1}`);
});

onServer('a switch back also puts back the units, the updater and the air-gap drop-in of the old release', (t) => {
    const unit = t.at('etc/systemd/system/itemlogistics.service');
    const resume = t.at('etc/systemd/system/itemlogistics-update-resume.service');
    const dropin = t.at('etc/systemd/system/itemlogistics.service.d/airgap.conf');
    ok(t.run(t.pkg(V1), ['--lan', '192.168.10.0/24']));
    // An install from before the resume and renewal units: the switch back removes them again.
    rmSync(resume);
    rmSync(t.at('etc/systemd/system/itemlogistics-cert-renew.service'));
    rmSync(t.at('etc/systemd/system/itemlogistics-cert-renew.timer'));
    const before = [readFileSync(unit, 'utf8'), readFileSync(dropin, 'utf8')];
    const app = t.pkg(V2);
    writeFileSync(join(app, 'system/itemlogistics.service'), `${before[0]}# changed in ${V2}\n`);
    writeFileSync(join(t.state, `broken-${V2}`), '');
    t.clearCalls();
    mkdirSync(join(t.work, 'tmp'));
    const result = t.run(app, ['--lan', '192.168.10.0/24 10.20.0.0/16'], { env: { TMPDIR: join(t.work, 'tmp') } });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /1\.9\.0 runs again with its units and air-gap drop-in/);
    assert.deepEqual([readFileSync(unit, 'utf8'), readFileSync(dropin, 'utf8')], before);
    assert.equal(existsSync(resume), false);
    assert.equal(existsSync(t.at('etc/systemd/system/itemlogistics-cert-renew.timer')), false);
    assert.equal(readlinkSync(t.at('opt/itemlogistics/updater')), `releases/${V1}`);
    assert.equal(mode(unit), '644');
    assert.match(t.calls(), /daemon-reload\n(.*\n)*systemctl daemon-reload\nsystemctl restart itemlogistics\n(.*\n)*$/,
        'reloaded after the files went back, then restarted');
    assert.deepEqual(readdirSync(join(t.work, 'tmp')), [], 'the saved copies are removed');
});

onServer('an older package and another build of the same version are refused', (t) => {
    ok(t.run(t.pkg(V2), ['--no-airgap']));
    const before = snapshot(t.root);
    refused(t.run(t.pkg(V1)), /ItemLogistics 1\.10\.0 is installed; this package \(1\.9\.0\) is older/);
    refused(t.run(t.pkg(V2, 'b'.repeat(40))), /holds another build of 1\.10\.0/);
    assert.equal(snapshot(t.root), before);
});

onServer('the health check uses the proxy port of a drop-in', (t) => {
    writeFileSync(join(t.state, 'env'), 'ITEMLOGISTICS_DATA=/var/lib/itemlogistics ITEMLOGISTICS_PROXY_PORT=8080\n');
    ok(t.run(t.pkg(V1), ['--no-airgap']));
    assert.match(t.calls(), /^url http:\/\/127\.0\.0\.1:8080\/health\?node=1$/m);
});

onServer('--no-airgap empties the air-gap drop-in, --lan rewrites it, and the choice is kept', (t) => {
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
});

onServer('a lock whose process belongs to another user is stale, whatever its arguments say', (t) => {
    const app = t.pkg(V1);
    mkdirSync(t.at('var/lib/itemlogistics-update/state'), { recursive: true });
    writeFileSync(t.at('var/lib/itemlogistics-update/state/apply.lock'), '4711 apply\n');
    mkdirSync(t.at('proc/4711'));
    writeFileSync(t.at('proc/4711/cmdline'), '/opt/itemlogistics/updater/node/node\0/opt/itemlogistics/updater/node/update.mjs\0apply\0');
    const uid = process.getuid();
    const startedBy = (user) =>
        writeFileSync(t.at('proc/4711/status'), `Name:\tnode\nUid:\t${user}\t${uid}\t${uid}\t${uid}\nGid:\t0\t0\t0\t0\n`);
    const held = () => refused(t.run(app, ['--lan', '192.168.10.0/24']), /itemlogistics-update runs \(process 4711\)/);
    held();
    startedBy(uid);
    held();
    // Started by another user, though it runs as the one that counts
    startedBy(uid + 1);
    ok(t.run(app, ['--lan', '192.168.10.0/24']));
    startedBy(uid);
    held();
    // A test cannot make the files of another user: a stand-in for stat names one for this process alone.
    writeFileSync(join(t.work, 'bin/stat'), '#!/bin/sh\ncase "$*" in *"/proc/4711") echo 65534 ;; *) exec /usr/bin/stat "$@" ;; esac\n', { mode: 0o755 });
    ok(t.run(app, ['--lan', '192.168.10.0/24']));
});

onServer('refusals come before any change', (t) => {
    const app = t.pkg(V1);
    const base = snapshot(t.root);
    const state = (name, text) => writeFileSync(join(t.state, name), text);
    const cases = [
        [() => state('uid', '1000\n'), /run it as root/, () => state('uid', '0\n')],
        [() => state('arch', 'aarch64\n'), /for x86-64 \(x86_64\); this computer is aarch64/, () => state('arch', 'x86_64\n')],
        [() => rmSync(t.at('run/systemd'), { recursive: true }), /systemd does not run this computer/,
            () => mkdirSync(t.at('run/systemd/system'), { recursive: true })],
        [() => state('ldconfig', ''), /libraries are missing: libatomic\.so\.1\n.*sudo apt install libatomic1\n/s, () => state('ldconfig', LIBS)],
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
        [() => rmSync(join(app, 'node/update.mjs')), /node\/update\.mjs is missing/, () => writeFileSync(join(app, 'node/update.mjs'), UPDATER)],
        [() => rmSync(join(app, 'node/postgres.mjs')), /node\/postgres\.mjs is missing/, () => writeFileSync(join(app, 'node/postgres.mjs'), '')],
        [() => rmSync(join(app, 'system/itemlogistics-server')), /system\/itemlogistics-server is missing/,
            () => cpSync(repo('linux/system/itemlogistics-server'), join(app, 'system/itemlogistics-server'))],
        [() => rmSync(join(app, 'system/itemlogistics-cert-renew.timer')), /itemlogistics-cert-renew\.timer is missing/,
            () => cpSync(repo('linux/system/itemlogistics-cert-renew.timer'), join(app, 'system/itemlogistics-cert-renew.timer'))],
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
});

// PATH with the stand-ins and every program of this computer but one, whose stand-in is gone too
function pathWithout(t, tool) {
    const tools = join(t.work, `without-${tool}`);
    mkdirSync(tools);
    for (const name of readdirSync('/usr/bin')) if (name !== tool) symlinkSync(join('/usr/bin', name), join(tools, name));
    rmSync(join(t.work, 'bin', tool));
    return `${join(t.work, 'bin')}:${tools}`;
}

onServer('without systemd-notify it refuses, as the app could not report that it runs', (t) => {
    const app = t.pkg(V1);
    const base = snapshot(t.root);
    refused(t.run(app, ['--no-airgap'], { env: { PATH: pathWithout(t, 'systemd-notify') } }),
        /systemd-notify is missing: sudo apt install curl iproute2 systemd$/m);
    assert.equal(snapshot(t.root), base);
    writeFileSync(join(t.work, 'bin/systemd-notify'), '#!/bin/sh\n', { mode: 0o755 });
    ok(t.run(app, ['--no-airgap']));
});

onServer('the change to a package with another unit and the switch back bring the unit along', (t) => {
    const unit = () => readFileSync(t.at('etc/systemd/system/itemlogistics.service'), 'utf8');
    const newer = readFileSync(UNIT, 'utf8'), older = newer.replace('StartLimitIntervalSec=0', 'StartLimitIntervalSec=10');
    assert.notEqual(older, newer);
    const first = t.pkg(V1);
    writeFileSync(join(first, 'system/itemlogistics.service'), older);
    ok(t.run(first, ['--no-airgap']));
    assert.equal(unit(), older);
    const app = t.pkg(V2);
    writeFileSync(join(t.state, `broken-${V2}`), '');
    const failed = t.run(app);
    assert.notEqual(failed.status, 0);
    assert.match(failed.stderr, /1\.9\.0 runs again with its units/);
    assert.equal(unit(), older);
    assert.equal(readlinkSync(t.at('opt/itemlogistics/current')), `releases/${V1}`);
    rmSync(join(t.state, `broken-${V2}`));
    ok(t.run(app));
    assert.equal(unit(), newer);
    assert.equal(readlinkSync(t.at('opt/itemlogistics/current')), `releases/${V2}`);
});

onServer('the air-gap ranges are checked against the server\'s own addresses first', (t) => {
    const app = t.pkg(V1);
    const base = snapshot(t.root);
    refused(t.run(app), /decide whether the app may reach the internet: run it again with --no-airgap if it may,\n.*--lan .*this server's networks: 192\.168\.10\.0\/24\)/);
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
    refused(t.run(app), /this server's networks: none found\)/);
    refused(t.run(app, ['--lan', '172.17.0.0/16']), /none of this server's addresses \(203\.0\.113\.5\)/);
    writeFileSync(join(t.state, 'ip'), '1: lo    inet 127.0.0.1/8 scope host lo\n');
    refused(t.run(app, ['--lan', '192.168.10.0/24']), /none of this server's addresses \(none\)/);
    writeFileSync(join(t.state, 'ip'), '');
    refused(t.run(app, ['--lan', '192.168.10.0/24']), /ip -o addr shows no address of this server/);
    writeFileSync(join(t.state, 'ip'), '3: docker0    inet 172.17.0.1/16 scope global docker0\n');
    refused(t.run(app, ['--lan', '172.17.0.0/16']), /ip -o addr shows no address of this server outside container bridges/);
    assert.equal(snapshot(t.root), base);
});

// The answers a person types, one line each, at a terminal; null: no util-linux script here, so nothing gives the run a terminal
function atTerminal(t) {
    const script = spawnSync('script', ['--version'], { encoding: 'utf8' });
    if (script.error || script.status !== 0) return null;
    const app = t.pkg(V1), env = Object.entries(t.env).map(([k, v]) => `${k}='${v}'`).join(' ');
    return (input) => spawnSync('script', ['-qec', `env ${env} ${SH} '${join(app, 'system/install.sh')}'`, '/dev/null'], { input, encoding: 'utf8' });
}
const DROPIN = 'etc/systemd/system/itemlogistics.service.d/airgap.conf', INTERNET = /May the app reach the internet\? \(y\/n\)/, NETWORKS = /Networks of the clients/;

onServer('on a terminal it asks whether the app may reach the internet: after y nothing is blocked, and the choice is kept', (t) => {
    const run = atTerminal(t);
    if (run === null) return;
    for (const answer of ['y', 'YES']) {
        const result = run(`${answer}\n\n`);
        assert.equal(result.status, 0, result.stdout);
        assert.match(result.stdout, INTERNET);
        assert.match(result.stdout, /look up products, to send mail and messages, and for certificates from Let's Encrypt/);
        assert.match(result.stdout, /every device that can reach this\s+server can open it, unless a firewall stops that/);
        assert.doesNotMatch(result.stdout, NETWORKS, 'nothing to ask then');
        assert.match(result.stdout, /the app may reach the internet \(no air-gap rules\)/);
        assert.doesNotMatch(readFileSync(t.at(DROPIN), 'utf8'), /^[^#\n]/m, 'comments only');
        const before = snapshot(t.root), again = run('');
        assert.equal(again.status, 0, again.stdout);
        assert.doesNotMatch(again.stdout, INTERNET, 'not asked again');
        assert.equal(snapshot(t.root), before);
        rmSync(t.at(DROPIN));
    }
});

onServer('without the internet it asks for the networks of the clients, and Enter takes the server\'s own', (t) => {
    const run = atTerminal(t);
    if (run === null) return;
    const result = run('n\n\n');
    assert.equal(result.status, 0, result.stdout);
    assert.match(result.stdout, INTERNET);
    assert.match(result.stdout, /A VPN and a proxy that runs\s+in a container have networks of their own, which must be named too/);
    assert.match(result.stdout, /This server's networks: 192\.168\.10\.0\/24/);
    const dropin = readFileSync(t.at(DROPIN), 'utf8');
    assert.match(dropin, /^IPAddressDeny=any$/m);
    assert.match(dropin, /^IPAddressAllow=localhost 192\.168\.10\.0\/24$/m);
    const again = run('');
    assert.equal(again.status, 0, again.stdout);
    assert.doesNotMatch(again.stdout, INTERNET);
    assert.equal(readFileSync(t.at(DROPIN), 'utf8'), dropin, 'the choice is kept');

    // An answer that is none and a range that is none are asked again
    rmSync(t.at(DROPIN));
    const typed = run('\nNo\n10.0.0.0/8\n192.168.10.0/24 172.18.0.0/16\n');
    assert.equal(typed.status, 0, typed.stdout);
    assert.match(typed.stdout, /Please answer y or n\.[^]*none of this server's addresses/);
    assert.match(readFileSync(t.at(DROPIN), 'utf8'), /^IPAddressAllow=localhost 192\.168\.10\.0\/24 172\.18\.0\.0\/16$/m);
});

onServer('without a usable answer on a terminal nothing is changed', (t) => {
    const run = atTerminal(t);
    if (run === null) return;
    const base = snapshot(t.root);
    const stops = (input, pattern) => {
        const result = run(input);
        assert.notEqual(result.status, 0, result.stdout);
        assert.match(result.stdout, pattern);
        assert.match(result.stdout, /nothing was changed/);
        assert.equal(snapshot(t.root), base);
    };
    // The end of input (Ctrl-D) is no answer, and Enter alone is none either: it would open the app to every network, or close it to some.
    stops('', /no answer whether the app may reach the internet \(end of input\)/);
    stops('n\n', /no answer for the networks of the clients \(end of input\)/);
    stops('\n\n\n', /Please answer y or n\.[^]*no usable answer whether the app may reach the internet/);
    stops('maybe\n1\nnone\n', /no usable answer whether the app may reach the internet/);
    stops('n\nnone\n10.0.0.0/8\n0.0.0.0/0\n', /'none' is not an address or a range[^]*no usable network ranges/);
    // A server with only a /32 address offers nothing, so Enter is no answer either.
    writeFileSync(join(t.state, 'ip'), '2: eth0    inet 203.0.113.5/32 scope global eth0\n');
    stops('n\n\n\n\n', /This server's networks: none found, type the networks of the clients[^]*no network range given[^]*no usable network ranges/);
    writeFileSync(join(t.state, 'ip'), '3: docker0    inet 172.17.0.1/16 scope global docker0\n');
    stops('n\n', /ip -o addr shows no address of this server outside container bridges/);
});
