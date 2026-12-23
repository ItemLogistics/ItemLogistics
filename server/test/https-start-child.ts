// Runs in a network of its own (hosting-https.test.ts): starts the server with the flags of the unit, asks its ports 5050,
// 80 and 443 for /health, stops it, and prints as one JSON line what they answered and what the log said of HTTPS.
// FAKE_ACME: a certificate authority of the test beside it (fake-acme.ts), which confirms the name with this challenge only;
// the ports are asked once the server has its certificate, and also what it says to an unknown challenge.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { connect, type DetailedPeerCertificate } from 'node:tls';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAIN } from './db-helpers.ts';
import { fakeAcme } from './fake-acme.ts';

const { FAKE_ACME: confirms, INVENTORYSTORE_DATA: data } = process.env;
const acme = confirms === undefined ? null : await fakeAcme(() => ({ http: 80, https: 443 }));
const root = join(data!, 'root.pem');
if (acme !== null) {
    acme.faults.refuse = ['tls-alpn-01', 'http-01'].filter((type) => type !== confirms);
    writeFileSync(root, acme.root);
}

const child = spawn(process.execPath, ['--disable-sigusr1', '--use-system-ca', '--openssl-legacy-provider', MAIN, 'start'], {
    stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, ...(acme && { Https__AcmeDirectory: acme.directory, NODE_EXTRA_CA_CERTS: root }) },
});
let out = '';
child.stdout.setEncoding('utf8').on('data', (s: string) => (out += s));
const ended = once(child, 'exit') as Promise<[number | null]>;
await new Promise<void>((resolve) => {
    child.stdout.on('data', () => { if (out.includes(acme === null ? '"event":"ready"' : 'certificate saved')) resolve(); });
    void ended.then(() => resolve());
});

async function plain(port: number): Promise<string> {
    try {
        const answer = await fetch(`http://127.0.0.1:${port}/health`, { redirect: 'manual' });
        return `${answer.status} ${answer.headers.get('location') ?? await answer.text()}`;
    } catch {
        return 'closed';
    }
}

const overTls = (): Promise<{ tls: string; certificates: number }> => new Promise((resolve) => {
    let answer = '', certificates = 0;
    // The file is one of a throwaway authority; which certificates come is what counts here
    const socket = connect({ port: 443, host: '127.0.0.1', rejectUnauthorized: false }, () => {
        for (let at: DetailedPeerCertificate | null = socket.getPeerCertificate(true); at !== null; at = at.issuerCertificate === at ? null : at.issuerCertificate ?? null) certificates++;
        socket.write('GET /health HTTP/1.1\r\nHost: stock.example.lan\r\nConnection: close\r\n\r\n');
    });
    socket.setEncoding('latin1').on('data', (s: string) => (answer += s)).on('error', () => resolve({ tls: 'closed', certificates }));
    socket.on('end', () => resolve({ tls: `${answer.split(' ')[1]} ${/Healthy/.exec(answer)?.[0]}`, certificates }));
});

const asked = { plain: await plain(5050), from80: await plain(80), ...await overTls() };
const more = acme === null ? {} : {
    challenge: String((await fetch('http://127.0.0.1/.well-known/acme-challenge/x')).status), tried: acme.orders.map((order) => order.tried),
};
child.kill('SIGTERM');
const [code] = await ended;
await acme?.close();
const said = out.split('\n').filter((l) => /HTTPS|certificate/.test(l)).map((l) => JSON.parse(l) as Record<string, unknown>)
    .map(({ level, msg, error }) => `${String(level)} ${String(msg)}${error === undefined ? '' : `: ${String(error)}`}`);
console.log(JSON.stringify({ ...asked, said, code, ...more }));
