// The log files under the name they had before #344: <root>/inventorystore/ beside today's <root>/itemlogistics/
// (log-file.ts). The server writes nothing there any more, so no file of it reaches the size at which log files make room.
// Their age counts instead: a start removes them once the last line is 30 days old. After a way back to an older release,
// which goes on writing there, they stay. A link is never followed, and the folder goes only when it is empty.
import { lstatSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { errorText } from '../log.ts';
import type { Log } from '../signin/store.ts';

const OLD_NAME = 'inventorystore';
export const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

const stat = (path: string) => lstatSync(path, { throwIfNoEntry: false });

/** Removes the old log files beside logFile when all of them are old. What cannot be removed is a warning; the start goes on. */
export function removeOldLogs(logFile: string, log: Log, now = Date.now()): void {
    const folder = join(dirname(dirname(logFile)), OLD_NAME);
    try {
        if (stat(folder)?.isDirectory() !== true) return;
        const files = ['', '.1', '.2'].map((end) => join(folder, `${OLD_NAME}.log${end}`)).filter((file) => stat(file)?.isFile() === true);
        if (files.some((file) => now - stat(file)!.mtimeMs < KEEP_MS)) return;
        for (const file of files) unlinkSync(file);
        if (readdirSync(folder).length === 0) rmdirSync(folder);
        if (files.length > 0) log('info', 'the log files of an earlier release are removed', { event: 'old-logs', folder });
    } catch (error) {
        log('warn', 'the log files of an earlier release could not be removed', { event: 'old-logs', folder, error: errorText(error) });
    }
}
