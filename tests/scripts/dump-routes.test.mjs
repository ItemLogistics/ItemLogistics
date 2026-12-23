// Tests for dump-routes.sh: it writes tests/contract/routes.json from the server's route table and compares the two with
// --check, without node_modules, with the node/node of a package when one is given.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const run = (args, cwd = root) => spawnSync('sh', [join(root, '.forgejo/scripts/dump-routes.sh'), ...args], { cwd, encoding: 'utf8' });
const SAME = /is the list of the table \(\d+ routes\)/;

function inWork(fn) {
    const work = mkdtempSync(join(tmpdir(), 'dump-routes-'));
    try { fn(work); } finally { rmSync(work, { recursive: true, force: true }); }
}

test('--check says that the list is that of the table and changes nothing', () => {
    const before = readFileSync(join(root, 'tests/contract/routes.json'), 'utf8');
    const result = run(['--check']);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, SAME);
    assert.equal(readFileSync(join(root, 'tests/contract/routes.json'), 'utf8'), before);
});

test('a list that is not that of the table fails with the difference, and without --check it is written again', () => inWork((work) => {
    // A repository of its own with the server's sources and the list, which the script finds from the folder it runs in
    assert.equal(spawnSync('git', ['init', '-q', work]).status, 0);
    for (const path of ['server/src', 'server/package.json', 'tests/contract/routes.json']) cpSync(join(root, path), join(work, path), { recursive: true });
    const file = join(work, 'tests/contract/routes.json'), right = readFileSync(file, 'utf8');
    const lines = right.split('\n');
    writeFileSync(file, [...lines.slice(0, 1), ...lines.slice(2)].join('\n'));
    const wrong = run(['--check'], work);
    assert.equal(wrong.status, 1);
    const { method, path } = JSON.parse(lines[1].replace(/,$/, ''));
    assert.ok((wrong.stdout + wrong.stderr).includes(`${method} ${path}`), wrong.stdout + wrong.stderr);
    assert.match(wrong.stderr, /routes\.json is not the list of the server's routes/);
    const written = run([], work);
    assert.equal(written.status, 0, written.stderr);
    assert.equal(readFileSync(file, 'utf8'), right);
}));

test('with a package it runs the node/node of the package', () => inWork((work) => {
    mkdirSync(join(work, 'app', 'node'), { recursive: true });
    writeFileSync(join(work, 'app', 'node', 'node'), `#!/bin/sh\necho "$*" >'${work}/ran'\nexec '${process.execPath}' "$@"\n`, { mode: 0o755 });
    const pack = join(work, 'app-x.tar.gz');
    assert.equal(spawnSync('tar', ['-czf', pack, '-C', work, 'app']).status, 0);
    const result = run(['--check', pack]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, SAME);
    assert.equal(readFileSync(join(work, 'ran'), 'utf8'), 'server/src/routes/dump.ts --check\n');

    rmSync(join(work, 'app', 'node', 'node'));
    const empty = join(work, 'empty.tar.gz');
    assert.equal(spawnSync('tar', ['-czf', empty, '-C', work, 'app']).status, 0);
    const none = run(['--check', empty]);
    assert.equal(none.status, 1);
    assert.match(none.stderr, /holds no app\/node\/node/);
}));

test('it refuses anything but --check and a package', () => {
    for (const [args, reason] of [[['--front', 'node'], /usage/], [['x.tar.gz'], /usage/], [['--check', 'x.dll'], /is no release package/],
        [['--check', 'gone.tar.gz'], /no package at/], [['--check', 'a.tar.gz', 'b.tar.gz'], /usage/]]) {
        const result = run(args);
        assert.notEqual(result.status, 0, args.join(' '));
        assert.match(result.stderr, reason);
    }
    assert.ok(!existsSync(join(root, 'gone.tar.gz')));
});
