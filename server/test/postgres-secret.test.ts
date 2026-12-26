// How a server proves to PostgreSQL who it is, and PostgreSQL to the server (#50): TLS and the password. Run with tests/postgres/run.sh. The
// clients run in processes of their own, as each sleeps while it waits, and what stands between them and PostgreSQL is in this one.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test, { type TestContext } from 'node:test';
import { TLSSocket } from 'node:tls';
import { fileURLToPath } from 'node:url';
import { PASSWORD } from '../src/db/place.ts';
import { inProcess, onPostgres, placeOf, psql, testDatabase } from './postgres-helpers.ts';
import { issue, makeCa } from './tls-helpers.ts';

const pem = (der: Buffer): string => `-----BEGIN CERTIFICATE-----\n${der.toString('base64').replace(/.{64}/g, '$&\n')}\n-----END CERTIFICATE-----\n`;

/** The port of something that speaks TLS (or says it does not) and hands everything on to the socket of PostgreSQL; ways has what the clients did. */
async function between(t: TestContext, address: string, tls: { key: string; cert: string } | null): Promise<{ port: number; ways: string[] }> {
    const { host, port } = placeOf(address), ways: string[] = [], open = new Set<Socket>();
    const server = createServer((socket) => {
        open.add(socket.on('error', () => { /* refused by the client */ }));
        socket.once('data', (first: Buffer) => {
            const asks = first.length === 8 && first.readInt32BE(4) === 80_877_103, on = connect(join(host, `.s.PGSQL.${port}`)).on('error', () => socket.destroy());
            open.add(on);
            ways.push(!asks ? 'plain' : tls === null ? 'no TLS' : 'TLS');
            if (!asks) { on.write(first); socket.pipe(on).pipe(socket); return; }
            socket.write(tls === null ? 'N' : 'S');
            const inner = tls === null ? socket : new TLSSocket(socket, { isServer: true, ...tls }).on('error', () => on.destroy());
            inner.pipe(on).pipe(inner);
        });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => { for (const socket of open) socket.destroy(); server.close(); });
    return { port: (server.address() as AddressInfo).port, ways };
}

const WORK = `const { takePassword } = await import(${JSON.stringify(new URL('../src/db/place.ts', import.meta.url).href)});
    const server = new Postgres(placeOf(args[0]), takePassword(process.env)), seen = [];
    let end;
    try { end = server.open().own('SELECT 1 AS n').get().n; } catch (error) { end = error.code; seen.push(error.message, error.stack, inspect(error, { depth: 9, showHidden: true })); }
    seen.push(inspect(server, { depth: 9, showHidden: true }), inspect(process.env));
    return { end, text: seen[0], seen: seen.join() };`;
interface Seen { readonly end: number | string; readonly text: string; readonly seen: string }
const client = async (address: string, options: Parameters<typeof inProcess>[2] = {}): Promise<Seen> => JSON.parse((await inProcess(WORK, [address], options)).stdout) as Seen;

test('TLS: the certificate is checked against the CAs of the system, and who has none is refused', onPostgres, async (t) => {
    const folder = mkdtempSync(join(tmpdir(), 'postgres-tls-')), ca = makeCa({ domains: ['localhost'] }), leaf = issue(ca, { dns: ['localhost'], ips: [] });
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    writeFileSync(join(folder, 'ca.pem'), pem(ca.cert));
    const address = testDatabase(t), { database } = placeOf(address);
    const trusts = { flags: ['--use-system-ca'], env: { SSL_CERT_FILE: join(folder, 'ca.pem') } };
    const [safe, bare] = await Promise.all([between(t, address, { key: String(leaf.key.export({ type: 'pkcs8', format: 'pem' })), cert: pem(leaf.cert) }), between(t, address, null)]);
    const at = (host: string, { port }: { port: number }, tls: string): string => `postgres://postgres@${host}:${port}/${database}${tls}`;

    assert.equal((await client(at('localhost', safe, '?tls=verify'), trusts)).end, 1);
    const [unknown, name, any, without, required, off] = await Promise.all([
        client(at('localhost', safe, '?tls=verify')), client(at('127.0.0.1', safe, '?tls=verify'), trusts), client(at('127.0.0.1', safe, '?tls=require')),
        client(at('localhost', bare, '?tls=verify'), trusts), client(at('localhost', bare, '?tls=require')), client(at('localhost', bare, '')),
    ]);
    assert.match(String(unknown.end), /SELF_SIGNED|UNABLE_TO/);
    assert.match(unknown.text, /its certificate is not trusted/);
    assert.equal(name.end, 'ERR_TLS_CERT_ALTNAME_INVALID');
    assert.match(name.text, /its certificate is for another name/);
    assert.equal(any.end, 1);
    for (const refused of [without, required]) { assert.equal(refused.end, 'NO_TLS'); assert.match(refused.text, /it has no TLS/); }
    assert.equal(off.end, 1);
    assert.deepEqual([safe.ways, bare.ways.sort()], [Array(4).fill('TLS'), ['no TLS', 'no TLS', 'plain']]);
});

test('the password: a right one, a wrong one, none, and that it is shown nowhere', onPostgres, async (t) => {
    // A cluster of its own, as it changes who may sign in; it ends with its input
    const run = spawn(fileURLToPath(new URL('../../tests/postgres/run.sh', import.meta.url)), ['--usual', 'sh', '-c', 'echo "$TEST_POSTGRES"; echo "$TEST_POSTGRES_PSQL"; cat'], { stdio: ['pipe', 'pipe', 'inherit'] });
    const ended = once(run, 'exit');
    t.after(async () => { run.stdin.end(); await ended; });
    const lines = createInterface({ input: run.stdout })[Symbol.asyncIterator](), [address, program] = [(await lines.next()).value as string, (await lines.next()).value as string];
    const hba = psql(address, 'SHOW hba_file', [], program).trim();
    psql(address, `CREATE ROLE app LOGIN PASSWORD 'MARKER right'; COPY (VALUES ('local all app scram-sha-256'), ('local all all trust')) TO '${hba}'; SELECT pg_reload_conf()`, [], program);
    const app = address.replace('user=postgres', 'user=app');
    for (const until = Date.now() + 10_000; ;) {
        // A reload is told and not waited for
        if ((await client(app)).end === 'NO_PASSWORD') break;
        assert.ok(Date.now() < until, 'pg_hba.conf was not read again');
    }

    // Neither a file of the account nor a setting of pg stands in for the password
    const home = mkdtempSync(join(tmpdir(), 'postgres-home-'));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    writeFileSync(join(home, '.pgpass'), '*:*:*:*:MARKER right\n');
    chmodSync(join(home, '.pgpass'), 0o600);
    const [right, wrong, none] = await Promise.all([
        client(app, { env: { [PASSWORD]: 'MARKER right' } }), client(app, { env: { [PASSWORD]: 'MARKER wrong' } }), client(app, { env: { HOME: home, PGPASSFILE: join(home, '.pgpass'), PGPASSWORD: 'other' } }),
    ]);
    assert.equal(right.end, 1);
    assert.equal(wrong.end, '28P01');
    assert.match(wrong.text, /cannot be used: it does not take this account with this password$/);
    assert.equal(none.end, 'NO_PASSWORD');
    assert.match(none.text, /it wants a password, and ITEMLOGISTICS_DATABASE_PASSWORD is not set$/);
    for (const { seen } of [right, wrong, none]) assert.ok(!seen.includes('MARKER'), 'the password is shown');
});
