// The note of the last entry of the audit history (#236), audit-head.json beside the database file: its number, hash and time, and
// the hash that names the history. The history cannot show by itself that its end is missing; this shows it (head-note.ts). It is
// never in a backup set of the updater (update/backup.ts), so it stays when the data goes back; a rollback then adds the name of the set
// that has the data from before it (update/audit-note.ts). It is here because the updater imports nothing of src/audit.
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

export const HEAD_NOTE = 'audit-head.json';
/** Its name until it is written to its end */
export const HEAD_NOTE_TEMP = 'audit-head.json.new';
export const NOTE_MAX_BYTES = 4_096;

export interface HeadNote {
    /** The name of the database file it is about: a copy of another day can lie in the same folder */
    readonly file: string;
    /** The hash of the first entry the history ever had, which names it; null when nothing says it any more */
    readonly startHash: string | null;
    readonly id: number;
    readonly hash: string;
    /** The time of the entry, in UTC */
    readonly at: string;
    /** The backup set of the data that a rollback replaced */
    readonly backupSet?: string;
}

const HASH = /^[0-9a-f]{64}$/;
const isText = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max;

/** The note in this text; throws when it is none. */
export function parseNote(text: string): HeadNote {
    const { file, startHash, id, hash, at, backupSet } = (JSON.parse(text) ?? {}) as Record<string, unknown>;
    if (!isText(file, 255) || basename(file) !== file || !Number.isSafeInteger(id) || (id as number) < 1 || !isText(hash, 64) || !HASH.test(hash) || !isText(at, 40)
        || (startHash !== null && !(isText(startHash, 64) && HASH.test(startHash))) || (backupSet !== undefined && !isText(backupSet, 100)))
        throw new Error(`${HEAD_NOTE} is not a note of the audit history`);
    return { file, startHash, id: id as number, hash, at, ...(backupSet === undefined ? {} : { backupSet }) };
}
export const noteText = (note: HeadNote): string => `${JSON.stringify(note, null, 2)}\n`;

/** The note beside this database file; null when there is none. Throws when it cannot be read, or is none. */
export function readNote(database: string): HeadNote | null {
    const path = join(dirname(database), HEAD_NOTE);
    try {
        const found = statSync(path);
        if (!found.isFile() || found.size > NOTE_MAX_BYTES) throw new Error(`${HEAD_NOTE} is not a note of the audit history`);
        return parseNote(readFileSync(path, 'utf8'));
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
    }
}

/** Whether the note is about another database file that lies beside this one, and not about this one before it was renamed. */
export const isOfAnother = (database: string, { file }: HeadNote): boolean => file !== basename(database) && existsSync(join(dirname(database), file));

/** Puts the note beside the database file, whole or not at all. */
export function saveNote(database: string, note: Omit<HeadNote, 'file' | 'backupSet'>): void {
    const folder = dirname(database), temp = join(folder, HEAD_NOTE_TEMP);
    const fd = openSync(temp, 'w', 0o600);
    try {
        writeFileSync(fd, noteText({ file: basename(database), ...note }));
        fsyncSync(fd);
    } finally {
        closeSync(fd);
    }
    renameSync(temp, join(folder, HEAD_NOTE));
}
