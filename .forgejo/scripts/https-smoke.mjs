// Helper of https-smoke.sh, run with the package's own Node (it imports server/src/tls/*.ts, which Node runs as they
// are). Two steps:
//
//   node https-smoke.mjs prepare <data folder> <work folder> <port>
//     makes a throwaway local CA and a server certificate for inventar.example.lan with server/src/tls (the code the
//     certificate tool uses), writes the .pfx without a password as <data>/https.pfx and the CA as <work>/ca.pem, and
//     sets the app's manual HTTPS mode on <port> in the database, as the Settings page would (no password)
//   node https-smoke.mjs probe <work folder> <port>
//     connects to inventar.example.lan:<port> on 127.0.0.1, trusting only <work>/ca.pem, and fails unless the served
//     certificate is the one prepare made
//
// Every key is made here, in memory, and only the .pfx in the throwaway data folder keeps the server's.
import { generateKeyPairSync, X509Certificate } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { connect } from 'node:tls';
import { ipAddress } from '../../server/src/tls/names.ts';
import { pkcs12 } from '../../server/src/tls/pkcs12.ts';
import { caCertificate, issuerOf, newSerial, pem, serverTbs, signCertificate } from '../../server/src/tls/x509.ts';

const NAME = 'inventar.example.lan';
const [step, ...args] = process.argv.slice(2);
const fail = (message) => {
    process.stderr.write(`[https-smoke] ${message}\n`);
    process.exit(1);
};

if (step === 'prepare' && args.length === 3) {
    const [data, work, port] = args;
    const now = new Date();
    const ca = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const caDer = caCertificate({ key: ca.privateKey, site: 'smoke', now, domains: ['example.lan', 'inventar'], critical: true, serial: newSerial() });
    const leaf = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const plan = serverTbs({
        issuer: issuerOf(caDer), publicKey: leaf.publicKey, dns: [NAME, 'inventar'], ips: [ipAddress('192.168.1.10')],
        days: 397, now, serial: newSerial(),
    });
    const der = signCertificate(plan.tbs, ca.privateKey);
    writeFileSync(join(data, 'https.pfx'), pkcs12({ key: leaf.privateKey, cert: der, chain: [caDer] }), { mode: 0o600 });
    writeFileSync(join(work, 'ca.pem'), pem('CERTIFICATE', caDer));
    writeFileSync(join(work, 'expected'), `${new X509Certificate(der).fingerprint256}\n`);
    const db = new DatabaseSync(join(data, 'inventory.db'));
    const set = (key, value) => {
        db.prepare('DELETE FROM AppSettings WHERE Key = ?').run(key);
        db.prepare('INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, ?)').run(key, value, now.toISOString());
    };
    set('https.enabled', 'true');
    set('https.mode', 'manual');
    set('https.port', port);
    db.prepare('DELETE FROM AppSettings WHERE Key = ?').run('https.cert.password');
    db.close();
} else if (step === 'probe' && args.length === 2) {
    const [work, port] = args;
    const expected = readFileSync(join(work, 'expected'), 'utf8').trim();
    const socket = connect({ host: '127.0.0.1', port: Number(port), servername: NAME, ca: readFileSync(join(work, 'ca.pem')) });
    socket.setTimeout(10_000, () => fail('the TLS handshake timed out'));
    socket.on('error', (error) => fail(`TLS: ${error.message}`));
    socket.on('secureConnect', () => {
        const served = socket.getPeerCertificate().fingerprint256;
        socket.destroy();
        if (!socket.authorized) fail(`the served certificate is not trusted: ${socket.authorizationError}`);
        if (served !== expected) fail(`the app serves ${served}, not the certificate of the .pfx (${expected})`);
        process.stdout.write(`${served}\n`);
    });
} else {
    fail('usage: https-smoke.mjs prepare <data> <work> <port> | probe <work> <port>');
}
