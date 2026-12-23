// The route table (routes/table.ts, #65 step 8c): every entry has its route in the app, matched segment by segment, and every
// route of the app is in the table, as the front lets nothing else through; the patterns are ones the front can match, with one
// catch-all of the app, exactly /guide/{**path}; roles are only the app's four. That tests/contract/routes.json is its list:
// test/routes-contract.test.ts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { ROUTES } from '../src/routes/table.ts';
import { texts } from './pages-helpers.ts';

const ROLE_NAMES = ['Admin', 'Manager', 'Staff', 'Viewer'];
const PARAMETER = /\{([A-Za-z_][A-Za-z0-9_]*)(?::int)?\}/g;

// One segment of a pattern: a literal, a whole-segment parameter ({x}, {x:int}), or a parameter with a literal suffix
// ({code}.js); the segment of a Hono route: a literal or a parameter (:x, with or without a pattern, or optional).
const WHOLE = /^\{[A-Za-z_][A-Za-z0-9_]*(?::int)?\}$/;
const SUFFIXED = /^\{[A-Za-z_][A-Za-z0-9_]*(?::int)?\}[^{}]+$/;
const PLAIN_PARAMETER = /^:[A-Za-z_][A-Za-z0-9_]*$/;
// The one catch-all, served by Hono's /guide/* and by nothing else
const GUIDE_PATTERN = '/guide/{**path}';

/**
 * Whether the Hono route path serves the pattern, segment by segment: a literal by the same literal, a parameter (also
 * one with a literal suffix, which the handler checks, as /i18n/:file does for {code}.js) by a whole-segment Hono
 * parameter without a pattern, so every value the front lets through reaches the handler, which checks it. A Hono
 * parameter with a pattern (:id{[0-9]+}) could answer 404 to a value the front lets through, so it serves nothing; so does
 * any other table parameter (a prefix, two in one segment).
 */
function covers(pattern: string, honoPath: string): boolean {
    if (pattern === GUIDE_PATTERN || honoPath === '/guide/*') return pattern === GUIDE_PATTERN && honoPath === '/guide/*';
    const want = pattern.split('/'), have = honoPath.split('/');
    return want.length === have.length && want.every((segment, i) => {
        const route = have[i]!;
        if (WHOLE.test(segment) || SUFFIXED.test(segment)) return PLAIN_PARAMETER.test(route);
        return !segment.includes('{') && !segment.includes('}') && segment === route;
    });
}

const name = (r: { method: string; pattern: string }): string => `${r.method} ${r.pattern}`;
const app = createApp('routes-test-'.padEnd(43, 'k'), texts, () => {});
const appRoutes = app.routes.filter((r) => r.method !== 'ALL').map((r) => ({ method: r.method, path: r.path }));
const served = (method: string, pattern: string): boolean => appRoutes.some((r) => r.method === method && covers(pattern, r.path));

test('no entry twice', () => {
    assert.equal(new Set(ROUTES.map(name)).size, ROUTES.length);
});

// Middleware: the front answers them itself (front/steps.ts), so the app has none of them
const EXTRA = ROUTES.filter((r) => r.extra === true);

test('every entry has its route in the app; those with extra are the middleware rows of tests/contract/routes-extra.json instead', () => {
    assert.deepEqual(ROUTES.filter((r) => served(r.method, r.pattern) === (r.extra === true)).map(name), []);
    const extra = JSON.parse(readFileSync(new URL('../../tests/contract/routes-extra.json', import.meta.url), 'utf8')) as { method: string; path: string; kind: string }[];
    assert.deepEqual(EXTRA.map(name).sort(), extra.filter((r) => r.kind === 'middleware').map((r) => `${r.method} ${r.path}`).sort());
});

// The page "not found" is asked for by the front itself (front/not-found.ts); a request from outside never gets there
const OWN = 'GET /internal/not-found/:module?';

test('every route of the app is in the table but the page "not found": there is none that only another program could ask for', () => {
    const outside = appRoutes.filter((r) => !ROUTES.some((f) => f.method === r.method && covers(f.pattern, r.path)));
    assert.deepEqual(outside.map((r) => `${r.method} ${r.path}`), [OWN]);
    assert.equal(appRoutes.length, ROUTES.length - EXTRA.length + 1);
});

test('an upload names a handler of its own page and only roles the entry lets in', () => {
    for (const { method, pattern, roles, handlers, upload } of ROUTES.filter((r) => r.upload !== undefined)) {
        assert.equal(method, 'POST', `${pattern}: only a body has the limits of an upload`);
        assert.ok(handlers?.includes(upload!.handler), `${method} ${pattern}: ${upload!.handler}`);
        assert.deepEqual(upload!.roles.split(',').filter((r) => !(roles === '*' ? ROLE_NAMES : (roles ?? '').split(',')).includes(r)), [], pattern);
        assert.ok(Number.isSafeInteger(upload!.maxBody) && upload!.maxBody > 0, pattern);
    }
});

test('each pattern is one the front can match and the roles are the app\'s', () => {
    for (const { method, pattern, roles } of ROUTES.filter((r) => r.extra !== true)) {
        assert.ok(pattern.startsWith('/') && !pattern.toLowerCase().startsWith('/internal'), pattern);
        if (pattern !== GUIDE_PATTERN)
            assert.equal([...pattern].filter((c) => c === '{' || c === '}').length, 2 * [...pattern.matchAll(PARAMETER)].length, pattern);
        assert.ok(['GET', 'POST', 'PUT', 'DELETE'].includes(method), `${method} ${pattern}`);
        if (roles !== null && roles !== '*')
            assert.deepEqual(roles.split(',').filter((r) => !ROLE_NAMES.includes(r)), [], `${method} ${pattern}: ${roles}`);
    }
});

test('the segment rule: a parameter, also one with a literal suffix, is served by a whole-segment parameter', () => {
    assert.ok(covers('/i18n/{code}.js', '/i18n/:file'));
    assert.ok(covers('/manifest/{name}.webmanifest', '/manifest/:file'));
    assert.ok(covers('/api/vendors/{id:int}', '/api/vendors/:id'));
    assert.ok(covers('/api/vendors/{id:int}/x', '/api/vendors/:vendorId/x'));
    assert.ok(covers('/a/b', '/a/b'));
    for (const [pattern, path] of [['/x/{id}.json', '/x/y.json'], ['/x/a{id}', '/x/:f'], ['/x/{a}{b}', '/x/:f'], ['/a/b', '/a/:b'],
        ['/a/{id}', '/a'], ['/a', '/a/:id'], ['/a/B', '/a/b'], ['/api/x/{sku}', '/api/x/:sku{[0-9]+}'],
        ['/api/vendors/{id:int}/x', '/api/vendors/:vendorId{[0-9]+}/x'], ['/i18n/{code}.js', '/i18n/:file{.+\\.js}'], ['/a/{id}', '/a/:id?']])
        assert.ok(!covers(pattern!, path!), `${pattern} ${path}`);
});

test('the one catch-all: exactly /guide/{**path}, served by /guide/* only', () => {
    assert.ok(covers(GUIDE_PATTERN, '/guide/*'));
    for (const [pattern, path] of [['/guide/{**rest}', '/guide/*'], ['/guide/x/{**path}', '/guide/x/*'], ['/{**path}', '/*'],
        ['/Guide/{**path}', '/Guide/*'], ['/a/{**rest}', '/a/*'], [GUIDE_PATTERN, '/guide/:path'], [GUIDE_PATTERN, '/*'],
        ['/guide/{path}', '/guide/*'], ['/guide/index.html', '/guide/*']])
        assert.ok(!covers(pattern!, path!), `${pattern} ${path}`);
    // The rule above refuses every other catch-all
    for (const pattern of ['/a/{*rest}', '/a/{**rest}', '/guide/{**rest}', '/guide/x/{**path}', '/{**path}', '/Guide/{**path}'])
        assert.notEqual([...pattern].filter((c) => c === '{' || c === '}').length, 2 * [...pattern.matchAll(PARAMETER)].length, pattern);
});
