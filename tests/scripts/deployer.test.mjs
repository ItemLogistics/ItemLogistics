// Tests for what the test instance's deployer takes as a release (.forgejo/deploy/deployer.sh, fetch): the script runs
// against a folder of its own, with stand-ins for curl, jq and systemctl first in PATH; nothing leaves the machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEPLOYER = fileURLToPath(new URL('../../.forgejo/deploy/deployer.sh', import.meta.url));
const SHA = 'c'.repeat(40);
const TARBALL = `app-${SHA}.tar.gz`;
const PREVIOUS = 'b'.repeat(40);
const PACKAGE = 'itemlogistics';

// The answers of the API are bare values, so jq only passes them on. A download is a file of the state folder, below the
// name of its package; the file code holds an HTTP status that answers for all of them instead. With the file unhealthy
// the new release never answers.
const STUBS = {
    jq: 'cat',
    systemctl: 'echo "$*" >>"$FILES/systemctl"',
    curl: `out=; url=
while [ $# -gt 0 ]; do case $1 in -o) out=$2; shift 2 ;; --max-time | --max-redirs | -H) shift 2 ;; -*) shift ;; *) url=$1; shift ;; esac; done
case $url in
  *"commits?limit=1"*) echo ${SHA} ;;
  */status) echo success ;;
  */health*) echo "$url" >>"$FILES/health"; [ ! -f "$FILES/unhealthy" ] || [ "$(readlink "$BASE/current")" != releases/${SHA} ] || exit 22 ;;
  *) path=\${url#*/generic/}
    echo "$path" >>"$FILES/downloads"
    [ ! -f "$FILES/code" ] && [ -f "$FILES/$path" ] || { echo "error $(cat "$FILES/code" 2>/dev/null || echo 404)" >&2; exit 22; }
    cp "$FILES/$path" "$out" ;;
esac`,
};

/**
 * Lets the deployer install a package of the files (path: [text, mode]) and returns its result and what it left. The
 * package is published under the name `published`; `code` is an HTTP status that answers every download instead, `without`
 * are downloads that are missing, `running` is the release that runs before, and without `healthy` the new one never answers.
 */
function deploy(files, { published = PACKAGE, code, without = [], running, healthy = true } = {}) {
    const work = mkdtempSync(join(tmpdir(), 'deployer-'));
    try {
        const at = (...path) => join(work, ...path);
        for (const dir of ['bin', 'state', 'pkg', 'base']) mkdirSync(at(dir));
        for (const [name, body] of Object.entries(STUBS)) {
            writeFileSync(at('bin', name), `#!/bin/sh\n${body}\n`);
            chmodSync(at('bin', name), 0o755);
        }
        for (const [path, [text, mode]] of Object.entries(files)) {
            mkdirSync(dirname(at('pkg', 'app', path)), { recursive: true });
            writeFileSync(at('pkg', 'app', path), text);
            chmodSync(at('pkg', 'app', path), mode);
        }
        mkdirSync(at('state', published, SHA), { recursive: true });
        const tarball = at('state', published, SHA, TARBALL);
        assert.equal(spawnSync('tar', ['-czf', tarball, '-C', at('pkg'), 'app']).status, 0);
        const sum = createHash('sha256').update(readFileSync(tarball)).digest('hex');
        writeFileSync(`${tarball}.sha256`, `${sum}  ${TARBALL}\n`);
        for (const path of without) rmSync(at('state', path));
        if (code) writeFileSync(at('state', 'code'), code);
        if (!healthy) writeFileSync(at('state', 'unhealthy'), '');
        if (running) {
            mkdirSync(at('base', 'releases', running), { recursive: true });
            writeFileSync(at('base', 'releases', running, 'COMMIT'), `${running}\n`);
            symlinkSync(`releases/${running}`, at('base', 'current'));
        }
        const result = spawnSync('sh', [DEPLOYER], {
            encoding: 'utf8',
            env: {
                PATH: `${at('bin')}:${process.env.PATH}`, FILES: at('state'), BASE: at('base'), TMPDIR: work,
                FORGEJO_HOST: 'forge.invalid', FORGEJO_OWNER: 'o', FORGEJO_TOKEN: 't', SYSTEMCTL: 'systemctl', HEALTH_TIMEOUT: '2',
            },
        });
        const restarts = existsSync(at('state', 'systemctl')) ? readFileSync(at('state', 'systemctl'), 'utf8').trim().split('\n').length : 0;
        const release = at('base', 'releases', SHA);
        return {
            status: result.status, output: result.stdout + result.stderr, installed: existsSync(join(release, 'COMMIT')),
            current: existsSync(at('base', 'current')) ? readlinkSync(at('base', 'current')) : null,
            restarted: restarts > 0, restarts,
            downloads: readFileSync(at('state', 'downloads'), 'utf8').trim().split('\n'),
            health: existsSync(at('state', 'health')) ? [...new Set(readFileSync(at('state', 'health'), 'utf8').trim().split('\n'))] : [],
        };
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
}

const NODE_ONLY = { COMMIT: [`${SHA}\n`, 0o644], 'node/node': ['#!/bin/sh\n', 0o755], 'node/server.mjs': ['', 0o644] };

test('a release with node/node and node/server.mjs is installed', () => {
    const run = deploy(NODE_ONLY);
    assert.equal(run.status, 0, run.output);
    assert.deepEqual([run.installed, run.current, run.restarted], [true, `releases/${SHA}`, true], run.output);
});

test('a package of another commit, or without a runnable Node server, is refused and nothing restarts', () => {
    const without = (name) => Object.fromEntries(Object.entries(NODE_ONLY).filter(([path]) => path !== name));
    const cases = [
        [{ ...NODE_ONLY, COMMIT: [`${'d'.repeat(40)}\n`, 0o644] }, /does not hold release c{40}/],
        [without('COMMIT'), /does not hold release c{40}/],
        [without('node/node'), /has no runnable Node server/],
        [{ ...NODE_ONLY, 'node/node': ['', 0o644] }, /has no runnable Node server/],
        [without('node/server.mjs'), /has no runnable Node server/],
    ];
    for (const [files, reason] of cases) {
        const run = deploy(files);
        assert.equal(run.status, 1, run.output);
        assert.match(run.output, reason);
        assert.deepEqual([run.installed, run.current, run.restarted], [false, null, false], run.output);
    }
});

const DOWNLOADS = [`${PACKAGE}/${SHA}/${TARBALL}`, `${PACKAGE}/${SHA}/${TARBALL}.sha256`];

test('the release comes from the package CI publishes and prunes; no other name is tried', () => {
    const ci = readFileSync(new URL('../../.forgejo/workflows/ci.yml', import.meta.url), 'utf8');
    assert.deepEqual([...ci.matchAll(/^ +PACKAGE: (.+)$/gm)].map((m) => m[1]), [PACKAGE, PACKAGE]);
    const run = deploy(NODE_ONLY);
    assert.equal(run.status, 0, run.output);
    assert.deepEqual([run.current, run.downloads], [`releases/${SHA}`, DOWNLOADS], run.output);
    for (const [options, downloads] of [
        [{ published: 'another-name' }, [DOWNLOADS[0]]],
        [{ code: '500' }, [DOWNLOADS[0]]],
        [{ without: [DOWNLOADS[1]] }, DOWNLOADS],
    ]) {
        const failed = deploy(NODE_ONLY, options);
        assert.equal(failed.status, 1, failed.output);
        assert.match(failed.output, /download of app-c{40}\.tar\.gz(\.sha256)? failed/);
        assert.deepEqual([failed.downloads, failed.installed, failed.current, failed.restarted], [downloads, false, null, false], failed.output);
    }
});

test('a release that does not start goes back to the previous one on the disk, without a download of it', () => {
    const run = deploy(NODE_ONLY, { running: PREVIOUS, healthy: false });
    assert.equal(run.status, 1, run.output);
    assert.match(run.output, /back on b{40}/);
    // Both are asked the same
    assert.deepEqual(run.health, ['http://127.0.0.1:5050/health?node=1'], run.output);
    // Restarted into the new release and into the previous one; everything downloaded is the new one
    assert.deepEqual([run.current, run.restarts, run.downloads], [`releases/${PREVIOUS}`, 2, DOWNLOADS], run.output);
});
