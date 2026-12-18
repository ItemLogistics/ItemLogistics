// The certificate encoder's test vectors, run by `update.mjs selftest` before a release's updater (and with it its
// certificate tool) is trusted (docs/offline-updates.md, section 4.4, step 7). A fixed key and a fixed time give known
// DER: the TBS parts of both templates must hash to the values below. ECDSA signatures are random, so the signed
// certificates are checked by parsing them back with node:crypto (checkIssued, verify) instead, and the .pfx by
// loading it into a TLS context. Changing a template changes these hashes on purpose: update them in the same change.
import { createHash, createPrivateKey, createPublicKey, X509Certificate } from 'node:crypto';
import { createSecureContext } from 'node:tls';
import { ipAddress, NameRefused } from './names.ts';
import { pkcs12 } from './pkcs12.ts';
import { caCertificate, caTbs, issuerOf, serverTbs, signCertificate } from './x509.ts';

// The P-256 key of RFC 6979, appendix A.2.5: a published test vector, not a key of any server.
const KEY = createPrivateKey({
    key: {
        kty: 'EC', crv: 'P-256',
        d: Buffer.from('C9AFA9D845BA75166B5C215767B1D6934E50C3DB36E89B127B8A622B120F6721', 'hex').toString('base64url'),
        x: Buffer.from('60FED4BA255A9D31C961EB74C6356D68C049B8923B61FA6CE669622E60F29FB6', 'hex').toString('base64url'),
        y: Buffer.from('7903FE1008B8BC99A41AE9E95628BC64F2F1B20C2D7E9F5177A3C294D4462299', 'hex').toString('base64url'),
    },
    format: 'jwk',
});
const NOW = new Date('2026-01-01T00:00:00Z');
const CA_SERIAL = Buffer.from('40000000000000000000000000000001', 'hex');
const SERVER_SERIAL = Buffer.from('40000000000000000000000000000002', 'hex');

/** SHA-256 of the TBS parts the vector's inputs give. */
export const VECTORS = {
    caTbs: '75e02b186102077b26f225afe8d03090944390d1abc919e9ef6f2d396300c2bf',
    serverTbs: 'aabd405f9c8801f326126367f24c34e4047c535b8601c9cdfe37a24c6ab5653b',
};

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

/** The vector's inputs, shared with server/test/tls-x509.test.ts. */
export const vectorCa = { key: KEY, site: 'selftest', now: NOW, domains: ['example.lan', 'inventar'], critical: true, serial: CA_SERIAL };

export function vectorServer(caCert: Buffer) {
    return serverTbs({
        issuer: issuerOf(caCert), publicKey: createPublicKey(KEY), dns: ['inventar', 'inventar.example.lan'],
        ips: [ipAddress('192.168.1.10'), ipAddress('fd00::10')], days: 397, now: NOW, serial: SERVER_SERIAL,
    });
}

/** Runs the vectors; the names of the checks that passed. Throws on the first that fails. */
export function tlsSelftest(): string[] {
    const ca = caTbs(vectorCa);
    if (sha256(ca) !== VECTORS.caTbs) throw new Error(`the CA template encodes differently (sha256 ${sha256(ca)})`);
    const caDer = caCertificate(vectorCa);
    const caX509 = new X509Certificate(caDer);
    if (!caX509.ca || !caX509.verify(createPublicKey(KEY)) || caX509.serialNumber !== CA_SERIAL.toString('hex').toUpperCase()) {
        throw new Error('the CA certificate does not parse back');
    }
    const plan = vectorServer(caDer);
    if (sha256(plan.tbs) !== VECTORS.serverTbs) throw new Error(`the server template encodes differently (sha256 ${sha256(plan.tbs)})`);
    const leaf = new X509Certificate(signCertificate(plan.tbs, KEY));
    if (leaf.ca || !leaf.checkIssued(caX509) || !leaf.verify(caX509.publicKey)
        || leaf.subjectAltName !== 'DNS:inventar, DNS:inventar.example.lan, IP Address:192.168.1.10, IP Address:FD00:0:0:0:0:0:0:10') {
        throw new Error('the server certificate does not parse back');
    }
    let refused = false;
    try {
        serverTbs({ issuer: issuerOf(caDer), publicKey: createPublicKey(KEY), dns: ['example.com'], ips: [], days: 397, now: NOW, serial: SERVER_SERIAL });
    } catch (error) {
        refused = error instanceof NameRefused;
    }
    if (!refused) throw new Error('a name outside the CA\'s constraints was not refused');
    const salts = { key: Buffer.alloc(16, 1), iv: Buffer.alloc(16, 2), mac: Buffer.alloc(16, 3) };
    createSecureContext({ pfx: pkcs12({ key: KEY, cert: leaf.raw, chain: [caDer], salts }) });
    return ['certificate templates (known DER, parsed back, names outside refused)', 'PKCS#12 loads in node:tls'];
}
