// The route table (routes/forwarded.ts, #65 step 8c): server/forwarded-routes.json, which the .NET app embeds, is the
// table as `npm run routes` writes it; every entry has its route in the app, matched segment by segment; every route of
// the app is in the table but Node's own /internal/ routes and the test route; each pattern passes the .NET app's
// NodeRoute rule, which takes one catch-all, exactly /guide/{**path} (#65 step 8f); roles are only the app's four.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createApp, TEST_PATH } from '../src/app.ts';
import { BODY_LIMITS } from '../src/front/limits.ts';
import { FORWARDED, routesJson } from '../src/routes/forwarded.ts';
import { texts } from './pages-helpers.ts';

const FILE = new URL('../forwarded-routes.json', import.meta.url);
const ROLE_NAMES = ['Admin', 'Manager', 'Staff', 'Viewer'];
// NodeHostRules.Parameter
const PARAMETER = /\{([A-Za-z_][A-Za-z0-9_]*)(?::int)?\}/g;

// One segment of a pattern: a literal, a whole-segment parameter ({x}, {x:int}), or a parameter with a literal suffix
// ({code}.js); the segment of a Hono route: a literal or a parameter (:x, with or without a pattern, or optional).
const WHOLE = /^\{[A-Za-z_][A-Za-z0-9_]*(?::int)?\}$/;
const SUFFIXED = /^\{[A-Za-z_][A-Za-z0-9_]*(?::int)?\}[^{}]+$/;
const PLAIN_PARAMETER = /^:[A-Za-z_][A-Za-z0-9_]*$/;
// NodeHostRules.GuidePattern: the one catch-all, served by Hono's /guide/* and by nothing else
const GUIDE_PATTERN = '/guide/{**path}';

/**
 * Whether the Hono route path serves the pattern, segment by segment: a literal by the same literal, a parameter (also
 * one with a literal suffix, which the handler checks, as /i18n/:file does for {code}.js) by a whole-segment Hono
 * parameter without a pattern, so every value the .NET app forwards reaches the handler, which checks it. A Hono
 * parameter with a pattern (:id{[0-9]+}) could answer 404 to a value the .NET app forwards, so it serves nothing; so does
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

const app = createApp('routes-test-'.padEnd(43, 'k'), texts, () => {});
const appRoutes = app.routes.filter((r) => r.method !== 'ALL').map((r) => ({ method: r.method, path: r.path }));
const served = (method: string, pattern: string): boolean => appRoutes.some((r) => r.method === method && covers(pattern, r.path));

test('forwarded-routes.json is the table (npm run routes writes it)', () => {
    assert.equal(readFileSync(FILE, 'utf8'), routesJson(), 'run npm run routes and commit server/forwarded-routes.json');
    const rows = JSON.parse(readFileSync(FILE, 'utf8')) as { method: string; pattern: string; roles: string | null }[];
    assert.equal(rows.length, FORWARDED.length);
    assert.equal(new Set(rows.map((r) => `${r.method} ${r.pattern}`)).size, rows.length, 'an entry twice');
});

test('the handlers, the upload and the module of an entry are written after its aliases, and only where it has them', () => {
    assert.equal(routesJson([
        { module: 'reports', handlers: ['ExportCsv', 'ExportLostCsv'], aliases: ['/B/Index'], page: true, method: 'GET', pattern: '/B', roles: 'Admin' },
        { method: 'GET', pattern: '/A', roles: null, module: 'kits' },
        { method: 'GET', pattern: '/C', roles: '*' },
        { method: 'POST', pattern: '/C', roles: '*', module: 'c', upload: { maxBody: 5, roles: 'Admin', handler: 'Take' }, handlers: ['Take'] },
    ]), '[\n{"method":"GET","pattern":"/A","roles":null,"module":"kits"},\n'
        + '{"method":"GET","pattern":"/B","roles":"Admin","page":true,"aliases":["/B/Index"],"handlers":["ExportCsv","ExportLostCsv"],"module":"reports"},\n'
        + '{"method":"GET","pattern":"/C","roles":"*"},\n'
        + '{"method":"POST","pattern":"/C","roles":"*","handlers":["Take"],"upload":{"handler":"Take","roles":"Admin","maxBody":5},"module":"c"}\n]\n');
});

test('every entry has its route in the app', () => {
    assert.deepEqual(FORWARDED.filter((r) => !served(r.method, r.pattern)).map((r) => `${r.method} ${r.pattern}`), []);
});

test('every route of the app is in the table, but /internal/ and the test route', () => {
    const outside = appRoutes.filter((r) => !r.path.startsWith('/internal/') && !(r.method === 'GET' && r.path === TEST_PATH)
        && !FORWARDED.some((f) => f.method === r.method && covers(f.pattern, r.path)));
    assert.deepEqual(outside.map((r) => `${r.method} ${r.path}`), []);
    assert.ok(appRoutes.some((r) => r.method === 'POST' && r.path === '/internal/layout'));
});

test('an upload names a handler of its own page and only roles the entry lets in', () => {
    for (const { method, pattern, roles, handlers, upload } of FORWARDED.filter((r) => r.upload !== undefined)) {
        assert.ok(handlers?.includes(upload!.handler), `${method} ${pattern}: ${upload!.handler}`);
        // A GET has it for the time its answer takes, not for a body
        if (method !== 'POST') assert.equal(upload!.maxBody, BODY_LIMITS.max, `${method} ${pattern}`);
        assert.deepEqual(upload!.roles.split(',').filter((r) => !(roles === '*' ? ROLE_NAMES : (roles ?? '').split(',')).includes(r)), [], pattern);
        assert.ok(Number.isSafeInteger(upload!.maxBody) && upload!.maxBody > 0, pattern);
    }
});

test('each pattern passes the NodeRoute rule and the roles are the app\'s', () => {
    for (const { method, pattern, roles } of FORWARDED) {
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
    // The NodeRoute rule refuses every other catch-all
    for (const pattern of ['/a/{*rest}', '/a/{**rest}', '/guide/{**rest}', '/guide/x/{**path}', '/{**path}', '/Guide/{**path}'])
        assert.notEqual([...pattern].filter((c) => c === '{' || c === '}').length, 2 * [...pattern.matchAll(PARAMETER)].length, pattern);
});
