// The route list tests/contract/routes.json (routes/contract-list.ts, #65 step 13): it is what the table gives (npm run routes
// writes it), every field, and every entry finds the one file that registers it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { contractJson, contractRows, differences, needsToken, readSources, registeredIn, type ContractRow } from '../src/routes/contract-list.ts';
import { ROUTES } from '../src/routes/table.ts';

const FIELDS = ['method', 'path', 'kind', 'handler', 'auth', 'roles', 'antiforgery', 'group', 'aliases'];
const sources = readSources(fileURLToPath(new URL('../src/', import.meta.url)));
const rows = contractRows(sources);

test('routes.json is the list of the table (npm run routes writes it)', () => {
    const text = readFileSync(new URL('../../tests/contract/routes.json', import.meta.url), 'utf8');
    assert.deepEqual(differences(JSON.parse(text) as ContractRow[], rows), []);
    assert.equal(text, contractJson(rows));
});

test('a row has all nine fields; a page has a HEAD row, an alias a row of its own, an extra entry none', () => {
    for (const row of rows) assert.deepEqual(Object.keys(row), FIELDS, row.path);
    const of = (path: string): string[] => rows.filter((r) => r.path === path).map((r) => r.method);
    assert.deepEqual([of('/'), of('/Inventory/Index'), of('/Auth/Login'), of('/Error')], [['GET', 'HEAD'], ['GET', 'HEAD'], ['GET', 'HEAD', 'POST'], ['GET']]);
    for (const entry of ROUTES.filter((r) => r.extra === true)) assert.deepEqual(of(entry.pattern), [], entry.pattern);
    const sorted = [...rows].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.method < b.method ? -1 : 1));
    assert.deepEqual(rows, sorted);
    const text = contractJson(rows);
    assert.deepEqual(JSON.parse(text), rows);
    assert.equal(text.split('\n').length, rows.length + 3, 'one row a line');
});

test('each route is registered in one file, which is its handler', () => {
    for (const { method, pattern } of ROUTES.filter((r) => r.extra !== true))
        assert.equal(registeredIn(sources, method, pattern).length, 1, `${method} ${pattern}: write the path in the file that registers it, as contract-list.ts reads it`);
    const handler = (method: string, path: string): string => rows.find((r) => r.method === method && r.path === path)!.handler;
    assert.equal(handler('GET', '/api/vendors/{id:int}'), 'modules/maintenance/vendors/routes.ts');
    assert.equal(handler('POST', '/Auth/Login'), 'signin/pages/login.ts');
    assert.equal(handler('POST', '/api/inventory/checkout'), 'modules/stock/book-routes.ts');
    assert.equal(handler('GET', '/UserGuide'), 'modules/guide/page.ts');
});

test('the ways a file registers a route', () => {
    const one = (text: string, method: string, pattern: string): boolean => registeredIn([{ file: 'a.ts', text }], method, pattern).length === 1;
    assert.ok(one("app.get('/api/x/:id', (c) =>", 'GET', '/api/x/{itemId:int}'));
    assert.ok(one("export const X_PATH = '/x';\napp.post(X_PATH, async", 'POST', '/x'));
    assert.ok(one('app.post(`/api/x/:id/${change}`, async', 'POST', '/api/x/{id:int}/consume'));
    assert.ok(one("book('/api/x', ADMIN,", 'POST', '/api/x'));
    assert.ok(!one("app.get('/api/x', (c) =>", 'POST', '/api/xy'));
    assert.ok(!one("app.get('/api/x/y', (c) =>", 'GET', '/api/x'));
    assert.ok(!one("const X_PATH = '/x';\nredirect(X_PATH)", 'GET', '/x'));
    assert.ok(!one("fetch('/health', { cache: 'no-store' })", 'GET', '/health'));
});

test('the token: every unsafe request but those under /api/v1 and /api/local', () => {
    assert.ok(needsToken('POST', '/Auth/Logout') && needsToken('DELETE', '/api/vendors/{id:int}') && needsToken('PUT', '/api/v10'));
    assert.ok(!needsToken('GET', '/api/vendors') && !needsToken('HEAD', '/'));
    assert.ok(!needsToken('POST', '/api/v1/consumables/{id:int}/consume') && !needsToken('POST', '/api/local/reset-admin'));
});

test('the comparison names what differs, and only equal lists have nothing', () => {
    const mine = contractRows([], [{ method: 'GET', pattern: '/A', roles: '*', page: true }, { method: 'POST', pattern: '/api/b', roles: 'Manager,Admin' },
        { method: 'GET', pattern: '/health', roles: null }, { method: 'GET', pattern: '/extra', roles: null, extra: true }]);
    assert.deepEqual(mine.map((r) => [r.method, r.path, r.kind, r.auth, r.roles, r.antiforgery]), [['GET', '/A', 'page', 'cookie', [], false],
        ['HEAD', '/A', 'page', 'cookie', [], false], ['POST', '/api/b', 'minimal', 'cookie', ['Admin', 'Manager'], true], ['GET', '/health', 'minimal', 'none', [], false]]);
    assert.deepEqual(differences(mine, mine), []);
    assert.deepEqual(differences([...mine, { ...mine[0]!, path: '/Old' }], mine), ['GET /Old: not in the table']);
    assert.deepEqual(differences(mine.slice(1), mine), ['GET /A: not in the file']);
    for (const [field, value] of [['kind', 'page'], ['handler', 'x.ts'], ['auth', 'none'], ['roles', ['Admin']], ['antiforgery', false], ['group', 'x'], ['aliases', ['/B']]] as const) {
        const found = differences(mine.map((r) => (r.method === 'POST' ? { ...r, [field]: value } : r)), mine);
        assert.equal(found.length, 1, field);
        assert.match(found[0]!, new RegExp(`^POST /api/b: ${field} `));
    }
});

test('dump.ts --check says the same as this file; a wrong argument is a usage error', () => {
    const run = (...args: string[]) => spawnSync(process.execPath, [fileURLToPath(new URL('../src/routes/dump.ts', import.meta.url)), ...args], { encoding: 'utf8' });
    assert.deepEqual([run('--check').status, run('--Check').status, run('--check', 'x').status], [0, 2, 2]);
});
