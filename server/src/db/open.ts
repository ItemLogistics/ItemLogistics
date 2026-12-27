// Opens the database of the server, whichever it is (#50): the SQLite file, or a connection to PostgreSQL, which connectTo has made ready
// before. Both are a Db (db.ts), and close() gives back what openDb gave.
import type { Db, OpenOptions } from './db.ts';
import { placeAt, placeText, type At, type PostgresPlace } from './place.ts';
import { Postgres } from './postgres/client.ts';
import { openDb as openFile } from './sqlite.ts';

/** The servers of this process with their connections, by placeText: the app has one, a test can have several */
const servers = new Map<string, Postgres>();

/** Makes openDb ready for this PostgreSQL, with its password. Nothing is opened yet. Its close() ends every connection. */
export function connectTo(place: PostgresPlace, password: string | null): Postgres {
    const name = placeText(place), server = new Postgres(place, password);
    servers.get(name)?.close();
    servers.set(name, server);
    return server;
}

function serverAt(place: PostgresPlace): Postgres {
    const server = servers.get(placeText(place));
    if (server === undefined) throw new Error(`${placeText(place)}: connectTo comes first`);
    return server;
}

export function openDb(at: At, options: OpenOptions = {}): Db {
    const place = placeAt(at);
    return place.kind === 'sqlite' ? openFile(place.file, options) : serverAt(place).open(options);
}

/**
 * Runs work on a connection that only reads, on which it may wait for something else between its reads. With PostgreSQL some connections stay
 * free for openDb, so work can have to wait for its turn, up to 10 s; not inside of itself (postgres/client.ts paged).
 */
export async function readWaiting<T>(at: At, timeoutMs: number, work: (db: Db) => Promise<T>): Promise<T> {
    const place = placeAt(at);
    if (place.kind === 'postgres') return serverAt(place).paged(work, { timeoutMs });
    const db = openFile(place.file, { readOnly: true, timeoutMs });
    try {
        return await work(db);
    } finally {
        db.close();
    }
}
