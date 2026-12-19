// record.mjs [writes]: sends every case like the contract test does and rewrites expected/<area>.json with the answers,
// then does the same for the module-off part (expected/modules-off-<module>.json, see lib/modules.mjs) and records the
// headers of lib/headers.mjs (expected/headers.json). With "writes"
// it records phase B instead: every write case once, its answer and what it changed in the database
// (expected/writes-<area>.json, see lib/writes.mjs). The diff of expected/ is what a reviewer reads. Needs BASE_URL and
// DATA_DIR; run it through run.sh record.
import { identities } from './lib/identities.mjs';
import { expand, loadCases, runCase, writeExpected } from './lib/cases.mjs';
import { offPlan, switchOff } from './lib/modules.mjs';
import { leftAfterRun, loadWrites, newRun, runWrite, writeKey, writesArea } from './lib/writes.mjs';
import { startReceiver } from './lib/receiver.mjs';
import { headerCase, headerRuns } from './lib/headers.mjs';

const { BASE_URL: baseUrl, DATA_DIR: dataDir } = process.env;
const phase = process.argv[2];
if (!baseUrl || !dataDir || (phase && phase !== 'writes')) {
    console.error('usage: BASE_URL=... DATA_DIR=... node record.mjs [writes], see tests/contract/README.md');
    process.exit(2);
}

const who = await identities({ baseUrl, dataDir });
const save = (area, records) => {
    writeExpected(area, records);
    console.log(`expected/${area}.json: ${Object.keys(records).length} answers`);
};

if (phase === 'writes') {
    const receiver = await startReceiver();
    const run = newRun();
    try {
        for (const { area, cases } of await loadWrites()) {
            const records = {};
            for (const c of cases) records[writeKey(c)] = await runWrite(who, c, { dataDir, receiver, run, baseUrl });
            save(writesArea(area), records);
        }
        // A push or delivery after the last case would be in no record
        const left = await leftAfterRun(receiver);
        if (left) throw new Error(`sent after the last write: ${JSON.stringify(left)}`);
    } finally {
        await receiver.close();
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
}
