// The HTTPS settings in a restore (src/restore/keep.ts, #65 step 11): they belong to the certificate file of this server, which
// no backup holds. The server has certificate B, the backup is from the time of certificate A.
import assert from 'node:assert/strict';
import { createCipheriv, createHmac, pbkdf2Sync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect, createSecureContext, createServer } from 'node:tls';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { certificateFit } from '../src/hosting/cert-file.ts';
import { httpsSettings, loadHttpsSettings } from '../src/hosting/settings.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { child, children, explicit, int, nul, octets, oid, read, seq, type Node } from '../src/tls/der.ts';
import { OID, pkcs12, pkcs12Kdf } from '../src/tls/pkcs12.ts';
import { fileOf } from './any-db.ts';
import { rows, setting } from './step7-helpers.ts';
import { change, site, type Site } from './restore-helpers.ts';
import { issue, makeCa } from './tls-helpers.ts';

const ca = makeCa();
const [a, b] = [issue(ca), issue(ca)];
const file = (leaf: typeof a, password: string): Buffer => pkcs12({ key: leaf.key, cert: leaf.cert, chain: [ca.cert], password });
const PASSWORDS = { a: 'password-of-a-7711', b: 'password-of-b-8822' };

const settings = (s: Site) => dbAccess(s.live).read(httpsSettings);
const https = (s: Site): Record<string, unknown> => Object.fromEntries(rows(s.live, "SELECT Key, Value FROM AppSettings WHERE Key LIKE 'https.%'").map((r) => [String(r['Key']), r['Value']]));
function certificate(s: Site, password: string, more: Record<string, string> = {}): void {
    for (const [key, value] of Object.entries({ enabled: 'true', mode: 'manual', 'cert.password': password, ...more })) setting(s.live, `https.${key}`, value);
}

test('the settings of this server stay, and a start serves its certificate', async (t) => {
    const s = site(t);
    certificate(s, PASSWORDS.a, { port: '8443', domain: 'old.example.lan' });
    const upload = s.backup();
    change(fileOf(s.live), "DELETE FROM AppSettings WHERE Key LIKE 'https.%'");
    certificate(s, PASSWORDS.b, { port: '9443' });
    const pfx = file(b, PASSWORDS.b);
    writeFileSync(join(s.folder, 'https.pfx'), pfx);
    const before = https(s);

    assert.equal(await s.restore(upload), null);
    assert.deepEqual(https(s), before, 'also the row that is missing here');
    assert.equal(s.event('restore-https-off'), undefined);
    // As a start does it: the settings, and the file opened with their password
    const { port, certPassword } = loadHttpsSettings(s.live, s.log);
    assert.equal(port, 9443);
    const server = createServer({ pfx, passphrase: certPassword ?? '' }, (socket) => socket.end()).listen(0, '127.0.0.1');
    t.after(() => server.close());
    await once(server, 'listening');
    const client = connect({ port: (server.address() as AddressInfo).port, host: '127.0.0.1', rejectUnauthorized: false });
    await once(client, 'secureConnect');
    assert.deepEqual(client.getPeerCertificate().raw, b.cert);
    client.destroy();
    for (const line of s.lines) for (const password of Object.values(PASSWORDS)) assert.ok(!JSON.stringify(line).includes(password), 'no password in the log');
});

test('a new server takes the settings of the backup; when they do not open its certificate, HTTPS is off', async (t) => {
    const s = site(t);
    certificate(s, PASSWORDS.a, { port: '8443' });
    const upload = s.backup();
    const kept = https(s);
    change(fileOf(s.live), "DELETE FROM AppSettings WHERE Key LIKE 'https.%'");
    // Without a certificate file there is nothing that could not be opened
    assert.equal(await s.restore(s.again(upload)), null);
    assert.deepEqual(https(s), kept);
    // Its own certificate
    change(fileOf(s.live), "DELETE FROM AppSettings WHERE Key LIKE 'https.%'");
    writeFileSync(join(s.folder, 'https.pfx'), file(a, PASSWORDS.a));
    assert.equal(await s.restore(s.again(upload)), null);
    assert.deepEqual(https(s), kept);
    // Another one
    change(fileOf(s.live), "DELETE FROM AppSettings WHERE Key LIKE 'https.%'");
    writeFileSync(join(s.folder, 'https.pfx'), file(b, PASSWORDS.b));
    assert.equal(await s.restore(s.again(upload)), null);
    assert.deepEqual(https(s), { ...kept, 'https.enabled': 'false' });
    assert.equal(settings(s).enabled, false);
    assert.deepEqual([s.event('restore-https-off')!.level, s.event('restore-https-off')!['reason']], ['warn', 'wrong password']);
});

/** The same file with the integrity check of RFC 9579 (PBMAC1), as new programs can write it: the server opens it, readPkcs12 does not. */
function newCheck(pfx: Buffer, password: string): Buffer {
    const [version, info] = children(read(pfx)) as [Node, Node];
    const authSafe = child(child(info, 1), 0).content, salt = Buffer.alloc(16, 7), sha256 = seq(oid(OID.hmacWithSHA256), nul());
    const mac = createHmac('sha256', pbkdf2Sync(password, salt, 2048, 32, 'sha256')).update(authSafe).digest();
    const algorithm = seq(oid('1.2.840.113549.1.5.14'), seq(seq(oid(OID.pbkdf2), seq(octets(salt), int(2048), int(32), sha256)), sha256));
    return seq(version.bytes, info.bytes, seq(seq(algorithm, octets(mac)), octets(Buffer.alloc(8)), int(1)));
}

/** A file without a password as .NET writes it: 3DES, and no bytes at all for the password in the key derivation of PKCS#12. */
function withoutPassword(leaf: typeof a, key = true): Buffer {
    const none = Buffer.alloc(0), salt = Buffer.alloc(8, 7), rounds = 2000;
    const bag = (kind: string, content: Buffer): Buffer => seq(seq(oid(kind), explicit(0, content)));
    const data = (content: Buffer): Buffer => seq(oid(OID.data), explicit(0, octets(content)));
    const cipher = createCipheriv('des-ede3-cbc', pkcs12Kdf(none, salt, 1, rounds, 24, 'sha1'), pkcs12Kdf(none, salt, 2, rounds, 8, 'sha1'));
    const secret = Buffer.concat([cipher.update(leaf.key.export({ type: 'pkcs8', format: 'der' })), cipher.final()]);
    const authSafe = seq(data(bag(OID.certBag, seq(oid(OID.x509Certificate), explicit(0, octets(leaf.cert))))),
        ...(key ? [data(bag(OID.keyBag, seq(seq(oid('1.2.840.113549.1.12.1.3'), seq(octets(salt), int(rounds))), octets(secret))))] : []));
    const mac = createHmac('sha1', pkcs12Kdf(none, salt, 3, rounds, 20, 'sha1')).update(authSafe).digest();
    return seq(int(3), data(authSafe), seq(seq(seq(oid('1.3.14.3.2.26'), nul()), octets(mac)), octets(salt), int(rounds)));
}

test('a certificate file without a password, as .NET writes it: HTTPS stays on, with the settings of this server and of the backup', async (t) => {
    const s = site(t);
    const pfx = withoutPassword(b);
    assert.ok(createSecureContext({ pfx, passphrase: '' }), 'the server opens it');
    assert.deepEqual([certificateFit(pfx, null), certificateFit(pfx, 'typed'), certificateFit(withoutPassword(b, false), null)], ['fits', 'wrong password', 'no certificate']);
    // The page stores no password when none is given
    certificate(s, '');
    change(fileOf(s.live), "DELETE FROM AppSettings WHERE Key = 'https.cert.password'");
    writeFileSync(join(s.folder, 'https.pfx'), pfx);
    const upload = s.backup(), before = https(s);
    assert.equal(await s.restore(s.again(upload)), null);
    assert.deepEqual(https(s), before);
    change(fileOf(s.live), "DELETE FROM AppSettings WHERE Key LIKE 'https.%'");
    assert.equal(await s.restore(upload), null);
    assert.deepEqual(https(s), before);
    assert.equal(s.event('restore-https-off'), undefined);
});

test('HTTPS stays on for a certificate the server uses already, also in a form that cannot be read here; not with a wrong password', async (t) => {
    const s = site(t);
    const pfx = newCheck(file(b, PASSWORDS.b), PASSWORDS.b);
    assert.ok(createSecureContext({ pfx, passphrase: PASSWORDS.b }), 'the server opens it');
    assert.equal(certificateFit(pfx, PASSWORDS.b), 'no certificate', 'and it cannot be read here');
    certificate(s, PASSWORDS.b);
    writeFileSync(join(s.folder, 'https.pfx'), pfx);
    const upload = s.backup(), before = https(s);
    assert.equal(await s.restore(s.again(upload)), null);
    assert.deepEqual(https(s), before);
    assert.equal(s.event('restore-https-off'), undefined);
    // The settings of the backup with a file nobody has tried them on: off, so that the service starts
    change(fileOf(s.live), "DELETE FROM AppSettings WHERE Key LIKE 'https.%'");
    assert.equal(await s.restore(s.again(upload)), null);
    assert.equal(settings(s).enabled, false);
    assert.equal(s.event('restore-https-off')!['reason'], 'no certificate');
    // A password in use that is wrong for sure: the service would not start with it either
    certificate(s, PASSWORDS.a);
    writeFileSync(join(s.folder, 'https.pfx'), file(b, PASSWORDS.b));
    assert.equal(await s.restore(s.again(upload)), null);
    assert.equal(settings(s).enabled, false);
    assert.equal(s.event('restore-https-off')!['reason'], 'wrong password');
});
