// What the records of the contract cannot hold, taken from the .NET app for the Node tests of #65 step 8 (brief 14.1
// items 10 and 11), on a fresh database of its own; run by run.sh after the other files. Linux only.
//   - the reset mail: Node gets it from the app (POST /internal/mail/send), so mail-node.sh starts Node with
//     mail-capture.mjs, which writes every mail to a file; the mails of the forgot page in English and German are
//     compared with tests/fixtures/reset-mail.json, the link's code and the address masked
//   - tests/fixtures/csrf-masks.json: a sign-in cookie with the two masked tokens of a page (the frame's af-token and
//     the token of its sign-out form), and the token cookie of a page without a sign-in with its masked token, unmasked
//     (the records mask exactly these); written only with RECORD=1, else its shape is checked
//   - tests/fixtures/password-hashes.json: hashes the app made, one of a non-ASCII password; with RECORD=1 written, else
//     each is put on a user and must sign in with its password
// RECORD=1 writes reset-mail.json too. The values come from a throwaway database and die with it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
const work = mkdtempSync(join(tmpdir(), 'node-host-mail-'));
const capture = join(work, 'mails.jsonl');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function app(command, env = {}, ...rest) {
    const run = spawnSync(join(root, 'tests/e2e/app.sh'), [command, ...(command === 'start' ? [root, port, ...rest] : [port])],
        { env: { ...process.env, ...env }, encoding: 'utf8' });
    assert.equal(run.status, 0, `app.sh ${command}: ${run.stdout}${run.stderr}`);
}

let db;
const sql = (text, ...values) => db.prepare(text).all(...values);
const setting = (key, value) => {
    sql('DELETE FROM AppSettings WHERE Key = ?', key);
    sql("INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, '2026-01-01 00:00:00')", key, value);
};
test.before(() => {
    app('start', { REAL_NODE: process.env.ITEMLOGISTICS_NODE_EXE, ITEMLOGISTICS_NODE_EXE: join(root, 'tests/node-host/mail-node.sh'),
        MAIL_CAPTURE: capture }, 'fresh');
    const first = spawnSync(process.execPath, [join(root, 'tests/contract/first-admin.mjs')], { env: { ...process.env, BASE_URL: base }, encoding: 'utf8' });
    assert.equal(first.status, 0, first.stdout + first.stderr);
    db = new DatabaseSync(join(data, port, 'inventory-dev.db'), { timeout: 5000 });
});
test.after(() => {
    db?.close();
    app('stop');
    rmSync(work, { recursive: true, force: true });
});

const MAIL_USER = { username: 'nh-mail', email: 'nh-mail@example.test' };
// A mail as recorded: the address and the link's code masked, and the port of the run (scheme and host stay: every
// request of this test goes to http://127.0.0.1)
const maskMail = mail => JSON.parse(JSON.stringify(mail)
    .replaceAll(MAIL_USER.email, '<address>')
    .replace(/token=[A-Za-z0-9%_-]+/g, 'token=<token>')
    .replace(/\b(https?:\/\/127\.0\.0\.1:)\d+/g, '$1<port>'));

test('the reset mail of the forgot page, in English and German, as the app hands it to Node', async () => {
    const admin = sql('SELECT PasswordHash FROM Users WHERE Username = ?', USERS.admin.username)[0];
    sql(`INSERT INTO Users (Username, FirstName, LastName, Email, PasswordHash, Role, IsActive, CreatedAt)
        VALUES (?, 'Node', 'Host', ?, ?, 2, 1, '2026-01-01 00:00:00')`, MAIL_USER.username, MAIL_USER.email, admin.PasswordHash);
    setting('module.email.enabled', 'true');
    setting('module.email.mailjetApiKey', 'node-host-mail-key');
    setting('module.email.mailjetSecretKey', 'node-host-mail-secret');
    setting('module.email.fromAddress', 'inventory@example.test');
    const mails = {};
    for (const lang of ['en', 'de']) {
        const jar = new Jar();
        const page = await send(base, { path: '/Auth/ForgotPassword', lang, jar });
        assert.equal(page.status, 200, 'mail is ready: the forgot page shows its form');
        const before = existsSync(capture) ? readFileSync(capture, 'utf8').split('\n').filter(Boolean).length : 0;
        const res = await sendWithToken(base, jar, {}, {
            method: 'POST', path: '/Auth/ForgotPassword', lang, owner: '/Auth/ForgotPassword',
            form: { 'Input.UsernameOrEmail': MAIL_USER.username },
        });
        assert.equal(res.status, 200, res.text.slice(0, 300));
        let lines = [];
        for (let i = 0; i < 100 && lines.length <= before; i++, await sleep(100))
            lines = existsSync(capture) ? readFileSync(capture, 'utf8').split('\n').filter(Boolean) : [];
        assert.equal(lines.length, before + 1, 'one mail per request');
        mails[lang] = maskMail(JSON.parse(lines.at(-1)));
    }
    if (record) writeFileSync(fixture('reset-mail.json'), `${JSON.stringify(mails, null, 2)}\n`);
    assert.deepEqual(mails, JSON.parse(readFileSync(fixture('reset-mail.json'), 'utf8')), 'RECORD=1 tests/node-host/run.sh');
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
