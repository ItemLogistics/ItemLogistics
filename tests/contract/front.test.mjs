// lib/front.mjs: which cases are left out while Node's own front does not answer every route (APP_FRONT=node).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadCases, loadRoutes } from './lib/cases.mjs';
import { NOT_BUILT, caseFilter, inTables } from './lib/front.mjs';

const TABLES = [
    { method: 'GET', pattern: '/Reports', page: true, aliases: ['/Reports/Index'] }, { method: 'GET', pattern: '/health' },
    { method: 'GET', pattern: '/api/tunnel/status' },
];

test('a route is in the tables with its aliases, HEAD, handlers and refused methods', () => {
    const takes = inTables(TABLES);
    for (const [method, path, kind, expected] of [
        ['GET', '/Reports', 'page', true], ['HEAD', '/Reports/Index', 'page', true], ['GET', '/Reports?handler=X', 'page', true],
        ['POST', '/Reports', 'unrouted', true], ['POST', '/Reports', 'page', false], ['HEAD', '/health', 'minimal', false],
        ['GET', '/Settings', 'page', false], ['POST', '/Settings', 'unrouted', false], ['GET', '/{**file}', 'static', true],
    ]) assert.equal(takes({ method, path, kind }), expected, `${method} ${path}`);
});

test('with .NET in front every case is asked; with Node the others are left out and counted', async t => {
    const dotnet = await caseFilter({});
    assert.deepEqual([dotnet.asks({ path: '/Settings' }), dotnet.left], [true, 0]);
    const dir = mkdtempSync(join(tmpdir(), 'front-'));
    t.after(() => rmSync(dir, { recursive: true }));
    const node = await caseFilter({ APP_FRONT: 'node', LEFT_OUT_FILE: join(dir, 'left') }, TABLES);
    t.mock.method(console, 'log', () => {});
    const cases = [{ path: '/health' }, { path: '/Settings' }, { path: '/api/tunnel/status' }, { path: '/css/x.css', route: '/{**file}' }, { path: '/no/such/route' }];
    assert.deepEqual(cases.map(c => node.asks(c)), [true, false, false, true, true]);
    // A form needs the token of the page it is sent from; without one, or as a GET, it does not
    const form = { method: 'POST', path: '/health' };
    assert.deepEqual([{ ...form, owner: '/Reports' }, { ...form, owner: '/Settings', csrf: false }, { path: '/health', owner: '/Settings' }, { ...form, owner: '/Settings' }]
        .map(c => node.asks(c)), [true, true, true, false]);
    node.leave(2);
    node.report();
    assert.equal(node.left, 5);
    assert.equal(readFileSync(join(dir, 'left'), 'utf8'), '5\n');
});

test('with the tables of the server: every line of NOT_BUILT names a route, and most cases are asked', async () => {
    const ids = loadRoutes().map(r => `${r.method} ${r.path}`);
    for (const pattern of NOT_BUILT) assert.ok(ids.some(id => pattern.test(id)), String(pattern));
    const node = await caseFilter({ APP_FRONT: 'node' });
    const cases = (await loadCases()).flatMap(a => a.cases);
    const asked = cases.filter(c => node.asks(c));
    assert.equal(asked.length + node.left, cases.length);
    assert.ok(asked.some(c => c.path === '/health') && asked.length > cases.length / 2, `${asked.length} of ${cases.length} asked`);
});
