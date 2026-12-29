// The contract test: sends every case as every identity it names, in every language it names, and compares the masked
// answer with expected/<area>.json. Then the module-off part (lib/modules.mjs): each module switched off in turn, its
// tagged cases and listed pages compared with expected/modules-off-<module>.json, and the module switched back on; last
// all of them with every module off (expected/modules-off-all-<area>.json).
// Needs a running server: BASE_URL, and DATA_DIR for the local API key and the module switches. run.sh sets both up.
// Kept out of tests/contract/*.test.mjs, which the static CI step runs without a server. With CONTRACT_TARGET=next the
// answers covered by an intended change (changes.mjs) are judged by it, see lib/changes.mjs. Last, the asset versions
// the fingerprinted pages linked are compared with expected/assets.json (lib/fingerprint.mjs). With DB=postgres the few records
// of lib/postgres-differs.mjs are others.
import test from 'node:test';
import assert from 'node:assert/strict';
import { identities } from '../lib/identities.mjs';
import { expand, loadCases, readExpected, runCase } from '../lib/cases.mjs';
import { offPlan, switchOff, switchedOnPages } from '../lib/modules.mjs';
import { contractTarget, intendedChanges } from '../lib/changes.mjs';
import { unusedOf, wanted } from '../lib/postgres-differs.mjs';
import { FIRST_RUN_ASSETS, addAssets, assetsRecord, collectAssets, partDiff } from '../lib/fingerprint.mjs';

const { BASE_URL: baseUrl, DATA_DIR: dataDir } = process.env;
assert.ok(baseUrl && dataDir, 'BASE_URL and DATA_DIR must be set, see tests/contract/README.md');
const target = contractTarget();
const changes = target.target === 'next' ? await intendedChanges(target) : null;

const who = await identities({ baseUrl, dataDir });
const options = { dataDir };
const areas = await loadCases();

// Compares every run of an area with expected/<area>.json, and checks that nothing is recorded beyond them.
async function compareArea(t, area, runs) {
    const expected = readExpected(area);
    const asked = new Set();
    for (const { key, c, identity, lang } of runs) {
        asked.add(key);
        await t.test(key, async () => {
            const got = await runCase(who, c, identity, lang, options);
            assert.ok(key in expected, `${key} is not recorded yet: tests/contract/run.sh record`);
            const want = wanted(area, key, expected[key], dataDir);
            if (changes) changes.answer(area, key, want, got);
            else assert.deepEqual(got, want, `${key} differs from expected/${area}.json${got.fingerprint
                ? `\n${partDiff(want.fingerprint, got.fingerprint)}` : ''}`);
        });
    }
    await t.test('no recorded answer without a case', () => {
        assert.deepEqual(Object.keys(expected).filter(k => !asked.has(k)), []);
    });
}

for (const { area, cases } of areas)
    test(area, t => compareArea(t, area, cases.flatMap(c => expand(c).map(k => ({ ...k, c })))));

for (const { module, area, runs } of offPlan(areas))
    test(area, async t => {
        const restore = switchOff(dataDir, module);
        try {
            await compareArea(t, area, runs);
        } finally {
            restore();
        }
    });

test('asset versions (expected/assets.json)', async () => {
    for (const page of await switchedOnPages(who, dataDir)) collectAssets(page);
    // With those of the first-run page, which first-admin.mjs compares with expected/first-run.json
    const met = addAssets(readExpected('first-run')[FIRST_RUN_ASSETS]);
    assert.deepEqual(assetsRecord(met), wanted('assets', '', readExpected('assets'), dataDir), 'tests/contract/run.sh record');
});

test('every difference of PostgreSQL was needed (lib/postgres-differs.mjs)', () =>
    assert.deepEqual(unusedOf([...areas.map(({ area }) => area), ...offPlan(areas).map(({ area }) => area), 'assets']), []));

if (changes) test('intended changes (CONTRACT_TARGET=next)', t => changes.report(t));
