// Log lines: one JSON object per line on stdout. The .NET app that starts this process reads them into its own log
// file; `start`, which has no .NET app in front, writes them to that file itself (hosting/log-file.ts). Nothing secret goes
// into a log line: no key, no request headers.

export type Level = 'debug' | 'info' | 'warn' | 'error';

// time, level and msg are set by log() itself.
export type Fields = Record<string, string | number | boolean | null> & { time?: never; level?: never; msg?: never };

// When the parent is gone, writing to stdout fails with EPIPE. That must not crash the process: the closed stdin
// stops it in an orderly way.
process.stdout.on('error', () => {});
// The same for stderr, which hosting/log-file.ts writes to when the log file cannot be written: it may lie on the same full
// disk, or its reader may be gone.
process.stderr.on('error', () => {});

/** Writes one log line, which has no line break in it. */
export type LogWriter = (at: Date, level: Level, line: string) => void;

const toStdout: LogWriter = (_at, _level, line) => void process.stdout.write(`${line}\n`);
let writer = toStdout;

/** From here on the lines go to this writer; without one, to stdout alone as at the start. */
export function writeLogWith(other: LogWriter = toStdout): void {
    writer = other;
}

export function log(level: Level, msg: string, fields: Fields = {}): void {
    const at = new Date();
    writer(at, level, JSON.stringify({ time: at.toISOString(), level, msg, ...fields }));
}

// The message of an error, never its stack or other properties, which could carry request data.
export function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
