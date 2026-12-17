// record.mjs: sends every case like the contract test does and rewrites expected/<area>.json with the answers, then
// does the same for the module-off part (expected/modules-off-<module>.json, see lib/modules.mjs). The diff of
// expected/ is what a reviewer reads. Needs BASE_URL and DATA_DIR; run it through run.sh record.
import { identities } from './lib/identities.mjs';
import { expand, loadCases, runCase, writeExpected } from './lib/cases.mjs';
import { offPlan, switchOff } from './lib/modules.mjs';

const { BASE_URL: baseUrl, DATA_DIR: dataDir } = process.env;
if (!baseUrl || !dataDir) {
    console.error('BASE_URL and DATA_DIR must be set, see tests/contract/README.md');
    process.exit(2);
}

const who = await identities({ baseUrl, dataDir });
async function record(area, runs) {
    const records = {};
    for (const { key, c, identity, lang } of runs) records[key] = await runCase(who, c, identity, lang, { dataDir });
    writeExpected(area, records);
    console.log(`expected/${area}.json: ${Object.keys(records).length} answers`);
}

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
