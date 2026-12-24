// The sign-in page in Node (#65 step 8h, signin/pages/login.ts) on a real createApp and database file: the page and
// the signed-in redirects, the order of the POST (503, blank, brake, hash, write), the one transaction, the known
// browser end to end, the slot given back on every other end, and the burst of parallel tries.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { Brakes } from '../src/signin/brake.ts';
import { HashTurns } from '../src/signin/hash-turns.ts';
import { signInParts, type SignInParts } from '../src/signin/pages/login.ts';
import { dummyVerify, verifyPassword } from '../src/signin/password.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { ownHeaders } from './contract-records.ts';
import { rows, setting, sql } from './notify-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { holdLock, notedAccess, NOW, sessions, signinDb, spellings } from './signin-helpers.ts';

const KEY = 'login-test-'.padEnd(43, 'k');
const headers = JSON.parse(readFileSync(new URL('../../tests/contract/expected/headers.json', import.meta.url), 'utf8')) as
    Record<string, { names: string[]; cacheControl: string | null }>;
const [{ password: PASSWORD, hash: HASH }] = JSON.parse(readFileSync(new URL('../../tests/fixtures/password-hashes.json', import.meta.url), 'utf8')) as
    [{ password: string; hash: string }];

interface Options { verify?: SignInParts['verify']; db?: boolean; turns?: HashTurns; writeMs?: number; budgetMs?: number }

function setUp(t: { after(fn: () => void): void }, options: Options = {}) {
    const file = signinDb(t);
    sql(file, 'UPDATE Users SET PasswordHash = ?', HASH);
    const lines: string[] = [];
    const brakeLines: string[] = [];
    let at = 0;
    const brakes = new Brakes((level, msg) => brakeLines.push(`${level} ${msg}`), { now: () => at, sweepEvery: false });
    const calls = { verify: 0, dummy: 0 };
    const verify = options.verify ?? verifyPassword;
    const { access, waits } = notedAccess(file);
    const app = createApp(KEY, texts, (level, msg) => lines.push(`${level} ${msg}`), {
        assets, db: options.db === false ? null : access, sessions: options.db === false ? null : createSessionStore(file), now: () => NOW,
        signin: { brakes, turns: options.turns ?? new HashTurns(), verify: (stored, pw) => { calls.verify++; return verify(stored, pw); },
            dummy: (pw) => { calls.dummy++; return dummyVerify(pw); }, writeMs: options.writeMs, budgetMs: options.budgetMs },
    });
    return { file, app, lines, brakeLines, brakes, calls, waits, wait: (ms: number) => (at += ms) };
}

interface Send { client?: string; cookie?: string; https?: boolean; lang?: string; shell?: boolean; type?: string; signal?: AbortSignal }

function post(form: Record<string, string> | string, s: Send = {}): Request {
    const h: Record<string, string> = { [KEY_HEADER]: KEY, [CULTURE_HEADER]: s.lang ?? 'en', 'Content-Type': s.type ?? 'application/x-www-form-urlencoded' };
    if (s.shell !== false) h[SHELL_HEADER] = encodeShell({ ...shell({ path: '/Auth/Login', returnUrl: '%2FAuth%2FLogin' }), client: s.client ?? '192.0.2.10', https: s.https ?? false });
    if (s.cookie !== undefined) h['Cookie'] = s.cookie;
    return new Request('http://node/Auth/Login', { method: 'POST', headers: h, body: typeof form === 'string' ? form : new URLSearchParams(form).toString(), signal: s.signal });
}

function get(query = '', roles: string | null = null): Request {
    const h: Record<string, string> = { [KEY_HEADER]: KEY, [CULTURE_HEADER]: 'en',
        [SHELL_HEADER]: encodeShell(shell({ user: roles === null ? null : {}, path: '/Auth/Login', returnUrl: '%2FAuth%2FLogin' })) };
    if (roles !== null) h[ROLES_HEADER] = roles;
    return new Request(`http://node/Auth/Login${query}`, { headers: h });
}

const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
const answer = async (res: Response) => [res.status, await res.text()] as const;
const WRONG = { username: 'alex', password: 'wrong' };
const RIGHT = { username: 'alex', password: PASSWORD };

test('GET: the page as recorded, with the forgot link only while the email module is on and mail is ready', async (t) => {
    const { app, file } = setUp(t);
    const res = await app.request(get('?success=%3Cb%3EDone%3C%2Fb%3E&returnUrl=%2FReports'));
    assert.equal(res.status, 200);
    const recorded = headers['login-page|anonymous|en']!;
    assert.deepEqual([...res.headers.keys()].sort(), ownHeaders(recorded.names));
    assert.deepEqual([res.headers.get('cache-control'), res.headers.get('content-type')], [recorded.cacheControl, 'text/html; charset=utf-8']);
    assert.match(res.headers.get('set-cookie')!, /^inv_csrf=[A-Za-z0-9_-]{43}; path=\/; samesite=lax; httponly$/);
    const page = await res.text();
    assert.match(page, /<title>Login - ItemLogistics<\/title>/);
    assert.match(page, /<div class="alert alert-success">&lt;b&gt;Done&lt;\/b&gt;<\/div>/);
    assert.match(page, /<input type="hidden" id="returnUrl" value="\/Reports" \/>/);
    assert.match(page, /<input type="hidden" id="af-token" name="__RequestVerificationToken" value="[A-Za-z0-9_-]{86}" \/>/);
    assert.match(page, /reset-admin-password\.sh/);
    assert.match(page, /<script src="\/js\/login\.js\?v=[A-Za-z0-9_-]+"><\/script>/);
    const bare = await (await app.request(get('?success=&returnUrl='))).text();
    assert.doesNotMatch(bare, /alert-success/);
    assert.match(bare, /<input type="hidden" id="returnUrl" \/>/);
    setting(file, 'module.email.enabled', 'true');
    assert.doesNotMatch(await (await app.request(get())).text(), /href="\/Auth\/ForgotPassword"/, 'on, but mail is not ready');
    for (const [k, v] of [['module.email.smtpHost', 'mail.b.test'], ['module.email.smtpPort', '25'], ['module.email.smtpSecurity', 'none'], ['module.email.fromAddress', 'a@b.test']])
        setting(file, k!, v!);
    assert.match(await (await app.request(get())).text(), /<a href="\/Auth\/ForgotPassword">Forgot your password\?<\/a>/);
});

test('GET signed in: to the local returnUrl (any case of the name, ~/x as /x), else to /, for every role', async (t) => {
    const { app } = setUp(t);
    const to = async (query: string, roles = 'Admin') => {
        const res = await app.request(get(query, roles));
        assert.equal(res.status, 302, query);
        return res.headers.get('location');
    };
    assert.equal(await to('?returnUrl=/Reports'), '/Reports');
    assert.equal(await to('?ReturnUrl=/Reports&returnUrl=/Other'), '/Reports');
    assert.equal(await to('?returnUrl=~/Reports'), '/Reports');
    assert.equal(await to('?returnUrl=https://example.org/'), '/');
    assert.equal(await to('?returnUrl=//example.org'), '/');
    assert.equal(await to(''), '/');
    for (const role of ['Manager', 'Staff', 'Viewer']) for (const query of ['', '?returnUrl=']) assert.equal(await to(query, role), '/', role);
    assert.equal(await to('?returnUrl=/Terminal', 'Staff'), '/Terminal');
});

test('POST: 503 without the database, 400 for a blank field (not counted), 400 for a wrong password (counted)', async (t) => {
    assert.deepEqual(await answer(await setUp(t, { db: false }).app.request(post(RIGHT))),
        [503, 'Signing in is not possible just now. Try again in a minute.']);
    const { app, brakes, calls } = setUp(t);
    for (const form of [{ username: ' ', password: 'x' }, { username: 'alex', password: '\u00a0' }, {}, 'username=alex'] as (Record<string, string> | string)[])
        for (let i = 0; i < 3; i++)
            assert.deepEqual(await answer(await app.request(post(form))), [400, 'Username and password are required.']);
    const json = await app.request(post(JSON.stringify(RIGHT), { type: 'application/json' }));
    assert.equal(json.status, 400, 'not a form: nothing in it');
    assert.equal(calls.verify, 0);
    assert.equal(brakes.map('login').size, 0);
    const res = await app.request(post(WRONG));
    assert.deepEqual([res.status, res.headers.get('content-type'), await res.text()], [400, 'text/plain; charset=utf-8', 'Invalid username or password.']);
    assert.equal(brakes.map('login').size, 1);
});

test('POST: after 5 failures the pair waits 15 minutes, the right password too; other accounts and addresses are not held', async (t) => {
    const { app, file, calls, wait } = setUp(t);
    // the name trimmed with .NET's white space, unknown and suspended names counted alike
    for (const username of ['alex', ' alex\u00a0', 'alex', 'alex', 'alex'])
        assert.equal((await app.request(post({ username, password: 'wrong' }))).status, 400);
    assert.equal(calls.verify, 5);
    const res = await app.request(post(RIGHT));
    assert.deepEqual([res.status, res.headers.get('retry-after'), res.headers.get('content-type'), await res.text()],
        [429, '900', 'text/plain; charset=utf-8', 'Too many failed sign-ins. Try again in 15 minutes.']);
    assert.equal(calls.verify, 5, 'refused without a hash');
    assert.deepEqual(await answer(await app.request(post(RIGHT, { lang: 'de' }))),
        [429, 'Zu viele fehlgeschlagene Anmeldungen. In 15 Minuten noch einmal versuchen.']);
    wait(14 * 60_000 + 1);
    assert.deepEqual(await answer(await app.request(post(RIGHT))), [429, 'Too many failed sign-ins. Try again in 1 minute.']);
    assert.equal(sessions(file).length, 0);
    assert.equal((await app.request(post(RIGHT, { client: '192.0.2.11' }))).status, 200, 'another address');
    sql(file, "UPDATE Users SET IsActive = 1 WHERE Username = 'kim'");
    assert.equal((await app.request(post({ username: 'kim', password: PASSWORD }))).status, 200, 'another account');
    for (const username of ['nobody', 'nobody', 'nobody', 'nobody', 'nobody'])
        assert.equal((await app.request(post({ username, password: PASSWORD }))).status, 400);
    assert.equal((await app.request(post({ username: 'nobody', password: PASSWORD }))).status, 429, 'an unknown name waits alike');
    wait(60_000);
    assert.equal((await app.request(post(RIGHT))).status, 200, 'the wait is over');
});

test('POST: a sign-in clears its key, so the failures before it no longer count', async (t) => {
    const { app } = setUp(t);
    for (let round = 0; round < 3; round++) {
        for (let i = 0; i < 4; i++) assert.equal((await app.request(post(WRONG))).status, 400, `round ${round}, failure ${i + 1}`);
        assert.equal((await app.request(post(RIGHT))).status, 200, `round ${round}: the sign-in`);
    }
});

test('POST success: one transaction with the session, LastLoginAt, the activity row and the push; the cookies; the redirect', async (t) => {
    const { app, file } = setUp(t);
    const old = 'b'.repeat(43);
    const res = await app.request(post({ ...RIGHT, stay: 'true', ReturnUrl: '~/Reports' }, { cookie: `.AspNetCore.Cookies=x; .AspNetCore.CookiesC1=y; inv_session=${old}`, https: true }));
    assert.deepEqual([res.status, res.headers.get('content-type'), await res.text()], [200, 'application/json; charset=utf-8', '{"redirect":"~/Reports"}']);
    const cookies = res.headers.getSetCookie();
    assert.match(cookies[0]!, /^inv_session=[A-Za-z0-9_-]{43}; expires=[^;]+; path=\/; secure; samesite=lax; httponly$/);
    assert.deepEqual(cookies.slice(1, 3), ['.AspNetCore.Cookies=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/',
        '.AspNetCore.CookiesC1=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/']);
    assert.match(cookies[3]!, /^inv_known=\d+\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}; max-age=15552000; path=\/Auth; secure; samesite=lax; httponly$/);
    assert.equal(sessions(file).length, 1);
    assert.equal(sessions(file)[0]!.Persistent, 1);
    assert.deepEqual(rows(file, "SELECT LastLoginAt FROM Users WHERE Username = 'alex'"), [{ LastLoginAt: '2026-12-15 12:00:00' }]);
    assert.deepEqual(rows(file, 'SELECT UserId, Username, Action, EntityType, EntityId, Details, Timestamp FROM ActivityLogs'),
        [{ UserId: 1, Username: 'alex', Action: 'Login', EntityType: null, EntityId: null, Details: 'User logged in', Timestamp: '2026-12-15 12:00:00' }]);
    assert.deepEqual(rows(file, 'SELECT Kind, Name, Payload FROM Notifications'), [{ Kind: 'notice', Name: 'login', Payload: '{"user":"Alex Admin"}' }]);
    // Staff without a local returnUrl go to the overview too, and back to the Terminal from its sign-in; the JSON escapes as MVC's default encoder
    const staff = await app.request(post({ username: 'sam', password: PASSWORD, returnUrl: 'https://example.org/' }));
    assert.equal(await staff.text(), '{"redirect":"/"}');
    assert.equal(await (await app.request(post({ username: 'sam', password: PASSWORD, returnUrl: '/Terminal' }))).text(), '{"redirect":"/Terminal"}');
    assert.equal(await (await app.request(post({ ...RIGHT, returnUrl: "/a?b=1&c='x'" }))).text(), '{"redirect":"/a?b=1\\u0026c=\\u0027x\\u0027"}');
});

test('POST: a fault before the commit leaves nothing and gives the slot back; so does a fault in the user read or the hash', async (t) => {
    const { app, file, brakes, lines } = setUp(t);
    sql(file, "CREATE TRIGGER no_log BEFORE INSERT ON ActivityLogs BEGIN SELECT RAISE(ABORT, 'injected'); END");
    assert.equal((await app.request(post(RIGHT))).status, 500);
    assert.deepEqual([sessions(file).length, rows(file, 'SELECT * FROM Notifications').length], [0, 0]);
    assert.deepEqual(rows(file, "SELECT LastLoginAt FROM Users WHERE Username = 'alex'"), [{ LastLoginAt: null }]);
    sql(file, 'DROP TRIGGER no_log');
    sql(file, "CREATE TRIGGER no_session BEFORE INSERT ON Sessions BEGIN SELECT RAISE(ABORT, 'injected'); END");
    assert.equal((await app.request(post(RIGHT))).status, 500);
    sql(file, 'DROP TRIGGER no_session');
    sql(file, 'ALTER TABLE Users RENAME TO UsersAway');
    assert.equal((await app.request(post(RIGHT))).status, 500);
    sql(file, 'ALTER TABLE UsersAway RENAME TO Users');
    assert.equal(brakes.map('login').size, 0, 'every slot given back, nothing counted');
    assert.equal(lines.filter((l) => l === 'error request failed').length, 3);
    const broken = setUp(t, { verify: () => Promise.reject(new Error('injected')) });
    assert.equal((await broken.app.request(post(RIGHT))).status, 500);
    assert.equal(broken.brakes.map('login').size, 0);
    assert.equal((await app.request(post(RIGHT))).status, 200);
});

test('POST: a new stamp between the user read and the write counts as a wrong password and makes no session', async (t) => {
    let file = '';
    const s = setUp(t, { verify: async (stored, pw) => {
        sql(file, "UPDATE Users SET SecurityStamp = 'S2' WHERE Username = 'alex'");
        return verifyPassword(stored, pw);
    } });
    file = s.file;
    assert.deepEqual(await answer(await s.app.request(post(RIGHT))), [400, 'Invalid username or password.']);
    assert.equal(sessions(file).length, 0);
    assert.deepEqual(s.brakes.map('login').peek(`192.0.2.10\n${sha('alex')}`), { failures: 1, slots: 0, waiting: false });
});

test('POST: the write waits for a lock another program holds for 3 s and still signs in', async (t) => {
    const { app, file } = setUp(t, { writeMs: 120_000, budgetMs: 120_000 });
    const lock = await holdLock(file);
    t.after(lock.release);
    let answered = false;
    const signedIn = Promise.resolve(app.request(post(RIGHT))).finally(() => (answered = true));
    await sleep(3_000);
    assert.equal(answered, false);
    await lock.release();
    assert.equal((await signedIn).status, 200);
});

test('POST: a request the client gave up on still ends: its wrong password is counted, its slot gone', async (t) => {
    let release = (): void => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const { app, brakes } = setUp(t, { verify: async () => { await held; return false; } });
    const abort = new AbortController();
    const pending = app.request(post(WRONG, { signal: abort.signal }));
    await sleep(10);
    abort.abort();
    release();
    await Promise.resolve(pending).catch(() => undefined);
    await sleep(10);
    assert.deepEqual(brakes.map('login').peek(`192.0.2.10\n${sha('alex')}`), { failures: 1, slots: 0, waiting: false });
});

test('POST: without the shell context 500 with one error line, nothing counted', async (t) => {
    const { app, lines, brakes, calls } = setUp(t);
    assert.equal((await app.request(post(RIGHT, { shell: false }))).status, 500);
    assert.deepEqual(lines, ['error request failed']);
    assert.deepEqual([brakes.map('login').size, calls.verify], [0, 0]);
});

test('the known browser: when the address waits, a browser that signed in before still signs in, under its own counter', async (t) => {
    const { app, file, brakeLines } = setUp(t);
    const first = await app.request(post(RIGHT));
    const known = first.headers.getSetCookie().find((c) => c.startsWith('inv_known='))!.split(';')[0]!;
    assert.deepEqual(rows(file, "SELECT count(*) AS n FROM NodeState WHERE Key = 'signin.known.secret'"), [{ n: 1 }]);
    for (let i = 0; i < 5; i++) await app.request(post(WRONG));
    assert.equal((await app.request(post(RIGHT))).status, 429, 'the address waits');
    assert.equal((await app.request(post(RIGHT, { cookie: `a=1; ${known}` }))).status, 200, 'the known browser signs in');
    assert.equal((await app.request(post({ username: 'sam', password: 'x' }, { cookie: known }))).status, 400, 'for its own account only');
    for (let i = 0; i < 5; i++) await app.request(post(WRONG, { cookie: known }));
    assert.equal((await app.request(post(RIGHT, { cookie: known }))).status, 429, 'its own counter waits too');
    assert.deepEqual(brakeLines, ['info sign-in brake: login from 192.0.2.10 waits 15 min',
        'info sign-in brake: login from known browser waits 15 min'], 'a known browser is logged without an address');
});

test('a burst of 50 parallel wrong passwords gets exactly 5 hashes, for an address, a known browser and spellings of one cookie', async (t) => {
    const slow = async (stored: string, pw: string) => { await sleep(30); return verifyPassword(stored, pw); };
    const { app, calls, brakes } = setUp(t, { verify: slow });
    const statuses = async (sends: Send[]) => (await Promise.all(sends.map((s) => app.request(post(WRONG, s))))).map((r) => r.status);
    const count = (list: number[]) => [list.filter((s) => s === 400).length, list.filter((s) => s === 429).length];
    assert.deepEqual(count(await statuses(Array(50).fill({}))), [5, 45]);
    assert.equal(calls.verify, 5);
    const known = (await app.request(post(RIGHT, { client: '198.51.100.1' }))).headers.getSetCookie().find((c) => c.startsWith('inv_known='))!;
    const value = known.slice('inv_known='.length, known.indexOf(';'));
    calls.verify = 0;
    assert.deepEqual(count(await statuses(Array(50).fill({ cookie: `inv_known=${value}` }))), [5, 45]);
    assert.equal(calls.verify, 5);
    calls.verify = 0;
    const keys = brakes.map('login').size;
    const variants = spellings(value).map((v) => ({ cookie: `inv_known=${v}`, client: '203.0.113.9' }));
    const sends = [...Array(25).fill({ cookie: `inv_known=${value}`, client: '203.0.113.9' }), ...Array(25).fill(0).map((_, i) => variants[i % variants.length]!)];
    const answers = await statuses(sends);
    assert.equal(calls.verify, 5, 'the known key waits already; every variant counts under the address, 5 at most');
    assert.deepEqual(count(answers), [5, 45]);
    assert.equal(brakes.map('login').size, keys + 1, 'one new counter: the address of the variants');
});

test('POST: an unknown or suspended name costs the dummy hash, never the account\'s, and counts as a wrong password', async (t) => {
    const { app, calls, brakes } = setUp(t);
    assert.deepEqual(await answer(await app.request(post({ username: 'nobody', password: PASSWORD }))), [400, 'Invalid username or password.']);
    assert.deepEqual(await answer(await app.request(post({ username: 'kim', password: PASSWORD }))), [400, 'Invalid username or password.']);
    assert.deepEqual([calls.dummy, calls.verify], [2, 0]);
    assert.equal(brakes.map('login').peek(`192.0.2.10\n${sha('kim')}`)!.failures, 1, 'the suspended account');
    await app.request(post(RIGHT));
    assert.deepEqual([calls.dummy, calls.verify], [2, 1]);
});

test('POST: a 503 for want of a hash turn gives the slot back and counts nothing', async (t) => {
    let release = (): void => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const { app, brakes } = setUp(t, { turns: new HashTurns({ atOnce: 1, perSource: 0 }), verify: async () => { await held; return false; } });
    const first = app.request(post(WRONG));
    await sleep(10);
    for (let i = 0; i < 8; i++)
        assert.deepEqual(await answer(await app.request(post(WRONG))), [503, 'Signing in is not possible just now. Try again in a minute.']);
    assert.deepEqual(brakes.map('login').peek(`192.0.2.10\n${sha('alex')}`), { failures: 0, slots: 1, waiting: false }, 'only the try that hashes');
    release();
    assert.equal((await first).status, 400);
    assert.deepEqual(brakes.map('login').peek(`192.0.2.10\n${sha('alex')}`), { failures: 1, slots: 0, waiting: false });
});

test('POST: the write waits for the lock at most writeMs, and at most what is left of the budget; its 503 counts nothing', async (t) => {
    const { app, file, brakes, lines, waits } = setUp(t, { writeMs: 300 });
    const lock = await holdLock(file);
    t.after(lock.release);
    assert.deepEqual(await answer(await app.request(post(RIGHT))), [503, 'Signing in is not possible just now. Try again in a minute.']);
    const late = setUp(t, { budgetMs: 700, verify: async (stored, pw) => { await sleep(400); return verifyPassword(stored, pw); } });
    const held = await holdLock(late.file);
    t.after(held.release);
    assert.equal((await late.app.request(post(RIGHT))).status, 503);
    // The second one: what the 400 ms of the check left of 700
    for (const had of [waits, late.waits]) assert.ok(had.length === 1 && had[0]! <= 300, `the write had ${had.join()} ms`);
    for (const s of [{ brakes, file }, late]) {
        assert.equal(s.brakes.map('login').size, 0, 'the slot given back, nothing counted');
        assert.equal(sessions(s.file).length, 0);
    }
    assert.ok(lines.some((l) => l.startsWith('warn the database stayed locked')));
    await Promise.all([lock.release(), held.release()]);
    const parts = signInParts(() => {});
    assert.deepEqual([parts.writeMs, parts.budgetMs], [10_000, 12_000], 'the times a sign-in may take');
    parts.brakes.stop();
});

test('POST: the form as Request.Form reads it: multipart too, repeated fields joined without empty values, at most 64 KB', async (t) => {
    const { app, brakes, calls } = setUp(t);
    const multipart = new FormData();
    multipart.append('Username', 'alex');
    multipart.append('PASSWORD', PASSWORD);
    multipart.append('stay', new Blob(['true']), 'stay.txt');
    multipart.append('returnUrl', '/Items');
    const encoded = new Response(multipart);
    const res = await app.request(post(await encoded.text(), { type: encoded.headers.get('content-type')! }));
    assert.deepEqual(await answer(res), [200, '{"redirect":"/Items"}']);
    assert.match(res.headers.getSetCookie()[0]!, /^inv_session=[A-Za-z0-9_-]{43}; path=\/; samesite=lax; httponly$/, 'a file is no form value');
    assert.deepEqual(await answer(await app.request(post(`username=&username=alex&password=${encodeURIComponent(PASSWORD)}&returnUrl=&returnUrl=/Items`))),
        [200, '{"redirect":"/Items"}']);
    assert.deepEqual(await answer(await app.request(post('--x\r\nbroken', { type: 'multipart/form-data; boundary=x' }))),
        [400, 'Username and password are required.']);
    calls.verify = 0;
    const big = `username=alex&password=wrong&x=${'a'.repeat(64 * 1024)}`;
    for (const r of [post(big), new Request(post('username=alex&password=wrong'), { headers: { ...Object.fromEntries(post({}).headers), 'Content-Length': '70000' } })]) {
        const over = await app.request(r);
        assert.deepEqual([over.status, await over.text()], [413, '']);
    }
    assert.deepEqual([calls.verify, brakes.map('login').size], [0, 0], 'nothing hashed, nothing counted');
});
