// The programs of the tunnels, cloudflared and ssh (#65 step 12, PR 12f): each in a process group of its own, so that it
// ends with everything it started, when the tunnel is stopped and when this server ends. It gets a small environment; a secret
// goes there, never into the arguments. Its output is read to its end: a program whose output nobody reads stands still once
// the pipe is full.
import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';

type Env = Readonly<Record<string, string | undefined>>;

/** What the programs may know: the proxy variables are those useProxy (lib/outbound/proxy.ts) leaves. */
const PASSED = ['PATH', 'HOME', 'LANG', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY'];

export const smallEnvironment = (env: Env): Record<string, string> =>
    Object.fromEntries(PASSED.flatMap((name) => (env[name] === undefined ? [] : [[name, env[name]]])));

/** Where a program of the system is: in PATH, else in the usual folders; null: nowhere. */
export function findProgram(name: string, env: Env): string | null {
    for (const folder of [...(env['PATH'] ?? '').split(':').filter((f) => isAbsolute(f)), '/usr/bin', '/bin', '/usr/local/bin']) {
        const file = join(folder, name);
        if (statSync(file, { throwIfNoEntry: false })?.isFile()) return file;
    }
    return null;
}

export interface ProgramOptions {
    readonly env: Record<string, string>;
    /** Ends the program, and does not let it start once it has come */
    readonly signal: AbortSignal;
    readonly onLine?: (line: string, from: 'out' | 'err') => void;
}

/** Starts a program; the promise is its exit code, or null after a signal, once every line has been read. It rejects when there is no such program. */
export function runProgram(file: string, args: readonly string[], { env, signal, onLine = () => {} }: ProgramOptions): Promise<number | null> {
    signal.throwIfAborted();
    const child = spawn(file, args, { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const end = (): void => {
        try {
            if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
        } catch {
            // nothing of the group is left
        }
    };
    signal.addEventListener('abort', end, { once: true });
    process.once('exit', end);
    createInterface({ input: child.stdout }).on('line', (line) => onLine(line, 'out'));
    createInterface({ input: child.stderr }).on('line', (line) => onLine(line, 'err'));
    return new Promise((resolve, reject) => {
        const over = (): void => {
            signal.removeEventListener('abort', end);
            process.removeListener('exit', end);
        };
        child.once('error', (error) => {
            over();
            reject(error);
        });
        child.once('exit', () => {
            // What it started and left behind
            end();
            over();
        });
        child.once('close', (code) => resolve(code));
    });
}
