// The forgot page in Node (#65 step 8i, signin/pages/forgot.ts) on a real createApp, database file and local mail
// server: the page, the order of the POST (form, brake, link start, user, answer, link, mail, row), the same confirmation
// for every input before anything is done for it, the brake on reset requests with its known browser, and the 12 s budget with the lock held and a
// mail that hangs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER } from '../src/app.ts';
import { SERVER } from '../src/audit/who.ts';
import { efDate } from '../src/db/db.ts';
import type { NotifyContext } from '../src/notify/sender.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { Brakes } from '../src/signin/brake.ts';
import { dotted } from '../src/signin/form.ts';
import { ensureSecret, knownCookie } from '../src/signin/known.ts';
import type { SignInParts } from '../src/signin/pages/login.ts';
import { accessTo, type At } from './any-db.ts';
import { reachedBefore } from './helpers.ts';
import { rows, SECOND, setting, sql, type LogLine } from './notify-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { noteTimers, readMail, smtpOn, smtpServer, type SmtpOptions } from './smtp-helpers.ts';
import { holdLock, notedAccess, NOW, readyLock, signinDb } from './signin-helpers.ts';

const KEY = 'forgot-test-'.padEnd(43, 'k');
const MIN = 60_000;
const CONFIRMATION = "If that account exists and has an email on file, we&#39;ve sent a password reset link to it.";

interface Options { on?: SmtpOptions['on']; signin?: Partial<SignInParts>; ready?: boolean; db?: boolean; notify?: boolean; second?: number; broken?: boolean }

async function setUp(t: { after(fn: () => Promise<void> | void): void }, options: Options = {}) {
    const file = signinDb(t);
    sql(file, "UPDATE Users SET Email = lower(Username) || '@example.test' WHERE Id IN (1, 3)");
    const mailer = await smtpServer(t, { on: options.on });
    if (options.ready !== false) smtpOn(file, { port: String(mailer.port) });
    const lines: LogLine[] = [];
    const log = (level: string, msg: string, fields = {}) => void lines.push({ level, msg, ...fields });
    let at = 0;
    const work: Promise<void>[] = [];
    const brakes = new Brakes(log, { now: () => at, sweepEvery: false });
    const notify: NotifyContext = { place: file, second: options.second ?? SECOND, outbound: 'loopback', now: () => NOW, log };
    const { access, waits, named } = notedAccess(file);
    const db = options.broken ? { ...access, write: () => Promise.reject(new Error('broken')) } : access;
    const app = createApp(KEY, texts, log, {
        assets, db: options.db === false ? null : db, notify: options.notify === false ? null : notify, now: () => NOW, signin: { brakes, own: (host) => host === 'localhost', later: (job) => void work.push(job()), ...options.signin },
    });
    /** The answer, once what the request began after it is done */
    const request = async (req: Request): Promise<Response> => {
        const res = await app.request(req);
        await Promise.all(work);
        return res;
    };
    const mails = () => mailer.mails.map((m) => ({ to: m.to, ...readMail(m.text) }));
    return { file, app: { request }, mailer, lines, brakes, mails, waits, named, wait: (ms: number) => (at += ms) };
}

interface Send { client?: string; cookie?: string; lang?: string; host?: string; https?: boolean }

function post(input: string | Record<string, string>, s: Send = {}): Request {
    const h: Record<string, string> = { [KEY_HEADER]: KEY, [CULTURE_HEADER]: s.lang ?? 'en', 'Content-Type': 'application/x-www-form-urlencoded',
        [SHELL_HEADER]: encodeShell({ ...shell({ path: '/Auth/ForgotPassword', returnUrl: '%2FAuth%2FForgotPassword' }), client: s.client ?? '192.0.2.10',
            host: s.host ?? 'localhost:5050', https: s.https ?? false }) };
    if (s.cookie !== undefined) h['Cookie'] = s.cookie;
    const form = typeof input === 'string' ? { 'Input.UsernameOrEmail': input } : input;
    return new Request('http://node/Auth/ForgotPassword', { method: 'POST', headers: h, body: new URLSearchParams(form).toString() });
}

const get = (): Request => new Request('http://node/Auth/ForgotPassword', { headers: { [KEY_HEADER]: KEY, [CULTURE_HEADER]: 'en',
    [SHELL_HEADER]: encodeShell(shell({ path: '/Auth/ForgotPassword', returnUrl: '%2FAuth%2FForgotPassword' })) } });

const tokens = (file: At) => rows(file, 'SELECT UserId, TokenHash, ExpiresAt, CreatedAt, UsedAt FROM PasswordResetTokens ORDER BY Id');
const activity = (file: At) => rows(file, "SELECT UserId, Username, Action, Details, Timestamp FROM ActivityLogs WHERE lower(Action) LIKE lower('PasswordReset%') ORDER BY Id");
const codeOf = (text: string): string => text.match(/\/Auth\/ResetPassword\?token=([A-Za-z0-9_-]{43})(?:\s|$)/)![1]!;
const upperSha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex').toUpperCase();

test('GET and POST: to the sign-in page unless the email module is on, mail is ready and the process can send; 503 without the database', async (t) => {
    const off = await setUp(t, { ready: false });
    for (const req of [get(), post('alex')]) {
        const res = await off.app.request(req);
        assert.deepEqual([res.status, res.headers.get('location')], [302, '/Auth/Login']);
    }
    smtpOn(off.file, { port: String(off.mailer.port) });
    setting(off.file, 'module.email.enabled', 'false');
    assert.equal((await off.app.request(get())).status, 302, 'ready, but the module is off');
    setting(off.file, 'module.email.enabled', 'true');
    setting(off.file, 'module.email.smtpUser', 'store');
    assert.equal((await off.app.request(get())).status, 302, 'on, but a login without a password is not ready');
    assert.equal(off.brakes.map('forgot').size, 0);
    assert.equal(off.mailer.seen.connections, 0);
    // set up, but without the notify context (no queue tables, or the file was locked at start): nothing to send with
    const mute = await setUp(t, { notify: false });
    for (const req of [get(), post('alex')]) {
        const res = await mute.app.request(req);
        assert.deepEqual([res.status, res.headers.get('location')], [302, '/Auth/Login']);
    }
    assert.deepEqual([tokens(mute.file).length, mute.brakes.map('forgot').size, mute.mailer.seen.connections], [0, 0, 0]);
    const none = await setUp(t, { db: false });
    assert.equal((await none.app.request(get())).status, 503);
    assert.equal((await none.app.request(post('alex'))).status, 503);
});

test('GET: the form with its antiforgery field, the token cookie and headers', async (t) => {
    const { app } = await setUp(t);
    const res = await app.request(get());
    assert.equal(res.status, 200);
    assert.deepEqual(['cache-control', 'x-frame-options'].map((h) => res.headers.get(h)), ['no-cache, no-store', 'SAMEORIGIN']);
    assert.match(res.headers.get('set-cookie')!, /^inv_csrf=[A-Za-z0-9_-]{43}; path=\/; samesite=lax; httponly$/);
    const page = await res.text();
    assert.match(page, /<title>Forgot Password - ItemLogistics<\/title>/);
    assert.match(page, /name="Input\.UsernameOrEmail" value="" \/>/);
    assert.match(page, /<input name="__RequestVerificationToken" type="hidden" value="[A-Za-z0-9_-]{86}"><\/form>/);
});

test('POST: a blank field shows the form again, not counted; a known user gets one mail whose link is good for 30 minutes', async (t) => {
    const { app, file, brakes, mails, lines } = await setUp(t);
    for (const form of [' ', { other: 'x' }, { 'input.usernameoremail': '\u00a0' }] as (string | Record<string, string>)[]) {
        const res = await app.request(post(form));
        assert.equal(res.status, 200);
        const page = await res.text();
        // without an "Input" name MVC bound the bare names: the form again, but its error under a key the page does not show
        if (typeof form !== 'string' && 'other' in form) {
            assert.match(page, /data-valmsg-for="Input.UsernameOrEmail" data-valmsg-replace="true"><\/span>/);
            assert.doesNotMatch(page, /input-validation-error/);
        } else assert.match(page, /data-valmsg-for="Input.UsernameOrEmail" data-valmsg-replace="true">This field is required.<\/span>/);
    }
    assert.equal(brakes.map('forgot').size, 0);
    const res = await app.request(post(' alex ', { lang: 'de' }));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('set-cookie'), null, 'the confirmation has no form');
    assert.match(await res.text(), /alert-success/);
    const [mail] = mails();
    assert.deepEqual([mails().length, mail!.to, mail!.subject], [1, 'alex@example.test', 'Passwort zurücksetzen']);
    const code = codeOf(mail!.text);
    assert.ok(mail!.text.includes(`http://localhost:5050/Auth/ResetPassword?token=${code}`));
    assert.deepEqual(tokens(file), [{ UserId: 1, TokenHash: upperSha(code), ExpiresAt: efDate(new Date(NOW + 30 * MIN)), CreatedAt: efDate(new Date(NOW)), UsedAt: null }]);
    assert.deepEqual(activity(file), [{ UserId: 1, Username: 'alex', Action: 'PasswordResetRequested', Details: 'Password reset link emailed', Timestamp: efDate(new Date(NOW)) }]);
    // by the e-mail address too; the new link ends the open one
    await app.request(post('alex@example.test'));
    assert.equal(mails().length, 2);
    assert.deepEqual(tokens(file).map((r) => r['UsedAt']), [efDate(new Date(NOW)), null]);
    assert.ok(!JSON.stringify(lines).includes(code), 'no link in the log');
});

test('POST: the link and the row of the log are written by nobody: whoever types a name is not proven to be the account', async (t) => {
    const { app, file, named } = await setUp(t);
    await app.request(post('alex'));
    assert.deepEqual([tokens(file).length, activity(file).length], [1, 1]);
    assert.deepEqual(named, Array(2).fill({ id: null, username: null, origin: 'page' }));
});

test('POST: the field in bracket notation binds as MVC bound it; a file named Input keeps the prefix', async (t) => {
    assert.deepEqual(['Input[UsernameOrEmail]', 'Input[UsernameOrEmail][]', 'a[0][b]', 'a[]', 'x', 'a[b', '[]Input'].map(dotted),
        ['Input.UsernameOrEmail', 'Input.UsernameOrEmail', 'a[0].b', 'a', 'x', null, 'Input']);
    const { app, mails } = await setUp(t);
    let res = await app.request(post({ 'input[usernameoremail]': 'alex' }));
    assert.ok((await res.text()).includes(CONFIRMATION));
    assert.equal(mails().length, 1);
    // the dotted name and the query come first
    res = await app.request(post({ 'Input[UsernameOrEmail]': 'alex', 'Input.UsernameOrEmail': 'nobody' }));
    assert.ok((await res.text()).includes(CONFIRMATION));
    assert.equal(mails().length, 1);
    // multipart: a file part named Input.x keeps the prefix, so the bare name is not read; without it the bare name binds
    const multipart = (file: string | null): Request => {
        const B = 'b0undary';
        const part = (head: string, body: string): string => `--${B}\r\nContent-Disposition: form-data; ${head}\r\n\r\n${body}\r\n`;
        const body = part('name="UsernameOrEmail"', 'alex') + (file === null ? '' : part(`name="Input.Picture"; filename="${file}"`, 'x')) + `--${B}--\r\n`;
        const req = post('');
        return new Request(req.url, { method: 'POST', body,
            headers: [...[...req.headers].filter(([h]) => h !== 'content-type'), ['Content-Type', `multipart/form-data; boundary=${B}`]] });
    };
    for (const [file, sent] of [['a.txt', false], [null, true], ['', false]] as const) {
        const before = mails().length;
        const page = await (await app.request(multipart(file))).text();
        assert.equal(page.includes(CONFIRMATION), sent, String(file));
        // a part with an empty file name is a text field to ASP.NET Core: its name keeps the prefix too
        if (!sent) assert.match(page, /data-valmsg-for="Input.UsernameOrEmail" data-valmsg-replace="true">This field is required.<\/span>/);
        assert.equal(mails().length, before + (sent ? 1 : 0), String(file));
    }
});

test('POST: an unknown name, a suspended user and a user without an address get the same confirmation, nothing written or sent', async (t) => {
    const { app, file, mailer } = await setUp(t);
    const bodies = new Set<string>();
    for (const input of ['nobody', 'kim', 'kim@example.test', 'sam', 'ALEX', 'alex@EXAMPLE.test']) {
        const res = await app.request(post(input));
        assert.equal(res.status, 200, input);
        bodies.add(await res.text());
    }
    assert.equal(bodies.size, 1);
    assert.ok([...bodies][0]!.includes(CONFIRMATION));
    assert.deepEqual([mailer.seen.connections, tokens(file).length, activity(file).length], [0, 0, 0]);
    await app.request(post('alex'));
    assert.equal(mailer.mails.length, 1);
});

test('the confirmation is sent before anything is written or sent, whoever the input names; the brake counts at once', async (t) => {
    const later: (() => Promise<void>)[] = [];
    const { app, file, mailer, brakes, mails } = await setUp(t, { signin: { later: (job) => void later.push(job) } });
    const inputs = ['alex', 'alex@example.test', 'nobody', 'kim', 'sam'], bodies = new Set<string>();
    for (const [i, input] of inputs.entries()) {
        const res = await app.request(post(input));
        assert.equal(res.status, 200, input);
        bodies.add(await res.text());
        assert.deepEqual([later.length, brakes.map('forgot').size], [i + 1, i + 1], 'every input leaves its work for after the answer');
    }
    assert.equal(bodies.size, 1);
    assert.deepEqual([tokens(file).length, activity(file).length, mailer.seen.connections], [0, 0, 0]);
    for (const job of later) await job();
    assert.deepEqual([tokens(file).length, activity(file).length, mails().map((mail) => mail.to)], [2, 2, ['alex@example.test', 'alex@example.test']]);
});

test('the work goes by the account as it is then: the new address, and nothing for one that is suspended, without an address or gone', async (t) => {
    const later: (() => Promise<void>)[] = [];
    const { app, file, mailer, mails, lines } = await setUp(t, { signin: { later: (job) => void later.push(job) } });
    const changed = async (...sentences: string[]) => {
        assert.ok((await (await app.request(post('alex'))).text()).includes(CONFIRMATION));
        for (const sentence of sentences) sql(file, sentence);
        await later.pop()!();
    };
    await changed("UPDATE Users SET Email = 'new@example.test' WHERE Id = 1");
    assert.deepEqual([mails().map((mail) => mail.to), tokens(file).length, activity(file).length], [['new@example.test'], 1, 1]);
    for (const sentence of ["UPDATE Users SET IsActive = 0 WHERE Id = 1", "UPDATE Users SET IsActive = 1, Email = NULL WHERE Id = 1"]) {
        await changed(sentence);
        sql(file, "UPDATE Users SET IsActive = 1, Email = 'new@example.test' WHERE Id = 1");
        assert.deepEqual([mailer.mails.length, tokens(file).length, activity(file).length], [1, 1, 1], sentence);
    }
    await changed('DELETE FROM PasswordResetTokens', 'DELETE FROM Users WHERE Id = 1');
    assert.deepEqual([mailer.mails.length, tokens(file).length, activity(file).length], [1, 0, 1], 'gone');
    assert.deepEqual(lines.filter((l) => l['event'] === 'reset-failed'), []);
});

test('the work begins by itself, but not before the answer, whoever the input names', async (t) => {
    const { app, named, mails } = await setUp(t, { signin: { later: undefined } });
    const timers = noteTimers(t), waits: number[][] = [];
    for (const input of ['alex', 'nobody', 'kim']) {
        const before = timers.set.length, res = await app.request(post(input));
        if (input === 'alex') assert.equal(named.length, 0, 'no write before the answer');
        assert.ok((await res.text()).includes(CONFIRMATION));
        waits.push(timers.set.slice(before).map((timer) => timer.delay).filter((delay) => delay === 100));
    }
    timers.stop();
    assert.deepEqual(waits, [[100], [100], [100]], 'each input leaves one timer');
    const end = performance.now() + 30_000;
    while (named.length < 2 && performance.now() < end) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.deepEqual([named.length, mails().map((mail) => mail.to)], [2, ['alex@example.test']]);
});

test('the work after the answer begins by itself, and an error in it is one line of the log', async (t) => {
    const { app, lines, mailer } = await setUp(t, { broken: true, signin: { later: undefined } });
    assert.ok((await (await app.request(post('alex'))).text()).includes(CONFIRMATION));
    const failed = () => lines.filter((l) => l['event'] === 'reset-failed').map((l) => l.level);
    const end = performance.now() + 30_000;
    while (failed().length === 0 && performance.now() < end) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.deepEqual([failed(), mailer.seen.connections], [['error'], 0]);
});

test('the link starts with the public base URL of Settings, else with this computer\'s own name; another name gets the hint', async (t) => {
    const { app, file, mails } = await setUp(t);
    const hint = 'No reset link can be sent from this address. An Admin has to enter the public base URL in Settings first.';
    // every input gets the same page from another name: a known user, an unknown name, a suspended user, one without an address
    const pages = new Set<string>();
    for (const [i, host] of ['other-pc:5050', 'localhost.other.example', 'localhost@other.example', '203.0.113.9:5050', 'invalid'].entries()) {
        for (const input of ['alex', 'nobody', 'kim', 'sam']) {
            const res = await app.request(post(input, { host, client: `192.0.2.${30 + i}` }));
            assert.equal(res.status, 200, `${host} ${input}`);
            const page = await res.text();
            assert.ok(page.includes(`<div class="alert alert-warning">${hint}</div>`), `${host} ${input}`);
            pages.add(page.replace(/(name="Input\.UsernameOrEmail" value=")[^"]*"/, '$1"').replace(/(name="__RequestVerificationToken" type="hidden" value=")[^"]*"/, '$1"'));
        }
    }
    assert.equal(pages.size, 1);
    assert.deepEqual([mails().length, tokens(file).length, activity(file).length], [0, 0, 0]);
    await app.request(post('alex', { host: 'LOCALHOST:443', https: true, client: '192.0.2.11' }));
    assert.match(mails()[0]!.text, / https:\/\/localhost\/Auth\/ResetPassword\?token=/);
    setting(file, 'app.publicBaseUrl', 'https://inventory.example.org/shop/');
    await app.request(post('alex', { host: 'other-pc:5050', client: '192.0.2.12' }));
    assert.match(mails()[1]!.text, / https:\/\/inventory\.example\.org\/shop\/Auth\/ResetPassword\?token=[A-Za-z0-9_-]{43} /);
});

test('a mail the mail server refuses: the confirmation, the link written, no activity row, the failure logged without the address', async (t) => {
    const { app, file, lines } = await setUp(t, { on: { RCPT: '550 5.1.1 "alex@example.test" is not valid' } });
    const res = await app.request(post('alex'));
    assert.ok((await res.text()).includes(CONFIRMATION));
    assert.deepEqual([tokens(file).length, activity(file).length], [1, 0]);
    assert.deepEqual(lines.filter((l) => l.msg === 'mail-failed').map((l) => [l.level, l['reason'], l['code'], l['message']]), [['error', 'rejected', 'recipient', '550 5.1.1 "<recipient>" is not valid']]);
    assert.ok(!JSON.stringify(lines).includes('alex@'));
});

test('a stored address with a second recipient is refused: nothing sent, the masked line, no activity row', async (t) => {
    const { app, file, lines, mailer } = await setUp(t);
    sql(file, "UPDATE Users SET Email = 'a@x.test,b@x.test' WHERE Id = 1");
    const res = await app.request(post('alex'));
    assert.ok((await res.text()).includes(CONFIRMATION));
    assert.deepEqual([mailer.seen.connections, activity(file).length], [0, 0]);
    assert.deepEqual(lines.filter((l) => l.msg === 'mail-failed').map((l) => [l.level, l['reason'], l['message']]), [['error', 'refused', null]]);
});

test('the brake: 5 requests per address and typed text in 15 minutes, then 429 for 15 minutes, not extended; nothing read or sent', async (t) => {
    const { app, file, mails, lines, wait } = await setUp(t);
    for (let i = 0; i < 5; i++) assert.equal((await app.request(post('alex'))).status, 200);
    const refused = await app.request(post('alex'));
    assert.equal(refused.status, 429);
    assert.equal(refused.headers.get('retry-after'), '900');
    const page = await refused.text();
    assert.ok(page.includes('<div class="alert alert-warning">Too many reset requests. Try again in 15 minutes.</div>'), 'the raw English text');
    assert.match(page, /name="Input\.UsernameOrEmail" value="alex" \/>/);
    const de = await (await app.request(post('alex', { lang: 'de' }))).text();
    assert.ok(de.includes('Zu viele Anfragen zum Zurücksetzen. In 15 Minuten noch einmal versuchen.'));
    assert.deepEqual([mails().length, tokens(file).length], [5, 5]);
    assert.deepEqual(lines.filter((l) => l['event'] === 'signin-brake').map((l) => l.msg), ['sign-in brake: forgot from 192.0.2.10 waits 15 min']);
    // another text, another address: not held back
    assert.equal((await app.request(post('alex@example.test'))).status, 200);
    assert.equal((await app.request(post('alex', { client: '192.0.2.99' }))).status, 200);
    wait(14 * MIN + 30_000);
    const last = await app.request(post('alex'));
    assert.deepEqual([last.status, last.headers.get('retry-after')], [429, '30']);
    assert.ok((await last.text()).includes('Try again in 1 minute.'));
    wait(30_000);
    assert.equal((await app.request(post('alex'))).status, 200, 'the refused tries did not extend the wait');
});

test('the brake counts every request alike: an unknown name, a suspended user, one without an address and another host name', async (t) => {
    const { app, mails, file } = await setUp(t);
    const cases: [string, Send][] = [['nobody', { client: '192.0.2.40' }], ['kim', { client: '192.0.2.41' }], ['sam', { client: '192.0.2.42' }],
        ['alex', { client: '192.0.2.43', host: 'other-pc:5050' }]];
    for (const [input, s] of cases) {
        for (let i = 0; i < 5; i++) assert.equal((await app.request(post(input, s))).status, 200, `${input} try ${i + 1}`);
        assert.equal((await app.request(post(input, s))).status, 429, `${input}: the sixth waits`);
    }
    assert.deepEqual([mails().length, tokens(file).length, activity(file).length], [0, 0, 0]);
});

test('20 requests at once from one address: exactly 5 mails', async (t) => {
    const { app, mails, file } = await setUp(t);
    const statuses = await Promise.all(Array.from({ length: 20 }, async () => (await app.request(post('alex'))).status));
    assert.deepEqual([statuses.filter((s) => s === 200).length, statuses.filter((s) => s === 429).length], [5, 15]);
    assert.deepEqual([mails().length, tokens(file).filter((r) => r['UsedAt'] === null).length], [5, 1]);
});

test('a browser that signed in to the typed username has its own counter while its address waits', async (t) => {
    const { app, file, mails, lines } = await setUp(t);
    const secret = await accessTo(file).write(SERVER, (d) => ensureSecret(d));
    const known = knownCookie(secret, 'alex', NOW, false).split(';')[0]!;
    for (let i = 0; i < 5; i++) await app.request(post('alex'));
    assert.equal((await app.request(post('alex'))).status, 429);
    assert.equal((await app.request(post(' alex', { cookie: `a=1; ${known}` }))).status, 200, 'the known browser still gets its mail');
    assert.equal((await app.request(post('alex@example.test', { cookie: known }))).status, 200, 'another text: the address counts');
    for (let i = 0; i < 4; i++) await app.request(post('alex', { cookie: known }));
    assert.equal((await app.request(post('alex', { cookie: known }))).status, 429, 'its own counter waits too');
    assert.equal(mails().length, 11);
    assert.deepEqual(lines.filter((l) => l['event'] === 'signin-brake').map((l) => l.msg),
        ['sign-in brake: forgot from 192.0.2.10 waits 15 min', 'sign-in brake: forgot from known browser waits 15 min']);
});

test('the budget: the lock held past the link\'s share: the confirmation, and only a line in the log; a mail that hangs is cut off before the budget ends', async (t) => {
    const locked = await setUp(t, { signin: { budgetMs: 60_000, tokenMs: 600 } });
    const lock = await holdLock(locked.file);
    t.after(lock.release);
    const started = performance.now();
    const busy = await locked.app.request(post('alex'));
    const took = performance.now() - started;
    assert.equal(busy.status, 200);
    assert.ok((await busy.text()).includes(CONFIRMATION));
    assert.ok(took >= 550 && took < 40_000, `given up after ${took} ms`);
    await lock.release();
    assert.deepEqual([locked.mailer.seen.connections, tokens(locked.file).length], [0, 0]);
    assert.deepEqual(locked.lines.filter((l) => l['event'] === 'reset-busy').map((l) => l.level), ['warn']);

    // Of the limits only the budget is so short: the mail has what is left of it less one second, and is cut off then
    const reached = Promise.withResolvers<void>();
    const hung = await setUp(t, { on: { greeting: () => (reached.resolve(), 'hang') }, second: 100 * SECOND, signin: { budgetMs: 10 * MIN, sendMs: 60 * MIN } });
    const timers = noteTimers(t);
    const answer = Promise.resolve(hung.app.request(post('alex')));
    await reachedBefore(reached.promise, answer);
    timers.stop();
    const { delay, run } = timers.set.find((timer) => timer.delay > MIN)!;
    assert.ok(delay <= 599_000 && delay > 400_000, `the mail has ${delay} ms`);
    run();
    assert.ok((await (await answer).text()).includes(CONFIRMATION));
    assert.deepEqual([tokens(hung.file).length, activity(hung.file).length], [1, 0]);
    assert.deepEqual(hung.lines.filter((l) => l.msg === 'mail-failed').map((l) => l['reason']), ['timeout']);
});

test('the budget: a mail that hangs is cut off after the send limit when that comes before the budget', async (t) => {
    const hung = await setUp(t, { on: { greeting: 'hang' }, second: 10 * SECOND, signin: { budgetMs: MIN, sendMs: 800 } });
    const started = performance.now();
    const res = await hung.app.request(post('alex'));
    const took = performance.now() - started;
    assert.ok((await res.text()).includes(CONFIRMATION));
    assert.ok(took >= 700 && took < 40_000, `answered after ${took} ms`);
    assert.deepEqual(hung.lines.filter((l) => l.msg === 'mail-failed').map((l) => l['reason']), ['timeout']);
});

test('the budget: the lock held while the mail goes out leaves the activity row out, with a warning; the mail is sent', async (t) => {
    let lock: Awaited<ReturnType<typeof readyLock>> | undefined;
    let held = false;
    const real = performance.now.bind(performance);
    let skipped = 0;
    t.mock.method(performance, 'now', () => real() + skipped);
    // The lock is taken when the mail comes in, and only then the server says it has it. The mail had minutes; a second of the
    // budget is left for the row
    const s = await setUp(t, {
        on: { BODY: () => (void lock!.take().then(() => {
            held = true;
            skipped = 599_000;
            s.mailer.answer('250 taken');
        }), 'hang') },
        second: 100 * SECOND, signin: { budgetMs: 600_000, sendMs: 590_000 },
    });
    lock = await readyLock(s.file);
    t.after(lock.release);
    // The answer comes while the lock is still held
    const res = await s.app.request(post('alex'));
    assert.ok(held, 'the mail came in');
    assert.ok((await res.text()).includes(CONFIRMATION));
    await lock.release();
    // The token, then the row, which had the second that was left
    assert.equal(s.waits.length, 2);
    assert.ok(s.waits[1]! <= 1_000, `the row had ${s.waits[1]} ms`);
    assert.deepEqual([tokens(s.file).length, activity(s.file).length], [1, 0]);
    assert.deepEqual(s.lines.filter((l) => l['event'] === 'reset-row-skipped').map((l) => l.level), ['warn']);
    assert.equal(s.lines.filter((l) => l.msg === 'mail-failed').length, 0);
});
