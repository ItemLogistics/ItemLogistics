// record.mjs: sends every case like the contract test does and rewrites expected/<area>.json with the answers. The
// diff of expected/ is what a reviewer reads. Needs BASE_URL and DATA_DIR; run it through run.sh record.
import { identities } from './lib/identities.mjs';
import { expand, loadCases, runCase, writeExpected } from './lib/cases.mjs';

const { BASE_URL: baseUrl, DATA_DIR: dataDir } = process.env;
if (!baseUrl || !dataDir) {
    console.error('BASE_URL and DATA_DIR must be set, see tests/contract/README.md');
    process.exit(2);
}

const who = await identities({ baseUrl, dataDir });
for (const { area, cases } of await loadCases()) {
    const records = {};
    for (const c of cases)
        for (const { key, identity, lang } of expand(c)) records[key] = await runCase(who, c, identity, lang, { dataDir });
    writeExpected(area, records);
    console.log(`expected/${area}.json: ${Object.keys(records).length} answers`);
}
