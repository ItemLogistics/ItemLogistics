// The front door records (hosting.mjs): sends the cases of the start HOSTING_START and compares the answers with
// expected/hosting.json; with HOSTING_MODE=record writes them there instead, in the order of the cases, and leaves those
// of the other starts. hosting.sh starts the app for it and sets BASE_URL, DATA_DIR, LOG_FILE and TLS_PORT.
// HOSTING_SKIP: groups left out (selection in hosting.mjs). With APP_FRONT=node an answer is judged with the intended changes (changes-hosting.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import entries from '../changes-hosting.mjs';
import { STARTS, runsOf, selection } from '../hosting.mjs';
import { readExpected, writeExpected } from '../lib/cases.mjs';
import { hostingExpected } from '../lib/hosting-changes.mjs';
import { runHosting, staticFiles } from '../lib/hosting-run.mjs';

const { BASE_URL, DATA_DIR, LOG_FILE, TLS_PORT, HOSTING_START: start, HOSTING_MODE, APP_FRONT } = process.env;
assert.ok(BASE_URL && DATA_DIR && LOG_FILE && start, 'run by tests/contract/hosting.sh');
const files = [...staticFiles().keys()];
const got = await runHosting({ port: Number(new URL(BASE_URL).port), dataDir: DATA_DIR, logFile: LOG_FILE, tlsPort: Number(TLS_PORT) },
    selection(process.env, files).runs(start));
const expected = readExpected('hosting');

if (HOSTING_MODE === 'record') {
    // Inside a test, as the short reporter of hosting.sh shows nothing of what happens outside
    test(`${start}: ${got.size} answers recorded`, () => {
        const failed = [...got].filter(([, answer]) => answer instanceof Error).map(([key, error]) => `${key}: ${error.message}`);
        if (failed.length) throw new Error(`nothing recorded, as these cases have no answer:\n${failed.join('\n')}`);
        const all = { ...Object.fromEntries(Object.entries(expected).filter(([key]) => !key.startsWith(`${start}|`))), ...Object.fromEntries(got) };
        const keys = STARTS.flatMap(s => runsOf(s, files).map(c => c.key)).filter(key => key in all);
        writeExpected('hosting', Object.fromEntries(keys.map(key => [key, all[key]])));
    });
} else {
    test(start, async t => {
        for (const [key, answer] of got)
            await t.test(key, () => {
                if (answer instanceof Error) throw answer;
                assert.ok(key in expected, `${key} is not recorded yet: tests/contract/hosting.sh record`);
                const wanted = APP_FRONT === 'node' ? hostingExpected(entries, key, expected[key], answer) : expected[key];
                assert.deepEqual(answer, wanted, `${key} differs from expected/hosting.json`);
            });
        t.diagnostic(`${got.size} answers compared, ${runsOf(start, files).length - got.size} left out`);
    });
}
