// Helper of https-smoke.sh, run with the package's own Node (it imports server/src/tls/*.ts, which Node runs as they
// are). Three steps:
//
//   node https-smoke.mjs prepare <data folder> <work folder>
//     makes a throwaway local CA and a server certificate for inventar.example.lan with server/src/tls (the code the
//     certificate tool uses), writes the .pfx without a password as <data>/https.pfx, the CA as <data>/ca.crt and as <work>/ca.pem
//     (the settings are then made by server.mjs https use-local, as itemlogistics-cert use does)
//   node https-smoke.mjs probe <work folder> <port>
//     connects to inventar.example.lan:<port> on 127.0.0.1, trusting only <work>/ca.pem, and fails unless the served
//     certificate is the one prepare made
//   node https-smoke.mjs same <certificate> <file> ...
//     fails unless every file is that certificate, as DER or as PEM
//
// Every key is made here, in memory, and only the .pfx in the throwaway data folder keeps the server's.
import { generateKeyPairSync, X509Certificate } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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

if (step === 'prepare' && args.length === 2) {
    const [data, work] = args;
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
    writeFileSync(join(data, 'ca.crt'), caDer);
    writeFileSync(join(work, 'ca.pem'), pem('CERTIFICATE', caDer));
    writeFileSync(join(work, 'expected'), `${new X509Certificate(der).fingerprint256}\n`);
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
} else if (step === 'same' && args.length > 1) {
    const [expected, ...got] = args.map((file) => new X509Certificate(readFileSync(file)).fingerprint256);
    for (const [n, print] of got.entries()) if (print !== expected) fail(`${args[n + 1]} is ${print}, not ${expected}`);
} else {
    fail('usage: https-smoke.mjs prepare <data> <work> | probe <work> <port> | same <certificate> <file> ...');
}
