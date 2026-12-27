// A request from the browser for a certificate with other names, against a test server (cert-helpers.ts) with an inbox: what
// cert-request.test.ts and cert-request-switch.test.ts have in common.
import { after, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { readPkcs12 } from '../src/tls/pkcs12-read.ts';
import { subjectAltNames } from '../src/tls/x509.ts';
import type { Context } from '../src/update/cli.ts';
import type { CertDetails } from '../src/update/cert-served.ts';
import type { Systemctl } from '../src/update/service.ts';
import type { Answer } from '../src/update/web-files.ts';
import { certServer, HOST, NOW, type CertServer } from './cert-helpers.ts';
import { workFolder } from './update-helpers.ts';
import { answer, makeInbox, newId, snapshot, webState } from './update-web.ts';

export const dir = workFolder();
export const servers: CertServer[] = [];
after(async () => {
    for (const s of servers) await s.close();
});

export const IP = '192.168.10.5', IP6 = 'fd00:0:0:1::5', FULL = 'inventar.lager.example', SHORT = 'inventar', SHOP = 'shop.lager.example';
export const host = { ...HOST, interfaces: { eth0: [...HOST.interfaces.eth0, { address: IP6, family: 'IPv6', internal: false }] } };
export const inData = (s: CertServer, name: string): string => join(s.l.data, name);
export const served = (s: CertServer): Buffer => readPkcs12(readFileSync(inData(s, 'https.pfx')), '', { withKey: false }).certs[0]!.der;
export const serial = (der: Buffer): string => new X509Certificate(der).serialNumber.toLowerCase();
export const names = (s: CertServer) => subjectAltNames(served(s));
export const issued = (s: CertServer): string[] => readdirSync(join(s.l.ca, 'issued')).sort();
export const marked = (s: CertServer): string[] => issued(s).filter((name) => existsSync(join(s.l.ca, 'issued', name, 'web')));
export const caState = (s: CertServer) => JSON.parse(readFileSync(join(s.l.ca, 'state.json'), 'utf8')) as { lastIssued: string; renewFailed?: unknown };
export const setCaState = (s: CertServer, more: object): void => writeFileSync(join(s.l.ca, 'state.json'), JSON.stringify({ ...caState(s), ...more }));
export const details = (s: CertServer): CertDetails => JSON.parse(readFileSync(s.l.statusFile, 'utf8')).certificates.details;
export const appCalls = (s: CertServer): string[] => s.calls.filter((c) => /^(stop|start|restart)\b.* itemlogistics(\.service)?$/.test(c));
export const RESTART = ['stop itemlogistics', 'start itemlogistics'];
export const LATE = new Date(NOW.getTime() + 3_600_000);

export async function cert(s: CertServer, ...args: string[]): Promise<void> {
    assert.equal(await s.cert(args, { host }), 0, `${args.join(' ')}: ${s.err.join('\n')}`);
}
export const serverFile = (s: CertServer): string => join(s.l.current, 'node/server.mjs');
/** The app's part (server.mjs https) in short, with HTTPS always on: each start of the whole of it from its sources takes a second. */
export function shortApp(s: CertServer): void {
    const before = { 'https.enabled': 'true', 'https.mode': 'manual', 'https.port': String(s.httpsPort), 'https.cert.password': null };
    writeFileSync(serverFile(s), `console.log(JSON.stringify(process.argv.includes('status')
        ? { event: 'https-status', enabled: true, mode: 'manual' } : ${JSON.stringify({ event: 'https-use-local', before, port: s.httpsPort })}));\n`);
}
/**
 * A server that serves a certificate of its CA for its full name and its address. shop.lager.example is approved. The
 * app's part is the real one for the tests about its settings.
 */
export async function ready(app: 'short' | 'real' = 'short'): Promise<CertServer> {
    const s = await certServer(dir);
    servers.push(s);
    if (app === 'short') shortApp(s);
    makeInbox(s.l);
    await cert(s, 'init', '--domain', 'lager.example');
    await cert(s, 'issue', '--dns', SHOP);
    await cert(s, 'issue', '--dns', FULL, '--ip', IP);
    await cert(s, 'use', '--port', String(s.httpsPort));
    s.calls.length = s.out.length = s.err.length = 0;
    return s;
}
export const text = (id: string, dns: unknown, ips: unknown, more: object = {}): string => JSON.stringify({ format: 1, kind: 'cert', id, dns, ips, ...more });
/** Writes the request and carries it out; the answer. */
export async function ask(s: CertServer, request: string | [string[], string[]], extra: Partial<Context> = {}): Promise<Answer> {
    const id = newId();
    writeFileSync(join(s.l.inbox, 'request'), typeof request === 'string' ? request.replace('ID', id) : text(id, ...request));
    const code = await s.update(['run'], { host, now: LATE, waitMs: 300, ...extra });
    assert.deepEqual(readdirSync(s.l.inbox), [], 'the request is gone');
    const said = answer(s.l);
    assert.deepEqual([said.id, said.kind, said.state, said.from, said.to, code], [id, 'cert', 'done', null, null, said.result === 'changed' ? 0 : 1], s.err.join('\n'));
    assert.equal(existsSync(s.l.lockFile), false);
    return said;
}
/** The names that files get when they are written whole, in this order, from now on. */
export function written(t: TestContext): string[] {
    const seen: string[] = [], real = fs.rename;
    t.mock.method(fs, 'rename', async (from: string, to: string) => {
        await real(from, to);
        seen.push(basename(to));
    });
    syncBuiltinESMExports();
    t.after(() => {
        t.mock.restoreAll();
        syncBuiltinESMExports();
    });
    return seen;
}
/** Refused by its name before the lock: the app, its data and the CA stay as they are, and there is no pause. */
export async function refused(s: CertServer, code: string, request: string | [string[], string[]], extra: Partial<Context> = {}): Promise<Answer> {
    const files = () => [snapshot(s.l.data).filter((f) => !/inventory\.db/.test(String((f as unknown[])[0]))), snapshot(s.l.ca)];
    const before = files(), state = existsSync(s.l.webStateFile) ? webState(s.l) : null;
    s.calls.length = 0;
    const said = await ask(s, request, extra);
    assert.deepEqual([said.result, said.code, said.stopped], ['refused', code, false], `${JSON.stringify(request)}: ${said.message}`);
    assert.deepEqual([appCalls(s), files()], [[], before], code);
    assert.deepEqual(existsSync(s.l.webStateFile) ? webState(s.l) : null, state, 'the lock was not taken');
    return said;
}

/**
 * systemctl that does something at the nth look of the updater at the server: the second one comes with the lock held, the third one is that of the
 * switch. Each asks twice for the app's environment: whether a proxy is before it, and whether its database is named there.
 */
export const atLook = (s: CertServer, n: number, act: () => void): Systemctl => {
    let looks = 0;
    return async (...args) => {
        if (args.includes('Environment') && ++looks === 2 * n - 1) act();
        return await s.sc(...args);
    };
};
