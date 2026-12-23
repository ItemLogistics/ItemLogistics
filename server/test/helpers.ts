// Starts the server as a child process the way the .NET app will: key as the first stdin line, JSON lines on stdout.

import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { clearTimeout as clearLimit, setTimeout as setLimit } from 'node:timers';
import { portsToTry } from './ports.ts';

export interface Ready {
    event: 'ready';
    hostname: string;
    port: number;
    pid: number;
}

export interface Exit {
    code: number | null;
    signal: NodeJS.Signals | null;
}

export interface Running {
    readonly child: ChildProcess;
    readonly ready: Promise<Ready>;
    readonly exited: Promise<Exit>;
    // Everything the process wrote so far, stdout and stderr.
    stdout(): string;
    stderr(): string;
    // The stdout lines, each parsed as JSON.
    lines(): Record<string, unknown>[];
    // Stops the process by its pid if it still runs.
    kill(): void;
}

export interface StartOptions {
    // The first stdin line; null writes nothing. Default: a new random key.
    key?: string | null;
    // Default: "\n". The .NET app on Windows may write "\r\n".
    newline?: string;
    env?: Record<string, string>;
    args?: string[];
}

// How long a server may take until it is ready or has ended. `start` needs about 1 s of CPU time (two Node starts one after
// the other, and every migration), but on a machine with many builds side by side it waited over a minute to get it.
export const START_MS = 180_000;
// How long a test waits for something that has to come. It proves nothing: it only ends the wait for what never comes, and is
// long because a busy machine may stand still for seconds.
export const PATIENT_MS = 60_000;

export const newKey = (): string => randomBytes(32).toString('base64url');

export function start(entry: string, options: StartOptions = {}): Running {
    const env: Record<string, string | undefined> = { ...process.env, ...options.env };
    for (const name of ['ITEMLOGISTICS_NODE_PORT', 'ITEMLOGISTICS_NODE_TEXTS', 'ITEMLOGISTICS_NODE_WEBROOT', 'ITEMLOGISTICS_NODE_CLEANUP_MS', 'ITEMLOGISTICS_NODE_NOTIFY_MS', 'ITEMLOGISTICS_NODE_NOTIFY_TIMEOUT_MS', 'ITEMLOGISTICS_NODE_LOOKUP_MS', 'ITEMLOGISTICS_NODE_OUTBOUND', 'ITEMLOGISTICS_NODE_REQUEST_MS'])
        if (!options.env || !(name in options.env)) delete env[name];
    const child = spawn(process.execPath, [entry, ...(options.args ?? ['serve'])], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8').on('data', (s: string) => (out += s));
    child.stderr.setEncoding('utf8').on('data', (s: string) => (err += s));
    child.stdin.on('error', () => {}); // the process may already be gone
    const key = options.key === undefined ? newKey() : options.key;
    if (key !== null) child.stdin.write(key + (options.newline ?? '\n'));

    const exited = new Promise<Exit>((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));
    const lines = (): Record<string, unknown>[] =>
        out.split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as Record<string, unknown>);
    const ready = new Promise<Ready>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`no ready line within ${START_MS / 1000} s\n${out}${err}`)), START_MS);
        const check = (): void => {
            const line = out.split('\n').find((l) => l.includes('"event":"ready"'));
            if (line === undefined) return;
            clearTimeout(timer);
            resolve(JSON.parse(line) as Ready);
        };
        child.stdout.on('data', check);
        void exited.then((e) => {
            clearTimeout(timer);
            reject(new Error(`exited before ready (${e.code ?? e.signal})\n${out}${err}`));
        });
    });
    ready.catch(() => {});
    return {
        child,
        ready,
        exited,
        stdout: () => out,
        stderr: () => err,
        lines,
        kill: () => {
            if (child.exitCode === null && child.signalCode === null && child.pid !== undefined) process.kill(child.pid, 'SIGKILL');
        },
    };
}

// Resolves with the exit, or rejects when the process is still running after ms.
export function exitWithin(running: Running, ms = START_MS): Promise<Exit> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`still running after ${ms} ms`)), ms);
        void running.exited.then((e) => {
            clearTimeout(timer);
            resolve(e);
        });
    });
}

// How long each run took, in ms: up to `tries` of them, ending with the first below `below`. A machine that stands still makes one
// of them slower; what waits too long by itself does so every time.
export async function timed(below: number, run: () => unknown, tries = 3): Promise<number[]> {
    const took: number[] = [];
    do {
        const began = performance.now();
        await run();
        took.push(performance.now() - began);
    } while (took.length < tries && took.at(-1)! >= below);
    return took;
}

// Runs a whole measurement again when it fails, up to `tries` times, and fails as the last one does. A machine that stands still
// spoils the one it hits; what is too slow by itself fails every time. For a test in which so much is measured at once that no
// single wait can be tried again (timed).
export async function measured(t: { diagnostic(text: string): void }, run: () => Promise<void>, tries = 3): Promise<void> {
    for (let n = 1; ; n++) {
        try {
            return await run();
        } catch (error) {
            if (n >= tries) throw error;
            t.diagnostic(`measured again, as try ${n} failed: ${(error as Error).message}`);
        }
    }
}

// Waits for a step that has to come before `whole` ends; an error when `whole` ends without it, or when neither comes. The
// timer is the module's own, so a test that watches the global ones (noteTimers) does not see it.
export async function reachedBefore(step: Promise<unknown>, whole: Promise<unknown>, ms = PATIENT_MS): Promise<void> {
    let limit: NodeJS.Timeout | undefined;
    try {
        await Promise.race([
            step,
            whole.then(() => Promise.reject(new Error('it ended without the step'))),
            new Promise((_, reject) => (limit = setLimit(() => reject(new Error(`the step did not come within ${ms} ms`)), ms))),
        ]);
    } finally {
        clearLimit(limit);
    }
}

// How long this thread computes from now on, in ms: what it does itself, not what it waits while the machine stands still.
export function computing(): () => number {
    const before = process.threadCpuUsage();
    return () => {
        const { user, system } = process.threadCpuUsage(before);
        return (user + system) / 1000;
    };
}

const given = new Set<number>();
const opens = (port: number): Promise<boolean> => new Promise((resolve) => {
    const probe = createServer().once('error', () => resolve(false)).listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
});

// A port that nothing listens on now, never the same one twice. The system does not hand it out for port 0 either (ports.ts), so
// it is still free when a slow start comes to open it.
export async function freePort(): Promise<number> {
    for (const port of portsToTry()) {
        if (given.has(port) || !await opens(port)) continue;
        given.add(port);
        return port;
    }
    throw new Error('no free port');
}
