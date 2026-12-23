// The header records (lib/headers.mjs): the headers of the routes and pages that move to the Node server and of pages
// whose frame it writes, compared with expected/headers.json, which was recorded from the .NET server (run.sh record).
// Then the token of a page (#65 step 5): two renders give two tokens and both are accepted, signed in (the token of the
// sign-in) and not (the token cookie of the sign-in page); none of the posts writes anything. Needs a running server:
// BASE_URL and DATA_DIR, set up by run.sh, which runs it after the contract test in phase A.
import test from 'node:test';
import assert from 'node:assert/strict';
import { identities, signIn } from '../lib/identities.mjs';
import { readExpected } from '../lib/cases.mjs';
import { headerCase, headerRuns, tokenRenders } from '../lib/headers.mjs';
import { Jar } from '../lib/http.mjs';
import { caseFilter } from '../lib/front.mjs';
import { FIXTURES as F, USERS } from '../lib/fixtures.mjs';

const { BASE_URL: baseUrl, DATA_DIR: dataDir } = process.env;
assert.ok(baseUrl && dataDir, 'BASE_URL and DATA_DIR must be set, see tests/contract/README.md');
const who = await identities({ baseUrl, dataDir });
const expected = readExpected('headers');
const filter = await caseFilter();

test('headers', async t => {
    for (const { key, c, identity, lang } of headerRuns()) {
        if (!filter.asks(c)) continue;
        await t.test(key, async () => {
            assert.ok(key in expected, `${key} is not recorded yet: tests/contract/run.sh record`);
            assert.deepEqual(await headerCase(who, c, identity, lang), expected[key], `${key} differs from expected/headers.json`);
        });
    }
});

test('tokens: a new one on every render, each accepted', async () => {
    // Deleting a client that does not exist answers 200 and changes nothing (unsafe-people client-delete-missing)
    const remove = { method: 'DELETE', path: `/api/clients/${F.missing}` };
    if ([{ path: '/Inventory' }, { ...remove, route: '/api/clients/{id:int}' }].every(c => filter.asks(c))) {
        const admin = await signIn(baseUrl, USERS.admin.username);
        const deleted = { status: 200, text: '' };
        assert.deepEqual(await tokenRenders(baseUrl, admin, '/Inventory', remove), { differ: true, answers: [deleted, deleted] }, 'signed in');
    }
    // A user that does not exist: refused with its message, nothing written (unsafe-pages-auth login-unknown-user)
    const form = { username: 'c-nobody', password: 'Local-Test-Only-43!' };
    const refused = { status: 400, text: 'Invalid username or password.' };
    assert.deepEqual(await tokenRenders(baseUrl, new Jar(), '/Auth/Login', { path: '/Auth/Login', form }),
        { differ: true, answers: [refused, refused] }, 'not signed in');
});

test.after(() => filter.report());
