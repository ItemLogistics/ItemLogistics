// The guard of the modules (#65 step 15c, lib/module-guard.ts): while a module is off, every route of the table that names it
// (routes/table.ts) is an empty 404 for every role that may use it, whatever is sent and whatever else is on; without a stored
// switch the module counts as the registry says. A route about a module that answers all the same is in ALWAYS with its reason,
// so a new route without a guard fails here.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { Hono } from 'hono';
import { createApp, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { matcher } from '../src/front/match.ts';
import { moduleGuard } from '../src/lib/module-guard.ts';
import { MODULES } from '../src/modules/registry.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { contractRows, readSources } from '../src/routes/contract-list.ts';
import { ROUTES, type RouteEntry } from '../src/routes/table.ts';
import { accessTo, type At } from './any-db.ts';
import { HANDLER_MODULES } from './module-matrix-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { setting, sql } from './notify-helpers.ts';
import { signinDb } from './signin-helpers.ts';

const KEY = 'module-off-test-'.padEnd(43, 'k');
const ALL_ROLES = ['Admin', 'Manager', 'Staff', 'Viewer'];
const GATED = ROUTES.filter((r) => r.module !== undefined);
const name = ({ method, pattern }: RouteEntry): string => `${method} ${pattern}`;

const PARTS = 'a page of the app that shows or hides the parts of a module';
const OWN_CHECK = 'checks the key first, then the module: a JSON 404 (modules/public-api/check.ts)';
const DOCS = 'a step of the front with its own check (front/api-docs.ts)';
const FORGOT = 'needs mail that is set up, not only the module: back to the sign-in page';
const FINISH = 'an open order must be finished: off is only creating one and setting something aside';
const INSIDE = 'what is installed stays visible, and a machine that is there can be corrected and deleted: off is only adding one';
/** The routes about a module that answer while it is off, and why. */
const ALWAYS: Readonly<Record<string, string>> = {
    'POST /api/inventory/kit/checkin': 'a kit that is out must come back',
    'GET /api/inventory/kit/reconcile/meta/{kitCheckoutId:int}': 'the check-in window asks it first: "off"',
    'GET /api/inventory/kit/reconcile/pending': 'the check-in window asks it first: an empty list',
    'POST /api/machines/client/change': INSIDE, 'POST /api/machines/client/delete': INSIDE, 'GET /api/machines/client/{id:int}': INSIDE,
    'GET /Orders': FINISH, 'GET /api/orders': FINISH, 'GET /api/orders/{id:int}': FINISH, 'POST /api/orders/{id:int}': FINISH, 'POST /api/orders/{id:int}/ready': FINISH,
    'POST /api/orders/{id:int}/putback': FINISH, 'POST /api/orders/{id:int}/handover': FINISH, 'POST /api/orders/{id:int}/cancel': FINISH,
    'POST /api/inventory/create': 'a route of the items: only a new item of the type Kit is refused, with a text',
    'GET /': PARTS, 'GET /Inventory': PARTS, 'GET /Clients': PARTS, 'GET /Terminal': PARTS, 'GET /Settings': PARTS,
    'POST /Settings': 'its handlers: each has its module in modules/settings/handlers.ts, and SaveModule checks the one its form names (module-screen.test.ts)',
    'POST /api/inventory/units/asset': 'refused with a text while the module is off, as a page opened before may still have its button (asset-number.test.ts)',
    'GET /api/inventory/search': 'the search is there in any case: the full-text search only finds more',
    'GET /Auth/Login': 'shows the link to the forgotten password only with mail',
    'GET /Auth/ForgotPassword': FORGOT, 'POST /Auth/ForgotPassword': FORGOT,
    'GET /api/docs': DOCS, 'GET /api/docs/{**file}': DOCS,
    'GET /api/docs/v1/openapi.json': 'answered by that step while the module is off, before it gets to the app',
    ...Object.fromEntries(ROUTES.filter((r) => r.pattern.startsWith('/api/v1/')).map((r) => [name(r), OWN_CHECK])),
};

/** A path for a pattern; none of the numbers is an id of the database. */
const pathOf = (pattern: string, value = '999'): string => pattern.replace(/\{\w+:int\}/g, value);

function server(t: { after(fn: () => void): void }, file: At | null = signinDb(t)) {
    // Its report is there with an entry only
    if (file !== null) sql(file, "INSERT INTO SoftwareEntries (Name, CreatedAt, UpdatedAt) VALUES ('Debian', '2026-01-01 00:00:00', '2026-01-01 00:00:00')");
    const app = createApp(KEY, texts, () => {}, { assets, db: file === null ? null : accessTo(file) });
    // Each sends a body its route refuses, so that nothing is written; `read` tells whether anybody read it
    const ask = async (route: RouteEntry, query: string, role: string | null, method: string = route.method) => {
        const path = pathOf(route.pattern);
        let read = false;
        const body = new ReadableStream<Uint8Array>({ pull(c) { read = true; c.enqueue(Buffer.from('{"nope')); c.close(); } }, { highWaterMark: 0 });
        const headers: Record<string, string> = {
            [KEY_HEADER]: KEY, ...(role === null ? {} : { [ROLES_HEADER]: role }), 'Content-Type': 'application/json', 'Content-Length': '6',
            [SHELL_HEADER]: encodeShell(shell({ user: {}, path, returnUrl: encodeURIComponent(path) })),
        };
        const res = await app.request(new Request(`http://node${path}${query}`,
            { method, headers, ...(['GET', 'HEAD'].includes(method) ? {} : { body, duplex: 'half' }) }));
        return { res, text: await res.text(), read: () => read };
    };
    return { file, ask };
}
const rolesOf = (r: RouteEntry): string[] => (r.roles === null || r.roles === '*' ? ALL_ROLES : r.roles.split(','));
/** The page as it opens, an unknown handler, and each handler in its own spelling and another. */
const queries = (r: RouteEntry): string[] => ['', '?handler=Nope', '?kind=nope&itemId=x', ...(r.handlers ?? []).flatMap((h) => [`?handler=${h}`, `?handler=${h.toLowerCase()}`])];
/** The answer of the guard; a route's own 404 is without no-store. */
const isGone = ({ res, text }: { res: Response; text: string }): boolean => res.status === 404 && text === '' && res.headers.get('cache-control') === 'no-store';

test('91 routes name their module', () => {
    assert.deepEqual(GATED.filter((r) => !MODULES.some((m) => m.key === r.module)), []);
    assert.deepEqual(Object.fromEntries(MODULES.map(({ key }) => [key, GATED.filter((r) => r.module === key).length])),
        { sds: 5, cost: 3, forecast: 1, webhooks: 5, api: 5, kits: 8, jobs: 1, orders: 2, services: 7, software: 14, numbers: 1, 'asset-number': 0, maintenance: 11, machines: 2, seals: 6, 'scan-views': 3, email: 6, lookup: 5, reports: 1, labels: 1, search: 2, audit: 2 });
    assert.deepEqual(GATED.filter((r) => r.roles === null).map(name), [], 'each needs a sign-in, so nobody else learns whether the module is on');
});

test('every route in a file of a module, and every one that tests/contract knows to change with a module, names it or is in ALWAYS', () => {
    const src = fileURLToPath(new URL('../src/', import.meta.url));
    // The folders with a manifest
    const folders = readdirSync(`${src}modules`).filter((folder) => existsSync(`${src}modules/${folder}/module.ts`)).map((folder) => `modules/${folder}/`);
    assert.equal(folders.length, MODULES.length);
    const listed = (JSON.parse(readFileSync(new URL('../../tests/contract/modules.json', import.meta.url), 'utf8')) as { module: string; routes: string[] }[])
        .flatMap(({ module, routes }) => routes.map((route) => ({ module, route })));
    const named = [...contractRows(readSources(src)).filter((r) => folders.some((path) => r.handler.startsWith(path))).map((r) => `${r.method} ${r.path}`),
        ...listed.map(({ route }) => route)];
    assert.ok(named.length > 100, String(named.length));
    const match = matcher(ROUTES), used = new Set<string>();
    const open = named.filter((route) => {
        const [method, path] = route.split(' ') as [string, string], [pattern, query] = path.split('?') as [string, string?];
        const found = match(method, pathOf(pattern).replace(/\{.*?\}/g, 'x'));
        assert.ok(found.kind === 'route', route);
        const handler = /handler=(\w+)/.exec(query ?? '')?.[1];
        if (found.entry.module !== undefined || (handler !== undefined && HANDLER_MODULES[handler] !== undefined)) return false;
        used.add(name(found.entry));
        return ALWAYS[name(found.entry)] === undefined;
    });
    assert.deepEqual(open, [], 'give the entry its module, or a line in ALWAYS with the reason');
    assert.deepEqual(Object.keys(ALWAYS).filter((route) => !used.has(route)), [], 'a line in ALWAYS nothing needs');
});

test('the label sizes, the one route two modules decide about: gone while labels or reports is off', async (t) => {
    const { file, ask } = server(t);
    const route = GATED.find((r) => r.pattern === '/api/label-sizes')!;
    for (const [labels, reports] of [['true', 'true'], ['false', 'true'], ['true', 'false'], ['false', 'false']] as const) {
        setting(file!, 'module.labels.enabled', labels);
        setting(file!, 'module.reports.enabled', reports);
        const on = labels === 'true' && reports === 'true';
        for (const role of ALL_ROLES) {
            const got = await ask(route, '', role), may = rolesOf(route).includes(role), at = `${role}, labels ${labels}, reports ${reports}`;
            assert.equal(got.res.status, !may ? 403 : on ? 400 : 404, at);
            assert.equal(isGone(got), may && !on, at);
            assert.equal(got.read(), may && on, at);
        }
    }
});

test('off: an empty 404 for every role that may use the route, before the body is read; 403 for the others; 503 without a database', async (t) => {
    const { file, ask } = server(t), none = server(t, null);
    for (const route of GATED) {
        for (const m of MODULES) setting(file!, `module.${m.key}.enabled`, m.key === route.module ? 'false' : 'true');
        const methods = route.method === 'GET' ? ['GET', 'HEAD'] : [route.method];
        for (const role of ALL_ROLES)
            for (const query of queries(route))
                for (const method of methods) {
                    const { res, text, read } = await ask(route, query, role, method), at = `${method} ${route.pattern}${query} ${role}`;
                    if (rolesOf(route).includes(role))
                        assert.deepEqual([res.status, res.headers.get('content-type'), res.headers.get('content-length'), res.headers.get('cache-control'), text], [404, null, '0', 'no-store', ''], at);
                    else assert.deepEqual([res.status, text], [403, ''], at);
                    assert.equal(read(), false, at);
                }
        // Who may not use it at all learns nothing about the module
        for (const role of route.roles === '*' ? [null] : ['Nobody', '', null]) assert.equal((await ask(route, '', role)).res.status, 403, `${name(route)} ${role}`);
        assert.equal((await none.ask(route, '', 'Admin')).res.status, 503, name(route));
    }
});

test('without a stored switch the module counts as the registry says; a module that is on by default is off only with "false"', async (t) => {
    const { file, ask } = server(t);
    for (const m of MODULES) setting(file!, `module.${m.key}.enabled`, 'true');
    for (const route of GATED) {
        sql(file!, 'DELETE FROM AppSettings WHERE "Key" = ?', `module.${route.module}.enabled`);
        const byDefault = MODULES.find((m) => m.key === route.module)!.enabledByDefault;
        for (const query of queries(route)) {
            const got = await ask(route, query, 'Admin');
            assert.equal(isGone(got), !byDefault, name(route) + query);
            if (route.page === true) assert.equal(got.res.status, byDefault ? 200 : 404, name(route) + query);
            if (query.includes('=Export') || query.includes('=export')) assert.equal(got.res.headers.get('content-type'), 'text/csv', route.pattern + query);
        }
        for (const [value, on] of [['True', byDefault], ['', byDefault], ['true', true], ['false', false]] as const) {
            setting(file!, `module.${route.module}.enabled`, value);
            assert.equal(isGone(await ask(route, '', 'Admin')), !on, `${name(route)} "${value}"`);
        }
        setting(file!, `module.${route.module}.enabled`, 'true');
    }
});

test('the guard and the app agree on the route of an address: it stops exactly those of a module that is off', async (t) => {
    const file = signinDb(t);
    for (const m of MODULES) setting(file, `module.${m.key}.enabled`, 'false');
    // The routes of the app, each answering with its own path, without the guard and with it
    const routes = createApp(KEY, texts, () => {}).routes.filter((r) => r.method !== 'ALL');
    const plain = new Hono(), guarded = new Hono();
    guarded.use('*', moduleGuard(accessTo(file)));
    for (const app of [plain, guarded]) for (const { method, path } of routes) app.on(method, path, (c) => c.text(`${method} ${path}`));
    const own = new Map(ROUTES.map((r) => [`${r.method} ${r.pattern.replace(/\{(\w+)(?::int)?\}(?:\.js)?/g, ':$1')}`, r]));
    let stopped = 0, passed = 0;
    for (const entry of ROUTES.filter((r) => r.extra !== true && !r.pattern.includes('{**')))
        for (const pattern of [entry.pattern, ...entry.aliases ?? []]) for (const value of ['1', '+7', '-3', '%201', '0012', '2147483648', '1.5', 'x']) {
            const path = pathOf(pattern, value).replace(/\{.*?\}/g, 'b-1');
            for (const [method, asked] of [[entry.method, path], [entry.method, `${path}?handler=x`], ...(entry.method === 'GET' ? [['HEAD', path]] : [])] as [string, string][]) {
                const ask = (app: Hono): Promise<Response> => Promise.resolve(app.request(new Request(`http://node${asked}`, { method, headers: { [ROLES_HEADER]: 'Admin' } })));
                const [want, got] = [await ask(plain), await ask(guarded)], at = `${method} ${asked}`;
                // HEAD has no text: that of the same GET
                const hit = want.status === 404 ? null : await (await Promise.resolve(plain.request(asked, { method: entry.method }))).text();
                const module = hit === null ? undefined : own.get(hit)?.module;
                // A number that is none is no address of the table; its route answers it with a 404 of its own
                const number = !pattern.includes(':int') || ['1', '+7', '-3', '%201', '0012'].includes(value);
                if (module !== undefined && number) {
                    stopped++;
                    assert.equal(module, entry.module, at);
                    assert.deepEqual([got.status, got.headers.get('cache-control')], [404, 'no-store'], at);
                } else if (hit === null) {
                    // An alias of a page: the front asks the app for the page's own address
                    assert.equal(got.status, 404, at);
                } else {
                    passed++;
                    assert.deepEqual([got.status, await got.text()], [want.status, await want.text()], at);
                }
            }
        }
    assert.ok(stopped > 500 && passed > 1_000, `${stopped} ${passed}`);
});
