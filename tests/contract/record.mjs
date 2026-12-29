// record.mjs [writes [area...]]: sends every case like the contract test does and rewrites expected/<area>.json with the
// answers, then does the same for the module-off part (expected/modules-off-<module>.json and, with every module off,
// expected/modules-off-all-<area>.json, see lib/modules.mjs) and records the headers of lib/headers.mjs (expected/headers.json), the asset versions the fingerprinted pages link
// (expected/assets.json, with those of the first-run page) and the part files of the fingerprints (expected/shells/,
// expected/fragments/, lib/fingerprint.mjs): it writes and keeps those a record names and the page bodies written by hand
// that changes.mjs and changes-*.mjs name, also for an entry already applied, and removes the others. With "writes"
// it records phase B instead: every write case once, its answer and what it changed in the database
// (expected/writes-<area>.json, see lib/writes.mjs), every area but those of phase L and of the direct run (run-direct.sh); with area names after "writes"
// only those areas (phase L: lookups-online, against the fake upstream of UPSTREAM_PORT and UPSTREAM_DIR, see
// lib/upstream.mjs). The diff of expected/ is what a reviewer reads. Needs BASE_URL and DATA_DIR; run it through run.sh
// record.
import { identities } from './lib/identities.mjs';
import { expand, loadCases, readExpected, runCase, writeExpected } from './lib/cases.mjs';
import { offPlan, switchOff, switchedOnPages } from './lib/modules.mjs';
import { PHASE_L_AREAS, leftAfterRun, loadWrites, newRun, phaseAreas, runWrite, writeKey, writesArea } from './lib/writes.mjs';
import { phaseUpstream } from './lib/upstream.mjs';
import { startReceiver } from './lib/receiver.mjs';
import { headerCase, headerRuns } from './lib/headers.mjs';
import { FIRST_RUN_ASSETS, addAssets, assetsOutside, assetsRecord, collectAssets, saveParts } from './lib/fingerprint.mjs';

const { BASE_URL: baseUrl, DATA_DIR: dataDir } = process.env;
const [phase, ...only] = process.argv.slice(2);
if (!baseUrl || !dataDir || (phase && phase !== 'writes') || (only.length && !phase)) {
    console.error('usage: BASE_URL=... DATA_DIR=... node record.mjs [writes [area...]], see tests/contract/README.md');
    process.exit(2);
}

const who = await identities({ baseUrl, dataDir });
const save = (area, records) => {
    writeExpected(area, records);
    console.log(`expected/${area}.json: ${Object.keys(records).length} answers`);
};

if (phase === 'writes') {
    const areas = phaseAreas(await loadWrites(), only);
    const receiver = await startReceiver();
    const upstream = areas.some(a => PHASE_L_AREAS.includes(a.area)) ? await phaseUpstream() : null;
    const run = newRun();
    try {
        for (const { area, cases, setUp } of areas) {
            const records = {};
            const tearDown = setUp?.({ dataDir });
            try {
                for (const c of cases)
                    records[writeKey(c)] = await runWrite(who, c, { dataDir, receiver, run, baseUrl, upstream: PHASE_L_AREAS.includes(area) ? upstream : null });
            } finally {
                tearDown?.();
            }
            save(writesArea(area), records);
        }
        // A push, delivery or upstream request after the last case would be in no record
        const left = await leftAfterRun(receiver, upstream);
        if (left) throw new Error(`sent after the last write: ${JSON.stringify(left)}`);
        const outside = assetsOutside(readExpected('assets'));
        if (outside.length) throw new Error(`pages of phase B link asset versions phase A does not record: ${outside.join('; ')}`);
        saveParts();
    } finally {
        await receiver.close();
        await upstream?.close();
    }
} else {
    const record = async (area, runs) => {
        const records = {};
        for (const { key, c, identity, lang } of runs) records[key] = await runCase(who, c, identity, lang, { dataDir });
        save(area, records);
    };
    const areas = await loadCases();
    for (const { area, cases } of areas) await record(area, cases.flatMap(c => expand(c).map(k => ({ ...k, c }))));
    for (const { module, area, runs } of offPlan(areas)) {
        const restore = switchOff(dataDir, module);
        try {
            await record(area, runs);
        } finally {
            restore();
        }
    }
    // The header records (lib/headers.mjs), also phase A.
    const headers = {};
    for (const { key, c, identity, lang } of headerRuns()) headers[key] = await headerCase(who, c, identity, lang);
    save('headers', headers);
    for (const page of await switchedOnPages(who, dataDir)) collectAssets(page);
    const assets = assetsRecord(addAssets(readExpected('first-run')[FIRST_RUN_ASSETS]));
    writeExpected('assets', assets);
    console.log(`expected/assets.json: ${Object.keys(assets).length} asset paths`);
    saveParts();
}
