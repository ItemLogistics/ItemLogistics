// The forgot page in Node (#65 step 8i, signin/pages/forgot.ts) on a real createApp, database file and local mail
// receiver: the page, the order of the POST (form, brake, link start, user, link, mail, row), the same confirmation
// for every input, the brake on reset requests with its known browser, and the 12 s budget with the lock held and a
// mail that hangs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER } from '../src/app.ts';
import { efDate } from '../src/db/sqlite.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import type { NotifyContext } from '../src/notify/sender.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { Brakes } from '../src/signin/brake.ts';
import { dotted } from '../src/signin/form.ts';
import { ensureSecret, knownCookie } from '../src/signin/known.ts';
import type { SignInParts } from '../src/signin/pages/login.ts';
import { receiver, rows, SECOND, setting, sql, type LogLine, type Reply } from './notify-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { holdLock, NOW, readyLock, signinDb } from './signin-helpers.ts';

const KEY = 'forgot-test-'.padEnd(43, 'k');
const MIN = 60_000;
const CONFIRMATION = "If that account exists and has an email on file, we&#39;ve sent a password reset link to it.";

interface Options { replies?: Reply[]; mailUrl?: string; signin?: Partial<SignInParts>; ready?: boolean; db?: boolean; notify?: boolean }

async function setUp(t: { after(fn: () => Promise<void> | void): void }, options: Options = {}) {
    const file = signinDb(t);
    sql(file, "UPDATE Users SET Email = lower(Username) || '@example.test' WHERE Id IN (1, 3)");
    if (options.ready !== false) {
        for (const [k, v] of [['module.email.enabled', 'true'], ['module.email.mailjetApiKey', 'mail-key'], ['module.email.mailjetSecretKey', 'mail-secret'],
            ['module.email.fromAddress', 'inventory@example.test']] as const) setting(file, k, v);
    }
    const r = await receiver(t, options.replies ?? []);
    const lines: LogLine[] = [];
    const log = (level: string, msg: string, fields = {}) => void lines.push({ level, msg, ...fields });
    let at = 0;
    const brakes = new Brakes(log, { now: () => at, sweepEvery: false });
    const notify: NotifyContext = { file, second: SECOND, outbound: 'loopback', now: () => NOW, log, mailUrl: options.mailUrl ?? `${r.base}/v3.1/send` };
    const app = createApp(KEY, texts, log, {
        assets, db: options.db === false ? null : dbAccess(file), notify: options.notify === false ? null : notify, now: () => NOW, signin: { brakes, own: (host) => host === 'localhost', ...options.signin },
    });
    const mails = () => r.got.map((g) => JSON.parse(g.body).Messages[0] as { To: { Email: string }[]; Subject: string; TextPart: string; HTMLPart: string });
    return { file, app, r, lines, brakes, mails, wait: (ms: number) => (at += ms) };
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

const tokens = (file: string) => rows(file, 'SELECT UserId, TokenHash, ExpiresAt, CreatedAt, UsedAt FROM PasswordResetTokens ORDER BY Id');
const activity = (file: string) => rows(file, "SELECT UserId, Username, Action, Details, Timestamp FROM ActivityLogs WHERE Action LIKE 'PasswordReset%' ORDER BY Id");
const codeOf = (text: string): string => text.match(/\/Auth\/ResetPassword\?token=([A-Za-z0-9_-]{43})(?:\s|$)/)![1]!;
const upperSha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex').toUpperCase();

test('GET and POST: to the sign-in page unless the email module is on, mail is ready and the process can send; 503 without the database', async (t) => {
    const off = await setUp(t, { ready: false });
    for (const req of [get(), post('alex')]) {
        const res = await off.app.request(req);
        assert.deepEqual([res.status, res.headers.get('location')], [302, '/Auth/Login']);
    }
    for (const [k, v] of [['module.email.mailjetApiKey', 'k'], ['module.email.mailjetSecretKey', 's'], ['module.email.fromAddress', 'a@b.test']] as const)
        setting(off.file, k, v);
    assert.equal((await off.app.request(get())).status, 302, 'ready, but the module is off');
    setting(off.file, 'module.email.enabled', 'true');
    setting(off.file, 'module.email.transport', 'smtp');
    assert.equal((await off.app.request(get())).status, 302, 'on, but SMTP is #12');
    assert.equal(off.brakes.map('forgot').size, 0);
    assert.equal(off.r.got.length, 0);
    // set up, but without the notify context (no queue tables, or the file was locked at start): nothing to send with
    const mute = await setUp(t, { notify: false });
    for (const req of [get(), post('alex')]) {
        const res = await mute.app.request(req);
        assert.deepEqual([res.status, res.headers.get('location')], [302, '/Auth/Login']);
    }
    assert.deepEqual([tokens(mute.file).length, mute.brakes.map('forgot').size, mute.r.got.length], [0, 0, 0]);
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
    assert.match(page, /<title>Forgot Password - Inventory Store<\/title>/);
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
    assert.deepEqual([mails().length, mail!.To[0]!.Email, mail!.Subject], [1, 'alex@example.test', 'Passwort zurücksetzen']);
    const code = codeOf(mail!.TextPart);
    assert.ok(mail!.TextPart.includes(`http://localhost:5050/Auth/ResetPassword?token=${code}`));
    assert.deepEqual(tokens(file), [{ UserId: 1, TokenHash: upperSha(code), ExpiresAt: efDate(new Date(NOW + 30 * MIN)), CreatedAt: efDate(new Date(NOW)), UsedAt: null }]);
    assert.deepEqual(activity(file), [{ UserId: 1, Username: 'alex', Action: 'PasswordResetRequested', Details: 'Password reset link emailed', Timestamp: efDate(new Date(NOW)) }]);
    // by the e-mail address too; the new link ends the open one
    await app.request(post('alex@example.test'));
    assert.equal(mails().length, 2);
    assert.deepEqual(tokens(file).map((r) => r['UsedAt']), [efDate(new Date(NOW)), null]);
    assert.ok(!JSON.stringify(lines).includes(code), 'no link in the log');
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
    const { app, file, r } = await setUp(t);
    const bodies = new Set<string>();
    for (const input of ['nobody', 'kim', 'kim@example.test', 'sam', 'ALEX', 'alex@EXAMPLE.test']) {
        const res = await app.request(post(input));
        assert.equal(res.status, 200, input);
        bodies.add(await res.text());
    }
    assert.equal(bodies.size, 1);
    assert.ok([...bodies][0]!.includes(CONFIRMATION));
    assert.deepEqual([r.got.length, tokens(file).length, activity(file).length], [0, 0, 0]);
    await app.request(post('alex'));
    assert.equal(r.got.length, 1);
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
    assert.match(mails()[0]!.TextPart, / https:\/\/localhost\/Auth\/ResetPassword\?token=/);
    setting(file, 'app.publicBaseUrl', 'https://inventory.example.org/shop/');
    await app.request(post('alex', { host: 'other-pc:5050', client: '192.0.2.12' }));
    assert.match(mails()[1]!.TextPart, / https:\/\/inventory\.example\.org\/shop\/Auth\/ResetPassword\?token=[A-Za-z0-9_-]{43} /);
});

test('a mail Mailjet refuses: the confirmation, the link written, no activity row, the failure logged without the address', async (t) => {
    const { app, file, lines } = await setUp(t, { replies: [{ status: 400, body: '{"ErrorMessage":"\\"alex@example.test\\" is not valid"}' }] });
    const res = await app.request(post('alex'));
    assert.ok((await res.text()).includes(CONFIRMATION));
    assert.deepEqual([tokens(file).length, activity(file).length], [1, 0]);
    assert.deepEqual(lines.filter((l) => l.msg === 'mail-failed').map((l) => [l.level, l['reason'], l['message']]), [['error', 'rejected', '"<recipient>" is not valid']]);
    assert.ok(!JSON.stringify(lines).includes('alex@'));
});

test('a stored address with a second recipient is refused: nothing sent, the masked line, no activity row', async (t) => {
    const { app, file, lines, r } = await setUp(t);
    sql(file, "UPDATE Users SET Email = 'a@x.test,b@x.test' WHERE Id = 1");
    const res = await app.request(post('alex'));
    assert.ok((await res.text()).includes(CONFIRMATION));
    assert.deepEqual([r.got.length, activity(file).length], [0, 0]);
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
    const secret = await dbAccess(file).write((d) => ensureSecret(d));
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

test('the budget: the lock held past the link\'s share gives 503 and nothing; a mail that hangs is cut off before the budget ends', async (t) => {
    const locked = await setUp(t, { signin: { budgetMs: 1_500, tokenMs: 600 } });
    const { gone } = await holdLock(locked.file, 2_000);
    let started = performance.now();
    const busy = await locked.app.request(post('alex'));
    const took = performance.now() - started;
    assert.deepEqual([busy.status, await busy.text()], [503, 'Signing in is not possible just now. Try again in a minute.']);
    assert.ok(took >= 550 && took < 1_400, `answered after ${took} ms`);
    await gone;
    assert.deepEqual([locked.r.got.length, tokens(locked.file).length], [0, 0]);
    assert.deepEqual(locked.lines.filter((l) => l['event'] === 'reset-busy').map((l) => l.level), ['warn']);

    const hung = await setUp(t, { replies: [{ hang: true }], signin: { budgetMs: 2_500 } });
    started = performance.now();
    const res = await hung.app.request(post('alex'));
    const hungFor = performance.now() - started;
    assert.ok((await res.text()).includes(CONFIRMATION));
    assert.ok(hungFor >= 1_200 && hungFor < 2_500, `answered after ${hungFor} ms`);
    assert.deepEqual([tokens(hung.file).length, activity(hung.file).length], [1, 0]);
    assert.deepEqual(hung.lines.filter((l) => l.msg === 'mail-failed').map((l) => l['reason']), ['timeout']);
});

test('the budget: a mail that hangs is cut off after the send limit when that comes before the budget', async (t) => {
    const hung = await setUp(t, { replies: [{ hang: true }], signin: { budgetMs: 5_000, sendMs: 800 } });
    const started = performance.now();
    const res = await hung.app.request(post('alex'));
    const took = performance.now() - started;
    assert.ok((await res.text()).includes(CONFIRMATION));
    assert.ok(took >= 700 && took < 2_500, `answered after ${took} ms`);
    assert.deepEqual(hung.lines.filter((l) => l.msg === 'mail-failed').map((l) => l['reason']), ['timeout']);
});

test('the budget: the lock held while the mail goes out leaves the activity row out, with a warning; the mail is sent', async (t) => {
    let lock: Awaited<ReturnType<typeof readyLock>> | undefined;
    let held: Promise<void> | undefined;
    const server = createServer((req, res) => {
        req.resume().on('end', () => {
            held = lock!.take().then(({ gone }) => {
                res.writeHead(200).end('{}');
                return gone;
            });
        });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const s = await setUp(t, { mailUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v3.1/send`, signin: { budgetMs: 2_000 } });
    // the thread and its file are ready before the request, so the send's window (budget - 1 s) is not spent on its start
    lock = await readyLock(s.file, 3_000);
    const started = performance.now();
    const res = await s.app.request(post('alex'));
    const took = performance.now() - started;
    assert.ok((await res.text()).includes(CONFIRMATION));
    assert.ok(took < 2_900, `answered after ${took} ms`);
    await held;
    assert.deepEqual([tokens(s.file).length, activity(s.file).length], [1, 0]);
    assert.deepEqual(s.lines.filter((l) => l['event'] === 'reset-row-skipped').map((l) => l.level), ['warn']);
    assert.equal(s.lines.filter((l) => l.msg === 'mail-failed').length, 0);
});
