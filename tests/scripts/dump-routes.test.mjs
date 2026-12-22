// Tests for dump-routes.sh --check --front node: it compares tests/contract/routes.json with the server's route tables,
// without node_modules, with the node/node of a package when one is given, and names what .NET still answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const run = (...args) => spawnSync('sh', ['.forgejo/scripts/dump-routes.sh', ...args], { cwd: root, encoding: 'utf8' });

/** The number is there, nothing else is wrong, and only 0 is a success. */
function checkResult(result) {
    const left = result.stdout.match(/^routes \.NET still answers besides those of the hosting: (\d+)$/m);
    assert.ok(left, result.stdout + result.stderr);
    assert.doesNotMatch(result.stdout, /^(missing in|in the tables|different)/m, 'the two lists disagree on a route Node has');
    if (left[1] === '0') {
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stdout, /^tests\/contract\/routes\.json matches the tables of Node \(\d+ routes\)$/m);
    } else {
        assert.equal(result.status, 1);
        assert.match(result.stderr, /do not hold every route of tests\/contract\/routes\.json/);
    }
}

test('--check --front node names the routes .NET still answers and changes nothing', () => {
    const before = readFileSync(join(root, 'tests/contract/routes.json'), 'utf8');
    checkResult(run('--check', '--front', 'node'));
    assert.equal(readFileSync(join(root, 'tests/contract/routes.json'), 'utf8'), before);
});

test('with a package it runs the node/node of the package', () => {
    const work = mkdtempSync(join(tmpdir(), 'dump-routes-'));
    try {
        mkdirSync(join(work, 'app', 'node'), { recursive: true });
        writeFileSync(join(work, 'app', 'node', 'node'), `#!/bin/sh\necho "$*" >'${work}/ran'\nexec '${process.execPath}' "$@"\n`, { mode: 0o755 });
        const pack = join(work, 'app-x.tar.gz');
        assert.equal(spawnSync('tar', ['-czf', pack, '-C', work, 'app']).status, 0);
        checkResult(run('--check', '--front', 'node', pack));
        assert.equal(readFileSync(join(work, 'ran'), 'utf8'), 'server/src/routes/dump.ts --contract --check tests/contract/routes.json\n');

        rmSync(join(work, 'app', 'node', 'node'));
        const empty = join(work, 'empty.tar.gz');
        assert.equal(spawnSync('tar', ['-czf', empty, '-C', work, 'app']).status, 0);
        const none = run('--check', '--front', 'node', empty);
        assert.equal(none.status, 1);
        assert.match(none.stderr, /holds no app\/node\/node/);
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
});

test('it refuses to write the file from the tables, another front and anything but a package', () => {
    for (const [args, reason] of [[['--front', 'node'], /only compares/], [['--check', '--front', 'java'], /dotnet or node, not 'java'/],
        [['--check', '--front'], /dotnet or node, not ''/], [['--check', '--front', 'node', 'x.dll'], /takes a release package/],
        [['--check', '--front', 'node', 'gone.tar.gz'], /no package at/]]) {
        const result = run(...args);
        assert.notEqual(result.status, 0, args.join(' '));
        assert.match(result.stderr, reason);
    }
    assert.ok(!existsSync(join(root, 'gone.tar.gz')));
});
