// Phase B of the contract test: sends every write case once, in the fixed order of lib/writes.mjs, and compares its
// answer and its database effect with expected/writes-<area>.json. Runs after phase A (live/contract.test.mjs) and after
// `seed-contract.mjs <data dir> writes`; run.sh does both. A failing case does not stop the ones after it, and changes
// none of their records (the ids are relative, lib/write-ids.mjs), except those of the cases that name it in `after`:
// they are skipped, as their record would differ only because of it. A skipped case marked `cleanup` is still sent,
// without being compared, so that what the cases before it created (an endpoint that would send) does not stay. With
// CONTRACT_TARGET=next the records covered by an intended change (changes.mjs) are judged by it, see lib/changes.mjs.
// CONTRACT_AREAS (area names, comma-separated) runs only those areas: run.sh runs phase L so (lookups-online, against the
// fake upstream of UPSTREAM_PORT and UPSTREAM_DIR, lib/upstream.mjs); without it every area but those of phase L
// and of the direct run (run-direct.sh). Every case must also be in the audit history (lib/audit-cover.mjs, #236).
import test from 'node:test';
import assert from 'node:assert/strict';
import { identities } from '../lib/identities.mjs';
import { readExpected } from '../lib/cases.mjs';
import { PHASE_L_AREAS, leftAfterRun, loadWrites, newRun, phaseAreas, runWrite, writeKey, writesArea } from '../lib/writes.mjs';
import { phaseUpstream } from '../lib/upstream.mjs';
import { startReceiver } from '../lib/receiver.mjs';
import { contractTarget, intendedChanges } from '../lib/changes.mjs';
import { assetsOutside, partDiff } from '../lib/fingerprint.mjs';
import { unusedOf, wanted } from '../lib/postgres-differs.mjs';
import { AuditCover } from '../lib/audit-cover.mjs';

const { BASE_URL: baseUrl, DATA_DIR: dataDir } = process.env;
assert.ok(baseUrl && dataDir, 'BASE_URL and DATA_DIR must be set, see tests/contract/README.md');
const target = contractTarget();
const changes = target.target === 'next' ? await intendedChanges(target) : null;

const who = await identities({ baseUrl, dataDir });
const only = process.env.CONTRACT_AREAS?.split(',').filter(Boolean);
const every = await loadWrites(), areas = phaseAreas(every, only);
const receiver = await startReceiver();
const upstream = areas.some(a => PHASE_L_AREAS.includes(a.area)) ? await phaseUpstream() : null;
const run = newRun();
const audit = new AuditCover();
test.after(async () => {
    await receiver.close();
    await upstream?.close();
});

for (const { area, cases, setUp } of areas) {
    const options = { dataDir, receiver, run, baseUrl, audit, upstream: PHASE_L_AREAS.includes(area) ? upstream : null };
    const file = writesArea(area);
    test(file, async t => {
        const expected = readExpected(file);
        const outcome = new Map(); // case name -> 'passed' | 'failed' | 'skipped'
        const tearDown = setUp?.({ dataDir });
        t.after(() => tearDown?.());
        for (const c of cases) {
            const key = writeKey(c);
            const missing = c.after.find(name => outcome.get(name) !== 'passed');
            if (missing) {
                outcome.set(c.name, 'skipped');
                await t.test(key, { skip: `needs ${missing}, which ${outcome.get(missing) ?? 'did not run'}` }, () => {});
                if (c.cleanup) await runWrite(who, c, options).catch(() => {});
                continue;
            }
            outcome.set(c.name, 'failed');
            await t.test(key, async () => {
                const { untold = [], ...got } = await runWrite(who, c, options);
                assert.ok(key in expected, `${key} is not recorded yet: tests/contract/run.sh record`);
                const want = wanted(file, key, expected[key], dataDir);
                if (changes) changes.answer(file, key, want, got);
                else assert.deepEqual(got, want, `${key} differs from expected/${file}.json${got.answer.fingerprint
                    ? `\n${partDiff(want?.answer.fingerprint, got.answer.fingerprint)}` : ''}`);
                outcome.set(c.name, 'passed');
                assert.deepEqual(untold, [], `${key} is not all in the audit history`);
            });
        }
        await t.test('no recorded answer without a case', () => {
            const asked = new Set(cases.map(writeKey));
            assert.deepEqual(Object.keys(expected).filter(k => !asked.has(k)), []);
        });
    });
}

// A push, delivery or upstream request after the last case would be in no record
test('nothing sent after the last write', async () => assert.equal(await leftAfterRun(receiver, upstream), null));

test('the audit history has of each route what audit-routes.json says', () => {
    const others = only ? undefined : every.filter(area => !areas.includes(area)).flatMap(area => area.cases);
    assert.deepEqual(audit.routesWrong(others), []);
});

// The pages of phase B link the asset versions phase A records (expected/assets.json), and no other
test('asset versions (expected/assets.json)', () => assert.deepEqual(assetsOutside(readExpected('assets')), []));

test('every difference of PostgreSQL was needed (lib/postgres-differs.mjs)', () => assert.deepEqual(unusedOf(areas.map(({ area }) => writesArea(area))), []));

if (changes) test('intended changes (CONTRACT_TARGET=next)', t => changes.report(t));
