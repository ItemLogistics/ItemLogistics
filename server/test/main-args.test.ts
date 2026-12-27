// The command line of the server file (src/main.ts): `start` takes no arguments, and anything it does not know is a usage error.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { MAIN } from './db-helpers.ts';

test('start takes no argument; an unknown command, also one of an earlier version, and none are usage errors', () => {
    for (const args of [['start', '--db'], ['start', ''], ['serve'], ['serve', '--db', '/x.db'], ['Start'], ['keys', 'x'], []]) {
        const run = spawnSync(process.execPath, [MAIN, ...args], { encoding: 'utf8', input: '', timeout: 60_000 });
        assert.deepEqual([run.status, run.stdout], [2, ''], args.join(' '));
        assert.match(run.stderr, /^usage: node server\.mjs start /);
        for (const command of ['https', 'migrate', 'database check|move|use|put-back', 'restore|backup', 'notify', 'audit check [--db <file>]', 'keys'])
            assert.ok(run.stderr.includes(`node server.mjs ${command} `), command);
    }
});

test('audit without its arguments names its own use', () => {
    const run = spawnSync(process.execPath, [MAIN, 'audit'], { encoding: 'utf8', input: '', timeout: 60_000 });
    assert.deepEqual([run.status, run.stdout, run.stderr], [2, '', 'usage: node server.mjs audit check --db <absolute database file> [--entry <number>]\n'
        + '       node server.mjs audit check [--entry <number>]   (the PostgreSQL database that ITEMLOGISTICS_DATABASE names)\n']);
});
