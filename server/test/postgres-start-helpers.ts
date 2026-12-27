// The server as a process on PostgreSQL (#50): the database it begins with, a cluster that a test stops and starts again, and a visitor.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import type { TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { DATABASE } from '../src/db/place.ts';
import { FIELD_NAME } from '../src/signin/csrf.ts';
import { endsFirst, MAIN, tempFolder } from './db-helpers.ts';
import { freePort, start, START_MS, type Running } from './helpers.ts';
import { until } from './notify-helpers.ts';
import { psql } from './postgres-helpers.ts';

export interface Server extends Running { readonly port: number; readonly data: string; readonly url: string }
/** `start` with the data at this address. */
export async function onDatabase(t: TestContext, address: string, options: { env?: Record<string, string>; data?: string; port?: number; entry?: string } = {}): Promise<Server> {
    const port = options.port ?? await freePort(), data = options.data ?? tempFolder(t);
    const running = endsFirst(t, start(options.entry ?? MAIN, { env: {
        [DATABASE]: address, ITEMLOGISTICS_DATA: data, ITEMLOGISTICS_PROXY_PORT: String(port), ITEMLOGISTICS_LOG_DIR: join(data, 'logs'),
        ITEMLOGISTICS_NODE_OUTBOUND: 'loopback', ITEMLOGISTICS_NODE_NOTIFY_MS: '50', ...options.env,
    } }));
    return { ...running, port, data, url: `http://127.0.0.1:${port}` };
}
export const said = (server: Running, event: string): Record<string, unknown>[] => server.lines().filter((line) => line['event'] === event);
/** What ended the start or the server. */
export const errors = (server: Running): string[] => server.lines().filter((l) => l['level'] === 'error').map((l) => [l['msg'], l['error']].filter((v) => v !== undefined).join(': '));
export const comes = (server: Running, event: string): Promise<void> => until(() => said(server, event).length > 0 || server.child.exitCode !== null, START_MS);

/** GET /health; 0 while nothing listens. */
export const health = async ({ url }: Pick<Server, 'url'>): Promise<[number, string]> => {
    try {
        const res = await fetch(`${url}/health`);
        return [res.status, await res.text()];
    } catch { return [0, '']; }
};

/** Waits until /health answers so. */
export async function untilHealth(server: Pick<Server, 'url'>, status: number, ms = START_MS): Promise<void> {
    for (const end = performance.now() + ms; (await health(server))[0] !== status;) {
        assert.ok(performance.now() < end, `/health did not become ${status}`);
        await sleep(50);
    }
}

export interface Visitor {
    readonly get: (path: string, headers?: Record<string, string>) => Promise<Response>;
    readonly post: (path: string, body: unknown) => Promise<Response>;
    readonly cookie: () => string;
}
/** Makes the first account on the setup page, as a browser does, and is signed in with it. */
export async function firstAdmin({ url }: Pick<Server, 'url'>, password = 'Correct-Horse-9'): Promise<Visitor> {
    const jar = new Map<string, string>(), cookie = (): string => [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
    let token = '';
    const ask = async (path: string, init: RequestInit = {}): Promise<Response> => {
        const res = await fetch(`${url}${path}`, { redirect: 'manual', ...init, headers: { ...init.headers, Cookie: cookie() } });
        for (const line of res.headers.getSetCookie()) {
            const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
            jar.set(name!, value!);
        }
        return res;
    };
    const tokenOf = async (path: string): Promise<void> => {
        const page = await (await ask(path)).text();
        token = new RegExp(`${FIELD_NAME}"[^>]*value="([^"]+)"`).exec(page)?.[1] ?? assert.fail(`${path} has no token: ${page.slice(0, 500)}`);
    };
    await tokenOf('/Auth/Setup');
    const made = await ask('/Auth/Setup', { method: 'POST', body: new URLSearchParams({
        'Input.FirstName': 'First', 'Input.LastName': 'Admin', 'Input.Username': 'first', 'Input.Email': 'first@example.test', 'Input.Password': password, 'Input.ConfirmPassword': password, [FIELD_NAME]: token,
    }) });
    assert.equal(made.status, 302, await made.text());
    await tokenOf('/Inventory');
    return {
        cookie, get: (path, headers = {}) => ask(path, { headers }),
        post: (path, body) => ask(path, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', RequestVerificationToken: token } }),
    };
}

/**
 * The programs below this one, each with its command line and its environment; one that ends meanwhile is left out, and so is one that is
 * just being started: for a moment it is a copy of the program that starts it, with that one's command line and environment.
 */
export function below(pid: number): { pid: number; line: string; env: string }[] {
    const all = readdirSync('/proc').filter((name) => /^\d+$/.test(name)).flatMap((name) => {
        try {
            const stat = readFileSync(`/proc/${name}/stat`, 'utf8');
            const line = readFileSync(`/proc/${name}/cmdline`, 'utf8'), env = readFileSync(`/proc/${name}/environ`, 'utf8');
            // One that has ended stays listed until its parent asks for its end. An older kernel gives root both of them empty then, and no error
            return line === '' || env === '' ? [] : [{ pid: Number(name), parent: Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]), line, env }];
        } catch { return []; }
    });
    const lineOf = new Map(all.map((one) => [one.pid, one.line])), found = [pid], out: typeof all = [];
    for (const parent of found) for (const one of all.filter((p) => p.parent === parent && p.line !== lineOf.get(parent))) { found.push(one.pid); out.push(one); }
    return out;
}

export interface Cluster { readonly address: string; readonly psql: (sql: string, database?: string) => string; readonly program: string; stop(): Promise<void>; start(): Promise<void> }
/** A PostgreSQL of this test alone, with the settings it has by itself (tests/postgres/run.sh). */
export async function ownCluster(t: TestContext): Promise<Cluster> {
    const run = spawn(fileURLToPath(new URL('../../tests/postgres/run.sh', import.meta.url)), ['--usual', 'sh', '-c', 'echo "$TEST_POSTGRES"; echo "$TEST_POSTGRES_PSQL"; cat'], { stdio: ['pipe', 'pipe', 'inherit'] });
    const ended = once(run, 'exit');
    t.after(async () => { run.stdin.end(); await ended; });
    const lines = createInterface({ input: run.stdout })[Symbol.asyncIterator](), address = (await lines.next()).value as string, program = (await lines.next()).value as string;
    const folder = dirname(program), runs = (): boolean => existsSync(join(folder, 'ready'));
    const to = async (word: 'stop' | 'start'): Promise<void> => {
        appendFileSync(join(folder, 'life'), `${word}\n`);
        await until(() => runs() === (word === 'start'));
        assert.equal(runs(), word === 'start', `PostgreSQL did not ${word}`);
    };
    return { address, program, psql: (sql, database = address) => psql(database, sql, [], program), stop: () => to('stop'), start: () => to('start') };
}
