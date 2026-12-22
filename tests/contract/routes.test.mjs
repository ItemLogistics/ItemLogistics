// Checks the shape of the route lists, run with: node --test tests/contract/*.test.mjs
// routes.json comes from the app (sh .forgejo/scripts/dump-routes.sh); routes-extra.json is kept by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { loadRoutes } from './lib/cases.mjs';

const root = new URL('../../', import.meta.url);
const text = name => readFileSync(new URL(`tests/contract/${name}`, root), 'utf8');

// One row per line between "[" and "]", so a diff shows whole routes.
function rows(name) {
    const lines = text(name).split('\n');
    assert.equal(lines[0], '[', `${name}: first line`);
    assert.deepEqual(lines.slice(-2), [']', ''], `${name}: ends with "]" and a line break`);
    const body = lines.slice(1, -2);
    body.forEach((line, i) => assert.ok(i === body.length - 1 ? !line.endsWith(',') : line.endsWith(','),
        `${name}:${i + 2}: one row per line, separated by commas`));
    const parsed = JSON.parse(text(name));
    assert.equal(parsed.length, body.length, `${name}: one row per line`);
    return parsed;
}

const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'ANY'];
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0); // code units, like StringComparer.Ordinal

function sortedAndUnique(name, list) {
    for (let i = 1; i < list.length; i++) {
        const [a, b] = [list[i - 1], list[i]];
        const order = compare(a.path, b.path) || compare(a.method, b.method);
        assert.ok(order < 0, `${name}: ${b.method} ${b.path} must come after ${a.method} ${a.path}, once`);
    }
}

test('routes.json: every row has the fields of the dump', () => {
    const list = rows('routes.json');
    assert.ok(list.length > 0);
    for (const r of list) {
        const at = `${r.method} ${r.path}`;
        assert.deepEqual(Object.keys(r), ['method', 'path', 'kind', 'handler', 'auth', 'roles', 'antiforgery', 'group', 'aliases'], at);
        assert.ok(methods.includes(r.method), at);
        assert.match(r.path, /^\//, at);
        assert.ok(['minimal', 'page'].includes(r.kind), at);
        assert.ok(typeof r.handler === 'string' && r.handler.length > 0 && !r.handler.includes('<'), at);
        assert.ok(['anonymous', 'cookie', 'none'].includes(r.auth), at);
        assert.ok(Array.isArray(r.roles) && r.roles.every(x => typeof x === 'string'), at);
        assert.deepEqual(r.roles, [...r.roles].sort(compare), at);
        assert.equal(typeof r.antiforgery, 'boolean', at);
        assert.ok(r.group === null || typeof r.group === 'string', at);
        assert.ok(Array.isArray(r.aliases) && r.aliases.every(x => x.startsWith('/')), at);
        if (r.kind === 'minimal') assert.deepEqual(r.aliases, [], at);
    }
});

test('routes.json: sorted by path and then method, no route twice', () => {
    sortedAndUnique('routes.json', rows('routes.json'));
});

test('routes-extra.json: what the dump cannot see, each with the place in the code', () => {
    const list = rows('routes-extra.json');
    sortedAndUnique('routes-extra.json', list);
    const dumped = new Set(rows('routes.json').map(r => `${r.method} ${r.path}`));
    for (const r of list) {
        const at = `${r.method} ${r.path}`;
        assert.deepEqual(Object.keys(r), ['method', 'path', 'kind', 'source', 'notes'], at);
        assert.ok(methods.includes(r.method) && r.path.startsWith('/'), at);
        assert.ok(['middleware', 'static', 'head', 'unrouted'].includes(r.kind), at);
        // head: a HEAD a later page entry will map, until the dump writes it (Razor Pages answers HEAD with GET).
        // unrouted: a method no route takes, whose refusal the contract records
        assert.ok((r.kind === 'head') === (r.method === 'HEAD'), `${at}: kind head is for the HEAD rows`);
        assert.ok(!dumped.has(at), `${at} is in routes.json already`);
        assert.ok(r.kind !== 'unrouted' || dumped.has(`GET ${r.path}`), `${at}: unrouted is another method of a page of the app`);
        assert.ok(typeof r.notes === 'string' && r.notes.length > 0, at);
        const [, file, line] = r.source.match(/^(src\/[^:]+):(\d+)$/) ?? [];
        assert.ok(file && existsSync(new URL(file, root)), `${at}: source ${r.source}`);
        assert.ok(Number(line) <= readFileSync(new URL(file, root), 'utf8').split('\n').length, `${at}: source ${r.source}`);
    }
});

test('the handlers of a page Node answers are no rows of the lists: the app does not list them, and they are kept in one place', () => {
    const listed = new Set([...rows('routes.json'), ...rows('routes-extra.json')].map(r => `${r.method} ${r.path}`));
    const derived = loadRoutes().filter(r => r.derived);
    assert.ok(derived.length > 0);
    for (const r of derived) {
        assert.ok(!listed.has(`${r.method} ${r.path}`), `${r.method} ${r.path} is derived from server/forwarded-routes.json and listed too`);
        assert.ok(listed.has(`${r.method} ${r.path.split('?')[0]}`), `${r.method} ${r.path}: its page is no route`);
    }
});

// The static gate of the token check (#65 step 5): every unsafe route a sign-in reaches checks the antiforgery token,
// a page by its filter, every other route by SessionCsrf.CheckApi. A route without it fails here unless it is named in
// UNCHECKED, as 'METHOD /path': why. None today. scan/move is not one: its row is checked; only a user without the
// booking roles (BOOK_LIST_ROLES, server/src/pages/layout/flags.ts) passes without the token, as Node refuses them (409, 403) before anything.
const UNCHECKED = {};

test('routes.json: every unsafe route that needs a sign-in checks the antiforgery token', () => {
    const list = rows('routes.json');
    const missing = list.filter(r => r.auth === 'cookie' && !['GET', 'HEAD', 'OPTIONS', 'TRACE'].includes(r.method) && !r.antiforgery)
        .map(r => `${r.method} ${r.path}`);
    assert.deepEqual(missing.filter(at => !Object.hasOwn(UNCHECKED, at)), [], 'without the token check');
    assert.deepEqual(Object.keys(UNCHECKED).filter(at => !missing.includes(at)), [], 'UNCHECKED names a route that is checked or gone');
});
