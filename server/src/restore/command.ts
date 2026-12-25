// The two commands of a restore and a backup in the app (#65 step 11), which the server runs as child processes (run.ts,
// children.ts), as only a process can be stopped while SQLite waits for a lock:
//
//   node server.mjs restore --live <db> --copy <prepared backup> [--new-locations]
//       replaces the data in use with a backup that `migrate --for-restore` has prepared: the page size, the safety copy
//       <db>.bak.new (copy.ts), what stays from the data in use (keep.ts), its audit history (audit/carry.ts; who.json beside the
//       backup says who restores, who-file.ts), the copy in one transaction. The last line is {"event":"restored"}. Killed at any moment, the data in use is the old or the new one, never something between.
//       --new-locations: the backup was older than the table of the locations.
//   node server.mjs backup --live <db> --to <file>
//       writes a complete copy into a new file (0600) while the app keeps running; the last line is {"event":"backed-up"}.
//       It does not end with its server: it is one statement, during which nothing else is seen, and it changes no data in use.
//
// One JSON line per step on stdout, as migrate; a refusal has "event":"refused", its reason and a code: restore-full (no
// room on the disk) or restore-failed. Exit codes: 0 done, 1 refused or failed, 2 wrong use. The restore ends at once when
// stdin ends: its server is gone then, nobody would stop a copy that waits for a lock, and the next server decides by the data
// in use what becomes of the safety copy (settle.ts), so it must not change any more. No database file is changed by hand with
// these; docs/operation.md says how to restore outside the app.
import { closeSync, existsSync, openSync, statSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import type { Readable } from 'node:stream';
import { carryHistory } from '../audit/carry.ts';
import { openDb, run, type Db } from '../db/sqlite.ts';
import { errorText, log as writeLog } from '../log.ts';
import { emptyWal, isFull, keepPrevious, matchPageSize, previousFile, replaceData } from './copy.ts';
import { keepFromLive } from './keep.ts';
import { readWho } from './who-file.ts';

/** How long the server lets the restore command run, long enough for a history of 4096 MB on a slow disk; the command ends by itself a little later. */
export const COPY_LIMIT_MS = 60 * 60_000;
const OWN_LIMIT_MS = COPY_LIMIT_MS + 10_000;
const BUSY_MS = 2_000;
const READ_BUSY_MS = 30_000;

const USAGE = 'usage: node server.mjs restore --live <absolute database file> --copy <absolute file> [--new-locations]\n'
    + '       node server.mjs backup --live <absolute database file> --to <absolute file>\n';

/** 'history': in the middle of taking it over, only when there is one to take over. */
export type Point = 'kept' | 'history' | 'adjusted' | 'begun' | 'third' | 'two-thirds' | 'copied';
/** Only the tests give these: a stop at a known point, and the copy in small steps. */
export interface Hooks {
    readonly at?: (point: Point) => void;
    readonly rate?: number;
}

/** The absolute paths of the named options, each exactly once; null for anything else. */
function paths(args: readonly string[], ...names: string[]): string[] | null {
    if (args.length !== names.length * 2) return null;
    const values = names.map((name) => args[args.indexOf(name) + 1]);
    return names.every((name, i) => args.indexOf(name) % 2 === 0 && values[i] !== undefined && isAbsolute(values[i]!)) ? (values as string[]) : null;
}

function wrongUse(): number {
    process.stderr.write(USAGE);
    return 2;
}

function refuse(error: unknown): number {
    const reason = errorText(error);
    writeLog('error', 'the command failed', { event: 'refused', code: isFull(error) ? 'restore-full' : 'restore-failed', reason });
    return 1;
}

/** Not process.exit: it waits for the thread that copies, and the copy would still be committed. */
function stopNow(): never {
    process.kill(process.pid, 'SIGKILL');
    throw new Error('stopped');
}

const endWith = (stdin: Readable): void => {
    for (const event of ['end', 'close', 'error']) stdin.once(event, stopNow);
    stdin.resume();
};

/** Runs `restore ...`; the exit code. */
export async function restoreCommand(args: readonly string[], hooks: Hooks = {}): Promise<number> {
    const newLocations = args.includes('--new-locations');
    const files = paths(args.filter((arg) => arg !== '--new-locations'), '--live', '--copy');
    if (files === null || !files.every((file) => existsSync(file))) return wrongUse();
    const [live, copyFile] = files as [string, string];
    const server = process.ppid;
    endWith(process.stdin);
    setTimeout(stopNow, OWN_LIMIT_MS);
    const at = hooks.at ?? (() => {});
    const open: Db[] = [];
    try {
        const by = readWho(dirname(copyFile));
        // Found out before anything is changed: at the end the safety copy could not take its place
        if (existsSync(previousFile(live)) && !statSync(previousFile(live)).isFile()) throw new Error(`${previousFile(live)} is not a file`);
        const db = openDb(live, { timeoutMs: BUSY_MS });
        open.push(db);
        const copy = openDb(copyFile, { timeoutMs: BUSY_MS, untrusted: true });
        open.push(copy);
        matchPageSize(copy, db);
        await keepPrevious(db, live, writeLog);
        writeLog('info', 'the data in use is kept', { event: 'restore-kept' });
        at('kept');
        keepFromLive(copy, live, newLocations, writeLog);
        await carryHistory(copy, live, by, writeLog, () => at('history'));
        // A long history leaves a -wal file of its size, whose room the copy needs
        run(copy, 'PRAGMA wal_checkpoint(TRUNCATE)');
        at('adjusted');
        // The end of stdin is not seen while the steps before this one work
        if (process.ppid !== server) stopNow();
        at('begun');
        const passed = new Set<Point>();
        await replaceData(copy, live, hooks.rate, hooks.at === undefined ? undefined : ({ totalPages, remainingPages }) => {
            const part = 1 - remainingPages / totalPages;
            for (const [point, from] of [['third', 1 / 3], ['two-thirds', 2 / 3]] as const)
                if (part >= from && !passed.has(point)) {
                    passed.add(point);
                    at(point);
                }
        });
        at('copied');
        emptyWal(db, live, true, writeLog);
        writeLog('info', 'the backup is restored', { event: 'restored' });
        return 0;
    } catch (error) {
        return refuse(error);
    } finally {
        for (const db of open) db.close();
    }
}

/** Runs `backup ...`; the exit code. */
export function backupCommand(args: readonly string[]): number {
    const files = paths(args, '--live', '--to');
    if (files === null || !existsSync(files[0]!)) return wrongUse();
    const [live, to] = files as [string, string];
    let db: Db | null = null;
    try {
        db = openDb(live, { readOnly: true, timeoutMs: READ_BUSY_MS });
        // Made empty first, so that the copy is closed to others from the start. No journal file stays beside it
        closeSync(openSync(to, 'wx', 0o600));
        run(db, 'VACUUM INTO ?', to);
        writeLog('info', 'the backup is written', { event: 'backed-up', bytes: statSync(to).size });
        return 0;
    } catch (error) {
        return refuse(error);
    } finally {
        db?.close();
    }
}
