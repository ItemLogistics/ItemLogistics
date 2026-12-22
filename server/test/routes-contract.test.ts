// The route list Node makes of its two tables in the form of tests/contract/routes.json (routes/contract-list.ts, #65
// step 13): no route Node answers is lost, unknown or different there; what is left is .NET's own; every entry finds
// the one file that registers it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compareLists, contractJson, contractRows, isEqual, needsToken, readSources, registeredIn, type ContractRow } from '../src/routes/contract-list.ts';
import { FORWARDED } from '../src/routes/forwarded.ts';
import { HOSTING } from '../src/routes/hosting.ts';

const FIELDS = ['method', 'path', 'kind', 'handler', 'auth', 'roles', 'antiforgery', 'group', 'aliases'];
const sources = readSources(fileURLToPath(new URL('../src/', import.meta.url)));
const rows = contractRows(sources);
const listed = JSON.parse(readFileSync(new URL('../../tests/contract/routes.json', import.meta.url), 'utf8')) as ContractRow[];

test('routes.json and the tables agree on every route Node answers', () => {
    const { lost, unknown, different } = compareLists(listed, rows);
    assert.deepEqual({ lost, unknown, different }, { lost: [], unknown: [], different: [] });
});

test('a row has all nine fields; a page has a HEAD row, an alias a row of its own, an extra entry none', () => {
    for (const row of rows) assert.deepEqual(Object.keys(row), FIELDS, row.path);
    const of = (path: string): string[] => rows.filter((r) => r.path === path).map((r) => r.method);
    assert.deepEqual([of('/'), of('/Index'), of('/Auth/Login'), of('/Error')], [['GET', 'HEAD'], ['GET', 'HEAD'], ['GET', 'HEAD', 'POST'], ['GET']]);
    for (const entry of HOSTING.filter((r) => r.extra === true)) assert.deepEqual(of(entry.pattern), [], entry.pattern);
    const sorted = [...rows].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.method < b.method ? -1 : 1));
    assert.deepEqual(rows, sorted);
    const text = contractJson(rows);
    assert.deepEqual(JSON.parse(text), rows);
    assert.equal(text.split('\n').length, rows.length + 3, 'one row a line');
});

test('each forwarded route is registered in one file, which is its handler', () => {
    for (const { method, pattern } of FORWARDED)
        assert.equal(registeredIn(sources, method, pattern).length, 1, `${method} ${pattern}: write the path in the file that registers it, as contract-list.ts reads it`);
    const handler = (method: string, path: string): string => rows.find((r) => r.method === method && r.path === path)!.handler;
    assert.equal(handler('GET', '/api/vendors/{id:int}'), 'modules/vendors/routes.ts');
    assert.equal(handler('POST', '/Auth/Login'), 'signin/pages/login.ts');
    assert.equal(handler('POST', '/api/inventory/checkout'), 'modules/stock/book-routes.ts');
    assert.equal(handler('GET', '/guide/{**path}'), 'modules/guide/routes.ts');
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

test('the comparison names each kind of difference, and only equal lists are equal', () => {
    const table = [{ method: 'GET', pattern: '/A', roles: '*', page: true }, { method: 'POST', pattern: '/api/b', roles: 'Manager,Admin' }] as const;
    const host = [{ method: 'GET', pattern: '/health', roles: null }] as const;
    const mine = contractRows([], table, host);
    assert.deepEqual(mine.map((r) => [r.method, r.path, r.auth, r.roles, r.antiforgery]), [['GET', '/A', 'cookie', [], false],
        ['HEAD', '/A', 'cookie', [], false], ['POST', '/api/b', 'cookie', ['Admin', 'Manager'], true], ['GET', '/health', 'none', [], false]]);
    const net = mine.map((r) => ({ ...r, kind: 'minimal', handler: 'Node.NodeForwarding.MapRoutes' }));
    assert.ok(isEqual(compareLists(net, mine, host)), 'kind and handler are left out');

    const old = { ...net[0]!, path: '/Old', handler: 'Pages.Old.OnGet' };
    assert.deepEqual(compareLists([...net, old], mine, host), { dotnet: ['GET /Old'], lost: [], unknown: [], different: [] });
    const withoutPost = mine.filter((r) => r.method !== 'POST' && r.path !== '/health');
    assert.deepEqual(compareLists(net.map((r) => (r.path === '/health' ? { ...r, handler: 'Api.HealthEndpoints.Map' } : r)), withoutPost, host),
        { dotnet: [], lost: ['POST /api/b', 'GET /health'], unknown: [], different: [] }, 'a route of the hosting is never .NET\'s alone');
    assert.deepEqual(compareLists(net.slice(1), mine, host).unknown, ['GET /A']);
    for (const [field, value] of [['auth', 'none'], ['roles', ['Admin']], ['antiforgery', false], ['group', 'x'], ['aliases', ['/B']]] as const) {
        const result = compareLists(net.map((r) => (r.method === 'POST' ? { ...r, [field]: value } : r)), mine, host);
        assert.equal(result.different.length, 1, field);
        assert.match(result.different[0]!, new RegExp(`^POST /api/b: ${field} `));
        assert.ok(!isEqual(result));
    }
});
