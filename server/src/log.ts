// Log lines: one JSON object per line on stdout. The .NET app that starts this process reads them into its own log
// file. Nothing secret goes into a log line: no key, no request headers.

export type Level = 'debug' | 'info' | 'warn' | 'error';

// time, level and msg are set by log() itself.
export type Fields = Record<string, string | number | boolean | null> & { time?: never; level?: never; msg?: never };

// When the parent is gone, writing to stdout fails with EPIPE. That must not crash the process: the closed stdin
// stops it in an orderly way.
process.stdout.on('error', () => {});

export function log(level: Level, msg: string, fields: Fields = {}): void {
    process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), level, msg, ...fields })}\n`);
}

// The message of an error, never its stack or other properties, which could carry request data.
export function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
