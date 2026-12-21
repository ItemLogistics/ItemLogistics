// The arguments of `serve` (serve-args.ts): --db and --wwwroot, each with an absolute path, in any order and each at
// most once. Anything else is a usage error.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseServeArgs } from '../src/serve-args.ts';

test('serve takes --db and --wwwroot in any order', () => {
    assert.deepEqual(parseServeArgs([]), {});
    assert.deepEqual(parseServeArgs(['--db', '/data/inventory.db']), { db: '/data/inventory.db' });
    assert.deepEqual(parseServeArgs(['--wwwroot', '/app/wwwroot']), { wwwroot: '/app/wwwroot' });
    assert.deepEqual(parseServeArgs(['--db', '/x.db', '--wwwroot', '/w']), { db: '/x.db', wwwroot: '/w' });
    assert.deepEqual(parseServeArgs(['--wwwroot', '/w', '--db', '/x.db']), { db: '/x.db', wwwroot: '/w' });
});

test('a repeated, unknown or incomplete argument and a relative path are usage errors', () => {
    for (const args of [['--db'], ['--db', 'x.db'], ['--wwwroot', 'wwwroot'], ['--db', '/x.db', '--db', '/y.db'],
        ['--wwwroot', '/w', '--wwwroot', '/w'], ['--DB', '/x.db'], ['/x.db', '--db'], ['--db', '/x.db', 'extra'], ['--zones', '/z'],
        ['--db', '/x.db', '--wwwroot'], ['extra'], ['toString', '/x'], ['constructor', '/x'], ['__proto__', '/x'],
        ['hasOwnProperty', '/x', '--db', '/d'], ['valueOf', '/x']])
        assert.equal(parseServeArgs(args), null, args.join(' '));
});
