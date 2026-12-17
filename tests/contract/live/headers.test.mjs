// The header records (lib/headers.mjs): the headers of the routes that move to the Node server first, compared with
// expected/headers.json, which was recorded from the .NET server (run.sh record). Needs a running server: BASE_URL and
// DATA_DIR, set up by run.sh, which runs it after the contract test in phase A.
import test from 'node:test';
import assert from 'node:assert/strict';
import { identities } from '../lib/identities.mjs';
import { readExpected } from '../lib/cases.mjs';
import { headerCase, headerRuns } from '../lib/headers.mjs';

const { BASE_URL: baseUrl, DATA_DIR: dataDir } = process.env;
assert.ok(baseUrl && dataDir, 'BASE_URL and DATA_DIR must be set, see tests/contract/README.md');
const who = await identities({ baseUrl, dataDir });
const expected = readExpected('headers');

test('headers', async t => {
    for (const { key, c, identity, lang } of headerRuns())
        await t.test(key, async () => {
            assert.ok(key in expected, `${key} is not recorded yet: tests/contract/run.sh record`);
            assert.deepEqual(await headerCase(who, c, identity, lang), expected[key], `${key} differs from expected/headers.json`);
        });
});
