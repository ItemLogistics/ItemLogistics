// The commands of this server that a restore and a backup run as child processes (#65 step 11): with an argument list, never
// through a shell, and with a time limit. stdin is a pipe that stays open: it ends with this process, and a restore then
// ends at once, also in the middle of its copy (command.ts). Every line a command writes goes to the log.
import { spawn as spawnProcess, type ChildProcess } from 'node:child_process';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import type { Fields } from '../log.ts';
import type { Log } from './copy.ts';

export interface Line {
    readonly event?: string;
    readonly reason?: string;
    readonly code?: string;
    readonly [field: string]: unknown;
}

export interface Ran {
    /** The exit code; null when the process was killed or could not be started */
    readonly code: number | null;
    readonly timedOut: boolean;
    readonly lines: readonly Line[];
}

export type Spawn = (args: readonly string[], env: NodeJS.ProcessEnv) => ChildProcess;
/** Runs one command; folder: where SQLite puts its temporary files; ms: after that it is killed. */
export type Run = (args: readonly string[], folder: string, ms: number) => Promise<Ran>;

const HERE = fileURLToPath(import.meta.url);
/** server.mjs, which this file is a part of when it is built, else main.ts */
const ENTRY = HERE.endsWith('children.ts') ? join(dirname(HERE), '..', 'main.ts') : HERE;

export const spawnServer: Spawn = (args, env) => spawnProcess(process.execPath, ['--disable-sigusr1', ENTRY, ...args], { env, stdio: ['pipe', 'pipe', 'pipe'] });

function parse(text: string): Line | null {
    try {
        const line: unknown = JSON.parse(text);
        return typeof line === 'object' && line !== null && !Array.isArray(line) ? (line as Line) : null;
    } catch {
        return null;
    }
}

const isLevel = (level: unknown): level is 'info' | 'warn' | 'error' => level === 'info' || level === 'warn' || level === 'error';

export function runner(log: Log, spawn: Spawn = spawnServer): Run {
    return (args, folder, ms) => new Promise<Ran>((resolve) => {
        const lines: Line[] = [];
        const command = args[0]!;
        let timedOut = false;
        const child = spawn(args, { ...process.env, SQLITE_TMPDIR: folder });
        const limit = setTimeout(() => {
            timedOut = true;
            log('error', `${command} did not end in time and was stopped`, { event: 'restore-child-limit', command, ms });
            child.kill('SIGKILL');
        }, ms);
        let failed = false;
        child.once('error', (error) => {
            failed = true;
            log('error', `${command} could not be started`, { event: 'restore-child', error: error.message });
            // With too many open files it has no pipes, and no 'close' follows
            if (child.pid !== undefined) return;
            clearTimeout(limit);
            resolve({ code: null, timedOut, lines });
        });
        if (child.stdin == null) return;
        child.stdin.on('error', () => {}); // it has ended
        createInterface({ input: child.stdout! }).on('line', (text) => {
            const line = parse(text);
            if (line === null) return log('warn', `${command}: ${text}`);
            lines.push(line);
            const { time: _time, level, msg, ...fields } = line;
            log(isLevel(level) ? level : 'info', `${command}: ${String(msg)}`, fields as Fields);
        });
        createInterface({ input: child.stderr! }).on('line', (text) => log('warn', `${command}: ${text}`));
        // After it: the process is gone and all it wrote is read
        child.once('close', (code) => {
            clearTimeout(limit);
            resolve({ code: failed ? null : code, timedOut, lines });
        });
    });
}
