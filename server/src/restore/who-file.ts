// Who restores a backup, for its entry in the audit history (#236, audit/carry.ts): the server writes it into the folder of the
// upload, and the command that copies reads it there (command.ts). Not an argument, as those are visible to every user of the computer.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CLI, type Who } from '../audit/who.ts';

export interface RestoredBy {
    readonly who: Who;
    /** Of the server, for the entry a history begins with; null when it is not known */
    readonly version: string | null;
}

const fileIn = (folder: string): string => join(folder, 'who.json');

export const saveWho = (folder: string, by: RestoredBy): void => writeFileSync(fileIn(folder), JSON.stringify(by), { flag: 'wx', mode: 0o600 });

/** Without the file it was a command on the server. One that cannot be read throws: nobody else is named instead. */
export function readWho(folder: string): RestoredBy {
    try {
        const { who, version } = JSON.parse(readFileSync(fileIn(folder), 'utf8')) as RestoredBy;
        return { who: { id: who.id, username: who.username, origin: who.origin }, version };
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { who: CLI, version: null };
        throw error;
    }
}
