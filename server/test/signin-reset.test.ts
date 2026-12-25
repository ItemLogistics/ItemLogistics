// The reset page in Node (#65 step 8i, signin/pages/reset.ts and reset-tokens.ts) on a real createApp and database
// file: the page with and without a code, the form rules, the order of the POST (read, hash in its turn with no lock
// held, one transaction), a code used once by two connections at once, made-up codes costing no hash, and the
// sign-in brake of the account cleared by a reset.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER } from '../src/app.ts';
import { SERVER } from '../src/audit/who.ts';
import { efDate } from '../src/db/sqlite.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { Brakes, isRefused } from '../src/signin/brake.ts';
import { HashTurns, NoTurn } from '../src/signin/hash-turns.ts';
import type { SignInParts } from '../src/signin/pages/login.ts';
import { hashPassword, verifyPassword } from '../src/signin/password.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { issueToken, TOKEN_LIFETIME_MS } from '../src/signin/reset-tokens.ts';
import { ownHeaders } from './contract-records.ts';
import { rows, sql, type LogLine } from './notify-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { holdLock, notedAccess, NOW, signinDb } from './signin-helpers.ts';

const KEY = 'reset-test-'.padEnd(43, 'k');
const NEW = 'new password 42';
const headers = JSON.parse(readFileSync(new URL('../../tests/contract/expected/headers.json', import.meta.url), 'utf8')) as
    Record<string, { names: string[]; cacheControl: string | null }>;

function setUp(t: { after(fn: () => void): void }, signin: Partial<SignInParts> = {}, options: { db?: boolean; file?: string } = {}) {
    const file = options.file ?? signinDb(t);
    const lines: LogLine[] = [];
    const log = (level: string, msg: string, fields = {}) => void lines.push({ level, msg, ...fields });
    const brakes = signin.brakes ?? new Brakes(log, { now: () => 0, sweepEvery: false });
    const hashes: string[] = [];
    const { access, waits } = notedAccess(file);
    const app = createApp(KEY, texts, log, {
        assets, db: options.db === false ? null : access, now: () => NOW,
        signin: { brakes, hash: async (pw) => (hashes.push(pw), hashPassword(pw)), ...signin },
    });
    const issue = async (userId = 1, at = NOW): Promise<string> => dbAccess(file).write(SERVER, (d) => issueToken(d, userId, at));
    return { file, app, lines, brakes, hashes, waits, issue };
}

const post = (form: Record<string, string>, client = '192.0.2.10'): Request => new Request('http://node/Auth/ResetPassword', {
    method: 'POST', body: new URLSearchParams(form).toString(), headers: { [KEY_HEADER]: KEY, [CULTURE_HEADER]: 'en', 'Content-Type': 'application/x-www-form-urlencoded',
        [SHELL_HEADER]: encodeShell({ ...shell({ path: '/Auth/ResetPassword', returnUrl: '%2FAuth%2FResetPassword' }), client }) },
});
const reset = (token: string, password = NEW, confirm = password): Request =>
    post({ 'Input.Token': token, 'Input.NewPassword': password, 'Input.ConfirmPassword': confirm });
const get = (query: string): Request => new Request(`http://node/Auth/ResetPassword${query}`, { headers: { [KEY_HEADER]: KEY, [CULTURE_HEADER]: 'en',
    [SHELL_HEADER]: encodeShell(shell({ path: '/Auth/ResetPassword', returnUrl: '%2FAuth%2FResetPassword' })) } });

const INVALID = 'This link is invalid or has expired.';
const SUCCESS = '/Auth/Login?success=Password%20reset.%20You%20can%20now%20sign%20in.';
const user = (file: string) => rows(file, 'SELECT PasswordHash, SecurityStamp FROM Users WHERE Id = 1')[0] as { PasswordHash: string; SecurityStamp: string };
const completed = (file: string) => rows(file, "SELECT UserId, Username, Details, Timestamp FROM ActivityLogs WHERE Action = 'PasswordResetCompleted'");
const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

test('GET: without a code the invalid state, as recorded; with one the form, the code in its field; 503 without the database', async (t) => {
    const { app } = setUp(t);
    for (const query of ['', '?token=', '?token=%20%09', '?Token=&token=x']) {
        const res = await app.request(get(query));
        assert.equal(res.status, 200, query);
        assert.deepEqual([...res.headers.keys()].sort(), ownHeaders(headers['reset-password|anonymous|en']!.names), query);
        const page = await res.text();
        assert.ok(page.includes(`<div class="alert alert-danger">${INVALID}</div>`), query);
        assert.match(page, /<a href="\/Auth\/ForgotPassword">Request a new link<\/a>/);
    }
    const res = await app.request(get('?token=a%22b&token=second'));
    assert.deepEqual([...res.headers.keys()].sort(), ownHeaders(headers['reset-password-token|anonymous|en']!.names));
    assert.equal(res.headers.get('cache-control'), headers['reset-password-token|anonymous|en']!.cacheControl);
    const page = await res.text();
    assert.match(page, /<title>Reset Password - ItemLogistics<\/title>/);
    assert.match(page, /id="Input_Token" name="Input.Token" value="a&quot;b" \/>/);
    assert.equal((await setUp(t, {}, { db: false }).app.request(get('?token=x'))).status, 503);
});

test('POST: the form rules and a mismatch show the form again, with no hash and nothing written', async (t) => {
    const { app, hashes, file, issue } = setUp(t);
    const token = await issue();
    const cases: [Record<string, string>, RegExp][] = [
        [{ 'Input.Token': token, 'Input.NewPassword': 'short', 'Input.ConfirmPassword': 'short' }, /Use at least 8 characters\./],
        [{ 'Input.Token': token, 'Input.NewPassword': NEW }, /data-valmsg-for="Input.ConfirmPassword" data-valmsg-replace="true">This field is required\./],
        // the code's hidden field has no message of its own: the form only, the field with the error class as Razor wrote it
        [{ 'Input.NewPassword': NEW, 'Input.ConfirmPassword': NEW },
            /<input type="hidden" class="input-validation-error" data-val="true" data-val-required="This field is required." id="Input_Token" name="Input.Token" value="" \/>/],
        // bound by the bare names: the form again, its errors under keys the page does not show
        [{ newpassword: 'short', confirmpassword: 'short' },
            /<input type="hidden" data-val="true"[^>]*name="Input.Token" value="" \/>[\s\S]*field-validation-valid" data-valmsg-for="Input.NewPassword"/],
        [{ 'Input.Token': token, 'Input.NewPassword': NEW, 'Input.ConfirmPassword': `${NEW} ` }, /<div class="alert alert-danger">Passwords do not match\.<\/div>/],
        [{ token, newpassword: NEW, confirmpassword: 'other one' }, /Passwords do not match\./],
        // bracket notation binds as MVC's JQueryForm value provider read it
        [{ 'Input[Token]': token, 'Input[NewPassword]': NEW, 'Input[ConfirmPassword]': 'other one' },
            /<div class="alert alert-danger">Passwords do not match\.<\/div>[\s\S]*name="Input.Token" value="[A-Za-z0-9_-]{43}" \/>/],
    ];
    for (const [form, shown] of cases) {
        const res = await app.request(post(form));
        assert.equal(res.status, 200, JSON.stringify(form));
        const page = await res.text();
        assert.match(page, shown, JSON.stringify(form));
        assert.doesNotMatch(page, /value="new password/, 'a password is never written back');
    }
    assert.deepEqual([hashes.length, completed(file).length], [0, 0]);
});

test('POST: a good code sets the password and a new stamp once, writes the row and sends to the sign-in page', async (t) => {
    const { app, file, issue, hashes } = setUp(t);
    const token = await issue();
    const before = user(file);
    const res = await app.request(reset(token));
    assert.deepEqual([res.status, res.headers.get('location')], [302, SUCCESS]);
    const after = user(file);
    assert.ok(await verifyPassword(after.PasswordHash, NEW));
    assert.notEqual(after.SecurityStamp, before.SecurityStamp);
    assert.match(after.SecurityStamp, /^[0-9A-F]{32}$/);
    assert.deepEqual(completed(file), [{ UserId: 1, Username: 'alex', Details: 'Password reset via emailed link', Timestamp: efDate(new Date(NOW)) }]);
    assert.equal(rows(file, 'SELECT UsedAt FROM PasswordResetTokens')[0]!['UsedAt'], efDate(new Date(NOW)));
    assert.ok(!(await (await app.request(reset(token, 'another password'))).text()).includes('<form'), 'used once');
    assert.equal(hashes.length, 1);
    assert.ok(await verifyPassword(user(file).PasswordHash, NEW));
});

test('POST: 200 made-up codes, an expired one, one of a suspended user and an ended one cost no hash', async (t) => {
    const { app, issue, file, hashes } = setUp(t);
    for (let i = 0; i < 200; i++) assert.ok((await (await app.request(reset(`made-up-${i}`))).text()).includes(INVALID));
    const old = await issue(1, NOW - TOKEN_LIFETIME_MS);
    const suspended = await issue(3);
    const ended = await issue(2);
    await issue(2);
    for (const token of [old, suspended, ended]) assert.ok((await (await app.request(reset(token))).text()).includes(INVALID));
    assert.deepEqual([hashes.length, completed(file).length], [0, 0]);
});

test('two connections with one code at once: exactly one sets the password', async (t) => {
    const first = setUp(t);
    const second = setUp(t, {}, { file: first.file });
    const token = await first.issue();
    const answers = await Promise.all([first.app.request(reset(token, 'password one')), second.app.request(reset(token, 'password two'))]);
    assert.deepEqual(answers.map((r) => r.status).sort(), [200, 302]);
    const winner = answers[0]!.status === 302 ? 'password one' : 'password two';
    assert.ok(await verifyPassword(user(first.file).PasswordHash, winner));
    assert.equal(completed(first.file).length, 1);
});

test('the hash runs in the turns of the sign-in page with no lock held; no turn or a lock held too long: 503, the link still open', async (t) => {
    let file = '';
    const free: boolean[] = [];
    const turns = new HashTurns();
    const s = setUp(t, { turns, hash: async (pw) => {
        const db = new DatabaseSync(file, { timeout: 0 });
        try {
            db.prepare('BEGIN IMMEDIATE').run();
            db.prepare('ROLLBACK').run();
            free.push(true);
        } finally {
            db.close();
        }
        assert.deepEqual(turns.state, { running: 1, waiting: 0 });
        return hashPassword(pw);
    } });
    file = s.file;
    assert.equal((await s.app.request(reset(await s.issue()))).status, 302);
    assert.deepEqual(free, [true]);

    const none = setUp(t, { turns: { run: () => Promise.reject(new NoTurn()) } as unknown as HashTurns });
    const token = await none.issue();
    const res = await none.app.request(reset(token));
    assert.deepEqual([res.status, await res.text()], [503, 'Signing in is not possible just now. Try again in a minute.']);
    const locked = setUp(t, { writeMs: 300 }, { file: none.file });
    const lock = await holdLock(none.file);
    t.after(lock.release);
    const busy = await locked.app.request(reset(token));
    assert.equal(busy.status, 503);
    await lock.release();
    assert.deepEqual(locked.lines.filter((l) => l['event'] === 'reset-busy').map((l) => l.level), ['warn']);
    assert.equal(completed(none.file).length, 0);
    assert.equal((await locked.app.request(reset(token))).status, 302, 'the link was still open');
});

test('the 12 s budget: a slow hash leaves the write only what is left of it', async (t) => {
    // The hash takes 550 ms of a 700 ms budget counted from the POST's start, so the write may wait 150 ms at most (writeMs alone
    // would give it 5 s, a budget counted after the hash 700 ms)
    const s = setUp(t, { writeMs: 5_000, budgetMs: 700, hash: async (pw) => {
        await new Promise((resolve) => setTimeout(resolve, 550));
        return hashPassword(pw);
    } });
    const token = await s.issue();
    const lock = await holdLock(s.file);
    t.after(lock.release);
    assert.equal((await s.app.request(reset(token))).status, 503);
    assert.equal(s.waits.length, 1);
    assert.ok(s.waits[0]! <= 150, `the write had ${s.waits[0]} ms`);
    await lock.release();
    assert.equal(completed(s.file).length, 0);
    assert.deepEqual(s.lines.filter((l) => l['event'] === 'reset-busy').map((l) => l.level), ['warn']);
});

test('a reset ends the sign-in brake\'s wait for that username, from every address and browser, and nothing else', async (t) => {
    const brakes = new Brakes(() => {}, { now: () => 0, sweepEvery: false });
    const { app, issue } = setUp(t, { brakes });
    const login = brakes.map('login');
    const keys = [`192.0.2.10\n${sha('alex')}`, `known:nonce\n${sha('alex')}`, `192.0.2.10\n${sha('sam')}`, `192.0.2.10\n${sha('Alex')}`];
    for (const key of keys) for (let i = 0; i < 5; i++) {
        const slot = login.take(key, 'x');
        assert.ok(!isRefused(slot));
        slot.fail();
    }
    for (let i = 0; i < 3; i++) {
        const slot = brakes.map('forgot').take(`192.0.2.10\n${sha('alex')}`, 'x');
        assert.ok(!isRefused(slot));
        slot.fail();
    }
    assert.equal((await app.request(reset(await issue()))).status, 302);
    assert.deepEqual(keys.map((k) => login.peek(k)?.waiting ?? false), [false, false, true, true]);
    assert.equal(brakes.map('forgot').peek(`192.0.2.10\n${sha('alex')}`)?.failures, 3, 'the reset requests still count');
});
