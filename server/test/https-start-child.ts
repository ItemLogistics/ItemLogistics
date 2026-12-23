// Runs in a network of its own (hosting-https.test.ts): starts the server with the flags of the unit, asks its ports 5050,
// 80 and 443 for /health, stops it, and prints as one JSON line what they answered and what the log said of HTTPS.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { connect, type DetailedPeerCertificate } from 'node:tls';
import { MAIN } from './db-helpers.ts';

const child = spawn(process.execPath, ['--disable-sigusr1', '--use-system-ca', '--openssl-legacy-provider', MAIN, 'start'], { stdio: ['ignore', 'pipe', 'inherit'] });
let out = '';
child.stdout.setEncoding('utf8').on('data', (s: string) => (out += s));
const ended = once(child, 'exit') as Promise<[number | null]>;
await new Promise<void>((resolve) => {
    child.stdout.on('data', () => { if (out.includes('"event":"ready"')) resolve(); });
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
child.kill('SIGTERM');
const [code] = await ended;
const said = out.split('\n').filter((l) => /HTTPS|certificate/.test(l)).map((l) => JSON.parse(l) as Record<string, unknown>)
    .map(({ level, msg, error }) => `${String(level)} ${String(msg)}${error === undefined ? '' : `: ${String(error)}`}`);
console.log(JSON.stringify({ ...asked, said, code }));
