// Phase B of the contract test: sends every write case once, in the fixed order of lib/writes.mjs, and compares its
// answer and its database effect with expected/writes-<area>.json. Runs after phase A (live/contract.test.mjs) and after
// `seed-contract.mjs <data dir> writes`; run.sh does both. A failing case does not stop the ones after it, and changes
// none of their records (the ids are relative, lib/write-ids.mjs), except those of the cases that name it in `after`:
// they are skipped, as their record would differ only because of it. A skipped case marked `cleanup` is still sent,
// without being compared, so that what the cases before it created (an endpoint that would send) does not stay. With
// CONTRACT_TARGET=next the records covered by an intended change (changes.mjs) are judged by it, see lib/changes.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { identities } from '../lib/identities.mjs';
import { readExpected } from '../lib/cases.mjs';
import { leftAfterRun, loadWrites, newRun, runWrite, writeKey, writesArea } from '../lib/writes.mjs';
import { startReceiver } from '../lib/receiver.mjs';
import { contractTarget, intendedChanges } from '../lib/changes.mjs';

const { BASE_URL: baseUrl, DATA_DIR: dataDir } = process.env;
assert.ok(baseUrl && dataDir, 'BASE_URL and DATA_DIR must be set, see tests/contract/README.md');
const target = contractTarget();
const changes = target.target === 'next' ? await intendedChanges(target) : null;

const who = await identities({ baseUrl, dataDir });
const receiver = await startReceiver();
const run = newRun();
test.after(() => receiver.close());

for (const { area, cases } of await loadWrites()) {
    const file = writesArea(area);
    test(file, async t => {
        const expected = readExpected(file);
        const outcome = new Map(); // case name -> 'passed' | 'failed' | 'skipped'
        for (const c of cases) {
            const key = writeKey(c);
            const missing = c.after.find(name => outcome.get(name) !== 'passed');
            if (missing) {
                outcome.set(c.name, 'skipped');
                await t.test(key, { skip: `needs ${missing}, which ${outcome.get(missing) ?? 'did not run'}` }, () => {});
                if (c.cleanup) await runWrite(who, c, { dataDir, receiver, run, baseUrl }).catch(() => {});
                continue;
            }
            outcome.set(c.name, 'failed');
            await t.test(key, async () => {
                const got = await runWrite(who, c, { dataDir, receiver, run, baseUrl });
                assert.ok(key in expected, `${key} is not recorded yet: tests/contract/run.sh record`);
                if (changes) changes.answer(file, key, expected[key], got);
                else assert.deepEqual(got, expected[key], `${key} differs from expected/${file}.json`);
                outcome.set(c.name, 'passed');
            });
        }
        await t.test('no recorded answer without a case', () => {
            const asked = new Set(cases.map(writeKey));
            assert.deepEqual(Object.keys(expected).filter(k => !asked.has(k)), []);
        });
    });
}

// A push or delivery after the last case would be in no record
test('nothing sent after the last write', async () => assert.equal(await leftAfterRun(receiver), null));

if (changes) test('intended changes (CONTRACT_TARGET=next)', t => changes.report(t));
