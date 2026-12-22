// The routes of the hosting (routes/hosting.ts, #65 step 12): the entries with extra are the middleware rows of
// tests/contract/routes-extra.json, both ways; every other entry is a route of tests/contract/routes.json with the same
// roles; no entry is in the table of the forwarded routes too, so the app of `serve` answers none of them.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { FORWARDED, routesJson } from '../src/routes/forwarded.ts';
import { HOSTING } from '../src/routes/hosting.ts';
import { texts } from './pages-helpers.ts';

interface Row { readonly method: string; readonly path: string; readonly kind: string; readonly auth?: string; readonly roles?: readonly string[] }
const rows = (name: string): Row[] => JSON.parse(readFileSync(new URL(`../../tests/contract/${name}`, import.meta.url), 'utf8')) as Row[];
const name = (r: { method: string; pattern: string }): string => `${r.method} ${r.pattern}`;

test('the entries with extra are the middleware rows of routes-extra.json', () => {
    assert.deepEqual(HOSTING.filter((r) => r.extra === true).map(name).sort(),
        rows('routes-extra.json').filter((r) => r.kind === 'middleware').map((r) => `${r.method} ${r.path}`).sort());
});

test('every other entry is in the route list of the app, with the same roles', () => {
    const listed = new Map(rows('routes.json').map((r) => [`${r.method} ${r.path}`, r]));
    const own = HOSTING.filter((r) => r.extra !== true);
    assert.equal(own.length, 12);
    for (const entry of own) {
        const row = listed.get(name(entry));
        assert.ok(row !== undefined, name(entry));
        assert.equal(row.auth === 'none' ? null : row.roles!.join(','), entry.roles, name(entry));
    }
});

test('no entry twice, none in the forwarded table, and serve has none of them', () => {
    const all = [...FORWARDED, ...HOSTING].map(name);
    assert.equal(new Set(all).size, all.length);
    for (const { pattern } of HOSTING) assert.ok(!routesJson().includes(`"pattern":"${pattern}"`), pattern);
    const paths = new Set(createApp('hosting-test-'.padEnd(43, 'k'), texts, () => {}).routes.map((r) => r.path));
    assert.deepEqual(HOSTING.filter((r) => paths.has(r.pattern)).map(name), []);
});
