// The log of `server.mjs start` (#65 step 12, PR 12g): every line of log() from info up goes to the log file and to stdout.
//
//   <COZART_LOG_DIR or /var/log/cozart>/inventorystore/inventorystore.log
//   <data folder>/logs/inventorystore/inventorystore.log        when the first cannot be written; stderr says so once
//
// A line is `<UTC time> <level, five wide> [main] server - <the JSON line>`, the layout the .NET app's log file had, which
// programs that collect the logs of a server read. At 500 MB the file becomes .1, .1 becomes .2, and .2 goes.
// Every line is one synchronous append of its own, so the last one before a crash is in the file, and a file that was
// moved away or deleted is made again. A disk that is full or a folder that cannot be written never stops the server:
// stderr says it once, stdout goes on, and the next line that can be written is written.
//
// Under systemd each line of stdout begins with its priority, so that `journalctl -p warning` finds the warnings.
import { appendFileSync, fstatSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { errorText, writeLogWith, type Level } from '../log.ts';

type Env = Readonly<Record<string, string | undefined>>;

const NAME = 'inventorystore';
const DEFAULT_ROOT = '/var/log/cozart';
export const MAX_BYTES = 500 * 1024 * 1024;

/** The log file below a root folder. */
export const logFileIn = (root: string): string => join(root, NAME, `${NAME}.log`);

export const fileLine = (at: Date, level: Level, line: string): string =>
    `${at.toISOString()} ${level.toUpperCase().padEnd(5)} [main] server - ${line}\n`;

const PRIORITY: Readonly<Record<Level, string>> = { debug: '<7>', info: '<6>', warn: '<4>', error: '<3>' };

/** Whether stdout goes to the journal: systemd names the stream it opened, and a program started from another service only inherits the name. */
export function toJournal(env: Env, fd = 1): boolean {
    const stream = env['JOURNAL_STREAM'];
    if (!stream) return false;
    try {
        const { dev, ino } = fstatSync(fd, { bigint: true });
        return stream === `${dev}:${ino}`;
    } catch {
        return false;
    }
}

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code;

function sizeOf(file: string): number {
    try {
        return statSync(file).size;
    } catch {
        return 0;
    }
}

/** .1 becomes .2, whose old content goes, and the file becomes .1. */
function roll(file: string): void {
    try {
        renameSync(`${file}.1`, `${file}.2`);
    } catch (error) {
        if (codeOf(error) !== 'ENOENT') throw error;
    }
    renameSync(file, `${file}.1`);
}

/** Makes the folder and the file, or throws: the folder cannot be made, or the file cannot be written. */
function prepare(file: string): void {
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, '');
}

/** The file to write to: below the first of the two roots where it can be written, else below the second one all the same. */
function chosenFile(env: Env, dataDir: string, complain: (text: string) => void): string {
    const root = env['COZART_LOG_DIR']?.trim() || DEFAULT_ROOT;
    try {
        prepare(logFileIn(root));
        return logFileIn(root);
    } catch (error) {
        const own = join(dataDir, 'logs');
        complain(`the log file ${logFileIn(root)} cannot be written (${errorText(error)}); the log goes to ${logFileIn(own)} instead`);
        try {
            prepare(logFileIn(own));
        } catch {
            // the first line says so, and every later one tries again
        }
        return logFileIn(own);
    }
}

/** Appends lines to the file, never throws; each kind of trouble is told once, until it is over. */
function appender(file: string, maxBytes: number, complain: (text: string) => void): (text: string) => void {
    let stuck = false;
    let failing = false;
    const append = (text: string): void => {
        if (sizeOf(file) >= maxBytes) {
            try {
                roll(file);
                stuck = false;
            } catch (error) {
                if (!stuck) complain(`the log file ${file} is full and cannot be renamed (${errorText(error)}); it goes on growing`);
                stuck = true;
            }
        }
        appendFileSync(file, text);
    };
    return (text) => {
        // The append that failed may have left the beginning of its line
        const whole = failing ? `\n${text}` : text;
        try {
            try {
                append(whole);
            } catch (error) {
                if (codeOf(error) !== 'ENOENT') throw error;
                mkdirSync(dirname(file), { recursive: true });
                append(whole);
            }
            failing = false;
        } catch (error) {
            if (!failing) complain(`the log file ${file} cannot be written (${errorText(error)}); the log goes on without it`);
            failing = true;
        }
    };
}

export interface LogFileOptions {
    readonly env: Env;
    readonly dataDir: string;
    /** The tests set these: the size at which the file is rolled, and where stdout and stderr go. */
    readonly maxBytes?: number;
    readonly out?: (text: string) => void;
    readonly err?: (text: string) => void;
}

/** From here on log() writes to the log file too. The path of the file. */
export function openLogFile({
    env, dataDir, maxBytes = MAX_BYTES, out = (text) => void process.stdout.write(text), err = (text) => void process.stderr.write(text),
}: LogFileOptions): string {
    const journal = toJournal(env);
    const complain = (text: string): void => err(`${toJournal(env, 2) ? PRIORITY.warn : ''}${text}\n`);
    const file = chosenFile(env, dataDir, complain);
    const append = appender(file, maxBytes, complain);
    writeLogWith((at, level, line) => {
        // Debug lines were never in the .NET app's log either
        if (level === 'debug') return;
        append(fileLine(at, level, line));
        out(`${journal ? PRIORITY[level] : ''}${line}\n`);
    });
    return file;
}
