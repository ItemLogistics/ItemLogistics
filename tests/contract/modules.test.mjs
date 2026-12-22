// The gate of the module-off part (lib/modules.mjs): every place in src/ that asks whether a module is on is listed in
// modules.json, and every route such a place answers for has a case that is sent with the module off. Needs no server:
// node --test tests/contract/*.test.mjs
//
// modules.json holds one record per module:
//   checks  the owners of the module's checks in src/, exactly as lib/module-checks.mjs finds them; a new check fails
//           here until it is listed, which is the moment to give its route a case
//   routes  routes the module changes whose check the scan cannot tie to them: a helper method, the middleware of
//           /api/docs, a route Node answers or checks (its check is in server/src, which the scan does not read: the
//           webhook test of #65 step 6c, the webhook endpoints of step 6d, the vendors, costs and forecast of step 7e,
//           the API keys and the Public API of step 7h, the Reports page and its export of step 9, the
//           Clients page and the Terminal of step 10f)
//   pages   cases ("<area>/<case>") of pages that show more or less while the module is off (the menu, the tabs, a
//           section), sent with it off as they are
// The route of a check is found by routeOf (a minimal API route, or a page handler such as OnPostCreateItemAsync);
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
    const registry = readFileSync(new URL('../../src/InventoryStore.App/Modules/ModuleRegistry.cs', import.meta.url), 'utf8');
    const keys = [...registry.matchAll(/new ModuleDescriptor\((?:"(\w+)"|NumberTemplateService\.(ModuleKey))/g)]
        .map(m => m[1] ?? 'numbers');
    assert.deepEqual([...keys].sort(), [...MODULES].sort(), 'MODULES in lib/modules.mjs and ModuleRegistry.cs');
    assert.deepEqual(modules.map(m => m.module), MODULES);
    for (const m of modules) {
        assert.deepEqual(Object.keys(m), ['module', 'checks', 'routes', 'pages'], m.module);
        assert.deepEqual(m.checks, [...m.checks].sort(), `${m.module}: checks sorted`);
        assert.equal(new Set(m.routes).size, m.routes.length, `${m.module}: a route twice`);
        assert.equal(new Set(m.pages).size, m.pages.length, `${m.module}: a page twice`);
    }
});

test('modules.json lists every module check in src/, and only those', () => {
    const found = scanChecks(MODULES);
    for (const m of modules)
        assert.deepEqual(m.checks, found[m.module] ?? [],
            `${m.module}: the checks in src/ changed; list them in modules.json and give their routes a case (modules.md)`);
    assert.deepEqual(Object.keys(found).filter(k => !MODULES.includes(k)), [], 'checks of modules the app does not have');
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
