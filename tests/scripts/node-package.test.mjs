// Tests for the Node part of the Linux package (#65 step 3d), without building it: node-folder.sh lays out the node/
// folder, set-node-paths.sh writes the two settings into a published appsettings.json, and the layout package-linux.sh
// builds is the one the deployers check.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const repo = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
const setPaths = repo('.forgejo/scripts/set-node-paths.sh');
const appsettings = readFileSync(repo('src/InventoryStore.App/appsettings.json'), 'utf8');

function withSettings(text, fn) {
    const dir = mkdtempSync(join(tmpdir(), 'node-paths-'));
    try {
        const file = join(dir, 'appsettings.json');
        writeFileSync(file, text);
        return fn(file);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}
const run = (...args) => spawnSync('sh', [setPaths, ...args], { encoding: 'utf8' });
// appsettings.json has comments, which .NET reads and JSON.parse does not.
const parse = (text) => JSON.parse(text.replace(/^\s*\/\/.*$/gm, ''));

test('set-node-paths.sh puts the two paths into the real appsettings.json and keeps the rest', () => {
    withSettings(appsettings, (file) => {
        const result = run(file, 'node/node', 'node/server.mjs');
        assert.equal(result.status, 0, result.stderr);
        const settings = parse(readFileSync(file, 'utf8'));
        assert.equal(settings.ITEMLOGISTICS_NODE_EXE, 'node/node');
        assert.equal(settings.ITEMLOGISTICS_NODE_SERVER, 'node/server.mjs');
        assert.equal(settings.ITEMLOGISTICS_NODE_MODE, undefined, 'the package leaves the mode to its default');
        assert.deepEqual({ ...settings, ITEMLOGISTICS_NODE_EXE: undefined, ITEMLOGISTICS_NODE_SERVER: undefined },
            { ...parse(appsettings), ITEMLOGISTICS_NODE_EXE: undefined, ITEMLOGISTICS_NODE_SERVER: undefined });

        const again = run(file, 'node/node', 'node/server.mjs');
        assert.notEqual(again.status, 0, 'a second run must not add the settings twice');
    });
});

test('set-node-paths.sh refuses paths it could not write safely and files it does not know', () => {
    withSettings(appsettings, (file) => {
        for (const bad of ['node/"x', 'node/x\\y', 'node/$(id)', 'node x']) {
            assert.notEqual(run(file, bad, 'node/server.mjs').status, 0, bad);
        }
        assert.equal(readFileSync(file, 'utf8'), appsettings, 'a refused run changes nothing');
    });
    withSettings(`// comment first\n${appsettings}`, (file) => assert.notEqual(run(file, 'node/node', 'node/server.mjs').status, 0));
});

test('the package layout is the one the deployers check', () => {
    const pack = readFileSync(repo('.forgejo/scripts/package-linux.sh'), 'utf8');
    assert.match(pack, /set-node-paths\.sh "\$rel\/appsettings\.json" node\/node node\/server\.mjs/);
    assert.match(pack, /-name node_modules/, 'the leak check refuses node_modules');
    assert.match(pack, /\/health\?node=1/, 'the default smoke start checks Node');
    assert.match(pack, /^cp linux\/system\/\* "\$rel\/system\/"$/m, 'the package carries app/system/');
    assert.match(pack, /^cp linux\/system\/reset-admin-password\.sh "\$rel\/deploy\/"$/m, 'the test instance keeps the admin reset');
    const deployer = readFileSync(repo('.forgejo/deploy/deployer.sh'), 'utf8');
    assert.match(deployer, /\[ -x "\$tmp\/app\/node\/node" \] && \[ -f "\$tmp\/app\/node\/server\.mjs" \]/);
    assert.match(deployer, /HEALTH_URL:-http:\/\/127\.0\.0\.1:5050\/health\?node=1\}/);
    const kit = readFileSync(repo('deploy/autoupdate.sh'), 'utf8');
    assert.match(kit, /\[ -x "\$NEW_APP_DIR\/node\/node" \] && \[ -f "\$NEW_APP_DIR\/node\/server\.mjs" \]/);
    assert.match(readFileSync(repo('deploy/app.conf'), 'utf8'), /^HEALTH_PATH="\/health\?node=1"$/m);
});

test('node-folder.sh refuses an unknown target, an existing folder and bad test keys before it downloads anything', () => {
    const work = mkdtempSync(join(tmpdir(), 'node-folder-'));
    try {
        const folder = (...args) => spawnSync('sh', ['.forgejo/scripts/node-folder.sh', ...args], { cwd: root, encoding: 'utf8' });
        const unknown = folder(join(work, 'new'), 'win-x64');
        assert.notEqual(unknown.status, 0);
        assert.match(unknown.stderr, /usage/);
        const existing = folder(work, 'linux-x64');
        assert.notEqual(existing.status, 0);
        assert.match(existing.stderr, /already exists/);
        assert.doesNotMatch(existing.stderr + unknown.stderr, /downloading/);
        // Only test keys, in their exact form: a real key id or anything with quotes never reaches the build.
        for (const keys of [`il-2027-1:${'A'.repeat(43)}=`, `test-a:${'A'.repeat(42)}"=`, 'test-a']) {
            const bad = spawnSync('sh', ['.forgejo/scripts/node-folder.sh', join(work, 'new'), 'linux-x64'],
                { cwd: root, encoding: 'utf8', env: { ...process.env, TEST_UPDATE_KEYS: keys } });
            assert.notEqual(bad.status, 0, keys);
            assert.match(bad.stderr, /TEST_UPDATE_KEYS holds .*, not test-<name>:<base64/);
            assert.doesNotMatch(bad.stderr, /downloading/);
        }
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
});

test('node-folder.sh takes the Node program of the pin and the package uses it', () => {
    const folderScript = readFileSync(repo('.forgejo/scripts/node-folder.sh'), 'utf8');
    assert.match(folderScript, /^ {2}linux-x64\) program=node ;;$/m);
    assert.match(folderScript, /fetch-node\.sh linux-x64\.tar\.gz\)/, 'the bundle is built with the pinned Linux Node');
    assert.match(folderScript, /cp "\$node_dir\/LICENSE" "\$tmp\/server\/dist\/server\.mjs" "\$tmp\/server\/dist\/update\.mjs" "\$dir\/"/);
    // The root updater (docs/offline-updates.md, 8.1): no third-party code, runs with an empty environment, and test
    // keys only from TEST_UPDATE_KEYS, checked against the test key pattern before they reach the build.
    assert.match(folderScript, /grep -q 'node_modules' "\$dir\/update\.mjs" && fail/);
    assert.match(folderScript, /env -i "\$dir\/\$program" "\$dir\/update\.mjs" keys/);
    assert.match(folderScript, /grep -Eqx 'test-\[a-z0-9-\]\{1,24\}:\[A-Za-z0-9\+\/\]\{43\}='/);
    assert.match(folderScript, /cp src\/InventoryStore\.Application\/Localization\/\*\.json "\$dir\/texts\/"/);
    assert.match(folderScript, /cmp -s "\$dir\/\$program" "\$source"/, 'the shipped program is checked against the pin');
    const pack = readFileSync(repo('.forgejo/scripts/package-linux.sh'), 'utf8');
    assert.match(pack, /^sh \.forgejo\/scripts\/node-folder\.sh "\$tmp\/node" linux-x64$/m);
});
