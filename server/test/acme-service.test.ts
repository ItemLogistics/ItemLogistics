// Certificates from Let's Encrypt as a whole (hosting/acme/service.ts) against an authority of the test on this computer
// (fake-acme.ts): the good way and each way it can fail, what is served meanwhile, and what is asked for next, and when.
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpsRequest } from 'node:https';
import { join } from 'node:path';
import { test } from 'node:test';
import { connect, getCACertificates, setDefaultCACertificates, type SecureContextOptions } from 'node:tls';
import { certificateIssued } from '../src/audit/events.ts';
import type { Front } from '../src/front/pipeline.ts';
import { challengeAnswer } from '../src/hosting/acme/challenges.ts';
import { acmeClient } from '../src/hosting/acme/client.ts';
import { acmeFiles, thumbprintOf, type StoredAccount } from '../src/hosting/acme/files.ts';
import { thumbprint } from '../src/hosting/acme/jws.ts';
import { makeAccount, orderCertificate } from '../src/hosting/acme/order.ts';
import { LETS_ENCRYPT, openAcme, type Acme, type AcmeOptions } from '../src/hosting/acme/service.ts';
import { openListeners } from '../src/hosting/listen.ts';
import { HTTPS_OFF, type HttpsSettings } from '../src/hosting/settings.ts';
import type { Log } from '../src/signin/store.ts';
import type { DbAccess } from '../src/lib/db-access.ts';
import { accessTo, POSTGRES } from './any-db.ts';
import { tempFolder } from './db-helpers.ts';
import { DOMAIN, fakeAcme, type FakeAcme } from './fake-acme.ts';
import type { LogLine } from './front-helpers.ts';
import { rows, setting, until } from './notify-helpers.ts';
import { holdLock, signinDb } from './signin-helpers.ts';
import { issue, newKey } from './tls-helpers.ts';

type Test = { after(fn: () => Promise<void> | void): void };
const PASSWORD = 'Test-Only-pässword-1!', EMAIL = 'admin@example.test';
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const LONG_MS = 60_000;
const ROOTS = getCACertificates('default');
const SETTINGS: HttpsSettings = {
    ...HTTPS_OFF, enabled: true, mode: 'letsencrypt', port: 0, certPassword: PASSWORD, domain: DOMAIN, letsencrypt: { email: EMAIL, tos: true },
};

/** Waits that end when the test says so, and what they would have been. */
function waits() {
    const asked: number[] = [];
    let go = (): void => {};
    const wait = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve, reject) => {
        asked.push(ms);
        go = resolve;
        signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true });
    });
    return { asked, wait, go: () => go() };
}

interface Setup { readonly folder?: string; readonly settings?: Partial<HttpsSettings>; readonly env?: Record<string, string>; readonly front?: Front; readonly issued?: AcmeOptions['issued'] }

/** A server with its ports and an authority that knows them; begin starts the first check. */
async function setup(t: Test, { folder = tempFolder(t), settings = {}, env = {}, front = () => new Response('here'), issued }: Setup = {}, prepare: (ca: FakeAcme, folder: string) => void = () => {}) {
    let ports = { http: 0, https: 0 };
    const ca = await fakeAcme(() => ports);
    t.after(() => ca.close());
    setDefaultCACertificates([...getCACertificates('default'), ca.root]);
    t.after(() => setDefaultCACertificates(ROOTS));
    prepare(ca, folder);
    const lines: LogLine[] = [], log: Log = (level, msg, fields = {}) => void lines.push({ level, msg, ...fields });
    const waiting = waits();
    const options: AcmeOptions = { dataDir: folder, env: { Https__AcmeDirectory: ca.directory, ...env }, version: 'test', outbound: 'loopback', log, poll: 5, wait: waiting.wait, issued };
    const acme = await openAcme({ ...SETTINGS, ...settings }, options) as Acme;
    const listeners = await openListeners((request, bindings) => challengeAnswer(request.method, bindings.incoming.url!) ?? front(request, bindings),
        { httpPort: 0, tls: { ...acme.tls, redirectPort: 0 }, addresses: ['127.0.0.1'] }, log);
    ports = { http: listeners.httpPort, https: listeners.httpsPort! };
    let ended: Promise<void> = Promise.resolve();
    t.after(async () => {
        acme.stop();
        await ended;
        const closed = listeners.close();
        listeners.closeAllConnections();
        await closed;
    });
    /** Runs until the next wait, the first time with begin; the wait it asked for. */
    const check = async (): Promise<number> => {
        const count = waiting.asked.length;
        if (count === 0) ended = acme.begin(listeners);
        else waiting.go();
        await until(() => waiting.asked.length > count, LONG_MS);
        assert.equal(waiting.asked.length, count + 1, JSON.stringify(lines));
        return waiting.asked.at(-1)!;
    };
    const said = (level: string): string[] => lines.filter((l) => l.level === level).map((l) => `${l.msg}${l['error'] === undefined ? '' : `: ${String(l['error'])}`}`);
    return { ca, acme, folder, listeners, lines, said, check, port: ports.https, begin: () => (ended = acme.begin(listeners)) };
}

/** The certificates a client gets now. */
const served = (port: number): Promise<X509Certificate[]> => new Promise((resolve, reject) => {
    const socket = connect({ port, host: '127.0.0.1', servername: DOMAIN, rejectUnauthorized: false }, () => {
        const chain: X509Certificate[] = [];
        for (let at = socket.getPeerX509Certificate(); at !== undefined; at = at.issuerCertificate) chain.push(at);
        socket.destroy();
        resolve(chain);
    }).on('error', reject);
});
const accountFile = (ca: FakeAcme, folder: string): string => join(folder, 'accounts', new URL(ca.directory).host, 'dir');
const stored = (id = 7, emails = [EMAIL]): StoredAccount => ({ id, emails, key: newKey().privateKey });

test('no certificate yet: one of its own is served until the real one is there, which is saved and lasts over a restart', async (t) => {
    const { ca, folder, lines, said, check, port } = await setup(t);
    const [own, ...more] = await served(port);
    assert.deepEqual([own!.subject, own!.issuer, more.length], [`CN=${DOMAIN}`, `CN=${DOMAIN}`, 0]);
    assert.equal(ca.seen.length, 0);

    assert.equal(await check(), DAY);
    const [cert, issuer] = await served(port);
    assert.ok(cert!.raw.equals(ca.orders[0]!.cert!) && issuer!.raw.equals(ca.ca.cert));
    assert.deepEqual([ca.orders.length, ca.orders[0]!.tried, said('warn')], [1, 'tls-alpn-01', []]);
    assert.deepEqual(readdirSync(join(folder, 'certs')), [`${thumbprintOf(cert!)}.pfx`]);
    const [print, account] = [...ca.accounts][0]!;
    assert.deepEqual(account.contact, [`mailto:${EMAIL}`]);
    const file = JSON.parse(readFileSync(join(accountFile(ca, folder), `${account.url.split('/').at(-1)}.json`), 'utf8')) as { emailAddresses: string[]; privateKey: string };
    assert.deepEqual(file.emailAddresses, [EMAIL]);
    // Nothing secret in the log: no key, password, token or answer of a challenge
    const text = JSON.stringify(lines);
    for (const secret of [PASSWORD, 'BEGIN', file.privateKey, print, ca.orders[0]!.token]) assert.ok(!text.includes(secret), secret);

    // The next day there is nothing to do, and neither after a restart
    const asked = ca.seen.length;
    assert.equal(await check(), DAY);
    const again = await setup(t, { folder });
    assert.ok((await served(again.port))[0]!.raw.equals(cert!.raw));
    assert.equal(await again.check(), DAY);
    assert.deepEqual([ca.seen.length, again.ca.seen.length], [asked, 0]);
});

test('a renewal is served without a restart, while a download over the old connection goes on', async (t) => {
    let more = (): void => {};
    const front: Front = () => new Response(new ReadableStream({
        start: (c) => {
            c.enqueue(Buffer.from('first,'));
            more = () => { c.enqueue(Buffer.from('second')); c.close(); };
        },
    }));
    let old: Buffer | undefined;
    const { ca, check, port, folder } = await setup(t, { front }, (authority, data) => {
        const { key, cert } = issue(authority.ca, { dns: [DOMAIN], ips: [], days: 30 });
        old = cert;
        acmeFiles(data, PASSWORD).saveCertificate({ key, cert: new X509Certificate(cert), issuers: [new X509Certificate(authority.ca.cert)] });
    });
    assert.ok((await served(port))[0]!.raw.equals(old!));
    const got: string[] = [];
    const done = new Promise<void>((resolve, reject) => httpsRequest({ port, host: '127.0.0.1', servername: DOMAIN, rejectUnauthorized: false, agent: false }, (answer) => {
        answer.setEncoding('utf8').on('data', (s: string) => void got.push(s)).on('end', resolve).on('error', reject);
    }).on('error', reject).end());
    await until(() => got.length > 0);
    assert.equal(await check(), DAY);
    assert.ok((await served(port))[0]!.raw.equals(ca.orders[0]!.cert!));
    assert.deepEqual(got, ['first,']);
    more();
    await done;
    assert.equal(got.join(''), 'first,second');
    assert.equal(readdirSync(join(folder, 'certs')).length, 2);
});

test('a stored certificate without its issuer is served, and a new one with the chain is ordered at once', async (t) => {
    const { ca, acme, check, port, said } = await setup(t, {}, (authority, data) => {
        const { key, cert } = issue(authority.ca, { dns: [DOMAIN], ips: [], days: 90 });
        acmeFiles(data, PASSWORD).saveCertificate({ key, cert: new X509Certificate(cert), issuers: [] });
    });
    // The notice on the settings page is about the file that is uploaded there
    assert.equal(acme.tls.missingIssuer, null);
    // What the tab "Certificates" shows is what a client gets, also after a change
    const prints = (chain: readonly X509Certificate[]): string[] => chain.map((cert) => cert.fingerprint256);
    assert.equal((await served(port)).length, 1);
    assert.deepEqual(prints(acme.chain()), prints(await served(port)));
    assert.equal(await check(), DAY);
    assert.deepEqual(prints(acme.chain()), prints(await served(port)));
    assert.equal(acme.chain(), acme.chain());
    assert.deepEqual([ca.orders.length, (await served(port)).length, said('warn')], [1, 2, []]);
    assert.equal(await check(), DAY);
    assert.equal(ca.orders.length, 1);
});

test('a nonce that is not taken is asked for once more; the second time it is an error to try again after an hour', async (t) => {
    const { ca, check, said } = await setup(t, {}, (authority) => (authority.faults.badNonces = 1));
    assert.equal(await check(), DAY);
    assert.deepEqual([ca.seen.filter((s) => s === 'badNonce').length, ca.orders[0]!.status, said('warn')], [1, 'valid', []]);
    const other = await setup(t, {}, (authority) => (authority.faults.badNonces = 2));
    assert.equal(await other.check(), HOUR);
    assert.match(other.said('warn').join(), /^Let's Encrypt: no certificate this time: the nonce is not known \(400 badNonce\)$/);
});

test('when the check on port 443 fails, a new order is confirmed on port 80', async (t) => {
    const { ca, check, said, lines, port } = await setup(t, {}, (authority) => (authority.faults.refuse = ['tls-alpn-01']));
    assert.equal(await check(), DAY);
    assert.deepEqual(ca.orders.map((o) => [o.tried, o.status]), [['tls-alpn-01', 'invalid'], ['http-01', 'valid']]);
    assert.ok((await served(port))[0]!.raw.equals(ca.orders[1]!.cert!));
    // The reason of the authority, without the token it quotes
    assert.match(said('info').join('\n'), /trying port 80: stock\.example\.lan was not confirmed with TLS-ALPN-01 \(invalid\): .*unauthorized: wrong answer of .*<token>/);
    assert.ok(!JSON.stringify(lines).includes(ca.orders[0]!.token));
});

test('refusals wait for the next check, other errors an hour, then two; what was served stays', async (t) => {
    const { ca, check, said, port, folder } = await setup(t, { env: { Https__AcmeCheckInterval: '3.00:00:00' } });
    const own = (await served(port))[0]!.raw;
    const last = (): string => said('warn').at(-1)!;
    ca.faults.refuse = ['tls-alpn-01', 'http-01'];
    assert.equal(await check(), 3 * DAY);
    assert.match(last(), /not confirmed with HTTP-01 \(invalid\)/);
    ca.faults.refuse = [];
    ca.faults.orderInvalid = true;
    assert.equal(await check(), 3 * DAY);
    assert.match(last(), /the order for stock\.example\.lan is invalid/);
    ca.faults.orderInvalid = false;
    ca.faults.rateLimited = true;
    assert.equal(await check(), 3 * DAY);
    assert.match(last(), /too many certificates \(429 rateLimited\)/);
    ca.faults.rateLimited = false;
    ca.faults.otherKey = true;
    assert.equal(await check(), 8 * HOUR);
    assert.match(last(), /sent no certificate for stock\.example\.lan and the key of this server/);
    assert.ok((await served(port))[0]!.raw.equals(own));
    // One account for all of them, and no file of a certificate
    assert.deepEqual([ca.accounts.size, readdirSync(folder)], [1, ['accounts']]);
    ca.faults.otherKey = false;
    // This one is due again at the next check
    ca.days = 30;
    assert.equal(await check(), 3 * DAY);
    assert.ok((await served(port))[0]!.raw.equals(ca.orders.at(-1)!.cert!));
    // After a success the errors are counted from the start
    ca.faults.down = true;
    assert.equal(await check(), HOUR);
});

test('an authority that is away: tried again after an hour, then after two', async (t) => {
    const { ca, check, said } = await setup(t, {}, (authority) => (authority.faults.down = true));
    assert.deepEqual([await check(), await check()], [HOUR, 2 * HOUR]);
    await ca.close();
    assert.equal(await check(), 4 * HOUR);
    const host = new URL(ca.directory).host;
    assert.deepEqual(said('warn').map((line) => line.replace("Let's Encrypt: no certificate this time: ", '')),
        ['no reason given (503)', 'no reason given (503)', `${host} cannot be reached: refused`]);
});

test('the account: the stored one is used, a new contact is told, one that is gone or not valid any more is replaced', async (t) => {
    const account = stored(7, ['old@example.test']);
    const { ca, check, said, folder } = await setup(t, {}, (authority, data) => {
        acmeFiles(data, null).saveAccount(new URL(authority.directory), account);
        authority.accounts.set(thumbprint(account.key), { url: authority.directory.replace('/dir', '/account/7'), key: account.key, status: 'valid', contact: ['mailto:old@example.test'] });
    });
    assert.equal(await check(), DAY);
    assert.deepEqual([...ca.accounts.values()].map((a) => a.contact), [[`mailto:${EMAIL}`]]);
    assert.deepEqual(readdirSync(accountFile(ca, folder)), ['7.json']);
    assert.match(readFileSync(join(accountFile(ca, folder), '7.json'), 'utf8'), /"emailAddresses":\["admin@example\.test"\]/);
    assert.deepEqual(said('warn'), []);

    for (const status of ['deactivated', null]) {
        const other = await setup(t, {}, (authority, data) => {
            acmeFiles(data, null).saveAccount(new URL(authority.directory), stored());
            const { key } = acmeFiles(data, null).account(new URL(authority.directory), assert.fail)!;
            if (status !== null) authority.accounts.set(thumbprint(key), { url: authority.directory.replace('/dir', '/account/7'), key, status, contact: [] });
        });
        assert.equal(await other.check(), DAY);
        assert.equal(other.ca.accounts.size, status === null ? 1 : 2);
        assert.equal(readdirSync(accountFile(other.ca, other.folder)).length, 2);
        assert.match(other.said('warn').join(), status === null ? /was not accepted, making a new one: no such account/ : /is not valid any more, making a new one/);
    }
});

test('a contact address the authority refuses does not keep the certificate away, nor the account from being saved', async (t) => {
    const { ca, check, said, folder, port } = await setup(t, {}, (authority, data) => {
        const account = stored(7, ['old@example.test']);
        acmeFiles(data, null).saveAccount(new URL(authority.directory), account);
        authority.accounts.set(thumbprint(account.key), { url: authority.directory.replace('/dir', '/account/7'), key: account.key, status: 'valid', contact: ['mailto:old@example.test'] });
        authority.faults.badContact = true;
    });
    assert.equal(await check(), DAY);
    assert.ok((await served(port))[0]!.raw.equals(ca.orders[0]!.cert!));
    assert.deepEqual(said('warn'), ["Let's Encrypt: the contact of the account could not be changed: no such address (400 invalidContact)"]);
    // The file keeps the address the authority knows, so the next order tries again
    assert.match(readFileSync(join(accountFile(ca, folder), '7.json'), 'utf8'), /"emailAddresses":\["old@example\.test"\]/);

    const later = await setup(t, {}, (authority, data) => {
        writeFileSync(join(data, 'accounts'), '');
        authority.faults.rateLimited = true;
    });
    await later.check();
    rmSync(join(later.folder, 'accounts'));
    Object.assign(later.ca.faults, { rateLimited: false, badContact: true });
    // As an authority answers that keeps no addresses
    [...later.ca.accounts.values()][0]!.contact = [];
    assert.equal(await later.check(), DAY);
    assert.deepEqual([later.ca.accounts.size, readdirSync(accountFile(later.ca, later.folder)).length], [1, 1]);
});

test('files that cannot be written: the certificate is served all the same, and the account is kept and saved later', async (t) => {
    const { ca, check, said, port } = await setup(t, {}, (authority, data) => {
        for (const name of ['certs', 'accounts']) writeFileSync(join(data, name), '');
        authority.faults.rateLimited = true;
    });
    assert.equal(await check(), DAY);
    ca.faults.rateLimited = false;
    assert.equal(await check(), DAY);
    assert.ok((await served(port))[0]!.raw.equals(ca.orders[0]!.cert!));
    assert.equal(ca.accounts.size, 1);
    const warnings = said('warn').join('\n');
    assert.match(warnings, /the account could not be saved, it is kept in memory/);
    assert.match(warnings, /the certificate could not be saved, it is ordered again after the next restart/);
    // It is not ordered again while the server runs
    assert.equal(await check(), DAY);
    assert.equal(ca.orders.length, 1);

    const later = await setup(t, {}, (authority, data) => {
        writeFileSync(join(data, 'accounts'), '');
        authority.faults.rateLimited = true;
    });
    await later.check();
    rmSync(join(later.folder, 'accounts'));
    later.ca.faults.rateLimited = false;
    assert.equal(await later.check(), DAY);
    assert.deepEqual([later.ca.accounts.size, readdirSync(accountFile(later.ca, later.folder)).length], [1, 1]);
});

test('a stop in the middle of an order ends it at once, without an error, and its challenge is not answered any more', async (t) => {
    const { ca, acme, begin, said, port } = await setup(t, {}, (authority) => (authority.faults.stuck = ['tls-alpn-01']));
    const ended = begin();
    await until(() => ca.orders[0]?.tried === 'tls-alpn-01' && ca.seen.filter((s) => s.endsWith('/authz')).length > 2, LONG_MS);
    acme.stop();
    await ended;
    const asked = ca.seen.length;
    assert.deepEqual(said('warn'), []);
    await assert.rejects(new Promise((resolve, reject) => {
        connect({ port, host: '127.0.0.1', servername: DOMAIN, ALPNProtocols: ['acme-tls/1'], rejectUnauthorized: false }, () => resolve('open')).on('error', reject);
    }));
    // One request may have been under way at the stop; nothing follows it
    assert.ok(ca.seen.length <= asked + 1, ca.seen.slice(asked).join());
    assert.deepEqual(ca.orders.map((o) => o.tried), ['tls-alpn-01']);
});

test('an authority that takes a request and never answers: given up after 30 s, and at once when the server stops', async (t) => {
    const { ca, acme, check, said } = await setup(t, {}, (authority) => (authority.faults.mute = true));
    const limit = AbortSignal.timeout.bind(AbortSignal), limits: number[] = [];
    const mocked = t.mock.method(AbortSignal, 'timeout', (ms: number) => {
        limits.push(ms);
        return limit(ca.faults.mute ? 50 : ms);
    });
    assert.equal(await check(), HOUR);
    assert.deepEqual([limits, said('warn')], [[30_000], [`Let's Encrypt: no certificate this time: ${new URL(ca.directory).host} cannot be reached: timeout`]]);
    ca.faults.mute = false;
    assert.equal(await check(), DAY);
    assert.ok(limits.length > 5 && limits.every((ms) => ms === 30_000));
    mocked.mock.restore();
    acme.stop();

    const other = await setup(t, {}, (authority) => (authority.faults.mute = true));
    let over = false;
    void other.begin().then(() => (over = true));
    await until(() => other.ca.seen.length === 1, LONG_MS);
    other.acme.stop();
    // Well before the 30 s
    await until(() => over);
    assert.ok(over);
    assert.deepEqual(other.said('warn'), []);
});

test('a check that comes to no end: after 60 questions port 80 has its turn, and then it is an error', async (t) => {
    const { ca, check, port, said } = await setup(t, {}, (authority) => (authority.faults.stuck = ['tls-alpn-01']));
    assert.equal(await check(), DAY);
    assert.deepEqual(ca.orders.map((o) => [o.tried, o.status]), [['tls-alpn-01', 'pending'], ['http-01', 'valid']]);
    assert.ok((await served(port))[0]!.raw.equals(ca.orders[1]!.cert!));
    // One to see the challenges, then the 60
    assert.equal(ca.seen.filter((path) => path === '/order/0/authz').length, 61);
    assert.match(said('info').join('\n'), /trying port 80: stock\.example\.lan was not confirmed with TLS-ALPN-01 in time/);

    const other = await setup(t, {}, (authority) => (authority.faults.stuck = ['tls-alpn-01', 'http-01']));
    assert.equal(await other.check(), HOUR);
    assert.match(other.said('warn').join(), /was not confirmed with HTTP-01 in time$/);
    Object.assign(other.ca.faults, { stuck: [], slow: Infinity });
    assert.equal(await other.check(), 2 * HOUR);
    assert.match(other.said('warn').at(-1)!, /the order for stock\.example\.lan was not done in time$/);
});

test('a name the authority has confirmed before needs no challenge; its Retry-After counts between 1 and 10 s', async (t) => {
    const { ca, check } = await setup(t, {}, (authority) => (authority.faults.confirmed = true));
    assert.equal(await check(), DAY);
    assert.deepEqual(ca.orders.map((o) => [o.tried, o.status]), [[null, 'valid']]);

    const client = acmeClient({ directory: new URL(ca.directory), version: 'test', outbound: 'loopback', signal: new AbortController().signal });
    const { account } = await makeAccount(client, newKey().privateKey, []);
    for (const [header, expected] of [[null, 5], ['3', 3_000], ['0', 1_000], ['900', 10_000], ['Wed, 23 Dec 2026 10:00:00 GMT', 5]] as const) {
        ca.faults.retryAfter = header;
        const paused: number[] = [];
        await orderCertificate({ client, account, domain: DOMAIN, log: () => {}, poll: 5, pause: async (ms) => void paused.push(ms) });
        assert.deepEqual(paused, [expected], String(header));
    }
});

test('what an authority may not do: an address without TLS, a token that is a path, a certificate for another name', async (t) => {
    for (const [fault, reason, tried] of [
        [{ plainHttp: true }, 'the certificate authority named an address that is no https URL', []],
        [{ token: '../../health' }, 'the certificate authority gave a token that is none', [null]],
        [{ otherName: true }, `the certificate authority sent no certificate for ${DOMAIN} and the key of this server`, ['tls-alpn-01']],
    ] as const) {
        const { ca, check, said, port, folder } = await setup(t, {}, (authority) => void Object.assign(authority.faults, fault));
        const own = (await served(port))[0]!.raw;
        assert.equal(await check(), HOUR);
        assert.deepEqual([said('warn'), ca.orders.map((o) => o.tried)], [[`Let's Encrypt: no certificate this time: ${reason}`], tried]);
        assert.ok((await served(port))[0]!.raw.equals(own));
        assert.deepEqual(readdirSync(folder), ['accounts']);
    }
});

test('a new certificate is in the audit history, by the server; without a database, or with a busy one, it is served all the same, with a warning', async (t) => {
    const file = signinDb(t), NOT_TOLD = "Let's Encrypt: the new certificate is not in the audit history";
    setting(file, 'module.audit.enabled', 'true');
    const lock = async (): Promise<() => Promise<void>> => (await holdLock(file)).release;
    const impatient: DbAccess = { ...accessTo(file), write: (who, body, o) => accessTo(file).write(who, body, { ...o, deadlineMs: 20 }) };
    for (const [access, locked, warnings] of [[accessTo(file), false, []], [null, false, [`${NOT_TOLD}: there is no database`]], [impatient, true, [`${NOT_TOLD}: ${POSTGRES ? 'canceling statement due to lock timeout' : 'database is locked'}`]]] as const) {
        const { ca, said, check, port } = await setup(t, { issued: certificateIssued(access) });
        const release = locked ? await lock() : null;
        assert.equal(await check(), DAY);
        await release?.();
        assert.ok((await served(port))[0]!.raw.equals(ca.orders[0]!.cert!));
        assert.deepEqual(said('warn'), warnings);
    }
    const entries = rows(file, 'SELECT e.*, v.Data FROM AuditEntries AS e INNER JOIN AuditValues AS v ON v.EntryId = e.Id ORDER BY e.Id');
    assert.deepEqual(entries.map((e) => [e['Action'], e['Origin'], e['UserId'], e['EntityType']]), [['HistoryStarted', 'server', null, 'Server'], ['CertificateChanged', 'server', null, 'Server']]);
    const { values } = JSON.parse(String(entries[1]!['Data'])) as { values: { change: string; names: string[]; until: string } };
    assert.deepEqual([values.change, values.names], ['saved', [DOMAIN]]);
    assert.ok(Date.parse(values.until) > Date.now());
});

test('a certificate of its own is made anew twice a day, until there is a real one', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const acme = (await openAcme(SETTINGS, {
        dataDir: tempFolder(t), env: { Https__AcmeDirectory: 'https://ca.example/dir' }, version: 'test', outbound: 'loopback', log: () => {}, wait: waits().wait,
    }))!;
    const swapped: SecureContextOptions[] = [];
    const ended = acme.begin({ swapCertificate: (certificate) => void swapped.push(certificate) });
    t.mock.timers.tick(DAY);
    acme.stop();
    await ended;
    const all = [acme.tls.certificate, ...swapped].map(({ cert }) => new X509Certificate(cert as string));
    assert.deepEqual(acme.chain().map((cert) => cert.fingerprint256), [all.at(-1)!.fingerprint256]);
    assert.deepEqual([all.length, new Set(all.map((c) => c.serialNumber)).size], [3, 3]);
    assert.ok(all.every((c) => c.checkHost(DOMAIN) !== undefined));
    t.mock.timers.tick(DAY);
    assert.equal(swapped.length, 2);
});

test('nothing is ordered when HTTPS is off or has a file of its own, or without the name or the consent', async (t) => {
    const folder = tempFolder(t), lines: string[] = [];
    const open = async (own: Partial<HttpsSettings>, env: Record<string, string> = {}): Promise<Acme | null> => {
        lines.length = 0;
        const acme = await openAcme({ ...SETTINGS, ...own }, { dataDir: folder, env, version: 'test', outbound: 'loopback', log: (level, msg, more) => void lines.push(`${level} ${msg} ${JSON.stringify(more ?? {})}`) });
        acme?.stop();
        return acme;
    };
    for (const own of [{ enabled: false }, { mode: 'manual' }, { domain: null }, { domain: ' ' }, { letsencrypt: { email: EMAIL, tos: false } }]) {
        assert.equal(await open(own), null);
        assert.deepEqual(lines, []);
    }
    for (const domain of ['*.example.org', '192.0.2.1', 'https://stock.example.org', 'a b']) {
        assert.equal(await open({ domain }), null);
        assert.match(lines.join(), /^warn Let's Encrypt: no certificate can be ordered for this name/, domain);
    }
    // The name as certificates carry it
    const { tls } = (await open({ domain: ' Lager.Müller.example ' }))!;
    assert.notEqual(new X509Certificate(tls.certificate.cert as string).checkHost('lager.xn--mller-kva.example'), undefined);
    assert.deepEqual(readdirSync(folder), []);
});

test('the settings in the environment: only an https address and time spans count, in any case of their names', async (t) => {
    const directory = async (env: Record<string, string>): Promise<{ said: string[]; begun: Record<string, unknown> }> => {
        const lines: LogLine[] = [];
        const acme = (await openAcme(SETTINGS, { dataDir: tempFolder(t), env, version: 'test', outbound: 'loopback', log: (level, msg, more = {}) => void lines.push({ level, msg, ...more }), wait: waits().wait }))!;
        const ended = acme.begin({ swapCertificate: () => {} });
        await until(() => lines.some((l) => l['nextTryInMinutes'] !== undefined));
        acme.stop();
        await ended;
        return { said: lines.filter((l) => l.level === 'warn').map((l) => l.msg), begun: { ...lines.find((l) => l['directory'] !== undefined), ...lines.find((l) => l['failures'] !== undefined) } };
    };
    const usual = await directory({ Https__AcmeDirectory: 'http://ca.example/dir', Https__AcmeCheckInterval: 'often', Https__AcmeRetryAfterError: '0' });
    assert.equal(usual.said.length, 4);
    assert.deepEqual([usual.begun['directory'], usual.begun['everyMinutes'], usual.begun['nextTryInMinutes']], [LETS_ENCRYPT, 1440, 60]);
    // The guard of the tests: Let's Encrypt itself is never asked
    assert.match(String(usual.begun['error']), /is not on this computer/);
    const own = await directory({ HTTPS__ACMEDIRECTORY: 'https://ca.example/dir', https__acmecheckinterval: '00:00:30', Https__AcmeRetryAfterError: '00:10:00' });
    assert.deepEqual([own.said.length, own.begun['directory'], own.begun['everyMinutes'], own.begun['nextTryInMinutes']], [1, 'https://ca.example/dir', 0.5, 10]);
});
