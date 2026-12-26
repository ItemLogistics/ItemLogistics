// The certificate file of the server (hosting/cert-file.ts, #65 step 11): which file fits which password, and its exchange
// together with a write: a write that fails, a full disk, two at once, and what is left in the folder.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import fs, { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { createSecureContext } from 'node:tls';
import { NotKnown } from '../src/db/postgres/errors.ts';
import { CERT_MAX_BYTES, certificateFit, certPath, exchangeCertificate, hasCertificate, oldCertPath, readCertificate, removeCertificate, settleCertificate } from '../src/hosting/cert-file.ts';
import { child, children, explicit, int, octets, oid, read, seq, tlv } from '../src/tls/der.ts';
import { readPkcs12 } from '../src/tls/pkcs12-read.ts';
import { OID, pkcs12 } from '../src/tls/pkcs12.ts';
import { pem, signCertificate } from '../src/tls/x509.ts';
import { tempFolder } from './db-helpers.ts';
import { computing } from './helpers.ts';
import { misleadingSalt, pfxForm, type PfxForm } from './pfx-helpers.ts';
import { issue, makeCa } from './tls-helpers.ts';

const ca = makeCa(), leaf = issue(ca), other = issue(ca);
const pfx = (password: string, more: object = {}): Buffer => pkcs12({ key: leaf.key, cert: leaf.cert, chain: [ca.cert], password, ...more });
const hasOpenssl = spawnSync('openssl', ['version']).status === 0;

test('a file fits its own password only; none is the empty one', () => {
    const file = pfx('right');
    assert.equal(certificateFit(file, 'right'), 'fits');
    assert.equal(certificateFit(file, 'wrong'), 'wrong password');
    assert.equal(certificateFit(file, null), 'wrong password');
    assert.equal(certificateFit(pfx(''), null), 'fits');
    assert.equal(certificateFit(pfx(''), 'typed'), 'wrong password');
});

test('no certificate with its key: junk, nothing, a cut-off file, the key of another one', () => {
    const file = pfx('right');
    for (const [what, bytes] of Object.entries({
        junk: Buffer.from('no certificate'), nothing: Buffer.alloc(0), 'cut off': file.subarray(0, file.length - 40), half: file.subarray(0, file.length >> 1),
        'the key of another': pfx('right', { key: other.key }),
    })) assert.equal(certificateFit(bytes, 'right'), 'no certificate', what);
});

const form = (more: Partial<PfxForm> = {}): Buffer => pfxForm({ key: leaf.key, cert: leaf.cert, password: 'right', ...more });
/** Whether node:tls serves it with this password */
const serves = (file: Buffer, passphrase: string): boolean => {
    try {
        return createSecureContext({ pfx: file, passphrase }) !== null;
    } catch {
        return false;
    }
};

test('the forms of other programs: 3DES, encrypted certificates, BER, no integrity check; each with its password only', () => {
    for (const scheme of ['3des', 'aes'] as const) for (const certRounds of [0, 3]) for (const ber of [false, true]) for (const macRounds of [0, 5]) {
        const more = { scheme, certRounds, ber, macRounds }, file = form(more), what = JSON.stringify(more);
        assert.ok(serves(file, 'right'), what);
        assert.deepEqual([certificateFit(file, 'right'), certificateFit(file, 'wrong'), certificateFit(file, null)], ['fits', 'wrong password', 'wrong password'], what);
        assert.equal(certificateFit(form({ ...more, key: null }), 'right'), 'no certificate', what);
        assert.equal(certificateFit(form({ ...more, key: other.key }), 'right'), 'no certificate', what);
    }
});

test('a file without a password, in both ways to write that', () => {
    for (const password of ['', null]) for (const scheme of ['3des', 'aes'] as const) for (const macRounds of [0, 5]) {
        const file = form({ password, scheme, certRounds: 3, macRounds }), what = `${password} ${scheme} ${macRounds}`;
        // node:tls tries both ways only with the integrity check; .NET opens each of these files
        if (macRounds > 0) assert.ok(serves(file, ''), what);
        assert.deepEqual([certificateFit(file, null), certificateFit(file, 'typed')], ['fits', 'wrong password'], what);
    }
});

test('without an integrity check the other form of no password may end in a valid padding by chance: the right one still counts', () => {
    const file = form({ password: null, scheme: '3des', macRounds: 0, salt: misleadingSalt(leaf.key) });
    assert.equal(certificateFit(file, null), 'fits');
});

test('a key of a kind that the server does not start with is refused; RSA and EC fit', () => {
    const withKey = ({ publicKey, privateKey }: { publicKey: KeyObject; privateKey: KeyObject }): Buffer => {
        // The certificate from above with another public key: version, serial, algorithm, issuer, times, subject, key, ...
        const fields = children(child(read(leaf.cert), 0)).map(({ bytes }) => bytes);
        const tbs = seq(...fields.with(6, publicKey.export({ type: 'spki', format: 'der' })));
        return form({ key: privateKey, cert: signCertificate(tbs, ca.key) });
    };
    const rsa = { modulusLength: 2048 };
    for (const [what, pair, want] of [
        ['RSA', generateKeyPairSync('rsa', rsa), 'fits'], ['P-384', generateKeyPairSync('ec', { namedCurve: 'P-384' }), 'fits'],
        ['RSA-PSS', generateKeyPairSync('rsa-pss', rsa), 'no certificate'], ['Ed25519', generateKeyPairSync('ed25519'), 'no certificate'],
    ] as const) assert.equal(certificateFit(withKey(pair), 'right'), want, what);
});

test('an object identifier without end is refused before the work, wherever it stands', () => {
    const long = tlv(0x06, Buffer.concat([Buffer.alloc(CERT_MAX_BYTES - 100, 0xff), Buffer.from([1])])), took = computing();
    const content = (type: Buffer, inside: Buffer): Buffer => seq(type, explicit(0, octets(inside)));
    const first = seq(int(3), content(long, seq())), deeper = seq(int(3), content(oid(OID.data), seq(content(long, seq()))));
    for (const file of [first, deeper]) {
        assert.equal(certificateFit(file, null), 'no certificate');
        assert.throws(() => readPkcs12(file, '', { needsMac: false }), /object identifier too long/);
    }
    assert.ok(took() < 10_000);
});

test('a file that asks for more work than a real one ever does is refused before the work', () => {
    const refused = (file: Buffer, why: RegExp): void => {
        const took = computing();
        assert.equal(certificateFit(file, 'right'), 'no certificate');
        assert.ok(took() < 10_000);
        assert.throws(() => readPkcs12(file, 'right', { maxIterations: 2_500_000 }), why);
    };
    refused(form({ macRounds: 0x7fffffff }), /2147483647 is too much work/);
    // Just above the limit of the web form, below the one of the tool on the command line
    const one = form({ keyRounds: 2_500_001 });
    refused(one, /2500001 is too much work/);
    assert.throws(() => readPkcs12(one, 'right'), (e: Error) => !e.message.includes('too much work'));
    // Each part below the limit, together above it
    refused(form({ keyRounds: 1_300_000, certRounds: 1_300_000 }), /1300000 is too much work/);
    // 3DES derives three blocks. The file cannot ask for a longer key with a longer digest either
    refused(form({ scheme: '3des', keyRounds: 850_000 }), /850000 is too much work/);
    for (const digest of [320, 31, 0]) refused(form({ macRounds: 1_000, digest }), /an integrity check of the wrong length/);
});

test('BER nested without end is refused, and quickly', () => {
    const took = computing();
    for (const bytes of [Buffer.from('3080'.repeat(500_000), 'hex'), Buffer.from('308000'.repeat(300_000), 'hex'), Buffer.from('3080', 'hex'), Buffer.from('30800000', 'hex')]) {
        assert.equal(certificateFit(bytes, 'right'), 'no certificate');
    }
    assert.ok(took() < 10_000);
});

test('files of openssl: the old RC2 encryption fits with its password only; without a key, or for clients only, none does', { skip: hasOpenssl ? false : 'openssl is not installed' }, (t) => {
    const dir = tempFolder(t), at = (name: string): string => join(dir, name);
    writeFileSync(at('key.pem'), leaf.key.export({ type: 'pkcs8', format: 'pem' }));
    writeFileSync(at('cert.pem'), pem('CERTIFICATE', leaf.cert));
    const make = (...args: string[]): Buffer | null =>
        (spawnSync('openssl', ['pkcs12', '-export', '-in', at('cert.pem'), '-passout', 'pass:right', '-out', at('out.pfx'), ...args]).status === 0 ? readFileSync(at('out.pfx')) : null);
    const modern = make('-inkey', at('key.pem')), noKey = make('-nokeys'), rc2 = make('-inkey', at('key.pem'), '-legacy');
    const [clientOnly, server] = ['clientAuth', 'clientAuth,serverAuth'].map((use) => {
        const req = ['req', '-x509', '-key', at('key.pem'), '-subj', '/CN=inventar', '-days', '2', '-addext', `extendedKeyUsage=${use}`, '-out', at('use.pem')];
        assert.equal(spawnSync('openssl', req).status, 0);
        return make('-inkey', at('key.pem'), '-in', at('use.pem'));
    });
    assert.ok(modern !== null && noKey !== null && clientOnly && server);
    assert.deepEqual([certificateFit(clientOnly, 'right'), certificateFit(server, 'right')], ['no certificate', 'fits']);
    assert.equal(certificateFit(modern, 'right'), 'fits');
    assert.equal(certificateFit(noKey, 'right'), 'no certificate');
    const rc2NoKey = make('-nokeys', '-legacy');
    if (rc2 === null || rc2NoKey === null) return t.diagnostic('this openssl has no legacy provider');
    assert.equal(certificateFit(rc2NoKey, 'right'), 'no certificate');
    assert.equal(certificateFit(rc2, 'right'), 'fits');
    assert.equal(certificateFit(rc2, 'wrong'), 'wrong password');
    // The key is not in the old encryption, so its kind is known
    writeFileSync(at('ed.pem'), generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }));
    assert.equal(spawnSync('openssl', ['req', '-x509', '-key', at('ed.pem'), '-subj', '/CN=inventar', '-days', '2', '-out', at('ed.crt')]).status, 0);
    assert.equal(certificateFit(make('-inkey', at('ed.pem'), '-in', at('ed.crt'), '-legacy')!, 'right'), 'no certificate');
});

const OLD = Buffer.from('old'), NEW = Buffer.from('new');
const folder = (t: { after(fn: () => void): void }, old: Buffer | null): string => {
    const dir = tempFolder(t);
    if (old !== null) writeFileSync(certPath(dir), old);
    return dir;
};

test('the exchange: the new file only for the service user, nothing left beside it; a second try of the body changes nothing', async (t) => {
    for (const old of [null, OLD]) {
        const dir = folder(t, old);
        assert.equal(hasCertificate(dir), old !== null);
        assert.equal(await exchangeCertificate(dir, async (put) => {
            put(Buffer.from('of a first try'));
            put(NEW);
            return 'done';
        }), 'done');
        assert.deepEqual(readCertificate(dir), NEW);
        assert.equal(statSync(certPath(dir)).mode & 0o777, 0o600);
        assert.deepEqual(readdirSync(dir), ['https.pfx']);
    }
});

test('a write that fails after the exchange leaves the file from before, or none', async (t) => {
    for (const old of [null, OLD]) {
        const dir = folder(t, old);
        await assert.rejects(exchangeCertificate(dir, async (put) => {
            put(NEW);
            throw new Error('not committed');
        }), /not committed/);
        assert.deepEqual(readCertificate(dir), old);
        assert.deepEqual(readdirSync(dir), old === null ? [] : ['https.pfx']);
    }
});

test('a write nobody knows the end of keeps both files, and the saved password then says which one counts', async (t) => {
    const before = pfx('before'), after = pfx('after');
    for (const [password, counts] of [['before', before], ['after', after], ['neither', after]] as const) {
        const dir = folder(t, before);
        await assert.rejects(exchangeCertificate(dir, async (put) => {
            put(after);
            throw new NotKnown('LOST', 'the connection broke');
        }), NotKnown);
        assert.deepEqual([readCertificate(dir), readFileSync(oldCertPath(dir))], [after, before]);
        settleCertificate(dir, password);
        assert.deepEqual(readCertificate(dir), counts, password);
        // The next exchange leaves one file, as ever
        await exchangeCertificate(dir, async (put) => put(NEW));
        assert.deepEqual([readCertificate(dir), readdirSync(dir)], [NEW, ['https.pfx']]);
    }
    // Between the two moves of an exchange none is in place; and without a file from before there is nothing to do
    const cut = folder(t, null);
    writeFileSync(oldCertPath(cut), before);
    settleCertificate(cut, 'before');
    assert.deepEqual([readCertificate(cut), readdirSync(cut)], [before, ['https.pfx']]);
    settleCertificate(cut, 'other');
    assert.deepEqual(readCertificate(cut), before);
});

test('a second run of the body that saves nothing puts the file from before back', async (t) => {
    for (const old of [null, OLD]) {
        const dir = folder(t, old);
        assert.equal(await exchangeCertificate(dir, async (put) => {
            put(NEW);
            put(null);
            return 'refused';
        }), 'refused');
        assert.deepEqual([readCertificate(dir), readdirSync(dir)], [old, old === null ? [] : ['https.pfx']]);
    }
});

test('a full disk: the old file stays, and no part of the new one', async (t) => {
    const dir = folder(t, OLD);
    t.mock.method(fs, 'fsyncSync', () => { throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); });
    syncBuiltinESMExports();
    try {
        await assert.rejects(exchangeCertificate(dir, async (put) => put(NEW)), /ENOSPC/);
    } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
    }
    assert.deepEqual(readCertificate(dir), OLD);
    assert.deepEqual(readdirSync(dir), ['https.pfx']);
});

test('changes come one after the other, also after one that failed; what a power cut left goes with the next', async (t) => {
    const dir = folder(t, OLD);
    writeFileSync(`${certPath(dir)}.new`, 'half');
    writeFileSync(`${certPath(dir)}.old`, 'older');
    assert.equal(await exchangeCertificate(dir, async () => 'nothing to put'), 'nothing to put');
    assert.equal(readdirSync(dir).length, 3, 'a write without a new file touches nothing');
    const steps: string[] = [];
    const change = (name: string, fails: boolean): Promise<void> => exchangeCertificate(dir, async (put) => {
        steps.push(`${name} begins`);
        put(Buffer.from(name));
        await new Promise((resolve) => setTimeout(resolve, 20));
        steps.push(`${name} ends`);
        if (fails) throw new Error(name);
    });
    const [a, b] = await Promise.allSettled([change('a', true), change('b', false)]);
    assert.deepEqual([a!.status, b!.status, steps], ['rejected', 'fulfilled', ['a begins', 'a ends', 'b begins', 'b ends']]);
    assert.equal(String(readCertificate(dir)), 'b');
    assert.deepEqual(readdirSync(dir), ['https.pfx']);
});

test('removing: the write first, and only then the file; what an exchange left goes too', async (t) => {
    const dir = folder(t, OLD);
    await assert.rejects(removeCertificate(dir, async () => { throw new Error('locked'); }), /locked/);
    assert.deepEqual(readCertificate(dir), OLD);
    writeFileSync(`${certPath(dir)}.old`, 'older');
    await removeCertificate(dir, async () => assert.ok(existsSync(certPath(dir))));
    assert.deepEqual(readdirSync(dir), []);
    await removeCertificate(dir, async () => {});
});
