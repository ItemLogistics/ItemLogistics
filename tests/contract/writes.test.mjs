// The static gates of phase B (lib/writes.mjs), without a server: the write cases are well formed and each on a route,
// a case names every earlier case it needs in after, expected/writes-*.json holds exactly their keys, every unsafe
// /api route and every page post has a write case or a reason in NO_WRITE_CASE, as do the GET routes that write, and
// the writes that end a sign-in run in the last areas.
// node --test tests/contract/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { IDENTITIES } from './lib/identities.mjs';
import { LANGS, loadCases, loadRoutes, matchCase, refusedBy, readExpected, routeIndex } from './lib/cases.mjs';
import { MODULES } from './lib/modules.mjs';
import { CHECKS, DIRECT_AREAS, LAST_AREAS, NO_WRITE_CASE, PHASE_L_AREAS, SESSION_ENDING, WRITE_AREAS, WRITING_GETS, caseHeaders, loadWrites,
    numberLexemes, phaseAreas, writeKey, writesArea } from './lib/writes.mjs';
import { labelCases } from './lib/write-ids.mjs';
import { PAGE_USERS } from './lib/page-fixtures.mjs';
import { DATA_USERS } from './lib/data-fixtures.mjs';

const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const routes = loadRoutes();
const index = routeIndex(routes);
const areas = await loadWrites();
const METHODS = ['GET', 'POST', 'PUT', 'DELETE'];
// A path that names a row of an earlier case (<case:Table:n>), with an id in its place
const sample = c => ({ ...c, path: c.path.replace(/<[^>]+>/g, '1') });
// The texts of a case that may name rows of earlier cases: the path, the form values and those of the json
const named = c => [c.path, ...Object.values(c.form ?? {}), ...(typeof c.json === 'object' ? Object.values(c.json ?? {}) : [])].flatMap(labelCases);
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

const covered = new Map(); // route -> write cases
for (const { area, cases } of areas)
    for (const c of cases) {
        const { route } = matchCase(index, sample(c));
        if (route) covered.set(route, [...(covered.get(route) ?? []), `${area}/${c.name}`]);
    }

test('writes/: one file per area of WRITE_AREAS', () => {
    const files = readdirSync(new URL('writes/', import.meta.url)).filter(f => f.endsWith('.mjs')).map(f => f.slice(0, -4)).sort();
    assert.deepEqual(files, [...WRITE_AREAS].sort());
});

test('write cases: well formed, unique and each on a route of the app', () => {
    for (const { area, cases } of areas) {
        const keys = new Set();
        for (const c of cases) {
            const at = `writes/${area}.mjs: ${c.name}`;
            assert.match(c.name ?? '', /^[a-z0-9][a-z0-9-]*$/, `${at}: name`);
            assert.ok(!keys.has(writeKey(c)), `${at}: the key is used twice`);
            keys.add(writeKey(c));
            assert.match(c.path ?? '', /^\//, `${at}: path`);
            assert.ok(METHODS.includes(c.method), `${at}: method ${c.method}`);
            assert.ok(IDENTITIES.includes(c.identity) || PAGE_USERS.includes(c.identity) || c.identity in DATA_USERS,
                `${at}: unknown identity ${c.identity}`);
            assert.ok(c.fingerprint === undefined || c.fingerprint === true || isObject(c.fingerprint), `${at}: fingerprint`);
            assert.ok(c.bytes === undefined || (c.bytes === true && c.method === 'GET' && !c.statusOnly && !c.fingerprint),
                `${at}: bytes is true, on a GET, without statusOnly or fingerprint`);
            assert.ok(c.maskColumns === undefined || (c.bytes && Array.isArray(c.maskColumns) && c.maskColumns.length > 0
                && c.maskColumns.every(n => typeof n === 'string')), `${at}: maskColumns is a list of column names, with bytes`);
            assert.ok(c.keepHeaders === undefined || (c.keepHeaders === true && c.method === 'GET' && c.identity === 'anonymous'),
                `${at}: keepHeaders is true, on an anonymous GET`);
            assert.ok(c.times === undefined || (c.times === true && c.method === 'GET'), `${at}: times is true, on a GET`);
            assert.ok(LANGS.includes(c.lang), `${at}: unknown language ${c.lang}`);
            assert.ok(!(c.form && c.json !== undefined), `${at}: form or json, not both`);
            assert.ok(c.moduleOff === undefined || MODULES.includes(c.moduleOff), `${at}: unknown module ${c.moduleOff}`);
            assert.ok(c.webhook === undefined || (Number.isInteger(c.webhook) && c.webhook >= 0), `${at}: webhook is a count`);
            assert.ok(c.push === undefined || (Number.isInteger(c.push) && c.push >= 0), `${at}: push is a count`);
            assert.ok(c.ntfy === undefined || (c.ntfy === true && c.push !== undefined), `${at}: ntfy is true, with push`);
            assert.ok(c.pointHook === undefined || (Number.isInteger(c.pointHook) && c.webhook !== undefined),
                `${at}: pointHook is an endpoint id, with webhook`);
            if (typeof c.json === 'function') assert.equal(typeof c.json({ hook: 'http://127.0.0.1:1/hook' }), 'object', at);
            assert.ok(c.verify === undefined || c.verify in CHECKS, `${at}: unknown check ${c.verify}`);
            assert.ok(c.cleanup === undefined || (c.cleanup === true && c.after.length > 0), `${at}: cleanup is true, with after`);
            assert.ok(c.idTable === undefined || /^[A-Z]\w+$/.test(c.idTable), `${at}: idTable`);
            assert.ok(c.form === undefined || (isObject(c.form) && Object.values(c.form).every(v => typeof v === 'string')),
                `${at}: form holds texts`);
            assert.ok(c.files === undefined || typeof c.files === 'function' || (isObject(c.files)
                && Object.entries(c.files).every(([field, f]) => (f.name || field === 'body') && f.type && f.content !== undefined)), `${at}: files`);
            assert.ok(c.files === undefined || c.json === undefined, `${at}: files go with a form, not json`);
            assert.ok(c.show === undefined || /^\//.test(c.show), `${at}: show is a path`);
            assert.ok(c.user === undefined || /^p-[a-z0-9-]+$/.test(c.user), `${at}: user`);
            assert.ok(c.watch === undefined || (c.watch === true && PAGE_USERS.includes(c.user)), `${at}: watch needs a seeded user`);
            assert.ok(c.renew === undefined || (c.renew === true && PAGE_USERS.includes(c.identity)), `${at}: renew needs a jar of its own`);
            assert.ok(c.password === undefined || (typeof c.password === 'string' && c.user), `${at}: password needs user`);
            assert.ok(c.ignore === undefined || (isObject(c.ignore) && Object.values(c.ignore).every(Array.isArray)), `${at}: ignore`);
            assert.ok(c.secrets === undefined || (isObject(c.secrets) && Object.values(c.secrets).every(v => typeof v === 'string')),
                `${at}: secrets`);
            assert.ok(c.headers === undefined || c.identity === 'anonymous', `${at}: headers only with identity anonymous`);
            assert.ok(c.headers === undefined || (isObject(c.headers) && Object.values(c.headers).every(v => typeof v === 'string'))
                || (Array.isArray(c.headers) && c.headers.length > 0
                    && c.headers.every(p => Array.isArray(p) && p.length === 2 && p.every(v => typeof v === 'string'))),
                `${at}: headers is an object of texts or a list of [name, value] texts`);
            assert.ok(c.setting === undefined || (isObject(c.setting) && Object.keys(c.setting).length > 0
                && Object.values(c.setting).every(v => typeof v === 'string')), `${at}: setting holds texts`);
            assert.ok(c.exactNumbers === undefined || (c.exactNumbers === true && !c.statusOnly), `${at}: exactNumbers is true, with a body`);
            assert.ok(c.text === undefined || (typeof c.text === 'string' && c.form === undefined && c.json === undefined && !c.files),
                `${at}: text is a raw body, without form, json or files`);
            assert.ok(c.type === undefined || (c.text !== undefined && (c.type === null || typeof c.type === 'string')),
                `${at}: type goes with text`);
            const { error } = matchCase(index, sample(c));
            assert.ok(!error, `${at}: ${error}`);
        }
    }
});

test('write cases: names unique over all areas (they name the rows a case added), after names only earlier cases of the area', () => {
    const all = areas.flatMap(a => a.cases.map(c => c.name));
    assert.deepEqual(all.filter((n, i) => all.indexOf(n) !== i), [], 'names used twice');
    for (const { area, cases } of areas) {
        const needs = new Map(); // case -> every case it needs, also through the ones it names
        for (const c of cases) {
            const at = `writes/${area}.mjs: ${c.name}`;
            for (const name of c.after) assert.ok(needs.has(name), `${at}: after ${name}, which is no earlier case of the area`);
            const all = new Set(c.after.flatMap(name => [name, ...(needs.get(name) ?? [])]));
            for (const name of named(c))
                assert.ok(all.has(name), `${at}: the path, form or json names a row of ${name}, so after must name it (or a case after it)`);
            needs.set(c.name, all);
        }
    }
});

test('expected/writes-*.json: one per area, one record per line, under 500 lines, exactly the keys of the cases', () => {
    const files = readdirSync(new URL('expected/', import.meta.url)).filter(f => f.startsWith('writes-')).sort();
    assert.deepEqual(files, areas.map(a => `${writesArea(a.area)}.json`).sort());
    for (const { area, cases } of areas) {
        const name = `expected/${writesArea(area)}.json`;
        const lines = read(name).split('\n');
        assert.ok(lines.length <= 500, `${name}: ${lines.length} lines`);
        assert.equal(lines[0], '{', name);
        assert.deepEqual(lines.slice(-2), ['}', ''], name);
        assert.deepEqual(Object.keys(readExpected(writesArea(area))), cases.map(writeKey),
            `${name} has the keys of writes/${area}.mjs in run order (tests/contract/run.sh record)`);
    }
});

test('every unsafe /api route and every page post has a write case or a reason in NO_WRITE_CASE, and so do the GET routes that write', () => {
    const problems = [];
    const unsafe = routes.filter(r => !['GET', 'HEAD'].includes(r.method)).map(r => `${r.method} ${r.path}`);
    for (const r of [...unsafe, ...WRITING_GETS])
        if (!covered.has(r) && !NO_WRITE_CASE[r]) problems.push(`${r}: neither a write case nor a reason in NO_WRITE_CASE`);
    for (const r of Object.keys(NO_WRITE_CASE)) {
        if (!unsafe.includes(r)) problems.push(`NO_WRITE_CASE: ${r} is no unsafe route (anymore)`);
        if (covered.has(r)) problems.push(`NO_WRITE_CASE: ${r} has a write case (${covered.get(r).join(', ')}), remove it there`);
    }
    for (const r of WRITING_GETS) if (!routes.some(x => `${x.method} ${x.path}` === r)) problems.push(`WRITING_GETS: ${r} is no route`);
    assert.deepEqual(problems, []);
});

// #65 step 11: every form of Settings is on record without any field, sent by a role that may use it, in phase A where it
// writes nothing, else as a write case, and in phase A sent by every role it refuses. The locations have their own page
// for that from step 10 on.
const LOCATION_FORMS = ['CreateLocation', 'RenameLocation', 'DeleteLocation', 'SetItemLocation'];
test('every POST handler of Settings has a case without any field, and one for the roles below Admin', async () => {
    const phaseA = (await loadCases()).flatMap(a => a.cases), all = [...phaseA, ...areas.flatMap(a => a.cases)];
    const handlers = routes.filter(r => r.method === 'POST' && r.path.startsWith('/Settings?handler=')).map(r => r.path.split('=')[1]);
    assert.ok(handlers.length > 20);
    const of = (list, handler) => list.filter(c => c.method === 'POST' && c.path === `/Settings?handler=${handler}`);
    const problems = handlers.filter(h => !LOCATION_FORMS.includes(h)).flatMap(h => {
        const empty = of(all, h).some(c => c.form && !c.files && c.csrf !== false && !Object.keys(c.form).length
            && (c.identity ? c.identity === 'admin' : (c.identities ?? ['admin']).includes('admin')));
        const sent = new Set(of(phaseA, h).filter(c => c.csrf !== false).flatMap(c => c.identities ?? IDENTITIES));
        return [...empty ? [] : [`${h}: no case without a field`],
            ...refusedBy(['admin']).filter(i => !sent.has(i)).map(i => `${h}: not sent as ${i}`)];
    });
    assert.deepEqual(problems, []);
});

test('the writes that end a sign-in run in the last areas, and only on users of their own', () => {
    for (const { area, cases } of areas)
        for (const c of cases.filter(c => SESSION_ENDING.has(c.verify))) {
            const at = `writes/${area}.mjs: ${c.name}`;
            assert.ok(LAST_AREAS.includes(area), `${at}: ends a sign-in, so it belongs in ${LAST_AREAS.join(', ')}`);
            assert.ok(c.verify === 'password-reset' || c.user, `${at}: names the user whose sign-in ends`);
        }
    assert.deepEqual(WRITE_AREAS.slice(-LAST_AREAS.length), LAST_AREAS);
});

test('pages-data and reads are the first areas; the areas of phase L and of the direct run are areas, outside the last areas; phaseAreas picks phase B or the named ones', () => {
    assert.deepEqual(WRITE_AREAS.slice(0, 2), ['pages-data', 'reads']);
    assert.equal(WRITE_AREAS[WRITE_AREAS.length - LAST_AREAS.length - 1], 'signin-brake');
    for (const area of [...PHASE_L_AREAS, ...DIRECT_AREAS]) {
        assert.ok(WRITE_AREAS.includes(area), area);
        assert.ok(!LAST_AREAS.includes(area), area);
    }
    const names = list => list.map(a => a.area);
    assert.deepEqual(names(phaseAreas(areas)), WRITE_AREAS.filter(a => ![...PHASE_L_AREAS, ...DIRECT_AREAS].includes(a)));
    assert.deepEqual(names(phaseAreas(areas, PHASE_L_AREAS)), PHASE_L_AREAS);
    assert.throws(() => phaseAreas(areas, ['nothing']), /no write area nothing/);
});

test('caseHeaders and numberLexemes', () => {
    assert.deepEqual(caseHeaders([['X-Api-Key', 'a'], ['X-Api-Key', 'b'], ['Accept', 'c']]), { 'X-Api-Key': ['a', 'b'], Accept: 'c' });
    assert.deepEqual(caseHeaders({ Authorization: ' x ' }), { Authorization: ' x ' });
    assert.deepEqual(numberLexemes('{"a":240.00,"b":"1.5","c":[1E-05,-3,0.1],"d\\"9":7}'), ['240.00', '1E-05', '-3', '0.1', '7']);
});
