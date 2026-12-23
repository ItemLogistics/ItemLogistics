// Helpers of the tunnel tests (tunnel-*.test.ts, #65 step 12f): the tunnels of a server on a database and a data folder of
// their own, with short times and stand-ins for cloudflared, ssh and ssh-keygen. Nothing leaves this computer: the
// services are on 127.0.0.1, and the name lookups are answered here.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { TestContext } from 'node:test';
import type { TunnelState, TunnelStatus } from '../src/hosting/host-state.ts';
import { openTunnels, type TunnelHost, type TunnelHostOptions } from '../src/hosting/tunnel/manager.ts';
import { TIMES, type TunnelTimes } from '../src/hosting/tunnel/start.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { createNames, type Ask } from '../src/lib/outbound/names.ts';
import type { LogLine } from './front-call-helpers.ts';
import { until } from './notify-helpers.ts';
import { signinDb } from './signin-helpers.ts';

/** Long enough for a stand-in on a busy machine; a test that waits for the end of one makes it short. */
export const SHORT: TunnelTimes = { ...TIMES, address: 20_000, named: 300, ssh: 20_000, silence: 20_000, ask: 20_000, retries: [10, 20, 30, 40], pause: 10, longestPause: 200, connect: 20_000 };

export const DEMO = 'https://demo-test.trycloudflare.com';

/** Writes a program (a shell script). */
export function standIn(file: string, script: string): string {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `#!/bin/sh\n${script}\n`);
    chmodSync(file, 0o755);
    return file;
}

export interface TestTunnels {
    readonly host: TunnelHost;
    readonly file: string;
    readonly data: string;
    /** The first folder of the programs' PATH */
    readonly bin: string;
    readonly lines: LogLine[];
    readonly lookups: string[];
    is(state: TunnelState): Promise<TunnelStatus>;
}

export function testTunnels(t: TestContext, o: { times?: Partial<TunnelTimes>; services?: TunnelHostOptions['services']; port?: number;
    ask?: Ask; outbound?: TunnelHostOptions['outbound']; env?: Record<string, string> } = {}): TestTunnels {
    const file = signinDb(t), data = dirname(file), bin = join(data, 'bin');
    const lines: LogLine[] = [], lookups: string[] = [];
    const ask: Ask = o.ask ?? ((_host, done) => void setTimeout(done, 5, null, [{ address: '127.0.0.1', family: 4 }]));
    const host = openTunnels({
        app: { version: 'dev', repository: '', proxy: { enabled: false, redirectToTls: false }, httpPort: o.port ?? 5077, supervised: false },
        db: dbAccess(file), dataDir: data, env: { PATH: `${bin}:${process.env['PATH']}`, HOME: data, NOTIFY_SOCKET: '/run/none', SECRET: 'not-for-programs', ...o.env },
        log: (level, msg, fields = {}) => void lines.push({ level, msg, fields }), outbound: o.outbound ?? 'any',
        times: { ...SHORT, ...o.times }, services: o.services ?? { cloudflared: 'http://127.0.0.1:9/none', localtunnel: 'http://127.0.0.1:9/' },
        names: createNames((name, done) => {
            lookups.push(name);
            ask(name, done);
        }),
    });
    t.after(() => host.stopTunnel());
    return {
        host, file, data, bin, lines, lookups,
        async is(state) {
            await until(() => host.tunnel().state === state, 20_000);
            const now = host.tunnel();
            if (now.state !== state) throw new Error(`${now.state} instead of ${state}: ${now.error}`);
            return now;
        },
    };
}

/** Whether the process still runs; one that ended may stay as a zombie where nothing collects it (a CI container). */
export function runs(pid: number): boolean {
    try {
        return !/^State:\s*[ZX]/m.test(readFileSync(`/proc/${pid}/status`, 'utf8'));
    } catch {
        return false;
    }
}

/** The process ids a stand-in has written, one a line, once there are as many as wanted. */
export async function pidsIn(file: string, wanted: number): Promise<number[]> {
    const pids = (): number[] => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').slice(0, -1).map(Number) : []);
    await until(() => pids().length >= wanted, 20_000);
    if (pids().length < wanted) throw new Error(`${pids().length} of ${wanted} processes in ${file}`);
    return pids();
}

export async function gone(pids: readonly number[]): Promise<void> {
    await until(() => !pids.some(runs));
    const left = pids.filter(runs);
    if (left.length > 0) throw new Error(`still running: ${left.join()}`);
}
