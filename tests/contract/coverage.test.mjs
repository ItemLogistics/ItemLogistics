// The coverage gate of the contract test: every route in routes.json and routes-extra.json has a case in cases/*.mjs
// or an entry in skip.json with a reason. A skip entry for a route that has a case or for no route at all fails, and
// so does a case that matches no route, so the lists cannot go stale. Needs no server:
// node --test tests/contract/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { IDENTITIES } from './lib/identities.mjs';
import { LANGS, expand, loadCases, matchCase, loadRoutes, readExpected, routeIndex } from './lib/cases.mjs';
import { MODULES } from './lib/modules.mjs';
import { HEADER_CASES, headerRuns } from './lib/headers.mjs';
import { FIRST_RUN_ASSETS, PART_DIRS, referencedParts, wantedParts } from './lib/fingerprint.mjs';
import changes from './changes.mjs';

const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const id = (method, path) => `${method} ${path}`;

// One record per line between the opening and the closing bracket, so a diff shows whole records.
function lines(name, open, close) {
    const all = read(name).split('\n');
    assert.equal(all[0], open, `${name}: first line`);
    assert.deepEqual(all.slice(-2), [close, ''], `${name}: ends with "${close}" and a line break`);
    const body = all.slice(1, -2);
    body.forEach((line, i) => assert.ok(i === body.length - 1 ? !line.endsWith(',') : line.endsWith(','),
        `${name}:${i + 2}: one record per line, separated by commas`));
    return body.length;
}

const routes = loadRoutes();
// Every path a route answers on (handler and aliases included) leads to the route; see routeIndex in lib/cases.mjs.
const index = routeIndex(routes);

const areas = await loadCases();
const covered = new Map(); // route -> the cases that cover it
for (const { area, cases } of areas)
    for (const c of cases) {
        const { route } = matchCase(index, c);
        if (route) covered.set(route, [...(covered.get(route) ?? []), `${area}/${c.name}`]);
    }

test('skip.json: one record per line, sorted like routes.json, each with a reason', () => {
    const skip = JSON.parse(read('skip.json'));
    assert.equal(lines('skip.json', '[', ']'), skip.length);
    for (let i = 0; i < skip.length; i++) {
        const s = skip[i];
        assert.deepEqual(Object.keys(s), ['method', 'path', 'reason'], `skip.json:${i + 2}`);
        assert.ok(typeof s.reason === 'string' && s.reason.trim().length > 0, `${id(s.method, s.path)}: a reason`);
        if (i > 0) {
            const p = skip[i - 1];
            assert.ok((compare(p.path, s.path) || compare(p.method, s.method)) < 0,
                `skip.json: ${id(s.method, s.path)} must come after ${id(p.method, p.path)}, once`);
        }
    }
});

test('cases: well formed and each on a route of the app', () => {
    for (const { area, cases } of areas) {
        const names = new Set();
        for (const c of cases) {
            const at = `cases/${area}.mjs: ${c.name}`;
            assert.match(c.name ?? '', /^[a-z0-9][a-z0-9-]*$/, `${at}: name (lower case, digits, "-")`);
            assert.ok(!names.has(c.name), `${at}: the name is used twice`);
            names.add(c.name);
            assert.match(c.path ?? '', /^\//, `${at}: path`);
            for (const i of c.identities ?? []) assert.ok(IDENTITIES.includes(i), `${at}: unknown identity ${i}`);
            for (const l of c.langs ?? []) assert.ok(LANGS.includes(l), `${at}: unknown language ${l}`);
            assert.ok(c.statusOnly === undefined || typeof c.statusOnly === 'boolean', `${at}: statusOnly is true or false`);
            assert.ok(c.csrf === undefined || typeof c.csrf === 'boolean', `${at}: csrf is true or false`);
            assert.ok(c.partial === undefined || (typeof c.partial === 'string' && c.partial.trim().length > 0),
                `${at}: partial is a reason`);
            assert.ok(!(c.form && c.json !== undefined), `${at}: form or json, not both`);
            assert.ok(c.module === undefined || MODULES.includes(c.module), `${at}: unknown module ${c.module}`);
            assert.ok(c.offOnly === undefined || (c.offOnly === true && c.module), `${at}: offOnly is true, with a module`);
            assert.ok(c.bytes === undefined || (c.bytes === true && c.method === 'GET' && !c.statusOnly && !c.fingerprint),
                `${at}: bytes is true, on a GET, without statusOnly or fingerprint`);
            assert.ok(c.firstBytes === undefined || (Number.isInteger(c.firstBytes) && c.firstBytes > 0 && c.method === 'GET'
                && !c.bytes && !c.statusOnly && !c.fingerprint), `${at}: firstBytes is a count, on a GET, alone`);
            assert.ok(c.maskColumns === undefined || (c.bytes && Array.isArray(c.maskColumns) && c.maskColumns.length > 0
                && c.maskColumns.every(n => typeof n === 'string')), `${at}: maskColumns is a list of column names, with bytes`);
            assert.ok(c.lenient === undefined || (c.lenient === true && c.route), `${at}: lenient is true, with a route`);
            assert.ok(expand(c, true).length > 0, `${at}: no identity or language left`);
            const { error } = matchCase(index, c);
            assert.ok(!error, `${at}: ${error}`);
        }
    }
});

test('every route has a case or a reason in skip.json, and skip.json lists only such routes', () => {
    const skip = JSON.parse(read('skip.json')).map(s => id(s.method, s.path));
    const canonical = new Set(routes.map(r => id(r.method, r.path)));
    const skipped = new Set(skip);
    const problems = [];
    for (const s of skip) {
        if (!canonical.has(s)) problems.push(`skip.json: ${s} is no route of the app (anymore)`);
        else if (covered.has(s)) problems.push(`skip.json: ${s} has a case now (${covered.get(s).join(', ')}), remove it here`);
    }
    for (const r of canonical)
        if (!covered.has(r) && !skipped.has(r)) problems.push(`${r}: neither a case nor an entry in skip.json`);
    assert.deepEqual(problems, []);
});

// The module-off records (expected/modules-off-*.json) are checked in modules.test.mjs, those of phase B
// (expected/writes-*.json) in writes.test.mjs, the header records (expected/headers.json), the asset versions
// (expected/assets.json), the first-run page (expected/first-run.json) and the fingerprint parts below.
const OWN_FILES = ['assets.json', 'first-run.json', 'headers.json', 'hosting.json'];
test('expected/: one file per case file, one record per line, exactly the keys the cases ask for', () => {
    const files = readdirSync(new URL('expected/', import.meta.url))
        .filter(f => f.endsWith('.json') && !f.startsWith('modules-off-') && !f.startsWith('writes-') && !OWN_FILES.includes(f)).sort();
    assert.deepEqual(files, areas.map(a => `${a.area}.json`), 'expected/ and cases/ hold the same areas');
    for (const { area, cases } of areas) {
        const recorded = readExpected(area);
        assert.equal(lines(`expected/${area}.json`, '{', '}'), Object.keys(recorded).length, `expected/${area}.json`);
        assert.deepEqual(Object.keys(recorded), cases.flatMap(c => expand(c).map(k => k.key)),
            `expected/${area}.json has the keys of cases/${area}.mjs in run order (tests/contract/run.sh record)`);
    }
});

// The routes covered in part only (see "partial" in lib/cases.mjs), listed in the test output for the later steps.
test('partial routes are listed with their reasons', t => {
    const partial = new Map();
    for (const { area, cases } of areas)
        for (const c of cases.filter(c => c.partial)) {
            const { route } = matchCase(index, c);
            partial.set(route, [...new Set([...(partial.get(route) ?? []), c.partial])]);
        }
    for (const [route, reasons] of [...partial].sort()) t.diagnostic(`${route}: ${reasons.join('; ')}`);
    for (const route of partial.keys()) assert.ok(covered.has(route), route);
});

test('expected/headers.json: one record per line, exactly the keys of lib/headers.mjs, each on a route', () => {
    const recorded = readExpected('headers');
    assert.equal(lines('expected/headers.json', '{', '}'), Object.keys(recorded).length);
    assert.deepEqual(Object.keys(recorded), headerRuns().map(r => r.key), 'tests/contract/run.sh record');
    for (const c of HEADER_CASES) assert.ok(matchCase(index, { method: 'GET', ...c }).route, `${c.name}: ${c.path} matches no route`);
});

test('expected/assets.json and first-run.json: one record per line; assets: a version per path, sorted', () => {
    const assets = readExpected('assets');
    assert.equal(lines('expected/assets.json', '{', '}'), Object.keys(assets).length);
    assert.deepEqual(Object.keys(assets), Object.keys(assets).sort(compare));
    for (const [path, version] of Object.entries(assets)) assert.ok(path.startsWith('/') && /^[A-Za-z0-9_-]+$/.test(version), path);
    const firstRun = readExpected('first-run');
    assert.equal(lines('expected/first-run.json', '{', '}'), Object.keys(firstRun).length);
    assert.deepEqual(Object.keys(firstRun), ['setup|anonymous|en', 'setup|anonymous|de', 'setup-headers|anonymous|en', FIRST_RUN_ASSETS]);
});

// The part files of the fingerprints (lib/fingerprint.mjs): every one a record names exists, and every file is named
// by a record or by the new answer of an intended change (changes.mjs; run.sh record removes the others).
test('expected/shells/ and expected/fragments/: exactly the parts the records and the intended changes name', () => {
    const named = wantedParts();
    assert.deepEqual([...referencedParts(changes)].filter(n => !named.has(n)), [], 'named by an entry in a form handMadeParts does not find');
    const files = PART_DIRS.flatMap(dir => readdirSync(new URL(`expected/${dir}/`, import.meta.url)).map(f => `${dir}/${f}`));
    assert.deepEqual(files.filter(f => !f.endsWith('.txt')), [], 'only .txt files');
    const present = new Set(files.map(f => f.replace(/\.txt$/, '')));
    assert.deepEqual([...named].filter(n => !present.has(n)).sort(), [], 'named by a record, but missing');
    assert.deepEqual([...present].filter(n => !named.has(n)).sort(), [], 'named by no record');
});
