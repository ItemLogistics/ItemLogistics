// openssl as an independent oracle for server/src/tls (docs/offline-updates.md, section 7.1): it reads every extension
// with its criticality, verifies the chain strictly, refuses a name outside the CA's constraints, reads the .pfx
// without its legacy provider and derives the PKCS#12 MAC key as pkcs12.ts does. Skipped where openssl is missing;
// the product never runs it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createPublicKey, X509Certificate } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ipAddress } from '../src/tls/names.ts';
import { pkcs12, pkcs12Kdf } from '../src/tls/pkcs12.ts';
import { issuerOf, newSerial, pem, serverTbs, signCertificate } from '../src/tls/x509.ts';
import { workFolder } from './update-helpers.ts';
import { issue, makeCa, newKey } from './tls-helpers.ts';

const version = spawnSync('openssl', ['version'], { encoding: 'utf8' });
const skip = version.status === 0 ? false : 'openssl is not installed';
const dir = workFolder();

function openssl(args: string[]): { status: number | null; out: string } {
    const r = spawnSync('openssl', args, { encoding: 'utf8' });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

function file(name: string, content: string | Buffer): string {
    const path = join(dir, name);
    writeFileSync(path, content);
    return path;
}

const ca = makeCa();
const leaf = issue(ca);
const caPem = file('ca.pem', pem('CERTIFICATE', ca.cert));
const leafPem = file('leaf.pem', pem('CERTIFICATE', leaf.cert));

/** The lines of `openssl x509 -text` from an extension's name on, as far as the next extension. */
function extension(text: string, name: string): string {
    const lines = text.split('\n');
    const at = lines.findIndex((l) => l.trim().startsWith(`X509v3 ${name}:`));
    if (at < 0) return '';
    const end = lines.findIndex((l, i) => i > at && /^\s*(X509v3 |Signature Algorithm)/.test(l));
    return lines.slice(at, end).map((l) => l.trim()).join(' | ');
}

test('openssl reads the CA\'s extensions with their criticality', { skip }, () => {
    const { status, out } = openssl(['x509', '-in', caPem, '-noout', '-text']);
    assert.equal(status, 0, out);
    assert.match(out, /Version: 3 \(0x2\)/);
    assert.match(out, /Signature Algorithm: ecdsa-with-SHA256/);
    assert.match(out, /ASN1 OID: prime256v1/);
    assert.match(out, /Subject: CN\s?=\s?ItemLogistics local CA Lab 1 \d{4}-\d{2}-\d{2}/);
    assert.equal(extension(out, 'Basic Constraints'), 'X509v3 Basic Constraints: critical | CA:TRUE, pathlen:0');
    assert.equal(extension(out, 'Key Usage'), 'X509v3 Key Usage: critical | Certificate Sign, CRL Sign');
    assert.match(extension(out, 'Subject Key Identifier'), /^X509v3 Subject Key Identifier: \| ([0-9A-F]{2}:){19}[0-9A-F]{2}$/);
    assert.equal(extension(out, 'Name Constraints'), 'X509v3 Name Constraints: critical | Permitted: | DNS:example.lan | DNS:inventar'
        + ' | IP:10.0.0.0/255.0.0.0 | IP:172.16.0.0/255.240.0.0 | IP:192.168.0.0/255.255.0.0 | IP:FC00:0:0:0:0:0:0:0/FE00:0:0:0:0:0:0:0');
    assert.doesNotMatch(out, /Authority Key Identifier|Authority Information Access|CRL Distribution/);

    const loose = openssl(['x509', '-in', file('loose.pem', pem('CERTIFICATE', makeCa({ critical: false }).cert)), '-noout', '-text']);
    assert.match(extension(loose.out, 'Name Constraints'), /^X509v3 Name Constraints: \| Permitted:/);
});

test('openssl reads the server certificate\'s extensions with their criticality', { skip }, () => {
    const { status, out } = openssl(['x509', '-in', leafPem, '-noout', '-text']);
    assert.equal(status, 0, out);
    assert.match(out, /Subject: CN\s?=\s?inventar\n/);
    assert.match(out, /Serial Number:\s*\n\s*([0-9a-f]{2}:){15}[0-9a-f]{2}\n/);
    assert.equal(extension(out, 'Basic Constraints'), 'X509v3 Basic Constraints: critical | CA:FALSE');
    assert.equal(extension(out, 'Key Usage'), 'X509v3 Key Usage: critical | Digital Signature');
    assert.equal(extension(out, 'Extended Key Usage'), 'X509v3 Extended Key Usage: | TLS Web Server Authentication');
    assert.equal(extension(out, 'Subject Alternative Name'),
        'X509v3 Subject Alternative Name: | DNS:inventar, DNS:inventar.example.lan, IP Address:192.168.1.10, IP Address:FD00:0:0:0:0:0:0:10');
    assert.match(extension(out, 'Subject Key Identifier'), /^X509v3 Subject Key Identifier: \| ([0-9A-F]{2}:){19}[0-9A-F]{2}$/);
    const caSki = extension(openssl(['x509', '-in', caPem, '-noout', '-text']).out, 'Subject Key Identifier').split('| ')[1];
    assert.equal(extension(out, 'Authority Key Identifier'), `X509v3 Authority Key Identifier: | ${caSki}`);
    assert.doesNotMatch(out, /Authority Information Access|CRL Distribution|OCSP/);
});

test('openssl verifies the chain strictly and refuses a name outside the constraints', { skip }, () => {
    const ok = openssl(['verify', '-x509_strict', '-purpose', 'sslserver', '-CAfile', caPem, leafPem]);
    assert.equal(ok.status, 0, ok.out);
    assert.match(ok.out, /: OK/);
    const ipOnly = openssl(['verify', '-x509_strict', '-CAfile', caPem, file('ip.pem', pem('CERTIFICATE', issue(ca, { dns: [], ips: ['10.9.8.7'] }).cert))]);
    assert.equal(ipOnly.status, 0, ipOnly.out);

    // Signed by the real CA key, but planned against a forged issuer with wider names: the clients' check must refuse.
    const forgedIssuer = { ...issuerOf(ca.cert), dns: ['com'], ranges: [{ address: ipAddress('0.0.0.0'), mask: ipAddress('0.0.0.0') }] };
    for (const [name, dns, ips] of [['dns', ['www.example.com'], []], ['ip', [], ['8.8.8.8']]] as const) {
        const plan = serverTbs({ issuer: forgedIssuer, publicKey: newKey().publicKey, dns, ips: ips.map(ipAddress), days: 397, now: new Date(), serial: newSerial() });
        const outside = file(`outside-${name}.pem`, pem('CERTIFICATE', signCertificate(plan.tbs, ca.key)));
        assert.ok(new X509Certificate(pem('CERTIFICATE', signCertificate(plan.tbs, ca.key))).verify(createPublicKey(ca.key)));
        const r = openssl(['verify', '-CAfile', caPem, outside]);
        assert.notEqual(r.status, 0, r.out);
        assert.match(r.out, /permitted subtree violation/);
    }
});

test('openssl reads the .pfx without the legacy provider, with the empty password', { skip }, () => {
    const pfx = file('server.pfx', pkcs12({ key: leaf.key, cert: leaf.cert, chain: [ca.cert] }));
    const info = openssl(['pkcs12', '-in', pfx, '-info', '-noenc', '-passin', 'pass:']);
    assert.equal(info.status, 0, info.out);
    assert.match(info.out, /MAC: sha256, Iteration 2048/);
    assert.match(info.out, /Shrouded Keybag: PBES2, PBKDF2, AES-256-CBC, Iteration 2048, PRF hmacWithSHA256/);
    assert.equal(info.out.match(/^Certificate bag$/gm)?.length, 2);
    assert.match(info.out, /subject=CN\s?=\s?inventar\n/);
    assert.doesNotMatch(info.out, /legacy|unsupported|error/i);
    const key = openssl(['pkcs12', '-in', pfx, '-nocerts', '-noenc', '-passin', 'pass:']);
    assert.equal(key.status, 0, key.out);
    const pemKey = key.out.slice(key.out.indexOf('-----BEGIN PRIVATE KEY-----'));
    assert.deepEqual(createPublicKey(pemKey).export({ format: 'jwk' }), createPublicKey(leaf.key).export({ format: 'jwk' }));
    const wrong = openssl(['pkcs12', '-in', pfx, '-info', '-noenc', '-passin', 'pass:wrong']);
    assert.notEqual(wrong.status, 0);
});

test('the PKCS#12 key derivation matches openssl\'s PKCS12KDF', { skip }, () => {
    for (const [password, iterations, length] of [['0000', 2048, 32], ['00730065006300720065007400000000', 3, 40]] as const) {
        const r = openssl(['kdf', '-keylen', String(length), '-kdfopt', 'digest:SHA256', '-kdfopt', `hexpass:${password}`,
            '-kdfopt', 'hexsalt:03030303030303030303030303030303', '-kdfopt', `iter:${iterations}`, '-kdfopt', 'id:3', 'PKCS12KDF']);
        if (r.status !== 0 && /unsupported|unknown|not found/i.test(r.out)) return;
        assert.equal(r.status, 0, r.out);
        const ours = pkcs12Kdf(Buffer.from(password, 'hex'), Buffer.alloc(16, 3), 3, iterations, length);
        assert.equal(r.out.trim().replace(/:/g, '').toLowerCase(), ours.toString('hex'));
    }
});
