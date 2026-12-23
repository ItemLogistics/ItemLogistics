// Run by tunnel-process.test.ts in a network of its own whose name server (127.0.0.1) takes every question and never answers:
// starts the server with the tunnel of localtunnel, which then hangs on its name lookup, and measures what the others get
// meanwhile. Prints one JSON line. Arguments: the data folder, the name and the password of an account in it.
import { spawn } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { join } from 'node:path';
import { MAIN } from './db-helpers.ts';
import { START_MS } from './helpers.ts';
import { addEndpoint, notify, receiver, until } from './notify-helpers.ts';

const [data, username, password] = process.argv.slice(2) as [string, string, string];
const db = join(data, 'inventory.db');
let questions = 0;
const silent = createSocket('udp4').on('message', () => questions++);
silent.bind(53, '127.0.0.1');
await once(silent, 'listening');

const target = await receiver({ after() {} });
addEndpoint(db, `${target.base}/hook`);
const server = spawn(process.execPath, ['--disable-sigusr1', MAIN, 'start'], { stdio: ['ignore', 'pipe', 'inherit'], env: {
    PATH: process.env['PATH'], HOME: data, INVENTORYSTORE_DATA: data, INVENTORYSTORE_PROXY_PORT: '5050', COZART_LOG_DIR: data, UV_THREADPOOL_SIZE: '8',
} });
let out = '';
server.stdout.setEncoding('utf8').on('data', (s: string) => (out += s));
const ended = new Promise<unknown[]>((resolve) => server.once('exit', (...how) => resolve(how)));
await until(() => (out.includes('"event":"ready"') && questions > 0) || server.exitCode !== null, START_MS);

const base = 'http://127.0.0.1:5050';
const timed = async (what: () => Promise<unknown>): Promise<unknown[]> => {
    const from = performance.now();
    const result = await what();
    return [result, Math.round(performance.now() - from)];
};
const health = await timed(async () => (await fetch(`${base}/health`)).status);
const signIn = await timed(async () => {
    const page = await fetch(`${base}/Auth/Login`);
    const token = (await page.text()).match(/name="__RequestVerificationToken"[^>]*value="([^"]+)"/)![1]!;
    const cookie = page.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const done = await fetch(`${base}/Auth/Login`, { method: 'POST', redirect: 'manual', headers: { cookie }, body: new URLSearchParams({ username, password, __RequestVerificationToken: token }) });
    return done.headers.getSetCookie().some((c) => c.startsWith('inv_session='));
});
notify(db, 'event', 'item.checkout', { item: { id: 1 } }, Date.now());
const webhook = await timed(async () => {
    await until(() => target.got.length > 0, 30_000);
    return target.got.length;
});
const stop = await timed(async () => {
    server.kill('SIGTERM');
    return ended;
});
console.log(JSON.stringify({ health, signIn, webhook, stop, questions, failed: out.split('\n').filter((l) => l.includes('"level":"error"')) }));
process.exit(0);
