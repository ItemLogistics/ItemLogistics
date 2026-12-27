// The note of the last entry of the audit history (#236), audit-head.json beside the database file, or in the data folder with
// PostgreSQL (#50): its number, hash and time, and the hash that names the history. The history cannot show by itself that its end
// is missing; this shows it (head-note.ts). It is never in a backup set of the updater (update/backup.ts), so it stays when the data
// goes back; a rollback then adds the name of the set that has the data from before it (update/audit-note.ts). It is here because
// the updater imports nothing of src/audit.
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { folderOf, placeAt, placeText, type At, type Place } from './place.ts';

export const HEAD_NOTE = 'audit-head.json';
/** Its name until it is written to its end */
export const HEAD_NOTE_TEMP = 'audit-head.json.new';
export const NOTE_MAX_BYTES = 4_096;

export interface HeadNote {
    /** The name of the database file it is about: a copy of another day can lie in the same folder; NO_FILE when it is about no file */
    readonly file: string;
    /** Which database of PostgreSQL it is about, as placeText gives it; only with NO_FILE */
    readonly place?: string;
    /** The hash of the first entry the history ever had, which names it; null when nothing says it any more */
    readonly startHash: string | null;
    readonly id: number;
    readonly hash: string;
    /** The time of the entry, in UTC */
    readonly at: string;
    /** The backup set of the data that a rollback replaced */
    readonly backupSet?: string;
}

const NO_FILE = 'PostgreSQL';
const HASH = /^[0-9a-f]{64}$/;
const isText = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max;

/** The note in this text; throws when it is none. */
export function parseNote(text: string): HeadNote {
    const { file, place, startHash, id, hash, at, backupSet } = (JSON.parse(text) ?? {}) as Record<string, unknown>;
    if (!isText(file, 255) || basename(file) !== file || !Number.isSafeInteger(id) || (id as number) < 1 || !isText(hash, 64) || !HASH.test(hash) || !isText(at, 40)
        || (startHash !== null && !(isText(startHash, 64) && HASH.test(startHash))) || (backupSet !== undefined && !isText(backupSet, 100))
        || (place !== undefined && (file !== NO_FILE || !isText(place, 1_000))))
        throw new Error(`${HEAD_NOTE} is not a note of the audit history`);
    return { file, ...(place === undefined ? {} : { place }), startHash, id: id as number, hash, at, ...(backupSet === undefined ? {} : { backupSet }) };
}
export const noteText = (note: HeadNote): string => `${JSON.stringify(note, null, 2)}\n`;

/** What a note about this database says of it. */
const aboutOf = (place: Place): Pick<HeadNote, 'file' | 'place'> => (place.kind === 'sqlite' ? { file: basename(place.file) } : { file: NO_FILE, place: placeText(place) });
/** Beside a file, wherever the data folder is. */
const folderFor = (place: Place, dataDir?: string): string => (place.kind === 'sqlite' ? dirname(place.file) : folderOf(place, dataDir));

/** The note for this database, whichever it is about; null when there is none. Throws when it cannot be read, or is none. dataDir: needed with PostgreSQL. */
export function readNote(at: At, dataDir?: string): HeadNote | null {
    const path = join(folderFor(placeAt(at), dataDir), HEAD_NOTE);
    try {
        const found = statSync(path);
        if (!found.isFile() || found.size > NOTE_MAX_BYTES) throw new Error(`${HEAD_NOTE} is not a note of the audit history`);
        return parseNote(readFileSync(path, 'utf8'));
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
    }
}

/** Whether the note names this database. */
export const isAbout = (at: At, { file, place }: HeadNote): boolean => {
    const here = aboutOf(placeAt(at));
    return file === here.file && place === here.place;
};

/**
 * What a note is about: 'this' database, also a file before it was renamed; another 'file' that lies beside this one; or 'elsewhere', a
 * database of PostgreSQL at another address, or in PostgreSQL what is a file now, or the other way round.
 */
export function subjectOf(at: At, note: HeadNote): 'this' | 'file' | 'elsewhere' {
    const place = placeAt(at);
    if (isAbout(place, note)) return 'this';
    if (place.kind === 'postgres' || note.place !== undefined) return 'elsewhere';
    return existsSync(join(dirname(place.file), note.file)) ? 'file' : 'this';
}

/**
 * After `database move` (postgres/move.ts): the note about the file it was moved from is one about PostgreSQL from now on, so that the server goes on
 * comparing the history with it. One about something else stays as it is. Throws when it cannot be read or written.
 */
export function takeNote(file: string, place: Place, dataDir: string): void {
    const note = readNote(file);
    if (note !== null && isAbout(file, note)) saveNote(place, { startHash: note.startHash, id: note.id, hash: note.hash, at: note.at }, dataDir);
}

/** Puts the note where readNote looks for it, whole or not at all. */
export function saveNote(at: At, note: Omit<HeadNote, 'file' | 'place' | 'backupSet'>, dataDir?: string): void {
    const place = placeAt(at), folder = folderFor(place, dataDir), temp = join(folder, HEAD_NOTE_TEMP);
    const fd = openSync(temp, 'w', 0o600);
    try {
        writeFileSync(fd, noteText({ ...aboutOf(place), ...note }));
        fsyncSync(fd);
    } finally {
        closeSync(fd);
    }
    renameSync(temp, join(folder, HEAD_NOTE));
}
