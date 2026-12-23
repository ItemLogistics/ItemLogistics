// The migrate command as `start` runs it before anything opens the database (#65 step 12, PR 12b-1; NodeMigrate.cs): a
// process of its own, so that a crash in SQLite is one clear line and the event loop stays free for a signal.
//   node --disable-sigusr1 <server file> migrate --db <file>
// Its JSON lines go to this server's log at their level (migrate-cli.ts).
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { Level } from '../log.ts';
import { errorText } from '../log.ts';
import type { Log } from '../signin/store.ts';

const LEVELS: ReadonlySet<string> = new Set(['debug', 'info', 'warn', 'error']);
type Value = string | number | boolean | null;
const isValue = (v: unknown): v is Value => v === null || ['string', 'number', 'boolean'].includes(typeof v);

/** One line of migrate written to the log again; the reason when it says why nothing was done. */
function relay(line: string, log: Log): string | null {
    let parsed: unknown;
    try {
        parsed = JSON.parse(line);
    } catch {
        parsed = null;
    }
    if (typeof parsed !== 'object' || parsed === null) {
        log('info', line);
        return null;
    }
    const { time: _time, level, msg, ...rest } = parsed as Record<string, unknown>;
    const fields = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, isValue(v) ? v : JSON.stringify(v)]));
    log(LEVELS.has(String(level)) ? level as Level : 'info', String(msg), fields);
    return (fields['event'] === 'refused' || fields['event'] === 'usage') && typeof fields['reason'] === 'string' ? fields['reason'] : null;
}

export interface MigrateOptions {
    /** The server file, main.ts or server.mjs */
    readonly entry: string;
    readonly db: string;
    readonly log: Log;
    readonly timeoutMs?: number;
    /** Ends the command: the server is stopped while it still starts */
    readonly signal?: AbortSignal;
}

/** Brings the database up to date; null, or the reason why it is not ready. */
export function runMigrate({ entry, db, log, timeoutMs = 10 * 60_000, signal }: MigrateOptions): Promise<string | null> {
    const { NOTIFY_SOCKET: _socket, ...env } = process.env;
    return new Promise((resolve) => {
        const child = spawn(process.execPath, ['--disable-sigusr1', entry, 'migrate', '--db', db], { env, stdio: ['ignore', 'pipe', 'pipe'] });
        let reason: string | null = null;
        let late = false;
        createInterface({ input: child.stdout }).on('line', (line) => void (reason = relay(line, log) ?? reason));
        createInterface({ input: child.stderr }).on('line', (line) => log('warn', line));
        const timer = setTimeout(() => {
            late = true;
            child.kill('SIGKILL');
        }, timeoutMs);
        const end = (): void => void child.kill('SIGTERM');
        signal?.addEventListener('abort', end, { once: true });
        const done = (result: string | null): void => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', end);
            resolve(result);
        };
        child.once('error', (error) => done(`migrate could not be started: ${errorText(error)}`));
        // close, not exit: every line has been read then
        child.once('close', (code, killed) => done(code === 0 ? null
            : late ? `migrate did not end within ${timeoutMs / 60_000} minutes and was stopped; what it committed stays`
                : reason ?? `migrate ended with ${code === null ? killed : `exit code ${code}`}`));
    });
}
