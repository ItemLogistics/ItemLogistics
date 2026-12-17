// The gate of the module-off part (lib/modules.mjs): every place in src/ that asks whether a module is on is listed in
// modules.json, and every route such a place answers for has a case that is sent with the module off. Needs no server:
// node --test tests/contract/*.test.mjs
//
// modules.json holds one record per module:
//   checks  the owners of the module's checks in src/, exactly as lib/module-checks.mjs finds them; a new check fails
//           here until it is listed, which is the moment to give its route a case
//   routes  routes the module changes whose check the scan cannot tie to them: a helper method, the Public API's
//           filter, the middleware of /api/docs
//   pages   cases ("<area>/<case>") of pages that show more or less while the module is off (the menu, the tabs, a
//           section), sent with it off as they are
// The route of a check is found by routeOf (a minimal API route, or a page handler such as OnGetExportJobsCsvAsync);
// it and every route in `routes` must be covered by a case tagged with the module (`module` in cases/*.mjs) or by a
// page in `pages`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { loadCases, matchCase, readExpected, routeIndex } from './lib/cases.mjs';
import { MODULES, offArea, offPlan, readModules } from './lib/modules.mjs';
import { routeOf, scanChecks } from './lib/module-checks.mjs';

const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const routes = [...JSON.parse(read('routes.json')), ...JSON.parse(read('routes-extra.json'))];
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
            `${m.module}: the checks in src/ changed; list them in modules.json and give their routes a case (README.md)`);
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
// the module is off. Listed for the reviewer, see "Findings" in README.md.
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
