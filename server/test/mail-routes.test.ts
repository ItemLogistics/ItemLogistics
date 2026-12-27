// The routes of the card "Email Delivery" (#12, modules/email/mail-routes.ts) on a real createApp and database file: who may use
// them (also on a provider-hosted site), that no answer holds the password, the save, and the test mail with its
// sentences, its time limit and what it does to the queue.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { TEST_LIMIT_MS } from '../src/modules/email/mail-routes.ts';
import { statusText, testText } from '../src/modules/email/mail-errors.ts';
import type { MailCode } from '../src/notify/adapters/mail/index.ts';
import type { NotifyContext } from '../src/notify/sender.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { accessTo } from './any-db.ts';
import { freePort, newKey } from './helpers.ts';
import { deliveries, fact, notifyDb, NOW, rows, SECOND, setting, sql, type LogLine } from './notify-helpers.ts';
import { ALEX } from './signin-helpers.ts';
import { readMail, smtpOn, smtpServer, smtpSettings, trust } from './smtp-helpers.ts';
import { addressCertificate } from './tls-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

const KEY = newKey();
const PASSWORD = 'pa55-S3CR3T';
const FORM = { host: '127.0.0.1', port: 25, security: 'none', user: '', password: '', fromAddress: 'store@example.test', fromName: '' };

function setUp(t: { after(fn: () => void): void }, options: { db?: boolean; second?: number } = {}) {
    const file = notifyDb(t);
    setting(file, 'module.email.enabled', 'true');
    const lines: LogLine[] = [];
    const log = (level: string, msg: string, fields = {}) => void lines.push({ level, msg, ...fields });
    const notify: NotifyContext = { place: file, second: options.second ?? SECOND, outbound: 'loopback', now: () => NOW, log };
    const sessions = createSessionStore(file, { now: () => NOW });
    const app = createApp(KEY, repositoryTexts(), log, options.db === false ? {} : { notify, sessions, db: accessTo(file), now: () => NOW });
    const call = (method: string, path: string, o: { body?: unknown; roles?: string; lang?: string; cookie?: string; key?: string } = {}) => {
        const headers: Record<string, string> = { 'X-Internal-Key': o.key ?? KEY, 'X-Internal-Roles': o.roles ?? 'Admin', 'X-Internal-Culture': o.lang ?? 'en' };
        if (o.cookie !== undefined) headers['Cookie'] = o.cookie;
        if (o.body !== undefined) headers['Content-Type'] = 'application/json';
        return app.request(path, { method, headers, ...(o.body === undefined ? {} : { body: typeof o.body === 'string' ? o.body : JSON.stringify(o.body) }) });
    };
    const testMail = async (to = 'anna@example.test', lang = 'en') => {
        const res = await call('POST', '/api/mail/test', { body: { to }, lang });
        assert.equal(res.status, 200);
        return await res.json() as { ok: boolean; message: string };
    };
    return { file, lines, sessions, call, testMail };
}

const ROUTES: [string, string, unknown][] = [['GET', '/api/mail/settings', undefined], ['POST', '/api/mail/settings', FORM], ['POST', '/api/mail/test', { to: 'a@b.test' }]];

test('only an admin, with the key; 503 without a database; never cached', async (t) => {
    const { call } = setUp(t);
    const none = setUp(t, { db: false });
    for (const [method, path, body] of ROUTES) {
        for (const roles of ['', 'Staff', 'Viewer,Manager', 'admin']) assert.equal((await call(method, path, { body, roles })).status, 403, `${path} ${roles}`);
        assert.equal((await call(method, path, { body, key: 'wrong' })).status, 401);
        assert.equal((await none.call(method, path, { body })).status, 503);
        const res = await call(method, path, { body });
        assert.deepEqual([res.status, res.headers.get('cache-control')], [200, 'no-store'], path);
    }
});

test('while the module is off: 404 for an admin, 403 for the others; nothing is saved and no mail goes out', async (t) => {
    const { call, file } = setUp(t);
    const server = await smtpServer(t);
    smtpOn(file, { port: String(server.port) });
    setting(file, 'module.email.enabled', 'false');
    const stored = () => rows(file, 'SELECT * FROM AppSettings ORDER BY Id');
    const before = stored();
    for (const [method, path, body] of ROUTES) {
        const res = await call(method, path, { body });
        assert.deepEqual([res.status, await res.text(), res.headers.get('cache-control')], [404, '', 'no-store'], path);
        assert.equal((await call(method, path, { body, roles: 'Manager' })).status, 403);
    }
    assert.deepEqual([stored(), server.seen.connections], [before, 0]);
});

test('a provider-hosted site: only the first admin, known by the session and not by the role', async (t) => {
    const before = process.env['PROFESSIONAL_SERVICES_HOSTED'];
    t.after(() => {
        if (before === undefined) delete process.env['PROFESSIONAL_SERVICES_HOSTED'];
        else process.env['PROFESSIONAL_SERVICES_HOSTED'] = before;
    });
    const { call, file, sessions } = setUp(t);
    sql(file, "INSERT INTO Users (Id, Username, PasswordHash, Role, IsActive, CreatedAt) VALUES (9, 'second', 'x', 0, 1, '2026-01-05 00:00:00')");
    const cookie = (userId: number, username: string): string => `inv_session=${sessions.start({ userId, username, persistent: false, replaces: [] })}`;
    const [first, second] = [cookie(ALEX.id, ALEX.username), cookie(9, 'second')];
    process.env['PROFESSIONAL_SERVICES_HOSTED'] = 'true';
    for (const [method, path, body] of ROUTES) {
        assert.equal((await call(method, path, { body, cookie: first })).status, 200, path);
        for (const other of [second, undefined, 'inv_session=x']) assert.equal((await call(method, path, { body, cookie: other })).status, 403, `${path} ${other}`);
        assert.equal((await call(method, path, { body, cookie: first, roles: 'Manager' })).status, 403);
    }
    // While the module is off, no admin gets further, as with every module; the module list shows them the switch anyway
    setting(file, 'module.email.enabled', 'false');
    for (const [method, path, body] of ROUTES) for (const cookie of [first, second])
        assert.equal((await call(method, path, { body, cookie })).status, 404, path);
    setting(file, 'module.email.enabled', 'true');
    delete process.env['PROFESSIONAL_SERVICES_HOSTED'];
    assert.equal((await call('GET', '/api/mail/settings', { cookie: second })).status, 200);
});

test('save and read: no answer holds the password; an error is a sentence in the visitor\'s language and writes nothing', async (t) => {
    const { call } = setUp(t);
    const form = { ...FORM, host: 'mail.example.test', port: 587, security: 'starttls', user: 'store', password: PASSWORD };
    const answers: string[] = [];
    const save = async (body: unknown, lang = 'en'): Promise<[number, unknown]> => {
        const res = await call('POST', '/api/mail/settings', { body, lang });
        answers.push(await res.text());
        return [res.status, JSON.parse(answers.at(-1)!)];
    };
    const read = async (): Promise<unknown> => {
        answers.push(await (await call('GET', '/api/mail/settings')).text());
        return JSON.parse(answers.at(-1)!);
    };
    assert.deepEqual(await save(form), [200, { success: true }]);
    const card = { smtp: { host: 'mail.example.test', port: 587, security: 'starttls', user: 'store', passwordSet: true }, fromAddress: 'store@example.test', fromName: '' };
    assert.deepEqual(await read(), card);
    assert.deepEqual(await save({ ...form, host: 'other.example.test', password: '' }, 'de'), [400, { error: 'Der Servername wurde geändert. Das Passwort erneut eingeben.' }]);
    const { fromName: _, ...missing } = form;
    for (const bad of [missing, { ...form, port: 'x' }, { ...form, user: null }, '{', '[]']) assert.equal((await save(bad))[0], 400, JSON.stringify(bad));
    assert.deepEqual(await read(), card);
    for (const answer of answers) assert.ok(!answer.includes(PASSWORD) && !answer.includes(Buffer.from(PASSWORD).toString('base64')), answer);
});

test('the test mail: sent with the saved settings in the visitor\'s language; not set up, no address and a list of addresses', async (t) => {
    const { file, testMail } = setUp(t);
    assert.deepEqual(await testMail(), { ok: false, message: 'Email is not set up yet.' });
    const server = await smtpServer(t);
    smtpOn(file, { port: String(server.port) });
    assert.deepEqual(await testMail(' '), { ok: false, message: 'Enter an address to send the test email to.' });
    assert.deepEqual(await testMail('a@b.test,c@d.test'), { ok: false, message: 'Enter a valid email address.' });
    assert.equal(server.seen.connections, 0);
    assert.deepEqual(await testMail(' anna@example.test ', 'de'), { ok: true, message: 'Test-E-Mail an anna@example.test gesendet.' });
    const mail = readMail(server.mails[0]!.text);
    assert.equal(server.mails[0]!.to, 'anna@example.test');
    assert.ok(mail.text.length > 20 && mail.html === `<p>${mail.text}</p>`, JSON.stringify(mail));
    assert.deepEqual(deliveries(file), [], 'never stored');
});

test('a test mail that fails says why, without the password; nothing in the log either', async (t) => {
    const { file, testMail, lines } = setUp(t);
    const own = addressCertificate('127.0.0.1');
    const server = await smtpServer(t, { security: 'tls', ...own, login: { user: 'store', password: 'other' } });
    smtpOn(file, { port: String(server.port), security: 'tls', user: 'store', password: PASSWORD });
    assert.match((await testMail()).message, /^The certificate of 127\.0\.0\.1 is from an authority this server does not trust\./);
    trust(t, own.cert);
    server.on = { AUTH: `535 5.7.8 not ${PASSWORD}` };
    assert.deepEqual(await testMail(), { ok: false, message: 'The mail server refused the user name or password: 535 5.7.8 not <password>' });
    setting(file, 'module.email.smtpPort', String(await freePort()));
    assert.match((await testMail()).message, /^No mail server can be reached at 127\.0\.0\.1, port \d+\.$/);
    assert.deepEqual(lines.filter((l) => l.msg === 'mail-failed').map((l) => l['code']), ['cert-untrusted', 'auth', 'no-server']);
    assert.ok(!JSON.stringify(lines).includes(PASSWORD));
});

test('a server that hangs: the answer comes within the 12 s of the test mail', async (t) => {
    // The usual limit of a mail is 150 s here, so the 12 s are the test mail's own
    const { file, testMail } = setUp(t, { second: 10 * SECOND });
    const server = await smtpServer(t, { on: { greeting: 'hang' } });
    smtpOn(file, { port: String(server.port) });
    const began = performance.now();
    assert.match((await testMail()).message, /^The mail server did not answer in time\./);
    const took = performance.now() - began;
    assert.ok(TEST_LIMIT_MS < 15_000, `its limit is ${TEST_LIMIT_MS} ms`);
    assert.ok(took >= TEST_LIMIT_MS - 100 && took < 100_000, `${took} ms`);
});

test('a save and a test mail that got through open the mail server for the queue; one that failed does not', async (t) => {
    const { file, call, testMail } = setUp(t);
    const server = await smtpServer(t);
    smtpOn(file, { port: String(server.port) });
    const waiting = (): void => {
        sql(file, 'DELETE FROM NotificationDeliveries');
        sql(file, `INSERT INTO NotificationDeliveries (NotificationId, Key, Channel, Target, Body, State, Attempts, NextAt, NotAfter, CreatedAt)
            VALUES (1, 'k', 'mail', 'a@b.test', '{}', 'pending', 0, ?, ?, ?)`, NOW + 3_600_000, NOW + 86_400_000, NOW);
        sql(file, "INSERT INTO NodeState (Key, Value) VALUES ('notify.targets', ?) ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value",
            JSON.stringify({ 'mail:server': { state: 'down', reason: 'no-server', since: 1, retryAt: NOW + 3_600_000, step: 3, fingerprint: null } }));
    };
    const state = () => [fact(file, 'notify.targets') === '{}', Number(deliveries(file)[0]!['NextAt']) - NOW];
    waiting();
    server.on = { RCPT: '550 no' };
    assert.equal((await testMail()).ok, false);
    assert.deepEqual(state(), [false, 3_600_000]);
    server.on = {};
    assert.equal((await testMail()).ok, true);
    assert.deepEqual(state(), [true, 0]);
    waiting();
    assert.equal((await call('POST', '/api/mail/settings', { body: { ...FORM, port: server.port } })).status, 200);
    assert.deepEqual(state(), [true, 0]);
});

test('every code has a sentence, for a test mail and for a stored result', () => {
    const t = (key: string, ...args: unknown[]): string => key.replace(/\{(\d)\}/g, (_, i: string) => String(args[Number(i)]));
    const s = smtpSettings({ host: 'mail.example.test', port: 587 });
    const codes: MailCode[] = ['auth', 'auth-later', 'sender', 'recipient', 'later', 'rejected', 'stalled', 'greeting', 'timeout', 'dns', 'no-starttls', 'cert-name', 'cert-date',
        'cert-untrusted', 'not-tls', 'no-server', 'closed', 'error'];
    const refused = new Set(['auth', 'auth-later', 'sender', 'recipient', 'later', 'rejected', 'greeting', 'error']);
    for (const code of codes) {
        const said = testText(t as never, { reason: 'rejected', status: 0, message: 'WORDS', code }, s);
        assert.equal(said.endsWith(': WORDS'), refused.has(code), `${code}: ${said}`);
        const stored = statusText(t as never, code, s);
        assert.equal(stored, refused.has(code) ? said.replace(': WORDS', '.') : said, code);
        assert.doesNotMatch(stored, /[{}]/);
    }
    assert.equal(statusText(t as never, 'crashed', s), 'The last email could not be sent.');
});
