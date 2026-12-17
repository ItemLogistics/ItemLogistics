// The contract test: sends every case as every identity it names, in every language it names, and compares the masked
// answer with expected/<area>.json. Needs a running server: BASE_URL, and DATA_DIR for the tray secret. run.sh sets
// both up. Kept out of tests/contract/*.test.mjs, which the static CI step runs without a server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { identities } from '../lib/identities.mjs';
import { expand, loadCases, readExpected, runCase } from '../lib/cases.mjs';

const { BASE_URL: baseUrl, DATA_DIR: dataDir } = process.env;
assert.ok(baseUrl && dataDir, 'BASE_URL and DATA_DIR must be set, see tests/contract/README.md');

const who = await identities({ baseUrl, dataDir });
const options = { dataDir };

for (const { area, cases } of await loadCases()) {
    test(area, async t => {
        const expected = readExpected(area);
        const asked = new Set();
        for (const c of cases) {
            for (const { key, identity, lang } of expand(c)) {
                asked.add(key);
                await t.test(key, async () => {
                    const got = await runCase(who, c, identity, lang, options);
                    assert.ok(key in expected, `${key} is not recorded yet: tests/contract/run.sh record`);
                    assert.deepEqual(got, expected[key], `${key} differs from expected/${area}.json`);
                });
            }
        }
        await t.test('no recorded answer without a case', () => {
            assert.deepEqual(Object.keys(expected).filter(k => !asked.has(k)), []);
        });
    });
}
