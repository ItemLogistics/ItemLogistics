// Opens the database of the server, whichever it is (#50): the SQLite file, or a connection to PostgreSQL, which connectTo has made ready
// before. Both are a Db (db.ts), and close() gives back what openDb gave.
import type { Db, OpenOptions } from './db.ts';
import { placeAt, placeText, type At, type PostgresPlace } from './place.ts';
import { Postgres } from './postgres/client.ts';
import { openDb as openFile } from './sqlite.ts';

/** The one server of this process, with its connections */
let server: Postgres | null = null;

/** Says which PostgreSQL openDb means and with which password. Nothing is opened yet. Its close() ends every connection. */
export function connectTo(place: PostgresPlace, password: string | null): Postgres {
    if (server !== null) server.close();
    return server = new Postgres(place, password);
}

export function openDb(at: At, options: OpenOptions = {}): Db {
    const place = placeAt(at);
    if (place.kind === 'sqlite') return openFile(place.file, options);
    if (server === null || placeText(server.place) !== placeText(place)) throw new Error(`${placeText(place)}: connectTo comes first`);
    return server.open(options);
}
