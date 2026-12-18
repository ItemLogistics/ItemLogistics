// install.sh's HTTPS setup with the local CA (docs/https-local-ca.md): the prompt on a first install at a terminal,
// --https-local and --domain without one, and a failed setup, with the updater as a stand-in that logs its calls
// (install-helpers.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { rmSync, readlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ok, refused, SH, V1, V2, withSetup } from './install-helpers.mjs';

test('--https-local sets up HTTPS at the end: cert init, issue and use through the updater, with a clean environment', () => withSetup((t) => {
    const app = t.pkg(V1);
    const result = t.run(app, ['--no-airgap', '--https-local', '--domain', 'lager.example', '--domain', 'firma.example']);
    ok(result);
    const cert = t.calls().split('\n').filter((l) => l.startsWith('update.mjs'));
    assert.deepEqual(cert, ['update.mjs cert init --domain lager.example --domain firma.example [IL_ROOT]',
        'update.mjs cert issue [IL_ROOT]', 'update.mjs cert use [IL_ROOT]']);
    assert.match(t.calls(), /^url http:\/\/127\.0\.0\.1:5050\/health\?node=1\n(.*\n)*update\.mjs cert init/m, 'after the first start');
    assert.match(result.stdout, /HTTPS runs: put the CA on each device first .*\n.*next: open https:\/\/<this server> in a browser and create the first admin/);

    // Again, or an update that keeps the flag: https.pfx is there (maybe an imported one), so nothing is issued or switched.
    t.clearCalls();
    const again = t.run(app, ['--https-local']);
    ok(again);
    assert.doesNotMatch(t.calls(), /update\.mjs/);
    assert.match(again.stdout, /HTTPS is set up already \(.*\/var\/lib\/itemlogistics\/https\.pfx\); skipped \(sudo itemlogistics-cert status, use or import\)/);
    const v2 = t.pkg(V2);
    ok(t.run(v2, ['--https-local']));
    assert.doesNotMatch(t.calls(), /update\.mjs/, 'an update with the flag restarts nothing for HTTPS');

    // With a CA but no https.pfx (removed, or HTTPS never switched in): no new CA, a new certificate.
    rmSync(t.at('var/lib/itemlogistics/https.pfx'));
    t.clearCalls();
    ok(t.run(v2, ['--https-local']));
    assert.deepEqual(t.calls().split('\n').filter((l) => l.startsWith('update.mjs')), ['update.mjs cert issue [IL_ROOT]', 'update.mjs cert use [IL_ROOT]']);
}));

test('HTTPS is never set up without a terminal or --https-local, and a failed setup leaves the app on HTTP', () => withSetup((t) => {
    const app = t.pkg(V1);
    const plain = t.run(app, ['--no-airgap']);
    ok(plain);
    assert.doesNotMatch(t.calls(), /update\.mjs/);
    assert.match(plain.stdout, /next: open http:\/\/<this server>:5050 in a browser and create the first admin/);
    refused(t.run(app, ['--domain', 'lager.example']), /--domain goes with --https-local/);
    refused(t.run(app, ['--https-local', '--domain', 'x;reboot']), /--domain takes a domain such as lager\.example/);
    refused(t.run(app, ['--https-local', '--domain', '-x']), /--domain takes a domain/);
    refused(t.run(app, ['--https-local', '--domain']), /--domain needs a domain/);

    writeFileSync(join(t.state, 'fail-use'), '');
    t.clearCalls();
    const failed = t.run(app, ['--https-local']);
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /HTTPS with the local CA was\n {2}not set up \(see above\); the app runs on http:\/\/<this server>:5050\. Later: sudo itemlogistics-cert/);
    assert.doesNotMatch(failed.stderr, /To go back to it/);
    assert.match(t.calls(), /update\.mjs cert issue \[IL_ROOT\]\nupdate\.mjs cert use \[IL_ROOT\]\n$/);
    assert.equal(readlinkSync(t.at('opt/itemlogistics/current')), `releases/${V1}`, 'the release stays installed');
}));

test('on a terminal a first install asks for HTTPS; Enter or the end of input is no', () => withSetup((t) => {
    const script = spawnSync('script', ['--version'], { encoding: 'utf8' });
    if (script.error || script.status !== 0) return; // no util-linux script here: nothing gives the run a terminal
    const env = Object.entries(t.env).map(([k, v]) => `${k}='${v}'`).join(' ');
    const run = (app, input, args = '') => spawnSync('script', ['-qec', `env ${env} ${SH} '${join(app, 'system/install.sh')}' ${args}`, '/dev/null'],
        { input, encoding: 'utf8' });
    const no = run(t.pkg(V1), '\n\n');
    assert.equal(no.status, 0, no.stdout);
    assert.match(no.stdout, /Set up HTTPS with a local CA now\? \[y\/N\]/);
    assert.doesNotMatch(t.calls(), /update\.mjs/);
    // A newer package does not ask again.
    const update = run(t.pkg(V2), '');
    assert.equal(update.status, 0, update.stdout);
    assert.doesNotMatch(update.stdout, /Set up HTTPS/);

    rmSync(t.at('opt'), { recursive: true });
    t.clearCalls();
    const yes = run(t.pkg(V1), 'y\n', '--no-airgap');
    assert.equal(yes.status, 0, yes.stdout);
    assert.deepEqual(t.calls().split('\n').filter((l) => l.startsWith('update.mjs')),
        ['update.mjs cert init [IL_ROOT]', 'update.mjs cert issue [IL_ROOT]', 'update.mjs cert use [IL_ROOT]']);
}));
