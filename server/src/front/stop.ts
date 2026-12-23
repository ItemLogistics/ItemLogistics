// The end of `server.mjs start` (#65 step 12, PR 12b-1), after a signal or an error nobody caught.
//
// process.exit() waits for a name lookup that hangs, and nothing can cancel one: an aborted fetch leaves it behind. A
// server whose name server does not answer would stay until systemd kills it, a minute and a half later. So the last step
// ends the process with SIGKILL when a lookup is still open; the unit counts that as a success (SuccessExitStatus).
import type { Listeners } from '../hosting/listen.ts';
import { errorText } from '../log.ts';
import type { Log } from '../signin/store.ts';
import type { Parts } from '../start-parts.ts';

const STOP_TIMEOUT_MS = 5_000;
/** Requests are short: what is still open after this is cut, a client that sent only half of its request among them. */
const GRACE_MS = 500;

/**
 * The last step: ends the process with the code, or at once while a name lookup is open. Then too the handlers of 'exit' run:
 * they end the program of a tunnel (hosting/tunnel/program.ts), which would go on without this server.
 */
export function endProcess(code: number, resources: () => readonly string[] = () => process.getActiveResourcesInfo()): void {
    if (resources().includes('GetAddrInfoReqWrap')) {
        process.emit('exit', code);
        process.kill(process.pid, 'SIGKILL');
    }
    process.exit(code);
}

export interface Running {
    readonly listeners: Pick<Listeners, 'close' | 'closeIdleConnections' | 'closeAllConnections'>;
    readonly parts: Pick<Parts, 'stop'>;
    stopTunnel(): Promise<void>;
    /** Closes the connection that was held open (lib/db-access.ts holdOpen) */
    closeDatabase(): void;
}

/** Takes no new request, keeps the results of the sends that ended, ends the tunnel, closes the ports and the database; then the process. */
export async function stopServer({ listeners, parts, stopTunnel, closeDatabase }: Running, reason: string, log: Log,
    end: (code: number) => void = endProcess): Promise<void> {
    log('info', 'stopping', { reason });
    const late = setTimeout(() => {
        log('error', `not stopped within ${STOP_TIMEOUT_MS} ms`);
        end(1);
    }, STOP_TIMEOUT_MS);
    const closed = listeners.close();
    parts.stop();
    const tunnel = stopTunnel().catch((error: unknown) => log('error', 'the tunnel could not be stopped', { error: errorText(error) }));
    listeners.closeIdleConnections();
    const cut = setTimeout(() => listeners.closeAllConnections(), GRACE_MS);
    await Promise.all([closed, tunnel]);
    clearTimeout(cut);
    clearTimeout(late);
    // The other connections live only as long as their work, so this is the last one
    try {
        closeDatabase();
    } catch (error) {
        log('error', 'the database could not be closed', { error: errorText(error) });
    }
    log('info', 'stopped');
    end(0);
}

/** An error nobody caught ends the server: one line with the place, never the whole stack. systemd starts it again. */
export function crash(error: unknown, origin: string, log: Log, end: (code: number) => void = endProcess): void {
    const at = error instanceof Error ? error.stack?.split('\n').find((line) => line.startsWith('    at '))?.trim() : undefined;
    log('error', 'the server ends after an error nobody caught', { origin, error: errorText(error), at: at ?? null });
    end(1);
}
