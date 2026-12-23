// The command line of the server file (src/main.ts): `start` takes no arguments, and anything it does not know is a usage error.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { MAIN } from './db-helpers.ts';

test('start takes no argument; an unknown command, also one of an earlier version, and none are usage errors', () => {
    for (const args of [['start', '--db'], ['start', ''], ['serve'], ['serve', '--db', '/x.db'], ['Start'], []]) {
        const run = spawnSync(process.execPath, [MAIN, ...args], { encoding: 'utf8', input: '', timeout: 60_000 });
        assert.deepEqual([run.status, run.stdout], [2, ''], args.join(' '));
        assert.match(run.stderr, /^usage: node server\.mjs start /);
    }
});
