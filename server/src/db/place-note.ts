// The note of where the data of this server is, database-place.json in the data folder (#50): the start must never take another, empty
// database for the one people booked in, when /etc/itemlogistics/database.env is lost or names another one. It is written only when the
// database has an account: at each good start, and at once when the setup page has made the first one. So a server that was installed and
// never used can still be given another database.
//
// Another database that has an account is accepted: so a copy is put back. The one of the note is accepted with tables alone, as a
// backup that was restored can have no account.
import { closeSync, fsyncSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HEAD_NOTE } from './audit-head-file.ts';
import { hasTable, scalar } from './db.ts';
import { openDb } from './open.ts';
import { isThere, placeAt, placeText, type At, type Place } from './place.ts';

export const PLACE_NOTE = 'database-place.json';

interface PlaceNote {
    /** As placeText gives it */
    readonly place: string;
    /** When the server last had it, in UTC */
    readonly at: string;
}

/** The note of this data folder; null without one, 'broken' when there is something else in the file. */
export function readPlaceNote(dataDir: string): PlaceNote | 'broken' | null {
    let text: string;
    try {
        text = readFileSync(join(dataDir, PLACE_NOTE), 'utf8');
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
    }
    let place: unknown, at: unknown;
    try { ({ place, at } = JSON.parse(text) as Record<string, unknown>); } catch { /* neither of them, then */ }
    return typeof place === 'string' && typeof at === 'string' ? { place, at } : 'broken';
}

/** Notes that the data is there, whole or not at all. */
export function savePlaceNote(dataDir: string, place: Place, now = new Date()): void {
    const path = join(dataDir, PLACE_NOTE), fd = openSync(`${path}.new`, 'w', 0o600);
    try {
        writeFileSync(fd, `${JSON.stringify({ place: placeText(place), at: now.toISOString() } satisfies PlaceNote, null, 2)}\n`);
        fsyncSync(fd);
    } finally {
        closeSync(fd);
    }
    renameSync(`${path}.new`, path);
}

/** What a database has; nothing also when there is none. */
function contentOf(at: At): 'nothing' | 'tables' | 'accounts' {
    if (!isThere(placeAt(at))) return 'nothing';
    const db = openDb(at, { readOnly: true, timeoutMs: 2_000 });
    try {
        if (!hasTable(db, 'Users')) return 'nothing';
        return Number(scalar(db, 'SELECT EXISTS (SELECT 1 FROM Users)')) === 1 ? 'accounts' : 'tables';
    } finally {
        db.close();
    }
}

/** Why the start must not take this database, or null. file: the SQLite file of the data folder. Throws when one of the two cannot be read. */
export function refusedPlace(place: Place, file: string, dataDir: string): string | null {
    const note = readPlaceNote(dataDir);
    if (note === null) {
        // Nobody has worked in either yet, or there is only the file
        if (place.kind === 'sqlite' || contentOf(place) === 'accounts' || contentOf(file) !== 'accounts') return null;
        return `the data is in ${file}; moving it to PostgreSQL is not possible in this version`;
    }
    // Then nobody knows where the data was: what has an account is taken, and noted anew
    if (note === 'broken') return contentOf(place) === 'accounts' ? null : `${join(dataDir, PLACE_NOTE)} should say where the data of this server is and cannot be read, and `
        + `${placeText(place)} has no account: check /etc/itemlogistics/database.env, and delete the note if this is the right database`;
    const same = note.place === placeText(place);
    // A file that is there and cannot be read is not empty: `migrate` says what is wrong with it
    const found = same && place.kind === 'sqlite' ? contentUnlessBroken(place) : contentOf(place);
    if (found === 'accounts' || (same && found === 'tables')) return null;
    return `the data of this server was in ${note.place} on ${note.at}: check /etc/itemlogistics/database.env, or put the data back; `
        + `to begin anew, delete ${join(dataDir, PLACE_NOTE)} and ${join(dataDir, HEAD_NOTE)}`;
}

function contentUnlessBroken(at: At): ReturnType<typeof contentOf> {
    try { return contentOf(at); } catch { return 'tables'; }
}
