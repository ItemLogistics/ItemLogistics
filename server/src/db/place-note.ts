// The note of where the data of this server is, database-place.json in the data folder (#50): the start must never take another, empty
// database for the one people booked in, when /etc/itemlogistics/database.env is lost or names another one. It is written only when the
// database has an account: at each good start, and at once when the setup page has made the first one. So a server that was installed and
// never used can still be given another database.
//
// Another database that has an account is accepted: so a copy is put back. The one of the note is accepted with tables alone, as a
// backup that was restored can have no account.
//
// After `database move` (postgres/move.ts) the marks of both databases count first (moved.ts): the file it was moved from is never used again, and
// PostgreSQL is not used when somebody worked on in the file after that. A move that was stopped between its two COMMITs is ended here, before
// anything is served.
import { closeSync, fsyncSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { HEAD_NOTE, takeNote } from './audit-head-file.ts';
import { hasTable, isBusy, scalar, withImmediate, type Db } from './db.ts';
import { dropMark, endMove, readMove, type Mark, type Move } from './moved.ts';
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

type Content = 'nothing' | 'tables' | 'accounts';
function contentIn(db: Db): Content {
    if (!hasTable(db, 'Users')) return 'nothing';
    return Number(scalar(db, 'SELECT EXISTS (SELECT 1 FROM Users)')) === 1 ? 'accounts' : 'tables';
}

function look<T>(at: At, read: (db: Db) => T): T {
    const db = openDb(at, { readOnly: true, timeoutMs: 2_000 });
    try {
        return read(db);
    } finally {
        db.close();
    }
}
/** What a database has; nothing also when there is none. */
const contentOf = (at: At): Content => (isThere(placeAt(at)) ? look(at, contentIn) : 'nothing');

/** A mark of a move in a database. A file that cannot be read has none, as no server can work with it either; one that is just moved throws. */
function markIn(at: At, mark: Mark): Move | null {
    const place = placeAt(at);
    if (!isThere(place)) return null;
    try {
        return look(place, (db) => (hasTable(db, 'NodeState') ? readMove(db, mark) : null));
    } catch (error) {
        if (place.kind === 'postgres' || isBusy(error)) throw error;
        return null;
    }
}

/**
 * Ends a move that was stopped, before refusedPlace: with PostgreSQL the file gets its mark when all of its data was saved there; with the file
 * the move never was. What was done, or null. With PostgreSQL the note of the end of the history goes along, unless the command has done that:
 * without it nobody would see that the end was missing in the file already.
 */
export function settleMove(place: Place, file: string): string | null {
    const moving = markIn(file, 'moving'), from = place.kind === 'postgres' ? markIn(place, 'from') : null;
    if (from !== null && (moving ?? markIn(file, 'to'))?.id === from.id) try {
        takeNote(file, place, dirname(file));
    } catch { /* The server says it when it looks at the note itself (audit/head-note.ts) */ }
    if (moving === null || (place.kind === 'postgres' && from?.id !== moving.id)) return null;
    const db = openDb(file, { timeoutMs: 10_000 });
    try {
        withImmediate(db, () => (place.kind === 'postgres' ? endMove(db, moving) : dropMark(db, 'moving')));
    } finally {
        db.close();
    }
    return place.kind === 'postgres' ? `the move of ${file} to ${placeText(place)} was stopped after everything was saved, and is done now`
        : `the move of ${file} to ${moving.place} was stopped, so the server goes on with the file`;
}

const ENV = '/etc/itemlogistics/database.env';
/** What the marks of a move say about the start; undefined: nothing. */
function refusedByMove(place: Place, file: string): string | null | undefined {
    const moved = markIn(file, 'to');
    if (place.kind === 'sqlite') return moved === null ? undefined : `the data was moved to ${moved.place} on ${moved.at}: the address is missing in ${ENV}; `
        + `to work with this old file again, run sudo itemlogistics-server database use --db ${file}`;
    const from = markIn(place, 'from');
    if (from !== null && moved?.id === from.id) return null;
    if (moved !== null && (from !== null || contentOf(place) !== 'accounts')) return `the data was moved to ${moved.place} on ${moved.at}, and ${placeText(place)} does not have it: check ${ENV}`;
    if (from === null || contentUnlessBroken(file, 'nothing') !== 'accounts') return undefined;
    return `${placeText(place)} has the data of ${from.place} from ${from.at}, and ${file} was used after that: to go on with the file, take the address out of ${ENV}; `
        + `to go on with PostgreSQL, without what was entered in the file since, move the file away`;
}

/** Why the start must not take this database, or null. file: the SQLite file of the data folder. Throws when one of the two cannot be read. */
export function refusedPlace(place: Place, file: string, dataDir: string): string | null {
    const byMove = refusedByMove(place, file);
    if (byMove !== undefined) return byMove;
    const note = readPlaceNote(dataDir);
    if (place.kind === 'postgres' && (note === null || (note !== 'broken' && note.place === file)) && contentOf(place) !== 'accounts' && contentOf(file) === 'accounts')
        return `the data is still in ${file}: move it with sudo itemlogistics-server database move --from ${file}, or take the address out of ${ENV} to go on with the file`;
    // Nobody has worked in either yet, or there is only the file
    if (note === null) return null;
    // Then nobody knows where the data was: what has an account is taken, and noted anew
    if (note === 'broken') return contentOf(place) === 'accounts' ? null : `${join(dataDir, PLACE_NOTE)} should say where the data of this server is and cannot be read, and `
        + `${placeText(place)} has no account: check ${ENV}, and delete the note if this is the right database`;
    const same = note.place === placeText(place);
    // A file that is there and cannot be read is not empty: `migrate` says what is wrong with it
    const found = same && place.kind === 'sqlite' ? contentUnlessBroken(place, 'tables') : contentOf(place);
    if (found === 'accounts' || (same && found === 'tables')) return null;
    return `the data of this server was in ${note.place} on ${note.at}: check ${ENV}, or put the data back; `
        + `to begin anew, delete ${join(dataDir, PLACE_NOTE)} and ${join(dataDir, HEAD_NOTE)}`;
}

function contentUnlessBroken(at: At, broken: Content): Content {
    try { return contentOf(at); } catch { return broken; }
}
