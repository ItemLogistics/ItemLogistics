// The gate of the module-off part (lib/modules.mjs): every place in src/ that asks whether a module is on is listed in
// modules.json, and every route such a place answers for has a case that is sent with the module off. Needs no server:
// node --test tests/contract/*.test.mjs
//
// modules.json holds one record per module:
//   checks  the owners of the module's checks in src/, exactly as lib/module-checks.mjs finds them; a new check fails
//           here until it is listed, which is the moment to give its route a case
//   node    the same for Node: the files under server/src that check the module (lib/node-module-checks.mjs)
//   routes  every route of Node the module changes, and those of C# whose check the scan cannot tie to them (a helper
//           method). A check in the file that registers the route is found by the scan, and the gate asks for the route here;
//           one in another file (a view, the check of an API key, a handler of a page) is added by hand
//   pages   cases ("<area>/<case>") of pages that show more or less while the module is off (the menu, the tabs, a
//           section), sent with it off as they are
// The route of a check is found by routeOf (a minimal API route, or a page handler such as OnPostKitLinkAsync);
// it and every route in `routes` must be covered by a case tagged with the module (`module` in cases/*.mjs) or by a
// page in `pages`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadCases, loadRoutes, matchCase, readExpected, routeIndex } from './lib/cases.mjs';
import { MODULES, NTFY_KINDS, ntfyOn, offArea, offPlan, pointHook, readModules, switchOff } from './lib/modules.mjs';
import { routeOf, scanChecks } from './lib/module-checks.mjs';
import { HELPERS, nodeChecksIn, nodeRouteChecks, scanNodeChecks } from './lib/node-module-checks.mjs';
import { MODULES as REGISTRY } from '../../server/src/modules/registry.ts';
import { contractRows, readSources } from '../../server/src/routes/contract-list.ts';
import { FORWARDED } from '../../server/src/routes/forwarded.ts';

const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const routes = loadRoutes();
const index = routeIndex(routes);
const routeIds = new Set(routes.map(r => `${r.method} ${r.path}`));
const modules = readModules();
const areas = await loadCases();
const byRef = new Map(areas.flatMap(({ area, cases }) => cases.map(c => [`${area}/${c.name}`, c])));
const routeOfCase = c => matchCase(index, c).route;

test('modules.json: one record per module of the app, in the run order, written as JSON.stringify(_, null, 2)', () => {
    assert.equal(read('modules.json'), `${JSON.stringify(modules, null, 2)}\n`);
    assert.deepEqual(REGISTRY.map(m => m.key).sort(), [...MODULES].sort(), 'MODULES in lib/modules.mjs and server/src/modules/registry.ts');
    assert.deepEqual(modules.map(m => m.module), MODULES);
    for (const m of modules) {
        assert.deepEqual(Object.keys(m).filter(k => k !== 'checks'), ['module', 'node', 'routes', 'pages'], m.module);
        assert.equal(new Set(m.routes).size, m.routes.length, `${m.module}: a route twice`);
        assert.equal(new Set(m.pages).size, m.pages.length, `${m.module}: a page twice`);
    }
});

// The C# half: this test, `checks` and lib/module-checks.mjs go with the last C#
test('modules.json lists every module check in src/, and only those; the modules are those of ModuleRegistry.cs', () => {
    const registry = readFileSync(new URL('../../src/InventoryStore.App/Modules/ModuleRegistry.cs', import.meta.url), 'utf8');
    const keys = [...registry.matchAll(/new ModuleDescriptor\((?:"(\w+)"|NumberTemplateService\.(ModuleKey))/g)]
        .map(m => m[1] ?? 'numbers');
    assert.deepEqual(keys.sort(), [...MODULES].sort(), 'MODULES in lib/modules.mjs and ModuleRegistry.cs');
    const found = scanChecks(MODULES);
    for (const m of modules)
        assert.deepEqual(m.checks, found[m.module] ?? [],
            `${m.module}: the checks in src/ changed; list them in modules.json and give their routes a case (modules.md)`);
    assert.deepEqual(Object.keys(found).filter(k => !MODULES.includes(k)), [], 'checks of modules the app does not have');
});

const ofNode = scanNodeChecks(contractRows(readSources(new URL('../../server/src/', import.meta.url).pathname)));

test('modules.json lists every file of Node that checks a module, and only those', () => {
    const { found, unread } = ofNode;
    for (const m of modules)
        assert.deepEqual(m.node, found[m.module] ?? [],
            `${m.module}: the files under server/src that check it changed; list them in modules.json ("node") and give their routes a case (modules.md)`);
    assert.deepEqual(Object.keys(found).filter(k => !MODULES.includes(k)), [], 'checks of modules the app does not have');
    assert.deepEqual(unread, Object.fromEntries(Object.entries(HELPERS).map(([file, h]) => [file, h.unread])),
        'checks that do not name their module: write the key as text, or add the place and its helper to HELPERS of lib/node-module-checks.mjs');
});

test('the scan of Node finds each way to ask for a module, not one in a comment, and tells what it cannot read', () => {
    const scan = (text, file = 'modules/x/routes.ts') => {
        const { checks, unread } = nodeChecksIn(file, text);
        return { keys: [...new Set(checks.map(c => c.key))].sort(), unread };
    };
    for (const [text, keys, file] of [
        ["db!.read((d) => moduleOn(d, 'cost', true)); moduleRefused(c, deps.db, 'reports'); isOn(db, 'jobs');", ['cost', 'jobs', 'reports']],
        ["moduleOn(this.db(), 'cost'); moduleRefused(c, open(a, ')'), 'kits'); isOn(\n  db,\n  `sds`,\n);", ['cost', 'kits', 'sds']],
        ['moduleOn(db, "cost")', ['cost']],
        ["ctx.modules['kits'] === true && modules.sds && ctx.modules?.jobs && modules?.['cost'] && modules![\"api\"];", ['api', 'cost', 'jobs', 'kits', 'sds']],
        ["enabledMap(db)['cost'] && enabledMap(open(db)).kits;", ['cost', 'kits']],
        ["const { kits, jobs: on, sds = false } = ctx.modules; if (kits) x();", ['jobs', 'kits', 'sds']],
        ["const { cost } = db.read((d) => enabledMap(d));", ['cost']],
        ["const { modules: { kits } } = ctx; const f = ({ modules: { jobs } }: Ctx) => jobs; const g = ({ api }: ModuleMap) => api;", ['api', 'jobs', 'kits']],
        ["setting(db, 'module.email.enabled');", ['email']],
        ["import { isOn, takeMany } from '../../stock/numbers.ts';\nconst t = isOn(this.db) ? 1 : 0;", ['numbers']],
        ["// moduleOn(d, 'cost')\n/* modules['kits'] */ import x from '../modules/api.ts'; asset('/js/settings-modules.js');", []],
        ['export function view({ t, modules: { kits, jobs = false } }: PageContext): Html { return kits ? a : b; }', ['jobs', 'kits']],
        ["const { modules } = ctx; f({ modules: { a, b: 1 } }, { ...ctx.modules }); const g = (modules: ModuleMap) => modules;", []],
        // Objects and types, not patterns
        ['if (f({ modules: map })) { g(late ? { modules: map } : null, { modules: { a: 1 } }); }', []],
        ["const g = (ctx: { modules: ModuleMap }, modules: PageContext['modules']): { modules: ModuleMap } => ({ modules: ctx.modules });", []],
        ["f({ modules: enabledMap(db) }); const modules = db.read((d) => enabledMap(d));", []],
        ["const jobs = whileOn('jobs', body);", ['jobs'], 'modules/stock/read-routes.ts'],
        ["{ method: 'GET', pattern: '/x', roles: null, module: 'reports' }", ['reports'], 'routes/forwarded.ts'],
    ]) assert.deepEqual(scan(text, file), { keys, unread: [] }, text);
    for (const [text, unread, file] of [
        ['moduleOn(open(db), key)', ['moduleOn(open(db), key)']],
        ['moduleRefused(c, db, module)', ['moduleRefused(c, db, module)']],
        ["isOn(db, late ? 'jobs' : 'kits')", ["isOn(db, late ? 'jobs' : 'kits')"]],
        ['modules[key] === true', ['modules[key]']],
        ['enabledMap(db)[key]', ['enabledMap(db)[key]']],
        ['Object.entries(enabledMap(db))', ['enabledMap(db)']],
        ['const all = enabledMap(db);', ['enabledMap(db)']],
        ['const all = ctx.modules;', ['modules']],
        ['const { modules: all } = ctx;', ['modules: all']],
        ["export function view({ modules: on, t }: PageContext): Html { return on['kits'] === true ? a : b; }", ['modules: on']],
        ['const f = ({ modules: on }: PageContext) => on.kits === true;', ['modules: on']],
        ['async function f(c: Context, { ctx: { modules: on = none } }: Parts) { return on.kits; }', ['modules: on']],
        ['list.map(({ modules: on }) => on.kits); const page = { view({ modules: all }) { return all.kits; } };', ['modules: all', 'modules: on']],
        ['for (const { modules: on } of list) f(on); ({ modules: all } = ctx);', ['modules: all', 'modules: on']],
        ["const show = (on: Readonly<Record<string, boolean>>) => on['kits'] === true; show(ctx.modules);", ['on: Readonly<Record<string, boolean>>']],
        ["const show = (on: PageContext['modules']) => on.kits;", ["['modules']"]],
        ['let on; on = ctx.modules; f({ all: ctx.modules });', ['all: ctx.modules', 'on = ctx.modules']],
        ['const { kits: _, ...rest } = ctx.modules;', ['...rest']],
        ['const f = (all: ModuleMap) => all;', ['all: ModuleMap']],
        ["import { moduleOn as on } from '../lib/settings.ts'; const ask = isOn;", ['isOn', 'moduleOn as on']],
        ['setting(db, `module.${key}.enabled`)', ['`module.${key}.enabled`']],
        ["setting(db, 'module.' + key + '.enabled')", ["'module.' +"]],
        // A second helper beside the known one
        ["const a = (m) => moduleOn(d, module); const gate = (m) => moduleOn(d, m); whileOn(m, body);",
            ['moduleOn(d, m)', 'moduleOn(d, module)', 'whileOn(m, body)'], 'modules/stock/read-routes.ts'],
    ]) assert.deepEqual(scan(text, file).unread, unread, text);
});

test('the scan of Node ties a check to the routes that use it, also through a helper of the file, and tells one it cannot tie', () => {
    const source = `const PAGE = '/Things';
        const text = \`(\${name}{\`; const odd = /[({]/;
        const ready = (d: Db): boolean => isOn(d, 'email');
        async function page(c: Context): Promise<{ a: number }> {
            const on = ready(d);
            return on;
        }
        const unused = (d: Db): boolean => isOn(d, 'sds');
        export function registerThings(app: Hono): void {
            const moduleOff = (c: Context): Response | null => (moduleOn(open(), 'cost') ? null : empty(c, 404));
            const { answer } = { answer: () => moduleOff(c) };
            const ofItem = (path: string, body: Body): void => void app.get(path, (c) => body(c));
            app.get('/api/things', (c) => { const off = moduleOff(c); return off; });
            app.post('/api/things', (c) => { const off = null; return x.moduleOff ?? off; });
            app.put('/api/things/:id', (c) => ok(c, { ...answer() }));
            ofItem('/api/things/:id', (c, id) => (isOn(d, 'kits') ? id : null));
            for (const action of ['a', 'b']) app.post(\`/api/things/:id/\${action}\`, (c) => isOn(d, 'jobs'));
            app.get(PAGE, page);
        }`;
    const row = r => { const [method, path] = r.split(' '); return { method, path }; };
    const { tied, loose } = nodeRouteChecks('modules/x/routes.ts', source, ['GET /api/things', 'POST /api/things', 'PUT /api/things/{id:int}',
        'GET /api/things/{id:int}', 'POST /api/things/{id:int}/a', 'GET /Things'].map(row));
    assert.deepEqual(tied.map(t => `${t.key}: ${t.route}`), ['cost: GET /api/things', 'cost: PUT /api/things/{id:int}',
        'kits: GET /api/things/{id:int}', 'jobs: POST /api/things/{id:int}/a', 'email: GET /Things']);
    assert.deepEqual(loose, ['sds']);
});

test('a route of Node whose handler checks a module, or that has one in the route table, is listed in "routes"', () => {
    const { routes: tied, loose } = ofNode;
    const listed = new Map(modules.map(m => [m.module, m.routes]));
    const problems = loose.map(({ key, file }) => `${key}: no route of server/src/${file} reaches its check: tie it to one, or move it to another file`);
    for (const { key, route, file } of tied)
        if (!listed.get(key)?.includes(route)) problems.push(`${key}: ${route} checks the module in server/src/${file}, list it in "routes"`);
    for (const r of FORWARDED.filter(r => r.module))
        for (const path of [r.pattern, ...r.aliases ?? []])
            if (!listed.get(r.module)?.includes(`${r.method} ${path}`)) problems.push(`${r.module}: ${r.method} ${path} has the module in the route table, list it in "routes"`);
    assert.deepEqual(problems, []);
    assert.ok(tied.length >= 40, `only ${tied.length} routes with a check found`);
});

test('every route a module changes has a case that is sent with the module off', () => {
    const problems = [];
    for (const { module, checks, routes: listed, pages } of modules) {
        const covered = new Set();
        for (const c of areas.flatMap(a => a.cases).filter(c => c.module === module)) covered.add(routeOfCase(c));
        for (const ref of pages) {
            const c = byRef.get(ref);
            if (!c) problems.push(`${module}: the page ${ref} is no case`);
            else if (c.module === module) problems.push(`${module}: ${ref} is tagged with the module, it is no page to list`);
            else covered.add(routeOfCase(c));
        }
        const derived = checks.map(routeOf).filter(Boolean);
        for (const r of listed)
            if (derived.includes(r)) problems.push(`${module}: ${r} is found by the scan, remove it from "routes"`);
        for (const r of new Set([...derived, ...listed])) {
            if (!routeIds.has(r)) problems.push(`${module}: ${r} is no route in routes.json or routes-extra.json`);
            else if (!covered.has(r)) problems.push(`${module}: ${r} has no case tagged "${module}" and no page in modules.json`);
        }
    }
    assert.deepEqual(problems, []);
});

// The routes whose cases are tagged with a module but whose handler does not check it: they answer the same while
// the module is off. Listed for the reviewer, see modules.md.
test('tagged routes that do not check their module are listed', t => {
    for (const { module, checks, routes: listed } of modules) {
        const checked = new Set([...checks.map(routeOf).filter(Boolean), ...listed]);
        const loose = new Set(areas.flatMap(a => a.cases).filter(c => c.module === module).map(routeOfCase)
            .filter(r => !checked.has(r)));
        for (const r of [...loose].sort()) t.diagnostic(`${module}: ${r} does not check the module`);
    }
});

test('expected/modules-off-*.json: one file per module, one record per line, exactly the keys of the run', () => {
    const files = readdirSync(new URL('expected/', import.meta.url)).filter(f => f.startsWith('modules-off-')).sort();
    assert.deepEqual(files, MODULES.map(m => `${offArea(m)}.json`).sort());
    for (const { area, runs } of offPlan(areas, modules)) {
        const name = `expected/${area}.json`;
        const all = read(name).split('\n');
        assert.equal(all[0], '{', `${name}: first line`);
        assert.deepEqual(all.slice(-2), ['}', ''], `${name}: ends with "}" and a line break`);
        const recorded = readExpected(area);
        assert.equal(all.length - 3, Object.keys(recorded).length, `${name}: one record per line`);
        assert.ok(all.length < 500, `${name}: ${all.length} lines, split the module's cases`);
        assert.deepEqual(Object.keys(recorded), runs.map(r => r.key), `${name} has the keys of the run in order (run.sh record)`);
    }
});

// A data folder with the AppSettings and WebhookEndpoints of the app (m0001), for the settings the harness writes
function withSettings(work) {
    const dir = mkdtempSync(join(tmpdir(), 'modules-'));
    const db = new DatabaseSync(join(dir, 'inventory-dev.db'));
    try {
        db.exec(`CREATE TABLE "AppSettings" ("Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, "Key" TEXT NOT NULL,
            "Value" TEXT NULL, "UpdatedAt" TEXT NOT NULL);
            CREATE TABLE "WebhookEndpoints" ("Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, "Url" TEXT NOT NULL);
            INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.kits.enabled', 'true', 'seed'), ('site', 'x', 'seed');
            INSERT INTO WebhookEndpoints (Url) VALUES ('http://dead.invalid/hook');`);
        const state = () => ({
            rows: db.prepare('SELECT * FROM AppSettings ORDER BY Id').all().map(r => ({ ...r })),
            seq: db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'AppSettings'").get().seq,
        });
        work({ dir, db, state });
    } finally {
        db.close();
        rmSync(dir, { recursive: true, force: true });
    }
}

test('ntfyOn: the server, topic, token and every kind on; the restore removes them and puts the id counter back', () => {
    withSettings(({ dir, db, state }) => {
        const seeded = state();
        const restore = ntfyOn(dir, { server: 'http://127.0.0.1:1', topic: 't', token: 'k' });
        const on = Object.fromEntries(db.prepare("SELECT Key, Value FROM AppSettings WHERE Key LIKE 'ntfy.%'").all().map(r => [r.Key, r.Value]));
        assert.deepEqual(on, {
            'ntfy.server': 'http://127.0.0.1:1', 'ntfy.topic': 't', 'ntfy.token': 'k',
            ...Object.fromEntries(NTFY_KINDS.map(kind => [`ntfy.notify.${kind}`, 'true'])),
        });
        assert.equal(state().seq, seeded.seq + 3 + NTFY_KINDS.length);
        restore();
        assert.deepEqual(state(), seeded);
        db.exec("INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('later', 'y', 'seed')");
        assert.equal(db.prepare("SELECT Id FROM AppSettings WHERE Key = 'later'").get().Id, seeded.seq + 1, 'no gap in the ids');
    });
});

test('switchOff and ntfyOn: an existing row gets its old value back; a failing write leaves no row of the call', () => {
    withSettings(({ dir, db, state }) => {
        const seeded = state();
        const restore = switchOff(dir, 'kits');
        assert.equal(db.prepare("SELECT Value FROM AppSettings WHERE Key = 'module.kits.enabled'").get().Value, 'false');
        restore();
        assert.deepEqual(state(), seeded);
        db.exec(`CREATE TRIGGER refuse BEFORE INSERT ON AppSettings WHEN NEW.Key = 'ntfy.notify.lost'
            BEGIN SELECT RAISE(ABORT, 'refused'); END`);
        assert.throws(() => ntfyOn(dir, { server: 's', topic: 't', token: 'k' }), /refused/);
        assert.deepEqual(state(), seeded, 'all keys or none');
    });
});

test('pointHook: the endpoint gets the address and its own back; an unknown endpoint throws', () => {
    withSettings(({ dir, db }) => {
        const url = () => db.prepare('SELECT Url FROM WebhookEndpoints WHERE Id = 1').get().Url;
        const restore = pointHook(dir, 1, 'http://127.0.0.1:1/hook');
        assert.equal(url(), 'http://127.0.0.1:1/hook');
        restore();
        assert.equal(url(), 'http://dead.invalid/hook');
        assert.throws(() => pointHook(dir, 2, 'x'), /no webhook endpoint 2/);
    });
});
