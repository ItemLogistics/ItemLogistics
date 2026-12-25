// The audit history over a rollback (#236): the older data has a shorter history, and what was recorded since is gone with everything
// else of that time. The app keeps a note of its last entry in the data folder (db/audit-head-file.ts), which is in no backup set: at its next
// start it finds that the noted entry is missing and records that. Here the note gets the name of the fresh backup set, which still
// has those entries, so that this entry can name it. When the older release does not get healthy, that data comes back whole, and with it
// the note as it was, from the fresh set (never one of the files that a restore of the set puts back): the older release may have noted
// an entry of its own history meanwhile. A note that is not there or cannot be read is never a reason to stop.
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { HEAD_NOTE, HEAD_NOTE_TEMP, NOTE_MAX_BYTES, noteText, parseNote, type HeadNote } from '../db/audit-head-file.ts';
import type { BackupSet } from './backup.ts';
import { readSmall, syncDir, writeAtomic } from './files.ts';
import type { Log } from './log.ts';
import type { Layout } from './paths.ts';
import { writeForApp } from './sessions-carry.ts';

/** The note of the data folder; null when there is none, or nothing that is one. */
async function noteOf(l: Layout): Promise<HeadNote | null> {
    try {
        const text = await readSmall(join(l.data, HEAD_NOTE), NOTE_MAX_BYTES);
        return text === null ? null : parseNote(text);
    } catch {
        return null;
    }
}

/** Whether the data folder has an audit history that a rollback takes back. */
export const hasHistory = async (l: Layout): Promise<boolean> => await noteOf(l) !== null;

/** Before a rollback replaces the data of the fresh set: keeps the note as it is in that set; empty when there is none that can be read. */
export async function keepNote(l: Layout, fresh: BackupSet, log: Log): Promise<void> {
    try {
        const text = await readSmall(join(l.data, HEAD_NOTE), NOTE_MAX_BYTES).catch(() => null);
        await writeAtomic(join(fresh.dir, HEAD_NOTE), text ?? '', 0o600);
    } catch (error) {
        log.error(`the note of the audit history is not kept in the backup set (${(error as Error).message})`);
    }
}

/** After the data of a set is back: the note that a rollback kept with it. A set of another run has none, and the note stays. */
export async function putNoteBack(l: Layout, set: BackupSet, log: Log): Promise<void> {
    try {
        const text = await readSmall(join(set.dir, HEAD_NOTE), NOTE_MAX_BYTES);
        if (text === null) return;
        if (text !== '') return await writeForApp(l, HEAD_NOTE, HEAD_NOTE_TEMP, text);
        await rm(join(l.data, HEAD_NOTE), { force: true });
        await syncDir(l.data);
    } catch (error) {
        log.error(`the note of the audit history was not put back (${(error as Error).message})`);
    }
}

/**
 * After the older data is back: names the set of the data that was replaced, and says what became of the history. A name that is
 * already there stays: that of an earlier rollback which the app has not recorded yet, whose set has the noted entry.
 */
export async function nameSetInNote(l: Layout, set: string, log: Log): Promise<void> {
    const note = await noteOf(l);
    if (note === null) return;
    const named = note.backupSet ?? set;
    try {
        if (note.backupSet === undefined) await writeForApp(l, HEAD_NOTE, HEAD_NOTE_TEMP, noteText({ ...note, backupSet: set }));
    } catch (error) {
        log.error(`the note of the audit history does not name the backup set (${(error as Error).message})`);
    }
    log.info(`the audit history is that of the restored data; the entries up to number ${note.id} that it does not have are in the backup set ${named}`);
}
