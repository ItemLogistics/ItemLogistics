// Tests for what the test instance's deployer takes as a release (.forgejo/deploy/deployer.sh, fetch): the script runs
// against a folder of its own, with stand-ins for curl, jq and systemctl first in PATH; nothing leaves the machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEPLOYER = fileURLToPath(new URL('../../.forgejo/deploy/deployer.sh', import.meta.url));
const SHA = 'c'.repeat(40);

// The answers of the API are bare values, so jq only passes them on. A download is a file of the state folder.
const STUBS = {
    jq: 'cat',
    systemctl: 'echo "$*" >>"$FILES/systemctl"',
    curl: `out=; url=
while [ $# -gt 0 ]; do case $1 in -o) out=$2; shift 2 ;; --max-time | --max-redirs | -H) shift 2 ;; -*) shift ;; *) url=$1; shift ;; esac; done
case $url in
  *"commits?limit=1"*) echo ${SHA} ;;
  */status) echo success ;;
  */health*) exit 0 ;;
  *) cp "$FILES/\${url##*/}" "$out" ;;
esac`,
};

/** Lets the deployer install a package of the files (path: [text, mode]) and returns its result and what it left. */
function deploy(files) {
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
        const name = `app-${SHA}.tar.gz`;
        assert.equal(spawnSync('tar', ['-czf', at('state', name), '-C', at('pkg'), 'app']).status, 0);
        const sum = createHash('sha256').update(readFileSync(at('state', name))).digest('hex');
        writeFileSync(at('state', `${name}.sha256`), `${sum}  ${name}\n`);
        const result = spawnSync('sh', [DEPLOYER], {
            encoding: 'utf8',
            env: {
                PATH: `${at('bin')}:${process.env.PATH}`, FILES: at('state'), BASE: at('base'), TMPDIR: work,
                FORGEJO_HOST: 'forge.invalid', FORGEJO_OWNER: 'o', FORGEJO_TOKEN: 't', SYSTEMCTL: 'systemctl', HEALTH_TIMEOUT: '2',
            },
        });
        const release = at('base', 'releases', SHA);
        return {
            status: result.status, output: result.stdout + result.stderr, installed: existsSync(join(release, 'COMMIT')),
            current: existsSync(at('base', 'current')) ? readlinkSync(at('base', 'current')) : null,
            restarted: existsSync(at('state', 'systemctl')),
        };
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
}

const NODE_ONLY = { COMMIT: [`${SHA}\n`, 0o644], 'node/node': ['#!/bin/sh\n', 0o755], 'node/server.mjs': ['', 0o644] };

test('a release with node/node and node/server.mjs is installed, with or without InventoryStore.App', () => {
    for (const files of [NODE_ONLY, { ...NODE_ONLY, 'InventoryStore.App': ['#!/bin/sh\n', 0o755] }]) {
        const run = deploy(files);
        assert.equal(run.status, 0, run.output);
        assert.deepEqual([run.installed, run.current, run.restarted], [true, `releases/${SHA}`, true], run.output);
    }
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
