// What the records of the contract cannot hold, taken from the .NET app for the Node tests of #65 step 8 (brief 14.1
// item 11), on a fresh database of its own; run by run.sh after the other files. Linux only. (The reset mail of
// tests/fixtures/reset-mail.json was taken here from .NET until the forgot page moved to Node in step 8i; Node's
// server/test/reset-mail.test.ts compares its mail with it.)
//   - tests/fixtures/csrf-masks.json: a sign-in cookie with the two masked tokens of a page (the frame's af-token and
//     the token of its sign-out form), and the token cookie of a page without a sign-in with its masked token, unmasked
//     (the records mask exactly these); written only with RECORD=1, else its shape is checked
//   - tests/fixtures/password-hashes.json: hashes the app made, one of a non-ASCII password; with RECORD=1 written, else
//     each is put on a user and must sign in with its password
// The values come from a throwaway database and die with it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Jar, afToken, send } from '../contract/lib/http.mjs';
import { sendWithToken, signIn } from '../contract/lib/identities.mjs';
import { PASSWORD, USERS } from '../contract/lib/fixtures.mjs';

const root = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const data = join(root, 'tests/e2e/.data');
const port = process.env.PORT ?? '7155';
const base = `http://127.0.0.1:${port}`;
const record = process.env.RECORD === '1';
const fixture = name => join(root, 'tests/fixtures', name);

function app(command, env = {}, ...rest) {
    const run = spawnSync(join(root, 'tests/e2e/app.sh'), [command, ...(command === 'start' ? [root, port, ...rest] : [port])],
        { env: { ...process.env, ...env }, encoding: 'utf8' });
    assert.equal(run.status, 0, `app.sh ${command}: ${run.stdout}${run.stderr}`);
}

let db;
const sql = (text, ...values) => db.prepare(text).all(...values);
test.before(() => {
    app('start', {}, 'fresh');
    const first = spawnSync(process.execPath, [join(root, 'tests/contract/first-admin.mjs')], { env: { ...process.env, BASE_URL: base }, encoding: 'utf8' });
    assert.equal(first.status, 0, first.stdout + first.stderr);
    db = new DatabaseSync(join(data, port, 'inventory-dev.db'), { timeout: 5000 });
});
test.after(() => {
    db?.close();
    app('stop');
});

test('the masked tokens of a page and of the sign-in page (tests/fixtures/csrf-masks.json)', async () => {
    const shape = masks => {
        assert.match(masks.signedIn.session, /^[A-Za-z0-9_-]{43}$/);
        assert.match(masks.anonymous.cookie, /^[A-Za-z0-9_-]{43}$/);
        for (const token of [masks.signedIn.afToken, masks.signedIn.logoutToken, masks.anonymous.token])
            assert.match(token, /^[A-Za-z0-9_-]{86}$/);
        assert.notEqual(masks.signedIn.afToken, masks.signedIn.logoutToken, 'masked anew for each field');
    };
    if (!record) return shape(JSON.parse(readFileSync(fixture('csrf-masks.json'), 'utf8')));
    const jar = await signIn(base, USERS.admin.username);
    const page = (await send(base, { path: '/Error', jar })).text;
    const logoutForm = page.match(/<form[^>]*action="\/Auth\/Logout"[\s\S]*?<\/form>/)?.[0] ?? '';
    const anonymous = new Jar();
    const login = await send(base, { path: '/Auth/Login', jar: anonymous });
    const masks = {
        signedIn: { session: jar.cookies.get('inv_session'), afToken: afToken(page), logoutToken: afToken(logoutForm) },
        anonymous: { cookie: anonymous.cookies.get('inv_csrf'), token: afToken(login.text) },
    };
    shape(masks);
    writeFileSync(fixture('csrf-masks.json'), `${JSON.stringify(masks, null, 2)}\n`);
});

test('password hashes the app made, one of a non-ASCII password (tests/fixtures/password-hashes.json)', async () => {
    const hashOf = username => sql('SELECT PasswordHash FROM Users WHERE Username = ?', username)[0]?.PasswordHash;
    if (record) {
        const jar = await signIn(base, USERS.admin.username);
        const unicode = { username: 'nh-unicode', password: 'Pässwört-Ünïcødé-42!' };
        const res = await sendWithToken(base, jar, {}, {
            method: 'POST', path: '/Settings?handler=AddUser', owner: '/Settings',
            form: { 'add.Username': unicode.username, 'add.Password': unicode.password, 'add.Role': 'Viewer' },
        });
        assert.equal(res.status, 302, res.text.slice(0, 300));
        const hashes = [{ password: PASSWORD, hash: hashOf(USERS.admin.username) }, { password: unicode.password, hash: hashOf(unicode.username) }];
        writeFileSync(fixture('password-hashes.json'), `${JSON.stringify(hashes, null, 2)}\n`);
    }
    const hashes = JSON.parse(readFileSync(fixture('password-hashes.json'), 'utf8'));
    assert.ok(hashes.length >= 2 && hashes.some(h => /[^\x20-\x7e]/.test(h.password)));
    for (const [i, { password, hash }] of hashes.entries()) {
        const username = `nh-hash-${i}`;
        sql(`INSERT INTO Users (Username, PasswordHash, Role, IsActive, CreatedAt) VALUES (?, ?, 2, 1, '2026-01-01 00:00:00')`, username, hash);
        await signIn(base, username, password);
    }
});
