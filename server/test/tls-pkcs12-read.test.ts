// The PKCS#12 reader (src/tls/pkcs12-read.ts): the writer's own files with and without a password, the certificates
// only, wrong passwords, damaged files; and, where openssl is installed, files openssl writes (its default AES and
// SHA-256, the PKCS#12 3DES scheme with a SHA-1 MAC, and RC2, which is refused with a hint) and an export of ours that
// openssl reads with the passphrase.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pkcs12 } from '../src/tls/pkcs12.ts';
import { Pkcs12Error, readPkcs12 } from '../src/tls/pkcs12-read.ts';
import { pem } from '../src/tls/x509.ts';
import { pfxForm } from './pfx-helpers.ts';
import { issue, makeCa } from './tls-helpers.ts';
import { workFolder } from './update-helpers.ts';

const dir = workFolder();
const ca = makeCa();
const leaf = issue(ca);
const hasOpenssl = spawnSync('openssl', ['version'], { encoding: 'utf8' }).status === 0;

test('reads its own .pfx: key, leaf paired by localKeyId, chain; certificates only without decrypting', () => {
    const pfx = pkcs12({ key: leaf.key, cert: leaf.cert, chain: [ca.cert] });
    const all = readPkcs12(pfx);
    assert.ok(all.key && new X509Certificate(leaf.cert).checkPrivateKey(all.key));
    assert.deepEqual(all.certs.map((c) => c.der), [leaf.cert, ca.cert]);
    assert.ok(all.certs[0]!.keyId?.equals(all.keyId!));
    assert.equal(all.certs[1]!.keyId, null);
    const certs = readPkcs12(pfx, '', { withKey: false });
    assert.equal(certs.key, null);
    assert.equal(certs.certs.length, 2);

    const locked = pkcs12({ key: leaf.key, cert: leaf.cert, chain: [], password: 'pass phrase 1', iterations: 4096 });
    assert.ok(readPkcs12(locked, 'pass phrase 1').key);
    assert.throws(() => readPkcs12(locked, 'wrong'), (e: Pkcs12Error) => e.wrongPassword);
    assert.throws(() => readPkcs12(locked), (e: Pkcs12Error) => e.wrongPassword && /integrity check failed/.test(e.message));
    assert.throws(() => readPkcs12(Buffer.from('junk')), /not a DER PKCS#12 file/);
    const cut = Buffer.from(pfx);
    cut[cut.length - 40] = cut[cut.length - 40]! ^ 0xff;
    assert.throws(() => readPkcs12(cut), Pkcs12Error, 'a changed byte fails the MAC or the structure');
});

test('a file without an integrity check is refused, unless the caller takes it', () => {
    const file = pfxForm({ key: leaf.key, cert: leaf.cert, password: 'right', macRounds: 0 });
    assert.throws(() => readPkcs12(file, 'right'), (e: Pkcs12Error) => !e.wrongPassword && /no integrity check/.test(e.message));
    assert.ok(readPkcs12(file, 'right', { needsMac: false }).key);
});

test('files that openssl writes, and openssl reading an export of ours', { skip: hasOpenssl ? false : 'openssl is not installed' }, () => {
    const keyFile = join(dir, 'key.pem');
    const certFile = join(dir, 'cert.pem');
    writeFileSync(keyFile, leaf.key.export({ type: 'pkcs8', format: 'pem' }));
    writeFileSync(certFile, pem('CERTIFICATE', leaf.cert) + pem('CERTIFICATE', ca.cert));
    const make = (name: string, extra: string[]) => {
        const out = join(dir, name);
        const r = spawnSync('openssl', ['pkcs12', '-export', '-inkey', keyFile, '-in', certFile, '-passout', 'pass:openssl pass', '-out', out, ...extra],
            { encoding: 'utf8' });
        return r.status === 0 ? readFileSync(out) : null;
    };
    const modern = make('modern.p12', []);
    assert.ok(modern, 'openssl pkcs12 -export');
    const read = readPkcs12(modern!, 'openssl pass');
    assert.ok(read.key && new X509Certificate(leaf.cert).checkPrivateKey(read.key));
    assert.deepEqual(read.certs.map((c) => c.der).sort(Buffer.compare), [leaf.cert, ca.cert].sort(Buffer.compare));
    assert.throws(() => readPkcs12(modern!, 'nope'), (e: Pkcs12Error) => e.wrongPassword);

    const tripleDes = make('3des.p12', ['-keypbe', 'PBE-SHA1-3DES', '-certpbe', 'PBE-SHA1-3DES', '-macalg', 'sha1']);
    if (tripleDes) assert.ok(readPkcs12(tripleDes, 'openssl pass').key, 'PKCS#12 3DES with a SHA-1 MAC');
    const rc2 = make('rc2.p12', ['-legacy']);
    if (rc2) assert.throws(() => readPkcs12(rc2, 'openssl pass'), /RC2 or RC4.*convert it to PEM first/);

    const ours = join(dir, 'ours.p12');
    writeFileSync(ours, pkcs12({ key: ca.key, cert: ca.cert, chain: [], password: 'a long passphrase', iterations: 600_000 }));
    const info = spawnSync('openssl', ['pkcs12', '-in', ours, '-passin', 'pass:a long passphrase', '-noenc', '-info'], { encoding: 'utf8' });
    assert.equal(info.status, 0, info.stderr);
    assert.match(`${info.stdout}${info.stderr}`, /MAC: sha256, Iteration 600000[^]*PBKDF2, AES-256-CBC, Iteration 600000, PRF hmacWithSHA256/);
    const wrong = spawnSync('openssl', ['pkcs12', '-in', ours, '-passin', 'pass:wrong', '-noenc'], { encoding: 'utf8' });
    assert.notEqual(wrong.status, 0);
});
