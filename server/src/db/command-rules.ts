// What the commands on a server (server.mjs migrate, notify, audit) ask about their database, whichever it is (#50). With --db it is that
// SQLite file, else the PostgreSQL database of the environment, which `itemlogistics-server` gives them as systemd gives it to the app.
import { statSync } from 'node:fs';
import { dirname } from 'node:path';
import { DATABASE, readPlace, type Place } from './place.ts';

type Env = Readonly<Record<string, string | undefined>>;

/** The database a command is for; null when neither --db nor the environment names one. An address that is none throws a PlaceError. */
export function commandPlace(file: string | undefined, env: Env): Place | null {
    const place: Place = file === undefined ? readPlace(env, '') : { kind: 'sqlite', file };
    return place.kind === 'sqlite' && place.file === '' ? null : place;
}

/** A line for somebody who names a file on a server whose data is in PostgreSQL; else null. The address is not in it. */
export const notOfTheApp = (file: string, env: Env): string | null =>
    ((env[DATABASE]?.trim() ?? '') === '' ? null : `${file} is not the database of the app: ${DATABASE} names another one, which is used without --db`);

/**
 * Why root may not run it, else null. What it writes into the folder of the data would belong to root, and the service could not open it:
 * the -wal and -shm files of SQLite, or with PostgreSQL a copy in backups/. Only where that folder is root's own, as in a container of the
 * tests, root runs the app itself.
 */
export function rootRefused(uid: number, place: Place, env: Env): string | null {
    if (uid !== 0) return null;
    const folder = place.kind === 'sqlite' ? dirname(place.file) : env['ITEMLOGISTICS_DATA'];
    if (folder && statSync(folder, { throwIfNoEntry: false })?.uid === 0) return null;
    return place.kind === 'sqlite' ? `runs as the user that owns ${folder} (runuser -u <service user> -- ...), never as root`
        : 'runs as the service user, never as root (sudo itemlogistics-server ...)';
}
