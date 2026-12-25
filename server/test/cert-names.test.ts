// The approved names of the local CA (update/cert-names.ts, ca/names.json) through the command runner, against a test
// server (cert-helpers.ts): which command adds and which does not, the list of a server from before, a name taken out that
// an old certificate would bring back, a broken list, and what status.json tells the app about the certificates.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pkcs12 } from '../src/tls/pkcs12.ts';
import { readPkcs12 } from '../src/tls/pkcs12-read.ts';
import { implicit, seq } from '../src/tls/der.ts';
import { ipAddress } from '../src/tls/names.ts';
import { commonName, extension, newSerial, OID, pem, signCertificate, spki, tbs } from '../src/tls/x509.ts';
import type { Systemctl } from '../src/update/service.ts';
import type { CertDetails } from '../src/update/cert-served.ts';
import { readStatus } from '../src/update/status.ts';
import { certServer, DAY, HOST, NOW, type CertServer } from './cert-helpers.ts';
import { issue, makeCa, newKey, type TestCa } from './tls-helpers.ts';
import { workFolder } from './update-helpers.ts';

const dir = workFolder();
const servers: CertServer[] = [];
after(async () => {
    for (const s of servers) await s.close();
});

const OWN = ['inventar', 'inventar.lager.example'];
const namesFile = (s: CertServer): string => join(s.l.ca, 'names.json');
const approved = (s: CertServer): string[] => JSON.parse(readFileSync(namesFile(s), 'utf8')).dns;
const details = (s: CertServer): CertDetails => JSON.parse(readFileSync(s.l.statusFile, 'utf8')).certificates.details;
const leafIn = (pfx: Buffer): X509Certificate => new X509Certificate(readPkcs12(pfx, '', { withKey: false }).certs[0]!.der);
const served = (s: CertServer): X509Certificate => leafIn(readFileSync(join(s.l.data, 'https.pfx')));
const dnsOf = (cert: X509Certificate): string[] => (cert.subjectAltName ?? '').split(', ').filter((n) => n.startsWith('DNS:')).map((n) => n.slice(4));

async function ok(s: CertServer, args: string[], now = NOW): Promise<string> {
    s.out.length = s.err.length = 0;
    assert.equal(await s.cert(args, { now }), 0, `${args.join(' ')}: ${s.err.join('\n')}`);
    return s.out.join('\n');
}
async function refused(s: CertServer, args: string[], why: RegExp, now = NOW): Promise<void> {
    s.out.length = s.err.length = 0;
    assert.equal(await s.cert(args, { now }), 1, args.join(' '));
    assert.match(s.err.join('\n'), why);
}
/** Issues for these names and gives the serial. */
const issued = async (s: CertServer, dns: string, ...more: string[]): Promise<string> =>
    (await ok(s, ['issue', '--dns', dns, ...more])).match(/serial ([0-9a-f]{32})/)![1]!;

async function ready(): Promise<CertServer> {
    const s = await certServer(dir);
    servers.push(s);
    await ok(s, ['init', '--domain', 'lager.example']);
    return s;
}
const use = (s: CertServer, ...serial: string[]): Promise<string> => ok(s, ['use', ...serial, '--port', String(s.httpsPort)]);
const due = (s: CertServer): Date => new Date(served(s).validToDate.getTime() - 59 * DAY - DAY / 2);

/** Puts a certificate that signed itself into the data folder, as the app could, with any names. */
function byApp(s: CertServer, dns: string[], ips: string[]): void {
    const { privateKey, publicKey } = newKey(), name = commonName('app');
    const san = seq(...dns.map((n) => implicit(2, Buffer.from(n, 'latin1'))), ...ips.map((ip) => implicit(7, ipAddress(ip))));
    const cert = signCertificate(tbs({
        serial: newSerial(), issuer: name, subject: name, notBefore: NOW, notAfter: new Date(NOW.getTime() + 300 * DAY), spki: spki(publicKey),
        extensions: [extension(OID.subjectAltName, false, san)],
    }), privateKey);
    writeFileSync(join(s.l.data, 'https.pfx'), pkcs12({ key: privateKey, cert, chain: [] }));
}

/** Imports a certificate of another CA with these names. */
async function importOf(s: CertServer, ca: TestCa, dns: string[]): Promise<void> {
    const leaf = issue(ca, { dns, ips: [], days: 200, now: NOW });
    const file = join(s.root, 'company.pfx');
    writeFileSync(file, pkcs12({ key: leaf.key, cert: leaf.cert, chain: [ca.cert] }));
    await ok(s, ['import', file]);
}

test('issue, use <serial> and rollover --activate --dns approve names; use, renew-if-due, import and rollover do not', async () => {
    const s = await ready();
    assert.equal(existsSync(namesFile(s)), false);
    const first = await issued(s, 'b.lager.example,A.lager.example', '--ip', '192.168.10.5');
    assert.deepEqual(JSON.parse(readFileSync(namesFile(s), 'utf8')), { format: 1, dns: ['a.lager.example', 'b.lager.example'] });
    assert.equal((lstatSync(namesFile(s)).mode & 0o777).toString(8), '600');
    assert.deepEqual(details(s).names, { dns: [...OWN, 'a.lager.example', 'b.lager.example'], ips: ['192.168.10.5'] },
        'a name issued at the terminal can be chosen at once');
    // Nothing is approved for a certificate that was not issued
    for (const args of [['--dns', 'c.lager.example,*.lager.example'], ['--dns', 'c.lager.example,www.example.com'], ['--dns', 'c.lager.example', '--ip', '8.8.8.8']]) {
        await refused(s, ['issue', ...args], /refused/);
    }
    assert.equal(approved(s).length, 2);

    // Taken out: a plain `use` of the last one leaves it out, naming the serial approves it again
    assert.match(await ok(s, ['names', '--remove', 'A.lager.example']), /^a\.lager\.example is no longer approved\n.*keeps it until a new one is issued/);
    assert.deepEqual(details(s).names.dns, [...OWN, 'b.lager.example']);
    await use(s);
    assert.deepEqual(approved(s), ['b.lager.example']);
    await use(s, first);
    assert.deepEqual(approved(s), ['a.lager.example', 'b.lager.example']);
    // A certificate asked for in the browser approves nothing, and neither does a switch that fails
    await ok(s, ['names', '--remove', 'a.lager.example']);
    s.failStart = true;
    await refused(s, ['use', first], /the switch failed/);
    s.failStart = false;
    s.active = true;
    assert.deepEqual(approved(s), ['b.lager.example']);
    writeFileSync(join(s.l.ca, 'issued', first, 'web'), '');
    await use(s, first);
    assert.deepEqual(approved(s), ['b.lager.example']);

    // The served certificate still has a.lager.example; the renewal leaves it out
    assert.deepEqual(dnsOf(served(s)), ['b.lager.example', 'a.lager.example']);
    assert.match(await ok(s, ['renew-if-due'], due(s)), /left out: a\.lager\.example \(neither approved nor the server's own/);
    assert.deepEqual(dnsOf(served(s)), ['b.lager.example']);

    await importOf(s, makeCa({ now: NOW, domains: ['lager.example'], site: 'Firma Root' }), ['firma.lager.example']);
    await ok(s, ['rollover']);
    // Its names come from the certificate the app serves, so a foreign one brings none along: nothing is left, nothing stops
    const stops = s.calls.filter((c) => c.startsWith('stop')).length;
    await refused(s, ['rollover', '--activate'], /none of the names of the certificate from before is approved/);
    assert.equal(s.calls.filter((c) => c.startsWith('stop')).length, stops);
    assert.deepEqual(approved(s), ['b.lager.example']);
    // A switch that goes back approves nothing
    s.failStart = true;
    await refused(s, ['rollover', '--activate', '--dns', 'neu.lager.example'], /the switch failed/);
    s.failStart = false;
    s.active = true;
    assert.deepEqual(approved(s), ['b.lager.example']);
    await ok(s, ['rollover', '--activate', '--dns', 'neu.lager.example']);
    assert.deepEqual(approved(s), ['b.lager.example', 'neu.lager.example']);
});

test('names lists; taking out an unknown one is refused, and the own name needs no approval', async () => {
    const s = await certServer(dir);
    servers.push(s);
    await refused(s, ['names'], /no local CA here/);
    await ok(s, ['init', '--domain', 'lager.example']);
    assert.equal(await ok(s, ['names']), "approved names: none\nthe server's own, without approval: inventar, inventar.lager.example");
    assert.equal(existsSync(namesFile(s)), false, 'listing writes nothing');
    await ok(s, ['issue']);
    assert.match(await ok(s, ['names']), /^approved names:\n {2}inventar\n {2}inventar\.lager\.example\nthe server's own/);
    await refused(s, ['names', '--remove', 'x.lager.example'], /"x\.lager\.example" is no approved name/);
    assert.match(await ok(s, ['names', '--remove', 'inventar']), /also the server's own name, which needs no approval: a renewal keeps it/);
    assert.deepEqual(approved(s), ['inventar.lager.example']);
    assert.deepEqual(details(s).names.dns, OWN);
    await use(s);
    await ok(s, ['renew-if-due'], due(s));
    assert.deepEqual(dnsOf(served(s)), OWN);
});

test('at most 200 names: one more is refused before anything is issued; status.json is still read with long ones', async () => {
    const s = await ready();
    const long = (n: number): string => `${'x'.repeat(60)}.${'y'.repeat(60)}.${'z'.repeat(60)}.${'w'.repeat(40)}.n${n}.lager.example`;
    writeFileSync(s.l.statusFile, JSON.stringify({ command: 'apply', result: 'updated' }));
    writeFileSync(namesFile(s), JSON.stringify({ format: 1, dns: Array.from({ length: 199 }, (_, n) => long(n)) }), { mode: 0o600 });
    const serial = await issued(s, 'a.lager.example');
    assert.equal(approved(s).length, 200);
    const folders = readdirSync(join(s.l.ca, 'issued'));
    await refused(s, ['issue', '--dns', 'b.lager.example'], /would be 201 approved names, at most 200 are kept/);
    assert.deepEqual(readdirSync(join(s.l.ca, 'issued')), folders);
    assert.equal(details(s).names.dns.length, 202);
    await ok(s, ['issue', '--dns', 'a.lager.example']);
    await use(s, serial);
    const company = makeCa({ now: NOW, domains: ['lager.example'], site: 'Firma Root' });
    await importOf(s, company, Array.from({ length: 110 }, (_, n) => long(n)));
    assert.deepEqual([(await readStatus(s.l))?.command, lstatSync(s.l.statusFile).size > 64 * 1024], ['apply', true]);
});

test('a server from before: the list comes once from what is in issued/, without ended, foreign and requested ones', async () => {
    const s = await ready();
    const at = (days: number): Date => new Date(NOW.getTime() + days * DAY);
    const from = async (dns: string, day: number, days: number): Promise<string> =>
        (await ok(s, ['issue', '--dns', dns, '--days', String(days)], at(day))).match(/serial ([0-9a-f]{32})/)![1]!;
    await from('ended.lager.example', 0, 30);
    const old = await from('served.lager.example,inventar', 0, 397);
    const web = await from('web.lager.example', 1, 397);
    writeFileSync(join(s.l.ca, 'issued', web, 'web'), '');
    await use(s, old);
    const last = await from('last.lager.example', 2, 30);
    const foreign = issue(makeCa({ now: NOW, domains: ['lager.example'] }), { dns: ['foreign.lager.example'], ips: [], now: NOW });
    const put = (name: string, text: string): void => {
        mkdirSync(join(s.l.ca, 'issued', name));
        writeFileSync(join(s.l.ca, 'issued', name, 'server.crt'), text);
    };
    put('a'.repeat(32), pem('CERTIFICATE', foreign.cert));
    put('b'.repeat(32), 'junk');
    // What somebody put there by hand and nothing can read: a file, a link, a folder and a file too big for a certificate
    const entry = (letter: string): string => join(s.l.ca, 'issued', letter.repeat(32));
    writeFileSync(entry('d'), '');
    mkdirSync(entry('e'));
    symlinkSync('nowhere', join(entry('e'), 'server.crt'));
    mkdirSync(join(entry('f'), 'server.crt'), { recursive: true });
    put('0'.repeat(32), 'x'.repeat(70_000));
    put('not-a-serial', readFileSync(join(s.l.ca, 'issued', web, 'server.crt'), 'utf8'));
    mkdirSync(join(s.l.ca, 'issued', 'c'.repeat(32)));
    rmSync(namesFile(s));

    // The last one has ended too, but it is the last. A command that only prints writes nothing.
    const want = ['inventar', 'last.lager.example', 'served.lager.example'];
    assert.match(await ok(s, ['names'], at(100)), new RegExp(`^approved names:\\n {2}${want.join('\\n {2}')}\\n`));
    assert.equal(existsSync(namesFile(s)), false);
    // A renewal that is due keeps every name
    await ok(s, ['renew-if-due'], due(s));
    assert.deepEqual(dnsOf(served(s)), ['served.lager.example', 'inventar']);
    assert.deepEqual(approved(s), want);

    // Once only: an empty list stays one, although the certificates are still there
    for (const n of want) await ok(s, ['names', '--remove', n]);
    assert.deepEqual(approved(s), []);
    await ok(s, ['renew-if-due']);
    assert.deepEqual(approved(s), []);
    assert.ok(existsSync(join(s.l.ca, 'issued', last)));
});

test('a name that was taken out does not come back with an old certificate in the data folder', async () => {
    const s = await ready();
    const old = await issued(s, 'weg.lager.example,bleibt.lager.example');
    await use(s);
    await ok(s, ['names', '--remove', 'weg.lager.example']);
    const back = (): void => cpSync(join(s.l.ca, 'issued', old, 'https.pfx'), join(s.l.data, 'https.pfx'));
    const now = due(s);
    for (const night of [1, 2]) {
        assert.match(await ok(s, ['renew-if-due'], now), /left out: weg\.lager\.example/, `night ${night}`);
        assert.deepEqual(dnsOf(served(s)), ['bleibt.lager.example']);
        back();
    }
    await ok(s, ['rollover']);
    assert.match(await ok(s, ['rollover', '--activate']), /left out: weg\.lager\.example/);
    assert.deepEqual(dnsOf(served(s)), ['bleibt.lager.example']);
    assert.deepEqual(approved(s), ['bleibt.lager.example']);
    assert.deepEqual(details(s).names.dns, [...OWN, 'bleibt.lager.example']);
});

test('nothing left to renew, and a broken list: a failed renewal that is recorded, nothing issued, the app not stopped', async () => {
    const s = await ready();
    await issued(s, 'weg.lager.example');
    await use(s);
    await ok(s, ['names', '--remove', 'weg.lager.example']);
    const now = due(s);
    const before = { calls: s.calls.filter((c) => c.startsWith('stop')).length, issued: readdirSync(join(s.l.ca, 'issued')) };
    const failed = async (why: RegExp): Promise<void> => {
        await refused(s, ['renew-if-due'], why, now);
        assert.match(JSON.parse(readFileSync(join(s.l.ca, 'state.json'), 'utf8')).renewFailed.message, why);
        assert.ok(details(s).codes.includes('renew-failed'));
        assert.deepEqual({ calls: s.calls.filter((c) => c.startsWith('stop')).length, issued: readdirSync(join(s.l.ca, 'issued')) }, before);
    };
    await failed(/none of the names of the certificate from before is approved/);

    for (const text of ['', '{', 'null', '[]', '{"format":2,"dns":[]}', '{"format":1,"dns":["Inventar"]}', '{"format":1,"dns":["*.lager.example"]}',
        '{"format":1,"dns":[1]}', '{"format":1,"dns":[],"ips":[]}', JSON.stringify({ format: 1, dns: Array.from({ length: 201 }, (_, n) => `n${n}`) })]) {
        writeFileSync(namesFile(s), text);
        await failed(/names\.json is not a list of approved names/);
        assert.equal(readFileSync(namesFile(s), 'utf8'), text, 'left as it is');
    }
    for (const args of [['names'], ['names', '--remove', 'x'], ['issue', '--dns', 'inventar'], ['use', before.issued[0]!]]) {
        await refused(s, args, /names\.json is not a list of approved names.* also with names that were taken out since/);
    }
    // status goes on: only the server's own names are left, and it says why
    await ok(s, ['status']);
    assert.match(s.err.join('\n'), /WARNING: +the approved names cannot be read: .*names\.json is not a list/);
    assert.deepEqual(details(s).names.dns, OWN);
    // As the message says: without the file it is made again, with the name that was taken out
    rmSync(namesFile(s));
    await use(s);
    assert.deepEqual(approved(s), ['weg.lager.example']);
});

test('status.json tells the app about the certificates: the served one, the CA, the one that waits; no key and no path', async () => {
    const s = await certServer(dir);
    servers.push(s);
    // init works without the lock: it notes the CA when it can have it, and says nothing when it cannot
    mkdirSync(join(s.l.proc, '4242'));
    writeFileSync(join(s.l.proc, '4242/cmdline'), 'sh\0/root/pkg/app/system/install.sh\0');
    await ok(s, ['init', '--domain', 'lager.example']);
    assert.deepEqual([existsSync(s.l.statusFile), s.err], [false, []]);
    rmSync(join(s.l.proc, '4242'), { recursive: true });
    rmSync(s.l.ca, { recursive: true });
    await ok(s, ['init', '--domain', 'lager.example']);
    assert.equal(existsSync(s.l.lockFile), false);
    const ca = new X509Certificate(readFileSync(join(s.l.ca, 'ca.crt')));
    const caNote = { name: ca.subject.slice(3), fingerprint: ca.fingerprint256, notAfter: ca.validToDate.toISOString() };
    const none = { issuer: null, fingerprint: null, notAfter: null, dns: [], ips: [] };
    assert.deepEqual(details(s), { ...none, ca: caNote, next: null, names: { dns: OWN, ips: ['192.168.10.5'] }, codes: [] });

    await issued(s, 'inventar.lager.example', '--ip', '192.168.10.5');
    await use(s);
    await ok(s, ['rollover']);
    const next = new X509Certificate(readFileSync(join(s.l.ca, 'ca-2', 'ca.crt')));
    const leaf = served(s);
    const local = { issuer: 'local', fingerprint: leaf.fingerprint256, notAfter: leaf.validToDate.toISOString(), dns: ['inventar.lager.example'], ips: ['192.168.10.5'] };
    assert.deepEqual(details(s), {
        ...local, ca: caNote, names: { dns: OWN, ips: ['192.168.10.5'] }, codes: [],
        next: { name: next.subject.slice(3), fingerprint: next.fingerprint256, notAfter: next.validToDate.toISOString(), pem: readFileSync(join(s.l.ca, 'ca-2', 'ca.pem'), 'utf8') },
    });
    const text = readFileSync(s.l.statusFile, 'utf8');
    assert.doesNotMatch(text, /PRIVATE|\/var\/lib|issued\//);
    assert.deepEqual(Object.keys(JSON.parse(text).certificates), ['checked', 'served', 'warnings', 'details'], 'the fields from before stay');

    // The certificate of somebody else, with more names than a page needs. A code for each sentence.
    await importOf(s, makeCa({ now: NOW, domains: ['firma.example'], site: 'Firma Root' }), Array.from({ length: 150 }, (_, n) => `n${n}.firma.example`));
    assert.deepEqual([details(s).issuer, details(s).dns.length, details(s).codes], ['other', 100, []]);
    const late = new Date(ca.validToDate.getTime() - 50 * DAY);
    await ok(s, ['renew-if-due'], late);
    assert.deepEqual(details(s).codes, ['ca-due', 'leaf-ended']);
    assert.equal(JSON.parse(readFileSync(s.l.statusFile, 'utf8')).certificates.warnings.length, 2);

    // An address in the CA's ranges that the server has now, and only the names inside the CA's limits
    const host = { ...HOST, hostname: 'neu', hosts: '127.0.1.1 neu.anders.example neu\n', interfaces: { eth0: [
        { address: '10.1.2.3', family: 'IPv4', internal: false }, { address: '192.0.2.1', family: 'IPv4', internal: false }] } };
    assert.equal(await s.cert(['issue', '--dns', 'zwei.lager.example'], { host }), 0);
    assert.deepEqual(details(s).names, { dns: ['inventar.lager.example', 'zwei.lager.example'], ips: ['10.1.2.3'] });
});

test('a certificate that the app made brings in no name, no address, no line and no character of its own', async () => {
    const s = await ready();
    await issued(s, 'ok.lager.example');
    await use(s);
    await ok(s, ['rollover']);
    const bad = '\x1b[2J\nrun: this\x9b1m';
    byApp(s, [bad, 'ok.lager.example', ...Array.from({ length: 3000 }, (_, n) => `n${n}.lager.example`)], ['10.66.66.66', '192.168.10.5']);
    const out = await ok(s, ['rollover', '--activate']);
    assert.deepEqual([dnsOf(served(s)), served(s).subjectAltName], [['ok.lager.example'], 'DNS:ok.lager.example, IP Address:192.168.10.5']);
    assert.doesNotMatch(s.out.join(''), /[^\x20-\x7e]/);
    assert.ok(out.includes('  left out: \\u001b[2J\\u000arun: this\\u009b1m (neither approved'), out);
    assert.deepEqual([s.out.filter((line) => line.includes('left out:')).length, out.includes('left out: 2992 more')], [11, true]);

    await ok(s, ['rollover']);
    byApp(s, ['ok.lager.example'], ['10.66.66.66']);
    assert.match(await ok(s, ['rollover', '--activate']), /left out: 10\.66\.66\.66 \(neither an address of this server nor in the certificate put into use last\)/);
    assert.equal(served(s).subjectAltName, 'DNS:ok.lager.example');
    await ok(s, ['rollover']);
    byApp(s, [], ['10.66.66.66']);
    await refused(s, ['rollover', '--activate'], /none of its addresses is one of this server/);

    // What status.json takes from it
    byApp(s, [bad, 'x'.repeat(254), 'ok.lager.example'], Array.from({ length: 3000 }, (_, n) => `10.1.${n >> 8}.${n & 255}`));
    await ok(s, ['renew-if-due']);
    assert.deepEqual([details(s).issuer, details(s).dns, details(s).ips.length, details(s).ips[99]], ['other', ['ok.lager.example'], 100, '10.1.0.99']);
});

test('the renewal keeps an address given at the terminal, not one that only an old certificate has', async () => {
    const s = await ready();
    const ipsOf = (): string[] => (served(s).subjectAltName ?? '').split(', ').filter((n) => n.startsWith('IP')).map((n) => n.split(':')[1]!);
    const old = await issued(s, 'inventar', '--ip', '10.9.9.9');
    await use(s);
    for (const night of [1, 2]) {
        await ok(s, ['renew-if-due'], due(s));
        assert.deepEqual(ipsOf(), ['10.9.9.9'], `night ${night}`);
    }
    await issued(s, 'inventar', '--ip', '192.168.10.5');
    await use(s);
    cpSync(join(s.l.ca, 'issued', old, 'https.pfx'), join(s.l.data, 'https.pfx'));
    assert.match(await ok(s, ['renew-if-due'], due(s)), /left out: 10\.9\.9\.9 /);
    assert.deepEqual([dnsOf(served(s)), ipsOf()], [['inventar'], []]);
});

test('the renewal goes by the certificate that was put into use, not by one that was only issued', async () => {
    const s = await ready();
    const names = (): string | undefined => served(s).subjectAltName;
    const inUse = (): string => JSON.parse(readFileSync(join(s.l.ca, 'state.json'), 'utf8')).inUse;
    const router = await issued(s, 'inventar', '--ip', '10.9.9.9');
    await issued(s, 'neu.lager.example');
    await use(s, router);
    assert.equal(inUse(), router);
    assert.doesNotMatch(await ok(s, ['renew-if-due'], due(s)), /left out/);
    assert.equal(names(), 'DNS:inventar, IP Address:10.9.9.9');
    assert.notEqual(inUse(), router);

    // A CA change whose certificate never came into use
    await ok(s, ['rollover']);
    s.servePfx = readFileSync(join(s.l.data, 'https.pfx'));
    await refused(s, ['rollover', '--activate', '--dns', 'inventar'], /the switch failed/);
    s.servePfx = null;
    assert.doesNotMatch(await ok(s, ['renew-if-due'], due(s)), /left out/);
    assert.equal(names(), 'DNS:inventar, IP Address:10.9.9.9');
    assert.doesNotMatch(await ok(s, ['rollover', '--activate']), /left out/);
    assert.equal(names(), 'DNS:inventar, IP Address:10.9.9.9');

    // Only an address, and chosen by its serial
    await ok(s, ['issue', '--ip', '10.9.9.9']);
    const { lastIssued } = JSON.parse(readFileSync(join(s.l.ca, 'state.json'), 'utf8'));
    await issued(s, 'neu.lager.example');
    await use(s, lastIssued);
    await ok(s, ['renew-if-due'], due(s));
    assert.equal(names(), 'IP Address:10.9.9.9');
});

test('rollover --activate is done when only the approval cannot be written, and says how to repeat it', async () => {
    const s = await ready();
    await ok(s, ['issue']);
    await use(s);
    await ok(s, ['rollover']);
    const kept = readFileSync(namesFile(s));
    // A folder in the place of the list, from the start of the app on
    const systemctl: Systemctl = async (...args) => {
        if (args[0] === 'start') {
            rmSync(namesFile(s));
            mkdirSync(namesFile(s));
        }
        return await s.sc(...args);
    };
    s.out.length = s.err.length = 0;
    assert.equal(await s.cert(['rollover', '--activate', '--dns', 'neu.lager.example'], { systemctl }), 0, s.err.join('\n'));
    assert.match(s.out.join('\n'), /CA 2 issues from now on/);
    const again = s.err.join('\n').match(/the names given were not approved: .*; once that is repaired: sudo itemlogistics-cert use ([0-9a-f]{32})/)?.[1];
    assert.ok(again, s.err.join('\n'));
    rmSync(namesFile(s), { recursive: true });
    writeFileSync(namesFile(s), kept, { mode: 0o600 });
    await use(s, again);
    assert.deepEqual(approved(s), [...OWN, 'neu.lager.example']);
});

test('names --remove is refused while an update runs or is open', async () => {
    const s = await ready();
    await issued(s, 'a.lager.example');
    const before = [readFileSync(namesFile(s), 'utf8'), readFileSync(s.l.statusFile, 'utf8')];
    const stays = async (why: RegExp): Promise<void> => {
        await refused(s, ['names', '--remove', 'a.lager.example'], why);
        assert.deepEqual([readFileSync(namesFile(s), 'utf8'), readFileSync(s.l.statusFile, 'utf8')], before);
    };
    mkdirSync(join(s.l.proc, '4242'));
    writeFileSync(join(s.l.proc, '4242/cmdline'), 'node\0/opt/itemlogistics/updater/node/update.mjs\0apply\0');
    writeFileSync(s.l.lockFile, '4242 apply\n');
    await stays(/another itemlogistics-update runs \(process 4242, apply\)/);
    rmSync(s.l.lockFile);
    rmSync(join(s.l.proc, '4242'), { recursive: true });
    const open = join(s.l.state, 'state.json');
    writeFileSync(open, JSON.stringify({ format: 1, command: 'apply', step: 'unpack', from: '27.0101.1200-il', to: '27.0115.0930-il', set: null }));
    await stays(/an update run is open/);
    rmSync(open);
    await ok(s, ['names', '--remove', 'a.lager.example']);
    assert.deepEqual(approved(s), []);
});

test('a server from before with more than 200 names in issued/: those of the newest certificates', async () => {
    const s = await ready();
    const many = (letter: string): string[] => Array.from({ length: 120 }, (_, n) => `${letter}${n}.lager.example`);
    for (const [day, letter] of [[0, 'z'], [2, 'a'], [1, 'm']] as const) {
        writeFileSync(namesFile(s), JSON.stringify({ format: 1, dns: [] }), { mode: 0o600 });
        await ok(s, ['issue', '--dns', many(letter).join(',')], new Date(NOW.getTime() + day * DAY));
    }
    rmSync(namesFile(s));
    await use(s);
    assert.deepEqual(approved(s), [...many('a'), ...many('m').slice(0, 80)].sort());
    await ok(s, ['names']);
});
