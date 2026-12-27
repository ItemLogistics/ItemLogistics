// The end of `server.mjs start` (#65 step 12, PR 12b-1), after a signal or an error nobody caught.
//
// process.exit() waits for a name lookup that hangs, and nothing can cancel one: an aborted fetch leaves it behind. A
// server whose name server does not answer would stay until systemd kills it, a minute and a half later. So the last step
// ends the process with SIGKILL when a lookup is still open; the unit counts that as a success (SuccessExitStatus).
//
// When PostgreSQL goes away (#50) the server ends with 1 and systemd starts it again; the start then waits for the database (waiting.ts).
// There is so only one way back, and it is the one of every start.
import type { Listeners } from '../hosting/listen.ts';
import { errorText } from '../log.ts';
import type { Log } from '../signin/store.ts';
import type { Parts } from '../start-parts.ts';

const STOP_TIMEOUT_MS = 5_000;
/** Requests are short: what is still open after this is cut, a client that sent only half of its request among them. */
const GRACE_MS = 500;

/** The last step: ends the process with the code, or at once while a name lookup is open. */
export function endProcess(code: number, resources: () => readonly string[] = () => process.getActiveResourcesInfo()): void {
    if (resources().includes('GetAddrInfoReqWrap')) process.kill(process.pid, 'SIGKILL');
    process.exit(code);
}

export interface Running {
    readonly listeners: Pick<Listeners, 'close' | 'closeIdleConnections' | 'closeAllConnections'>;
    readonly parts: Pick<Parts, 'stop' | 'ended'>;
    /** Closes the connection that was held open (lib/db-access.ts holdOpen) */
    closeDatabase(): void;
}

/** Takes no new request, keeps the results of the sends that ended, closes the ports and the database; then the process. */
export async function stopServer({ listeners, parts, closeDatabase }: Running, reason: string, log: Log,
    end: (code: number) => void = endProcess): Promise<void> {
    log('info', 'stopping', { reason });
    const late = setTimeout(() => {
        log('error', `not stopped within ${STOP_TIMEOUT_MS} ms`);
        end(1);
    }, STOP_TIMEOUT_MS);
    const closed = listeners.close();
    parts.stop();
    listeners.closeIdleConnections();
    const cut = setTimeout(() => listeners.closeAllConnections(), GRACE_MS);
    await closed;
    clearTimeout(cut);
    clearTimeout(late);
    // What the last requests wrote after the stop of the parts
    parts.ended();
    // The other connections live only as long as their work, so this is the last one
    try {
        closeDatabase();
    } catch (error) {
        log('error', 'the database could not be closed', { error: errorText(error) });
    }
    log('info', 'stopped');
    end(0);
}

/** How long the results of the sends that ended are tried to be saved on a new connection. */
const RESULTS_MS = 2_000;

/**
 * The connection that holds the server's lock broke. Another server can have the database from now on, so nothing more is written but the results of
 * the sends that ended, whose rows only this server can finish: they are tried once, on a new connection, or those messages go out again. Open
 * requests get 503. database: its connections (db/postgres/client.ts).
 */
export async function endWithoutDatabase({ listeners, parts }: Omit<Running, 'parts' | 'closeDatabase'> & { readonly parts: Pick<Parts, 'lost'> }, database: { cut(forGood: boolean): void },
    log: Log, end: (code: number) => void = endProcess): Promise<void> {
    log('error', 'the connection to the database broke: the server ends, and the next start waits for the database', { event: 'database-lost' });
    const late = setTimeout(() => end(1), STOP_TIMEOUT_MS);
    database.cut(false);
    parts.lost(performance.now() + RESULTS_MS);
    database.cut(true);
    const closed = listeners.close();
    listeners.closeIdleConnections();
    const cut = setTimeout(() => listeners.closeAllConnections(), GRACE_MS);
    await closed;
    clearTimeout(cut);
    clearTimeout(late);
    log('info', 'stopped');
    end(1);
}

/** An error nobody caught ends the server: one line with the place, never the whole stack. systemd starts it again. */
export function crash(error: unknown, origin: string, log: Log, end: (code: number) => void = endProcess): void {
    const at = error instanceof Error ? error.stack?.split('\n').find((line) => line.startsWith('    at '))?.trim() : undefined;
    log('error', 'the server ends after an error nobody caught', { origin, error: errorText(error), at: at ?? null });
    end(1);
}
