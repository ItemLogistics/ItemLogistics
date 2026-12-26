// Tests for the Node part of the Linux package (#65 step 3d), without building it: node-folder.sh lays out the node/
// folder, the layout package-linux.sh builds is the one the deployers check, and a package has what the installed updaters ask for.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareVersions } from '../../server/src/update/rules.ts';
import { EXECUTABLE, REQUIRED_FILES } from '../../server/src/update/staging.ts';
import { checkVersions } from '../../server/src/update/verify.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const repo = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
test('the package layout is the one the deployers check', () => {
    const pack = readFileSync(repo('.forgejo/scripts/package-linux.sh'), 'utf8');
    assert.match(pack, /-name node_modules/, 'the leak check refuses node_modules');
    assert.match(pack, /\/health\?node=1/, 'the smoke start checks Node');
    assert.match(pack, /^cp linux\/system\/\* "\$rel\/system\/"$/m, 'the package carries app/system/');
    assert.match(pack, /^cp linux\/system\/reset-admin-password\.sh "\$rel\/deploy\/"$/m, 'the test instance keeps the admin reset');
    const deployer = readFileSync(repo('.forgejo/deploy/deployer.sh'), 'utf8');
    assert.match(deployer, /\[ -x "\$tmp\/app\/node\/node" \] && \[ -f "\$tmp\/app\/node\/server\.mjs" \]/);
    assert.match(deployer, /HEALTH_URL:-http:\/\/127\.0\.0\.1:5050\/health\?node=1\}/);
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
    assert.match(folderScript, /cp "\$node_dir\/LICENSE" "\$tmp\/server\/dist\/server\.mjs" "\$tmp\/server\/dist\/update\.mjs" "\$tmp\/server\/dist\/postgres\.mjs" "\$dir\/"/);
    // A server with SQLite and the updater have nothing of the client of PostgreSQL (#50)
    assert.match(folderScript, /for bundle in server\.mjs update\.mjs; do\n {2}grep -Eq '[^']*\(pg\|pgpass\|postgres\)[^']*' "\$dir\/\$bundle" && fail/);
    // The root updater (docs/offline-updates.md, 8.1): no third-party code, runs with an empty environment, and test
    // keys only from TEST_UPDATE_KEYS, checked against the test key pattern before they reach the build.
    assert.match(folderScript, /grep -q 'node_modules' "\$dir\/update\.mjs" && fail/);
    assert.match(folderScript, /env -i "\$dir\/\$program" "\$dir\/update\.mjs" keys/);
    // The server lists the same keys: a test build builds both bundles again
    assert.match(folderScript, /for bundle in build:server build:update; do/);
    assert.match(folderScript, /env -i "\$dir\/\$program" "\$dir\/server\.mjs" keys/);
    assert.match(folderScript, /\[ "\$server_keys" = "\$keys" \] \|\| fail/);
    assert.match(folderScript, /grep -Eqx 'test-\[a-z0-9-\]\{1,24\}:\[A-Za-z0-9\+\/\]\{43\}='/);
    assert.match(folderScript, /cp server\/texts\/\*\.json "\$dir\/texts\/"/);
    assert.match(folderScript, /^cp -R server\/api-docs "\$dir\/api-docs"$/m, 'the page of the API document (server/src/front/api-docs.ts)');
    assert.match(folderScript, /^cp server\/data\/zones\.json "\$dir\/zones\.json"$/m, 'the time zones (server/src/lib/time-zones.ts)');
    assert.match(folderScript, /cmp -s "\$dir\/\$program" "\$source"/, 'the shipped program is checked against the pin');
    const pack = readFileSync(repo('.forgejo/scripts/package-linux.sh'), 'utf8');
    assert.match(pack, /^sh \.forgejo\/scripts\/node-folder\.sh "\$tmp\/node" linux-x64$/m);
});

test('package-linux.sh takes everything but Node from the repository, and nothing of .NET', () => {
    const pack = readFileSync(repo('.forgejo/scripts/package-linux.sh'), 'utf8');
    assert.doesNotMatch(pack, /\bdotnet\b/);
    for (const line of ['cp -R server/wwwroot "$rel/wwwroot"', 'cp NOTICES.md "$rel/NOTICES.md"'])
        assert.ok(pack.split('\n').includes(line), line);
    // A file of a release with .NET that came along would be refused
    assert.match(pack, /find \. \\\( .*-name '\*\.dll' -o -name 'appsettings\*'/);
    // The smoke start takes away the NODE_* variables of the build machine, whatever they are called
    const foreign = pack.match(/^ {2}set -- env \$\((env \| sed .*?)\) ITEMLOGISTICS_LOG_DIR=/m)?.[1];
    const taken = spawnSync('sh', ['-c', foreign], { encoding: 'utf8',
        env: { PATH: process.env.PATH, NODE_VERSION: '26.15.0', NODE_AUTH_TOKEN: 'a b', MY_NODE_X: '1', NODES: '1' } });
    assert.deepEqual(taken.stdout.trim().split('\n').sort(), ['-u NODE_AUTH_TOKEN', '-u NODE_VERSION']);
});

test('package-linux.sh puts the browser scripts into wwwroot without their types, and stops at a second one of a name and at a link', () => {
    const lines = readFileSync(repo('.forgejo/scripts/package-linux.sh'), 'utf8').split('\n');
    const from = lines.indexOf('cp -R server/wwwroot "$rel/wwwroot"'), part = lines.slice(from, lines.findIndex((line, i) => i > from && line.includes('browser-scripts.ts')) + 1).join('\n');
    const work = mkdtempSync(join(tmpdir(), 'package-scripts-'));
    const file = (name, text = '') => { mkdirSync(join(work, name, '..'), { recursive: true }); writeFileSync(join(work, name), text); };
    const build = () => {
        rmSync(join(work, 'app'), { recursive: true, force: true });
        mkdirSync(join(work, 'app'));
        const { status, stderr } = spawnSync('sh', ['-c', `set -eu; rel=app tmp=tmp; fail() { echo "$*" >&2; exit 1; }\n${part}`], { cwd: work, encoding: 'utf8' });
        assert.equal(stderr.trim().split('\n').at(-1), status === 0 ? '' : 'the browser scripts are not in the package');
        return [status, stderr.split('\n')[0].replace('browser-scripts: ', '')];
    };
    const built = (name) => readFileSync(join(work, 'app/wwwroot', name), 'utf8');
    try {
        mkdirSync(join(work, 'tmp/node'), { recursive: true });
        symlinkSync(process.execPath, join(work, 'tmp/node/node'));
        mkdirSync(join(work, '.forgejo'));
        symlinkSync(repo('.forgejo/scripts'), join(work, '.forgejo/scripts'));
        // Git keeps no empty folder: every script is TypeScript, so a fresh checkout has no wwwroot/js
        file('server/wwwroot/css/site.css');
        file('server/src/modules/registry.ts');
        file('server/src/modules/a/js/a.ts', 'let n: number = 1;\n');
        file('server/src/modules/a/routes.ts');
        assert.deepEqual(build(), [0, ''], 'also without server/browser');
        file('server/browser/shared.ts', "window.x = 'y' as string;\n");
        file('server/browser/sw.ts', 'self.skipWaiting();\n');
        file('server/browser/types/shared.d.ts', 'declare var x: string;');
        assert.deepEqual(build(), [0, '']);
        assert.deepEqual(readdirSync(join(work, 'app/wwwroot'), { recursive: true }).sort(), ['css', 'css/site.css', 'js', 'js/a.js', 'js/shared.js', 'sw.js']);
        assert.deepEqual(['js/a.js', 'js/shared.js', 'sw.js'].map(built), ['let n = 1;\n', "window.x = 'y';\n", 'self.skipWaiting();\n']);
        file('server/wwwroot/js/site.js');
        for (const [second, first] of [['server/src/modules/b/js/a.ts', 'server/src/modules/a/js/a.ts'], ['server/src/modules/b/js/shared.ts', 'server/browser/shared.ts'],
            ['server/src/modules/b/js/site.ts', 'server/wwwroot/js/site.js'], ['server/browser/site.ts', 'server/wwwroot/js/site.js']]) {
            file(second);
            assert.deepEqual(build(), [1, `two scripts have the name ${second.split('/').at(-1).replace('.ts', '.js')}: ${first} and ${second}`]);
            rmSync(join(work, second));
        }
        rmSync(join(work, 'server/wwwroot/js'), { recursive: true });
        for (const link of ['server/src/modules/b/js/link.ts', 'server/browser/link.ts']) {
            symlinkSync(join(work, 'server/src/modules/a/js/a.ts'), join(work, link));
            assert.deepEqual(build(), [1, `links in the folders of the scripts: ${link}`]);
            rmSync(join(work, link));
        }
        file('server/browser/broken.ts', 'let = ;');
        assert.equal(build()[0], 1);
        rmSync(join(work, 'server/browser/broken.ts'));
        assert.deepEqual(build(), [0, '']);
        assert.equal(built('js/a.js'), 'let n = 1;\n');
        // A file of that name in the package already, and a folder without the sources
        const again = (cwd) => spawnSync(process.execPath, [repo('.forgejo/scripts/browser-scripts.ts'), join(work, 'app/wwwroot')], { cwd, encoding: 'utf8' });
        assert.match(again(work).stderr, /^browser-scripts: EEXIST/);
        assert.match(again(join(work, 'app')).stderr, /^browser-scripts: no scripts found/);
        assert.equal(again(work).status, 1);
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
});

// What the package scripts put into app/: the path and whether it can be run.
function packageFiles() {
    const folder = readFileSync(repo('.forgejo/scripts/node-folder.sh'), 'utf8');
    const pack = readFileSync(repo('.forgejo/scripts/package-linux.sh'), 'utf8');
    assert.match(folder, /^cp "\$source" "\$dir\/\$program"$/m);
    assert.match(folder, /^\[ -x "\$dir\/\$program" \] \|\| fail/m);
    assert.match(folder, /^cp .*"\$tmp\/server\/dist\/server\.mjs" "\$tmp\/server\/dist\/update\.mjs" "\$tmp\/server\/dist\/postgres\.mjs" "\$dir\/"$/m);
    assert.match(pack, /^cp -R "\$tmp\/node" "\$rel\/node"$/m);
    assert.match(pack, /^cp linux\/system\/\* "\$rel\/system\/"$/m);
    for (const name of ['VERSION', 'COMMIT']) assert.match(pack, new RegExp(`>"\\$rel/${name}"$`, 'm'));
    return new Map([
        ['node/node', true], ['node/server.mjs', false], ['node/update.mjs', false], ['VERSION', false], ['COMMIT', false],
        ...readdirSync(repo('linux/system')).map((name) => [`system/${name}`, false]),
    ]);
}

// tests/fixtures/old-updaters.json: what the updater of a release wants in a package. An updater from
// .forgejo/min-from-version on gets this package, so it has to hold every file of that list; an older one refuses it by
// the version before it looks at a file. Without the file or without that release this fails; it never skips.
test('a package has every file the installed updaters that may take it ask for', () => {
    const updaters = JSON.parse(readFileSync(repo('tests/fixtures/old-updaters.json'), 'utf8'));
    const oldest = readFileSync(repo('.forgejo/min-from-version'), 'utf8').trim();
    assert.ok(updaters.some((u) => u.release === oldest), `tests/fixtures/old-updaters.json has no entry for ${oldest}, the release of .forgejo/min-from-version`);
    const files = packageFiles();
    for (const { release, required, executable } of updaters) {
        if (compareVersions(release, oldest) < 0) {
            assert.throws(() => checkVersions({ version: '999.0.0', minFromVersion: oldest }, release), { message: new RegExp(`only from ${oldest} or newer`) }, release);
            continue;
        }
        assert.ok(required.includes('node/node') && executable.length > 0, release);
        assert.deepEqual(required.filter((file) => !files.has(file)), [], `the updater of ${release} refuses the package`);
        assert.deepEqual(executable.filter((file) => files.get(file) !== true), [], `${release}: not executable`);
    }
    assert.deepEqual(REQUIRED_FILES.filter((file) => !files.has(file)), [], 'the updater of this release');
    // 1.0.0 is not out yet, so its entry follows staging.ts; from its tag on the entry stays as it is and this goes.
    const first = updaters.find((u) => u.release === '1.0.0');
    assert.deepEqual([first.required, first.executable], [REQUIRED_FILES, EXECUTABLE]);
});
