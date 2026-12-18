// The PKCS#12 writer of server/src/tls/pkcs12.ts: the .pfx loads into node:tls and serves a real handshake that a
// client trusting only the CA accepts; its structure is the modern profile (PBES2/PBKDF2-HMAC-SHA256/AES-256-CBC,
// SHA-256 MAC); the empty password really is empty; a changed byte breaks the MAC.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDecipheriv, createPrivateKey, pbkdf2Sync, X509Certificate } from 'node:crypto';
import { duplexPair } from 'node:stream';
import { connect, createSecureContext, TLSSocket } from 'node:tls';
import { child, children, oidText, read, type Node } from '../src/tls/der.ts';
import { ITERATIONS, pkcs12 } from '../src/tls/pkcs12.ts';
import { pem } from '../src/tls/x509.ts';
import { issue, makeCa } from './tls-helpers.ts';

const ca = makeCa();
const leaf = issue(ca);
const pfx = pkcs12({ key: leaf.key, cert: leaf.cert, chain: [ca.cert] });

/** A TLS handshake over an in-memory pair (no port): the server serves the .pfx, the client trusts only the CA. */
function handshake(servername: string): Promise<{ authorized: boolean; error?: string; fingerprint: string }> {
    const [a, b] = duplexPair();
    const server = new TLSSocket(a, { isServer: true, secureContext: createSecureContext({ pfx }) });
    server.on('error', () => {});
    return new Promise((resolve, reject) => {
        const client = connect({ socket: b, servername, ca: pem('CERTIFICATE', ca.cert), rejectUnauthorized: false }, () => {
            const result = { authorized: client.authorized, error: client.authorizationError?.toString(), fingerprint: client.getPeerCertificate().fingerprint256 };
            client.destroy();
            server.destroy();
            resolve(result);
        });
        client.on('error', reject);
    });
}

test('the .pfx loads into node:tls and serves the leaf, trusted through the CA alone', async () => {
    const ok = await handshake('inventar.example.lan');
    assert.equal(ok.error, undefined);
    assert.ok(ok.authorized);
    assert.equal(ok.fingerprint, new X509Certificate(leaf.cert).fingerprint256);
    const wrong = await handshake('other.example.lan');
    assert.ok(!wrong.authorized, 'a name the certificate does not carry');
    assert.match(wrong.error ?? '', /not in the cert's altnames|ALTNAME/i);
});

const oidOf = (node: Node, index = 0): string => oidText(child(node, index, 0x06));

test('the structure: version 3, plain data with a shrouded key and two certificate bags, SHA-256 MAC', () => {
    const top = children(read(pfx));
    assert.equal(top[0]!.content.toString('hex'), '03');
    assert.equal(oidOf(top[1]!), '1.2.840.113549.1.7.1');
    const authSafe = child(child(top[1]!, 1, 0xa0), 0, 0x04).content;
    const [info] = children(read(authSafe));
    assert.equal(oidOf(info!), '1.2.840.113549.1.7.1', 'one plain data content');
    const bags = children(read(child(child(info!, 1, 0xa0), 0, 0x04).content));
    assert.deepEqual(bags.map((bag) => oidOf(bag)), ['1.2.840.113549.1.12.10.1.2', '1.2.840.113549.1.12.10.1.3', '1.2.840.113549.1.12.10.1.3']);

    // The key bag: PBES2 with PBKDF2 (HMAC-SHA256) and AES-256-CBC; the empty password decrypts it.
    const encrypted = child(child(bags[0]!, 1, 0xa0), 0, 0x30);
    const algorithm = child(encrypted, 0);
    assert.equal(oidOf(algorithm), '1.2.840.113549.1.5.13');
    const [kdf, cipher] = children(child(algorithm, 1));
    assert.equal(oidOf(kdf!), '1.2.840.113549.1.5.12');
    const [salt, iterations, prf] = children(child(kdf!, 1));
    assert.equal(salt!.content.length, 16);
    assert.equal(Number.parseInt(iterations!.content.toString('hex'), 16), ITERATIONS);
    assert.equal(oidOf(prf!), '1.2.840.113549.2.9');
    assert.equal(oidOf(cipher!), '2.16.840.1.101.3.4.1.42');
    const iv = child(cipher!, 1, 0x04).content;
    const key = pbkdf2Sync(Buffer.alloc(0), salt!.content, ITERATIONS, 32, 'sha256');
    const decipher = createDecipheriv('aes-256-cbc', key, iv);
    const plain = Buffer.concat([decipher.update(child(encrypted, 1, 0x04).content), decipher.final()]);
    assert.deepEqual(createPrivateKey({ key: plain, format: 'der', type: 'pkcs8' }).export({ format: 'jwk' }), leaf.key.export({ format: 'jwk' }));

    // The leaf first and paired with the key by localKeyId; then the CA, without attributes.
    const certOf = (bag: Node) => child(child(child(child(bag, 1, 0xa0), 0), 1, 0xa0), 0, 0x04).content;
    assert.deepEqual(certOf(bags[1]!), leaf.cert);
    assert.deepEqual(certOf(bags[2]!), ca.cert);
    assert.deepEqual(child(bags[0]!, 2).bytes, child(bags[1]!, 2).bytes);
    assert.equal(children(bags[2]!).length, 2);

    const mac = top[2]!;
    assert.equal(oidOf(child(child(mac, 0), 0)), '2.16.840.1.101.3.4.2.1');
    assert.equal(child(child(mac, 0), 1, 0x04).content.length, 32);
    assert.equal(child(mac, 1, 0x04).content.length, 16);
    assert.equal(Number.parseInt(child(mac, 2, 0x02).content.toString('hex'), 16), ITERATIONS);
});

test('a changed byte breaks the MAC; a password protects when one is given', () => {
    const broken = Buffer.from(pfx);
    const at = broken.indexOf(leaf.cert.subarray(40, 60));
    broken[at] = broken[at]! ^ 1;
    assert.throws(() => createSecureContext({ pfx: broken }));
    const locked = pkcs12({ key: leaf.key, cert: leaf.cert, chain: [ca.cert], password: 'secret' });
    createSecureContext({ pfx: locked, passphrase: 'secret' });
    assert.throws(() => createSecureContext({ pfx: locked }));
    assert.throws(() => createSecureContext({ pfx: locked, passphrase: 'wrong' }));
    assert.notDeepEqual(pkcs12({ key: leaf.key, cert: leaf.cert, chain: [] }), pkcs12({ key: leaf.key, cert: leaf.cert, chain: [] }), 'random salts');
});
