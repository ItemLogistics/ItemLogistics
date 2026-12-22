// The arguments of `serve` (serve-args.ts): --db, --wwwroot and --zones, each with an absolute path, in any order and
// each at most once. Anything else is a usage error. `start` is not available yet.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { parseServeArgs } from '../src/serve-args.ts';
import { MAIN } from './db-helpers.ts';

test('serve takes --db, --wwwroot and --zones in any order', () => {
    assert.deepEqual(parseServeArgs([]), {});
    assert.deepEqual(parseServeArgs(['--db', '/data/inventory.db']), { db: '/data/inventory.db' });
    assert.deepEqual(parseServeArgs(['--wwwroot', '/app/wwwroot']), { wwwroot: '/app/wwwroot' });
    assert.deepEqual(parseServeArgs(['--db', '/x.db', '--wwwroot', '/w']), { db: '/x.db', wwwroot: '/w' });
    assert.deepEqual(parseServeArgs(['--wwwroot', '/w', '--db', '/x.db']), { db: '/x.db', wwwroot: '/w' });
    assert.deepEqual(parseServeArgs(['--zones', '/data/zones.json']), { zones: '/data/zones.json' });
    assert.deepEqual(parseServeArgs(['--zones', '/z', '--db', '/x.db', '--wwwroot', '/w']), { db: '/x.db', wwwroot: '/w', zones: '/z' });
});

test('a repeated, unknown or incomplete argument and a relative path are usage errors', () => {
    for (const args of [['--db'], ['--db', 'x.db'], ['--wwwroot', 'wwwroot'], ['--db', '/x.db', '--db', '/y.db'],
        ['--wwwroot', '/w', '--wwwroot', '/w'], ['--DB', '/x.db'], ['/x.db', '--db'], ['--db', '/x.db', 'extra'], ['--zones', 'zones.json'],
        ['--zones', '/z', '--zones', '/z'], ['--zones'], ['--Zones', '/z'],
        ['--db', '/x.db', '--wwwroot'], ['extra'], ['toString', '/x'], ['constructor', '/x'], ['__proto__', '/x'],
        ['hasOwnProperty', '/x', '--db', '/d'], ['valueOf', '/x']])
        assert.equal(parseServeArgs(args), null, args.join(' '));
});

test('start ends with 2 and starts nothing; with an argument it is a usage error', () => {
    for (const [args, text] of [[['start'], /^server\.mjs start is not available yet\n$/], [['start', '--db'], /^usage: /]] as const) {
        const run = spawnSync(process.execPath, [MAIN, ...args], { encoding: 'utf8', input: '', timeout: 30_000 });
        assert.equal(run.status, 2, run.stderr);
        assert.match(run.stderr, text);
        assert.equal(run.stdout, '');
    }
});
