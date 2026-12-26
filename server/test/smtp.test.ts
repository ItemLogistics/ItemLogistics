// Mail through an SMTP server (#12, src/notify/adapters/mail/smtp.ts) against a fake one: nothing in clear text
// without STARTTLS, the certificate checks, each answer and break of the connection with its code and what it means for
// the queue, the time limit, several addresses, the loopback guard, the Message-ID and the masking.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import test, { type TestContext } from 'node:test';
import { mailFingerprint, mailOutcome, mailReady, sendMail, type MailResult } from '../src/notify/adapters/mail/index.ts';
import { maskedText, smtpFailure, type SmtpOptions as SendOptions, type Stage } from '../src/notify/adapters/mail/smtp.ts';
import type { MailSettings } from '../src/notify/settings.ts';
import { PATIENT_MS, reachedBefore } from './helpers.ts';
import { certificate, lookupOf, noteTimers, smtpServer, smtpSettings, trust, type Reaction, type SmtpOptions, type Step } from './smtp-helpers.ts';
import { addressCertificate } from './tls-helpers.ts';

const MESSAGE = { to: 'anna@example.test', subject: 'S', html: '<p>H</p>', text: 'H' };
const KEY = 'a'.repeat(32);
const NAME = 'mail.example.test';
const LOGIN = { user: 'store', password: 'pa55-S3CR3T' };
const send = (s: MailSettings, more: Partial<SendOptions> = {}, message = MESSAGE): Promise<MailResult> =>
    sendMail(s, message, { second: 10_000, outbound: 'loopback', key: KEY, lookup: lookupOf('127.0.0.1'), timeoutMs: PATIENT_MS, ...more });
const SENT: MailResult = { reason: 'sent', status: 250, message: null, code: null };

/** A server with a certificate for NAME that is trusted unless `trusted` is false. */
async function secured(t: TestContext, security: 'starttls' | 'tls', more: SmtpOptions = {}, trusted = true) {
    const made = certificate([NAME]);
    if (trusted) trust(t, made.ca.cert);
    return smtpServer(t, { security, login: LOGIN, key: made.key, cert: made.cert, ...more });
}

test('no clear text: STARTTLS chosen and not offered, or refused: the server sees no login and no mail', async (t) => {
    for (const on of [{}, { STARTTLS: '454 4.7.0 not now' }, { STARTTLS: 'close' as const }]) {
        const server = await smtpServer(t, { login: LOGIN, on });
        const result = await send(smtpSettings({ port: server.port, security: 'starttls', ...LOGIN }));
        assert.deepEqual(server.commands.map((c) => c.split(' ')[0]), ['EHLO', 'STARTTLS'], JSON.stringify(on));
        assert.deepEqual(server.seen.logins, []);
        const expected = on.STARTTLS === 'close' ? ['closed', 0] : ['no-starttls', on.STARTTLS === undefined ? 502 : 454];
        assert.deepEqual([result.code, result.status, result.reason], [...expected, 'unreachable']);
    }
});

test('STARTTLS and TLS with a trusted CA: the login and the mail go encrypted, whole and with the sender\'s name', async (t) => {
    for (const security of ['starttls', 'tls'] as const) {
        const server = await secured(t, security);
        const s = smtpSettings({ host: NAME, port: server.port, security, ...LOGIN }, { fromName: 'Lager, "Süd"' });
        assert.deepEqual(await send(s, {}, { to: 'anna@example.test', subject: 'Prüfung\r\nBcc: eve@example.test', html: '<p>Grüße</p>', text: 'Grüße\n.\nEnde' }), SENT);
        assert.deepEqual(server.seen.logins, ['store:pa55-S3CR3T']);
        const [mail] = server.mails;
        assert.deepEqual([mail!.tls, mail!.sni, mail!.from, mail!.to], [true, NAME, 'store@example.test', 'anna@example.test'], 'the name goes with the handshake: a provider picks its certificate by it');
        const head = mail!.text.slice(0, mail!.text.indexOf('\n\n'));
        assert.match(head, new RegExp(`^Message-ID: <${KEY}@example.test>$`, 'm'));
        assert.match(head, /^To: anna@example.test$/m);
        assert.match(head, /^From: .*<store@example.test>$/m);
        assert.doesNotMatch(head, /^Bcc:/m, 'a line break in the subject adds no header');
        assert.match(head, /^Content-Type: multipart\/alternative/m);
        assert.match(mail!.text, /Gr=C3=BC=C3=9Fe|R3LDvMOfZ/, 'umlauts encoded');
    }
});

test('the certificate is checked: another CA, another name, expired, TLS on a plain port, STARTTLS with a wrong CA', async (t) => {
    const cases: [string, () => Promise<{ port: number }>, 'tls' | 'starttls', string][] = [
        ['another CA', () => secured(t, 'tls', {}, false), 'tls', 'cert-untrusted'],
        ['another CA, STARTTLS', () => secured(t, 'starttls', {}, false), 'starttls', 'cert-untrusted'],
        ['another name', async () => {
            const made = certificate(['other.example.test']);
            trust(t, made.ca.cert);
            return smtpServer(t, { security: 'tls', ...made });
        }, 'tls', 'cert-name'],
        ['expired', async () => {
            const made = certificate([NAME], { now: new Date(Date.now() - 200 * 86_400_000), days: 30 });
            trust(t, made.ca.cert);
            return smtpServer(t, { security: 'tls', ...made });
        }, 'tls', 'cert-date'],
        ['TLS on a plain port', () => smtpServer(t), 'tls', 'not-tls'],
    ];
    for (const [what, make, security, code] of cases) {
        const server = await make();
        const s = smtpSettings({ host: NAME, port: server.port, security, ...LOGIN });
        const result = await send(s);
        assert.deepEqual([result.code, result.reason, mailOutcome(result)], [code, 'unreachable', { kind: 'unreachable', result: code }], what);
    }
});

test('a typed IP address is checked against the certificate as well', async (t) => {
    const own = addressCertificate('127.0.0.1');
    trust(t, own.cert);
    const right = await smtpServer(t, { security: 'tls', ...own });
    assert.deepEqual(await send(smtpSettings({ port: right.port, security: 'tls' })), SENT);
    const wrong = await secured(t, 'tls');
    assert.equal((await send(smtpSettings({ port: wrong.port, security: 'tls' }))).code, 'cert-name');
});

test('a relay without a login; a server that offers no login decides itself; LOGIN where PLAIN is not offered', async (t) => {
    const relay = await smtpServer(t);
    assert.deepEqual(await send(smtpSettings({ port: relay.port })), SENT);
    assert.deepEqual([relay.mails.length, relay.seen.logins], [1, []]);
    // Many relays offer STARTTLS with a certificate of their own making; "none" does not take the offer
    const offers = await secured(t, 'starttls', { login: undefined }, false);
    assert.deepEqual(await send(smtpSettings({ host: NAME, port: offers.port })), SENT);
    assert.deepEqual(offers.commands.map((c) => c.split(/[ :]/)[0]), ['EHLO', 'MAIL', 'RCPT', 'DATA', ...offers.commands.slice(4)]);
    assert.deepEqual(offers.mails.map((m) => m.tls), [false]);
    const strict = await secured(t, 'tls', { login: undefined, on: { MAIL: '530 5.7.0 Authentication required' } });
    const s = smtpSettings({ host: NAME, port: strict.port, security: 'tls', ...LOGIN });
    const result = await send(s);
    assert.deepEqual([result.code, result.reason, result.status], ['auth', 'auth', 530]);
    const old = await secured(t, 'tls', { auth: 'XOAUTH2 LOGIN' });
    assert.deepEqual(await send(smtpSettings({ host: NAME, port: old.port, security: 'tls', ...LOGIN })), SENT);
    assert.deepEqual(old.seen.logins, ['store:pa55-S3CR3T']);
});

const RETRY = (result: string) => ({ kind: 'retry', result, retryAfter: null });
const DOWN = (result: string) => ({ kind: 'unreachable', result });
const FAILED = (result: string) => ({ kind: 'failed', result });
const PAUSED = (result: string) => ({ kind: 'auth', result, reason: result });

test('every answer and every break at a step: its code, reason and what it means for the queue', async (t) => {
    const cases: [Step, Reaction, number, string, string, object][] = [
        ['greeting', '421 4.3.2 busy', 421, 'greeting', 'unreachable', DOWN('greeting')],
        ['greeting', '554 5.7.1 go away', 554, 'greeting', 'unreachable', DOWN('greeting')],
        ['greeting', 'close', 0, 'closed', 'unreachable', DOWN('closed')],
        ['AUTH', '535 5.7.8 wrong', 535, 'auth', 'auth', PAUSED('auth')],
        ['AUTH', '504 5.5.4 no such method', 504, 'auth', 'auth', PAUSED('auth')],
        ['AUTH', '454 4.7.0 later', 454, 'auth-later', 'unreachable', DOWN('auth-later')],
        ['AUTH', 'close', 0, 'closed', 'unreachable', DOWN('closed')],
        ['MAIL', '553 5.7.1 not your address', 553, 'sender', 'rejected', PAUSED('sender')],
        ['MAIL', '552 5.3.4 too big', 552, 'rejected', 'rejected', FAILED('rejected')],
        ['MAIL', '451 4.3.0 later', 451, 'later', 'rejected', RETRY('later')],
        ['MAIL', '421 4.3.2 closing', 421, 'later', 'rejected', RETRY('later')],
        ['MAIL', 'close', 0, 'stalled', 'timeout', RETRY('stalled')],
        ['RCPT', '550 5.1.1 unknown', 550, 'recipient', 'rejected', FAILED('recipient')],
        ['RCPT', '503 5.5.1 sequence', 503, 'later', 'rejected', RETRY('later')],
        ['RCPT', '451 4.7.1 greylisted', 451, 'later', 'rejected', RETRY('later')],
        ['RCPT', 'close', 0, 'stalled', 'timeout', RETRY('stalled')],
        ['DATA', '554 5.5.1 no', 554, 'rejected', 'rejected', FAILED('rejected')],
        ['BODY', '552 5.2.2 mailbox full', 552, 'rejected', 'rejected', FAILED('rejected')],
        ['BODY', '451 4.3.0 later', 451, 'later', 'rejected', RETRY('later')],
        ['BODY', 'close', 0, 'stalled', 'timeout', RETRY('stalled')],
    ];
    const server = await secured(t, 'starttls');
    const piped = await secured(t, 'starttls', { extensions: ['PIPELINING'] });
    const settings = (port: number) => smtpSettings({ host: NAME, port, security: 'starttls', ...LOGIN });
    for (const [step, reaction, status, code, reason, outcome] of cases) {
        for (const [how, to] of [['one by one', server], ['pipelined', piped]] as const) {
            to.on = { [step]: reaction };
            const result = await send(settings(to.port));
            assert.deepEqual([result.code, result.reason, result.status], [code, reason, status], `${step} ${reaction}, ${how}`);
            assert.deepEqual(mailOutcome(result), outcome, `${step} ${reaction}`);
        }
    }
    assert.deepEqual([server.mails.length, piped.mails.length], [0, 0]);
    server.on = {};
    assert.deepEqual(mailOutcome(await send(settings(server.port))), { kind: 'sent', result: '250' });
});

test('the time limit covers the whole session: before the login is done an outage, later this mail\'s trouble', async (t) => {
    const server = await secured(t, 'starttls');
    const s = smtpSettings({ host: NAME, port: server.port, security: 'starttls', ...LOGIN });
    // The limit is the one timer set when a send begins. It is run by hand once the server hangs at the step
    const begin = (more: Partial<SendOptions>) => {
        const timers = noteTimers(t);
        const result = send(s, more);
        timers.stop();
        assert.equal(timers.set.length, 1);
        return { result, limit: timers.set[0]! };
    };
    for (const [step, code] of [['greeting', 'timeout'], ['STARTTLS', 'timeout'], ['AUTH', 'timeout'], ['RCPT', 'stalled'], ['BODY', 'stalled']] as const) {
        const reached = Promise.withResolvers<void>();
        server.on = { [step]: () => (reached.resolve(), 'hang') };
        const { result: ends, limit } = begin({ timeoutMs: 60_000 });
        assert.equal(limit.delay, 60_000);
        await reachedBefore(reached.promise, ends);
        limit.run();
        const result = await ends;
        assert.deepEqual([result.code, result.reason, result.status], [code, 'timeout', 0], step);
        assert.deepEqual(mailOutcome(result), code === 'timeout' ? DOWN(code) : RETRY(code));
    }
    // STARTTLS chosen on a port that speaks TLS from the start: both sides wait
    const tls = await secured(t, 'tls');
    assert.equal((await send(smtpSettings({ host: NAME, port: tls.port, security: 'starttls', ...LOGIN }), { timeoutMs: 600 })).code, 'timeout');
    // The transport's own limit follows the length of a second; a lookup that never answers counts too
    const { result, limit } = begin({ timeoutMs: undefined, second: 40, lookup: () => {} });
    assert.equal(limit.delay, 600);
    limit.run();
    assert.equal((await result).code, 'timeout');
});

test('no server: an unknown name, a refused port; the next address after a refused one', async (t) => {
    const s = smtpSettings({ host: NAME, port: 1 });
    const unknown = Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' });
    const dns = await send(s, { lookup: (_n, _o, done) => done(unknown, '', 0) });
    assert.deepEqual([dns.code, dns.reason, dns.message], ['dns', 'unreachable', 'ENOTFOUND']);
    const refused = await send(s);
    assert.deepEqual([refused.code, refused.reason, refused.message], ['no-server', 'unreachable', 'ECONNREFUSED']);
    const server = await smtpServer(t, { address: '127.0.0.3' });
    assert.deepEqual(await send(smtpSettings({ host: NAME, port: server.port }), { lookup: lookupOf('127.0.0.2', '127.0.0.3') }), SENT);
});

// A listener that takes no connection: with its backlog full, a new one gets no answer at all, as from an address whose
// packets are dropped. In its own process, blocked, so nothing accepts.
const SILENT = `const net = require('node:net');
const server = net.createServer(() => {});
server.listen({ host: '127.0.0.7', port: Number(process.argv[1]), backlog: 1 }, () => {
    require('node:fs').writeSync(1, 'blocked');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
});`;

test('an address that stays silent costs only its share of the time; the next one gets the mail', async (t) => {
    const server = await smtpServer(t, { address: '127.0.0.3' });
    const silent = spawn(process.execPath, ['-e', SILENT, String(server.port)], { stdio: ['ignore', 'pipe', 'inherit'] });
    t.after(() => void silent.kill('SIGKILL'));
    await once(silent.stdout, 'data');
    const { connect } = await import('node:net');
    const fill = Array.from({ length: 6 }, () => connect(server.port, '127.0.0.7').on('error', () => {}));
    t.after(() => fill.forEach((socket) => socket.destroy()));
    await new Promise((r) => setTimeout(r, 200));
    assert.ok(fill.some((socket) => socket.connecting), 'the backlog is full');
    const began = performance.now();
    assert.deepEqual(await send(smtpSettings({ host: NAME, port: server.port }), { lookup: lookupOf('127.0.0.7', '127.0.0.3') }), SENT);
    const took = performance.now() - began;
    assert.ok(took >= 2_900 && took < 40_000, `${took} ms`); // its share is 3 s of the 60
});

test('a name of /etc/hosts is found with Node\'s own lookup', async (t) => {
    const server = await smtpServer(t);
    assert.deepEqual(await send(smtpSettings({ host: 'localhost', port: server.port }), { lookup: undefined }), SENT);
});

test('the loopback guard refuses a typed address and a name with any address outside', async (t) => {
    const server = await smtpServer(t);
    for (const [host, lookup] of [['192.0.2.1', undefined], [NAME, lookupOf('192.0.2.1')], [NAME, lookupOf('127.0.0.1', '192.0.2.1')]] as const) {
        const result = await send(smtpSettings({ host, port: server.port }), { lookup });
        assert.deepEqual([result.code, result.message], ['no-server', 'blocked (test)'], host);
    }
    assert.equal(server.seen.connections, 0);
});

test('the Message-ID is the delivery\'s key, the same on every attempt; an international sender domain as ASCII', async (t) => {
    const server = await smtpServer(t, { on: { BODY: '451 later' } });
    const texts: string[] = [];
    server.on = { BODY: (mail) => (texts.push(mail), texts.length === 1 ? '451 later' : undefined) };
    const s = smtpSettings({ port: server.port }, { fromAddress: 'lager@bücher.example' });
    assert.equal((await send(s)).code, 'later');
    assert.deepEqual(await send(s), SENT);
    assert.deepEqual(texts.map((text) => /^Message-ID: (.*)$/m.exec(text)![1]), Array(2).fill(`<${KEY}@xn--bcher-kva.example>`));
});

test('a server that repeats the login and the recipient: none of it leaves the adapter', async (t) => {
    const base64 = (text: string): string => Buffer.from(text).toString('base64');
    const plain = base64(`\0${LOGIN.user}\0${LOGIN.password}`);
    const said = `535 5.7.8 ${LOGIN.password} ${base64(LOGIN.password)} ${plain} for ${LOGIN.user}, ANNA@example.test\u0007 ${'x'.repeat(400)}`;
    const server = await secured(t, 'tls', { on: { AUTH: said } });
    const result = await send(smtpSettings({ host: NAME, port: server.port, security: 'tls', ...LOGIN }));
    assert.equal(result.code, 'auth');
    assert.match(result.message!, /^535 5\.7\.8 <password> <password>=* <password>=* for <user>, <recipient> +x+$/);
    assert.equal(result.message!.length, 200);
    assert.equal(maskedText('no secret here', { user: null, password: null }, ['']), 'no secret here');
    assert.equal(maskedText('a.c abc (pw+1)', { user: 'a.c', password: '(pw+1)' }, ['x@y.test']), '<user> abc <password>');
    assert.equal(maskedText('mail pass@example.test ok', { user: 'pass@example.test', password: 'pass' }, ['z@example.test']), 'mail <user> ok', 'the longest first');
});

test('the recipient is masked as the server got it too: an international domain, spaces around it, a part that is quoted', async (t) => {
    const server = await smtpServer(t, { on: { RCPT: (line) => `550 5.1.1 ${line.slice('RCPT TO:'.length)}: Recipient address rejected` } });
    for (const [to, sent] of [['anna@example.test', 'anna@example.test'], ['anna@bücher.example', 'anna@xn--bcher-kva.example'], ['anna@EXAMPLE.test ', 'anna@example.test'],
        ['an na@example.test', '"an na"@example.test']] as const) {
        const result = await send(smtpSettings({ port: server.port }), {}, { ...MESSAGE, to });
        assert.equal(server.commands.at(-1), `RCPT TO:<${sent}>`);
        assert.deepEqual([result.code, result.message], ['recipient', '550 5.1.1 <<recipient>>: Recipient address rejected'], to);
    }
});

test('codes of errors that no fake server gives', () => {
    const cases: [Record<string, unknown>, Stage, string, string][] = [
        [{ code: 'EHOSTUNREACH' }, 'connect', 'tls', 'no-server'], [{ code: 'EPERM' }, 'connect', 'none', 'no-server'], [{ code: 'EAI_AGAIN' }, 'connect', 'none', 'dns'],
        [{ code: 'ESOCKET', originalCode: 'CERT_NOT_YET_VALID' }, 'login', 'tls', 'cert-date'], [{ code: 'ESOCKET', originalCode: 'DEPTH_ZERO_SELF_SIGNED_CERT' }, 'login', 'tls', 'cert-untrusted'],
        [{ code: 'ESOCKET', originalCode: 'PERMITTED_VIOLATION' }, 'login', 'tls', 'cert-untrusted'], [{ code: 'ESOCKET', originalCode: 'EPIPE' }, 'login', 'none', 'closed'],
        [{ code: 'ESOCKET', originalCode: 'ERR_SSL_BAD_RECORD_TYPE' }, 'mail', 'tls', 'stalled'], [{ code: 'EENVELOPE', command: 'API' }, 'mail', 'none', 'error'], [{}, 'login', 'none', 'error'],
    ];
    for (const [fields, stage, security, code] of cases)
        assert.equal(smtpFailure(Object.assign(new Error('x'), fields), stage, security).code, code, JSON.stringify([fields, stage]));
});

test('ready: host, port, security and sender; a login needs a password and encryption; the fingerprint follows them', () => {
    const full = smtpSettings({ host: NAME, port: 587, security: 'starttls', ...LOGIN });
    assert.equal(mailReady(full), true);
    assert.equal(mailReady(smtpSettings({ port: 25 })), true, 'a relay');
    for (const smtp of [{ host: null }, { host: ' ' }, { port: null }, { port: 0 }, { port: 65_536 }, { security: null }, { security: 'ssl' }, { password: null }, { security: 'none' }])
        assert.equal(mailReady({ ...full, smtp: { ...full.smtp, ...smtp } }), false, JSON.stringify(smtp));
    assert.equal(mailReady({ ...full, fromAddress: null }), false);
    const print = mailFingerprint(full);
    assert.equal(mailFingerprint({ ...full, fromName: 'x' }), print);
    for (const smtp of [{ host: 'b.example.test' }, { port: 25 }, { security: 'tls' }, { user: 'b' }, { password: 'b' }])
        assert.notEqual(mailFingerprint({ ...full, smtp: { ...full.smtp, ...smtp } }), print, JSON.stringify(smtp));
    assert.notEqual(mailFingerprint({ ...full, fromAddress: 'b@example.test' }), print);
});
