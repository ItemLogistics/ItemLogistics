// Which database this server uses (#50), and what the updater says about one it does not touch. With SQLite the data is inventory.db
// in the data folder, and a backup set holds it. PostgreSQL is a server of its own: the updater, which runs as root, never talks to it. A
// backup set then has only the rest of the data folder, ca/ and the units, a way back puts only these back, and an old inventory.db
// that still lies in the folder is not the data: it is neither copied nor changed nor deleted.
//
// The address is in /etc/itemlogistics/database.env, which the unit of the app names with EnvironmentFile=. It is read here line by
// line as systemd does. What could be read in another way is refused, by the number of its line and never with what is in it, as the
// password is in the same file; that one is not kept.
import { join } from 'node:path';
import { readdir } from 'node:fs/promises';
import { DATABASE, placeText, readPlace } from '../db/place.ts';
import type { BackupSet } from './backup.ts';
import { errno, hashFile, lstatOrNull, readSmall } from './files.ts';
import { SERVICE, type Layout } from './paths.ts';
import { settingIn, type Systemctl } from './service.ts';
import { UpdateRefused } from './verify.ts';

export type Kind = 'sqlite' | 'postgres';
export interface Postgres {
    readonly kind: 'postgres';
    /** Its place as a person reads it (db/place.ts), without account and password. */
    readonly place: string;
}
export type Database = { readonly kind: 'sqlite' } | Postgres;
export const SQLITE: Database = { kind: 'sqlite' };

/**
 * The address a file for EnvironmentFile= sets, or null. One NAME=value a line, the value as it is or whole in quotes; of a name that is
 * there twice the last line counts, as with systemd. A line that ends with \ would go on in the next one, also a comment.
 */
export function addressIn(text: string): string | null {
    let address = '';
    for (const [i, line] of text.split(/\r\n|\n|\r/).entries()) {
        if (/^[ \t]*$/.test(line) || /^[ \t]*[#;](?:.*[^\\])?$/.test(line)) continue;
        const [, name, value = ''] = /^[ \t]*([A-Za-z_]\w*)[ \t]*=[ \t]*(.*?)[ \t]*$/.exec(line) ?? [];
        const whole = /^['"]/.test(value) ? /^(?:'[^']*'|"(?:[^"\\]|\\.)*")$/.test(value) : !line.endsWith('\\');
        if (name === undefined || !whole || name === DATABASE && value.includes('\\')) {
            throw new Error(`line ${i + 1} cannot be read: it must be NAME=value, the value as it is or whole in quotes`);
        }
        if (name === DATABASE) address = value.replace(/^(['"])(.*)\1$/, '$2').trim();
    }
    return address === '' ? null : address;
}

/** What database.env says. Refused when it cannot be read: the app would not start with it either, or would start on other data. */
async function databaseInFile(l: Layout): Promise<Database> {
    try {
        const address = addressIn(await readSmall(l.databaseFile) ?? '');
        return address === null ? SQLITE : { kind: 'postgres', place: placeText(readPlace({ [DATABASE]: address }, '')) };
    } catch (error) {
        const code = errno(error);
        throw new UpdateRefused(0, `${l.databaseFile}: ${code ? `cannot be read (${code})` : (error as Error).message}`);
    }
}

/** The database the app uses, for a run that is about to begin. */
export async function databaseOf(l: Layout, sc: Systemctl): Promise<Database> {
    if (settingIn((await sc('show', '-p', 'Environment', '--value', SERVICE)).stdout, DATABASE)) {
        throw new UpdateRefused(0, `${DATABASE} is set in an Environment= line of ${SERVICE}.service or of one of its drop-ins, `
            + `where the updater does not look for it; set it in ${l.databaseFile} instead, and restart the app`);
    }
    return await databaseInFile(l);
}

/** The same for a message that must come in any case. A file that cannot be read is there, so it is not SQLite's inventory.db that counts. */
export const databaseForWords = (l: Layout): Promise<Database> =>
    databaseInFile(l).catch((): Database => ({ kind: 'postgres', place: `PostgreSQL, but its address in ${l.databaseFile} cannot be read` }));

/** The same for a run whose backup set says already which kind it was. */
export async function databaseOfSet(l: Layout, kind: Kind): Promise<Database> {
    if (kind === 'sqlite') return SQLITE;
    const now = await databaseForWords(l);
    return now.kind === 'postgres' ? now : { kind, place: 'PostgreSQL' };
}

/** Where the app writes a copy of its own before it changes tables (db/backup.ts names it). */
export const copiesFolder = (l: Layout): string => join(l.data, 'backups');
const COPY = /^(\d{8}T\d{9}Z)-migrate-to-[a-z0-9_]+(?:-\d+)?\.db$/;

/** The first copy since a time: the one from before the tables were changed by the version that started then. Null when there is none. */
export async function copySince(l: Layout, since: string): Promise<string | null> {
    const from = new Date(since).toISOString().replace(/[-:.]/g, ''), folder = copiesFolder(l);
    // The folder is the app's: a link in its place is not followed
    const names = (await lstatOrNull(folder))?.isDirectory() ? await readdir(folder).catch(() => []) : [];
    for (const name of names.sort()) {
        const time = COPY.exec(name)?.[1];
        if (time !== undefined && time >= from && (await lstatOrNull(join(folder, name)))?.isFile()) return join(folder, name);
    }
    return null;
}

const copyWords = async (l: Layout, since: string): Promise<string> => {
    const copy = await copySince(l, since);
    return copy === null ? `The app has made no copy from before a change of its tables since ${since} (it would be in ${copiesFolder(l)}).`
        : `The copy the app made before the change of its tables is ${copy}.`;
};

/** After a way back to version: what became of the data. since: when the run saved the files. */
export const staysWords = async (l: Layout, { place }: Postgres, version: string, since: string): Promise<string> =>
    `The database (${place}) was not put back: what was entered stays in it, and ${version} works on its tables as they are now. ${await copyWords(l, since)}`;

/**
 * Whether a restore of the set exchanges the certificate file for another one. Its password is a setting in the database, which stays, so
 * the two may not fit together, and the app then starts without HTTPS and is healthy all the same.
 */
export async function otherCertificate(l: Layout, set: BackupSet): Promise<boolean> {
    const saved = set.info.data.find((e) => e.path === 'https.pfx' && e.type === 'file');
    if (saved === undefined) return false;
    // One that is not there now was taken away, and HTTPS is off
    const now = await hashFile(join(l.data, 'https.pfx')).catch((error: unknown) => (errno(error) === 'ENOENT' ? null : { sha256: '' }));
    return now !== null && now.sha256 !== saved.sha256;
}

/** Once it is exchanged. */
export const certificateWords = (since: string): string =>
    `The certificate file is again that of ${since}, while its password in the database stayed: if HTTPS does not start, upload the certificate again in Settings > Network.`;

/** Before a rollback is confirmed. */
export const planWords = async (l: Layout, { place }: Postgres, since: string): Promise<string> =>
    `the database (${place}) stays as it is: the rollback does not bring back the data of ${since}, and nothing entered since is lost. ${await copyWords(l, since)}`;

/** Before an update stops the app. */
export const beforeWords = (l: Layout, { place }: Postgres, from: string, to: string): string =>
    `the database (${place}) is not in the backup set. If the update fails, ${from} comes back, but the data does not go back: ${from} then `
    + `works on it as ${to} left it. A copy that ${to} makes before it changes the tables is in ${copiesFolder(l)}`;
