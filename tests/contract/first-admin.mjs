// first-admin.mjs: creates the first admin (c-admin) on a fresh server through the first-run page /Auth/Setup, with
// fetch and no browser. Needs BASE_URL. Exits 1 if the server does not answer as a fresh server does.
// With FIRST_RUN=record (run.sh record) it first records what only a fresh database shows, the first-run page, in
// expected/first-run.json: its fingerprint (lib/fingerprint.mjs, the time zone options left out, as they come from the
// machine), its headers (lib/headers.mjs) and the asset versions it links; with FIRST_RUN=compare (run.sh) it compares
// them and, after creating the admin, exits 3 on a difference (the admin exists then, so run.sh can go on with
// CONTRACT_TARGET=next). A page that cannot be recorded at all (no frame to split, one asset with two ?v=) is such a
// difference too when comparing; when recording it stops the script before the admin. Without FIRST_RUN it only
// creates the admin (tests/bench, tests/node-host).
import { writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { Jar, afToken, send } from './lib/http.mjs';
import { PASSWORD, USERS } from './lib/fixtures.mjs';
import { formatExpected, pageRecord, readExpected } from './lib/cases.mjs';
import { FIRST_RUN_ASSETS, assetsRecord, partDiff, saveParts } from './lib/fingerprint.mjs';
import { headerCase } from './lib/headers.mjs';

const baseUrl = process.env.BASE_URL;
if (!baseUrl) {
    console.error('BASE_URL must be set');
    process.exit(2);
}
const mode = process.env.FIRST_RUN;
// The record and the compare of the first-run page; throws when the page cannot be recorded
async function firstRun() {
    const anonymous = { request: (identity, options) => send(baseUrl, { ...options, jar: new Jar() }) };
    const got = {};
    for (const lang of ['en', 'de']) {
        const res = await send(baseUrl, { path: '/Auth/Setup', lang, jar: new Jar() });
        got[`setup|anonymous|${lang}`] = pageRecord(res, { dropOptions: 'setup-timezone' }, {});
    }
    got['setup-headers|anonymous|en'] = await headerCase(anonymous, { path: '/Auth/Setup' }, 'anonymous', 'en');
    // The asset versions the page links (phase A adds them to expected/assets.json)
    got[FIRST_RUN_ASSETS] = assetsRecord();
    const file = new URL('expected/first-run.json', import.meta.url);
    if (mode === 'record') {
        writeFileSync(file, formatExpected(got));
        saveParts();
        console.log(`expected/first-run.json: ${Object.keys(got).length} answers`);
        return false;
    }
    const expected = readExpected('first-run');
    const wrong = Object.keys({ ...expected, ...got }).filter(k => !isDeepStrictEqual(expected[k], got[k]));
    for (const k of wrong)
        console.error(`${k} differs from expected/first-run.json:\n${got[k]?.fingerprint ? partDiff(expected[k]?.fingerprint, got[k].fingerprint)
            : `${JSON.stringify(expected[k])}\n${JSON.stringify(got[k])}`}`);
    if (!wrong.length) console.log('the first-run page equals expected/first-run.json');
    return wrong.length > 0;
}
let differs = false;
if (mode) {
    try {
        differs = await firstRun();
    } catch (err) {
        // Nothing to record from; a compare reports it as a difference and still creates the admin
        if (mode === 'record') throw err;
        console.error(`the first-run page could not be recorded, so it differs from expected/first-run.json: ${err.stack ?? err}`);
        differs = true;
    }
}
const jar = new Jar();
const page = await send(baseUrl, { path: '/Auth/Setup', jar });
const token = afToken(page.text);
if (page.status !== 200 || !token) {
    console.error(`GET /Auth/Setup: ${page.status}, token ${token ? 'found' : 'missing'}; is the database fresh?`);
    process.exit(1);
}
const res = await send(baseUrl, {
    method: 'POST', path: '/Auth/Setup', jar,
    form: {
        'Input.FirstName': 'Contract', 'Input.LastName': 'Admin', 'Input.Username': USERS.admin.username,
        'Input.Email': 'c-admin@example.test', 'Input.Password': PASSWORD, 'Input.ConfirmPassword': PASSWORD,
        __RequestVerificationToken: token,
    },
});
if (res.status !== 302) {
    console.error(`POST /Auth/Setup: ${res.status} ${res.text.slice(0, 300)}`);
    process.exit(1);
}
console.log(`first admin ${USERS.admin.username} created`);
if (differs) process.exit(3);
