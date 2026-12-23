// Tells systemd that the server is ready (#65 step 12, PR 12g), once its ports are open. The unit has Type=notify: until
// then it counts as starting, and who started it waits. Node cannot send the message itself, so the program
// systemd-notify, which every system with systemd has, does it (the unit has NotifyAccess=all).
//
// If it does not get through, the server ends with 1: systemd would wait 15 minutes for the message, an update would take
// that for a start that failed and put the data of before back, and what was booked in these minutes would be gone. With
// the exit it knows within seconds.
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { errorText } from '../log.ts';
import type { Log } from '../signin/store.ts';

const TRIES = 3;
const TOTAL_MS = 10_000;
/** Longer than the 5 s systemd-notify itself waits until systemd has read the message. */
const TRY_MS = 5_500;
const PAUSE_MS = 500;

/** One call; null, or why it did not work. It has nothing of this process's environment but what it needs. */
function send(socket: string, path: string, timeoutMs: number): Promise<string | null> {
    return new Promise((resolve) => {
        const child = spawn('systemd-notify', ['--ready'], { env: { PATH: path, NOTIFY_SOCKET: socket }, stdio: ['ignore', 'ignore', 'inherit'] });
        let late = false;
        const timer = setTimeout(() => {
            late = true;
            child.kill('SIGKILL');
        }, timeoutMs);
        const done = (result: string | null): void => {
            clearTimeout(timer);
            resolve(result);
        };
        child.once('error', (error) => done(errorText(error)));
        child.once('exit', (code, signal) => done(code === 0 ? null
            : late ? `no answer within ${Math.round(timeoutMs)} ms` : `it ended with ${code === null ? signal : `exit code ${code}`}`));
    });
}

export interface Times {
    readonly totalMs: number;
    readonly tryMs: number;
    readonly pauseMs: number;
}

/** Sends the message; false when it did not get through, with an error line. */
export type Ready = () => Promise<boolean>;

/**
 * Takes NOTIFY_SOCKET out of the environment, so that no other program this one starts can report to systemd, and gives the
 * function that sends the message. Without the variable systemd did not start this process and waits for nothing: true.
 */
export function readyMessage(env: Record<string, string | undefined>, log: Log,
    { totalMs, tryMs, pauseMs }: Times = { totalMs: TOTAL_MS, tryMs: TRY_MS, pauseMs: PAUSE_MS }): Ready {
    const socket = env['NOTIFY_SOCKET'];
    delete env['NOTIFY_SOCKET'];
    if (!socket) return () => Promise.resolve(true);
    return async () => {
        const until = performance.now() + totalMs;
        let failed: string | null = null;
        let tries = 0;
        while (tries < TRIES) {
            const left = until - performance.now();
            if (left <= 0) break;
            tries++;
            failed = await send(socket, env['PATH'] ?? '/usr/bin:/bin', Math.min(left, tryMs));
            if (failed === null) return true;
            if (tries < TRIES) await sleep(Math.min(pauseMs, Math.max(0, until - performance.now())));
        }
        log('error', 'systemd could not be told that the server is ready, so the server ends', { tries, error: failed });
        return false;
    };
}
