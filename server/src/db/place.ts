// Where the data is (#50): the SQLite file in the data folder, or a database of PostgreSQL. Only the environment says so:
//   ITEMLOGISTICS_DATABASE           postgres://itemlogistics@db.example:5432/itemlogistics?tls=verify
//                                    postgres:///itemlogistics?host=/run/postgresql          the socket of this computer, for the account of the service
//   ITEMLOGISTICS_DATABASE_PASSWORD  the password, never in the address: that stands in log lines
//   ITEMLOGISTICS_DATABASE_COPY      off: migrate makes no copy of PostgreSQL before it changes tables (postgres/copy.ts); on, as without it: it does
// Behind the ? are only: tls (off, require: encrypted, whoever answers; verify: with a certificate for this name), and for a socket, whose
// address has no place for them, host (its folder), port and user. Without tls it is off on this computer, else verify.
import { existsSync } from 'node:fs';
import { isIP } from 'node:net';
import { userInfo } from 'node:os';
import { dirname } from 'node:path';

export const DATABASE = 'ITEMLOGISTICS_DATABASE';
export const PASSWORD = 'ITEMLOGISTICS_DATABASE_PASSWORD';
export const COPY = 'ITEMLOGISTICS_DATABASE_COPY';

const TLS = ['off', 'require', 'verify'] as const;
export interface PostgresPlace {
    readonly kind: 'postgres';
    /** The name or address of a computer, or the folder of a socket */
    readonly host: string;
    readonly port: number;
    readonly database: string;
    readonly user: string;
    readonly tls: (typeof TLS)[number];
}
export type Place = { readonly kind: 'sqlite'; readonly file: string } | PostgresPlace;
/** A place; the path of a SQLite file is one too. */
export type At = Place | string;
export const placeAt = (at: At): Place => (typeof at === 'string' ? { kind: 'sqlite', file: at } : at);

/** An address that cannot be used. The text names the setting and never what is in it, as a password could be. */
export class PlaceError extends Error {}

const isSocket = (host: string): boolean => host.startsWith('/');
const isHere = (host: string): boolean => isSocket(host) || host === 'localhost' || host === '::1' || isIP(host) === 4 && host.startsWith('127.');

/** The place the environment names, else the SQLite file. An empty value counts as none, any other wrong one is a PlaceError. */
export function readPlace(env: Readonly<Record<string, string | undefined>>, file: string): Place {
    const address = env[DATABASE]?.trim() ?? '';
    return address === '' ? { kind: 'sqlite', file } : postgresPlace(address);
}

function postgresPlace(address: string): PostgresPlace {
    const refuse = (why: string): never => { throw new PlaceError(`${DATABASE} ${why}`); };
    const example = 'must look like postgres://itemlogistics@db.example:5432/itemlogistics or postgres:///itemlogistics?host=/run/postgresql';
    if (!/^postgres(ql)?:\/\//.test(address)) return refuse(example);
    // The error of URL has the address in it
    const url = URL.canParse(address) ? new URL(address) : refuse(example);
    const said = new Map<string, string>();
    for (const [name, value] of url.searchParams) {
        if (name === 'password') return refuse(`must not have the password in it: put it into ${PASSWORD}`);
        if (!['tls', 'host', 'port', 'user'].includes(name) || said.has(name) || value === '') return refuse('has something behind the ? that is not tls=, host=, port= or user=, each once and with a value');
        said.set(name, value);
    }
    // An @ in the path: a password with a / in it, whose beginning was read as the port
    if (url.password !== '' || url.pathname.includes('@')) return refuse(`must not have the password in it: put it into ${PASSWORD}`);
    if (url.hash !== '') return refuse('must not have a # in it');
    if (url.hostname !== '' && ['host', 'port', 'user'].some((name) => said.has(name))) return refuse('names the computer, so behind the ? there can only be tls=');

    const plain = (text: string): string => {
        try { return decodeURIComponent(text); } catch { return refuse(example); }
    };
    const host = said.get('host') ?? plain(url.hostname).replace(/^\[(.*)\]$/, '$1'), portText = said.get('port') ?? (url.port || '5432');
    if (!(isIP(host) !== 0 || (url.hostname === '' ? /^\/[^\0\n]*$/ : /^[A-Za-z0-9_](?:[\w.-]*\w)?\.?$/).test(host))) return refuse(example);
    const port = /^\d{1,5}$/.test(portText) ? Number(portText) : 0;
    if (port < 1 || port > 65_535) return refuse('has a port that is not between 1 and 65535');
    const [, database = '', more] = url.pathname.split('/'), user = said.get('user') ?? (plain(url.username) || userInfo().username);
    if (database === '' || more !== undefined || /[\0-\x1f\x7f]/.test(plain(database) + user)) return refuse(example);
    const tls = said.get('tls') ?? (isHere(host) ? 'off' : 'verify');
    if (tls !== 'off' && tls !== 'require' && tls !== 'verify') return refuse('has a tls= that is not off, require or verify');
    if (tls !== 'off' && isSocket(host)) return refuse('names a socket of this computer, which has no TLS: leave tls= out');
    return { kind: 'postgres', host, port, database: plain(database), user, tls };
}

/** Takes the password out of the environment, so that no program started later gets it; null without one. */
export function takePassword(env: Record<string, string | undefined>): string | null {
    const password = env[PASSWORD];
    delete env[PASSWORD];
    return password === undefined || password === '' ? null : password;
}

/** The computer and its port as an address names them. */
export const hostText = ({ host, port }: PostgresPlace): string => `${isIP(host) === 6 ? `[${host}]` : host}:${port}`;

/**
 * The data folder, whose backups/ gets the copy of PostgreSQL before a change of its tables; null: it is switched off; undefined: nothing names
 * the folder.
 */
export function copyFolder(env: Readonly<Record<string, string | undefined>>): string | null | undefined {
    const asked = env[COPY]?.trim() ?? '';
    if (asked === 'off') return null;
    if (asked !== '' && asked !== 'on') throw new PlaceError(`${COPY} must be on or off`);
    return env['ITEMLOGISTICS_DATA']?.trim() || undefined;
}

/** The place as a person reads it, for the log and the pages. There is no password in a Place. */
export const placeText = (place: Place): string =>
    (place.kind === 'sqlite' ? place.file : `PostgreSQL ${place.database} on ${hostText(place)}`);

/** Whether there is a database to open: a SQLite file can be missing, and PostgreSQL answers for itself. */
export const isThere = (place: Place): boolean => place.kind === 'postgres' || existsSync(place.file);

/** The path of a SQLite file, for what only that has: a backup, a restore, the note of the end of the history beside it. */
export function fileOf(place: Place): string {
    if (place.kind === 'sqlite') return place.file;
    throw new Error(`Only a SQLite database is a file, not ${placeText(place)}`);
}

/** The data folder: the one that is given, else that of the SQLite file. */
export const folderOf = (place: Place, dataDir?: string): string => dataDir ?? dirname(fileOf(place));
