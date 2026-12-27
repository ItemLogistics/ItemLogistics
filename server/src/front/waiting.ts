// The start with PostgreSQL before anything else is done with it (#50): it waits until the database answers, for example after a power cut when
// PostgreSQL starts more slowly, and takes the lock that keeps a second server out (db/postgres/server-lock.ts). An update whose database is away
// for a moment waits here as well, and does not fail.
//
// As soon as it has to wait, every page on the plain port answers 503 with a sentence, and /health too. HTTPS is not open yet, as its settings
// are in the database. What only a person can put right, such as a wrong password, is not waited for: the start ends and says why.
import { connect } from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { placeText, type PostgresPlace } from '../db/place.ts';
import type { Postgres } from '../db/postgres/client.ts';
import { ConnectError, passes, reasonOf } from '../db/postgres/errors.ts';
import { ServerLock } from '../db/postgres/server-lock.ts';
import { openListeners, type Listeners } from '../hosting/listen.ts';
import { AWAY } from '../lib/db-access.ts';
import { errorText } from '../log.ts';
import type { Texts } from '../modules/texts/catalog.ts';
import type { Log } from '../signin/store.ts';
import { healthAnswer } from './health.ts';
import { withSafeHeaders } from './pipeline.ts';
import { decodedPath, notNowAnswer } from './visitor.ts';

/** The pauses between two tries, how long the lock of another server is waited for, and how long the first answer of the computer. */
const TIMES = { retryMs: 5_000, lockMs: 60_000, lockRetryMs: 1_000, knockMs: 5_000 };

export interface WaitOptions {
    readonly server: Postgres;
    readonly port: number;
    readonly texts: Texts;
    readonly log: Log;
    /** The tests give shorter ones. */
    readonly times?: Partial<typeof TIMES>;
}

export interface Reached {
    readonly lock: ServerLock;
    /** Closes the port, so that the server can open it; does nothing when there was no wait. */
    endPage(): Promise<void>;
}

/** Asks whether anything answers there, with the event loop free: the first statement would hold it up for as long as nothing does. */
function knock(place: PostgresPlace, ms: number): Promise<void> {
    return new Promise((resolve, reject) => {
        const socket = connect(place.host.startsWith('/') ? { path: join(place.host, `.s.PGSQL.${place.port}`) } : { host: place.host, port: place.port });
        const no = (code: string): void => {
            socket.destroy();
            reject(new ConnectError(code, `${placeText(place)} cannot be used: ${reasonOf(code)}`));
        };
        socket.setTimeout(ms, () => no('ETIMEDOUT')).on('error', (error: NodeJS.ErrnoException) => no(error.code ?? '')).once('connect', () => {
            socket.destroy();
            resolve();
        });
    });
}

const openPage = (port: number, texts: Texts, log: Log): Promise<Listeners> => openListeners((request, { incoming }) => {
    const path = (incoming.url ?? '').split('?', 1)[0]!;
    return withSafeHeaders(decodedPath(path).toLowerCase() === '/health' ? healthAnswer(false) : notNowAnswer(texts, path, request.headers, AWAY));
}, { httpPort: port }, log);

/** Waits for the database and the lock. Throws when waiting does not help, when another server keeps the lock, and when the port cannot be opened. */
export async function reachDatabase({ server, port, texts, log, times }: WaitOptions): Promise<Reached> {
    const { retryMs, lockMs, lockRetryMs, knockMs } = { ...TIMES, ...times }, lock = new ServerLock(server), db = placeText(server.place);
    const page: { open?: Listeners } = {};
    let said = '', taken: number | null = null;
    /** One line for each reason, not one for each try */
    const wait = async (why: string, text: string, ms: number): Promise<void> => {
        if (why !== said) log('warn', text, { event: 'database-waiting', db, reason: said = why });
        page.open ??= await openPage(port, texts, log);
        await sleep(ms);
    };
    const endPage = async (): Promise<void> => {
        const closed = page.open?.close();
        page.open?.closeAllConnections();
        await closed;
    };
    try {
        for (;;) {
            let mine: boolean;
            try {
                await knock(server.place, knockMs);
                mine = lock.take();
            } catch (error) {
                if (!passes(error)) throw error;
                taken = null;
                await wait(errorText(error), 'the database cannot be reached: the start waits for it', retryMs);
                continue;
            }
            if (mine) break;
            taken ??= performance.now();
            if (performance.now() - taken >= lockMs) throw new Error(`another ItemLogistics server uses ${db}`);
            await wait('another server holds its lock', `another ItemLogistics server uses the database, or one that was cut off did: the start waits for up to ${lockMs / 1000} s`, lockRetryMs);
        }
    } catch (error) {
        await endPage();
        throw error;
    }
    if (said !== '') log('info', 'the database can be used: the start goes on', { event: 'database-reached', db });
    return { lock, endPage };
}
