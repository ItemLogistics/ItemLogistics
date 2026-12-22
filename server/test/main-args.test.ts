// The arguments of `serve` (serve-args.ts): --db, --wwwroot and --zones, each with an absolute path, and --app with what the app
// knows about itself as JSON (lib/app-info.ts), in any order and each at most once. Anything else is a usage error. `start` is not
// available yet.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { parseAppInfo } from '../src/lib/app-info.ts';
import { parseServeArgs } from '../src/serve-args.ts';
import { MAIN } from './db-helpers.ts';
import { exitWithin, start } from './helpers.ts';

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

const APP = { version: '26.1222.0735-il', repository: 'someone/app', proxy: { enabled: true, redirectToTls: false }, httpPort: 8080, supervised: true };

test('serve takes --app once, beside the others', () => {
    const json = JSON.stringify(APP);
    assert.deepEqual(parseServeArgs(['--app', json]), { app: APP });
    assert.deepEqual(parseServeArgs(['--db', '/x.db', '--app', json, '--zones', '/z']), { db: '/x.db', app: APP, zones: '/z' });
    for (const args of [['--app'], ['--app', json, '--app', json], ['--App', json], ['--app', '--db', '/x.db'], ['--app', '/app.json'], ['--app', json, '--db', 'x.db']])
        assert.equal(parseServeArgs(args), null, args.join(' '));
});

test('--app: exactly the fields of AppInfo, each of its type', () => {
    assert.deepEqual(parseAppInfo(JSON.stringify({ ...APP, repository: '' })), { ...APP, repository: '' });
    for (const text of ['', '{', 'null', '[]', '"x"', '7', '[1,2,3,4,5]']) assert.equal(parseAppInfo(text), null, text);
    const refused = (value: object, label: string): void => assert.equal(parseAppInfo(JSON.stringify(value)), null, label);
    for (const field of Object.keys(APP)) refused({ ...APP, [field]: undefined }, `without ${field}`);
    for (const field of Object.keys(APP.proxy)) refused({ ...APP, proxy: { ...APP.proxy, [field]: undefined } }, `without proxy.${field}`);
    refused({ ...APP, token: 'x' }, 'an unknown field');
    refused({ ...APP, supervised: undefined, Supervised: true }, 'another letter case');
    refused({ ...APP, proxy: { ...APP.proxy, port: 1 } }, 'an unknown field of proxy');
    assert.equal(parseAppInfo(JSON.stringify(APP).replace('{', '{"__proto__":{},')), null, '__proto__');
    const wrong: Record<string, unknown[]> = {
        version: ['', ' ', 26, null], repository: [' ', null, false], proxy: [null, true, [], 'on', [true, false]],
        httpPort: ['8080', 0, -1, 65_536, 80.5, null], supervised: ['true', 1, null],
    };
    for (const [field, values] of Object.entries(wrong)) for (const value of values) refused({ ...APP, [field]: value }, `${field} ${JSON.stringify(value)}`);
    for (const field of ['enabled', 'redirectToTls']) for (const value of ['true', 0, null])
        refused({ ...APP, proxy: { ...APP.proxy, [field]: value } }, `proxy.${field} ${JSON.stringify(value)}`);
});

test('the server starts with --app, and ends with 2 when it is wrong', async (t) => {
    const running = start(MAIN, { args: ['serve', '--app', JSON.stringify(APP)] });
    t.after(() => running.kill());
    assert.equal((await running.ready).hostname, '127.0.0.1');
    running.child.stdin!.end();
    assert.equal((await exitWithin(running, 10_000)).code, 0);
    const wrong = spawnSync(process.execPath, [MAIN, 'serve', '--app', '{"version":"1"}'], { encoding: 'utf8', input: '', timeout: 30_000 });
    assert.deepEqual([wrong.status, wrong.stdout], [2, '']);
    assert.match(wrong.stderr, /^usage: .*--app <JSON>/);
});

test('start ends with 2 and starts nothing; with an argument it is a usage error', () => {
    for (const [args, text] of [[['start'], /^server\.mjs start is not available yet\n$/], [['start', '--db'], /^usage: /]] as const) {
        const run = spawnSync(process.execPath, [MAIN, ...args], { encoding: 'utf8', input: '', timeout: 30_000 });
        assert.equal(run.status, 2, run.stderr);
        assert.match(run.stderr, text);
        assert.equal(run.stdout, '');
    }
});
