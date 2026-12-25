// What a run says: every line goes to stdout or stderr (the journal, when a unit runs it) and, once the run holds the
// lock, also into its run log, /var/lib/itemlogistics-update/state/<UTC time>-<command>.log (root 0600).
import { basename, join } from 'node:path';
import type { FileHandle } from 'node:fs/promises';
import { createNew, errno, stamp } from './files.ts';

export interface Io {
    out(line: string): void;
    err(line: string): void;
}

// Control characters (C0 but tab, DEL, C1), the Arabic letter mark, zero-width characters, the left-to-right and
// right-to-left marks, line and paragraph separators, bidirectional embeddings, overrides and isolates, the word
// joiner and the byte order mark.
const HIDDEN = '\\u007f-\\u009f\\u061c\\u200b-\\u200f\\u2028\\u2029\\u202a-\\u202e\\u2060\\u2066-\\u2069\\ufeff';
const UNSAFE = new RegExp(`[\\u0000-\\u0008\\u000a-\\u001f${HIDDEN}]`, 'g');
const UNSAFE_BUT_NEWLINE = new RegExp(`[\\u0000-\\u0008\\u000b-\\u001f${HIDDEN}]`, 'g');

/**
 * The text as \uXXXX escapes where it could steer the terminal, hide or reorder characters, or start a line of its
 * own. Only the signed notes keep their newlines (newlines: true); every other text, an error message for example,
 * may carry words from an unsigned file and must stay on its one line.
 */
export const printable = (value: string, { newlines = false } = {}): string =>
    value.replace(newlines ? UNSAFE_BUT_NEWLINE : UNSAFE, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

export class Log {
    private file: FileHandle | null = null;
    private pending: Promise<unknown> = Promise.resolve();
    private path: string | null = null;
    private readonly io: Io;
    private readonly prefix: string;

    constructor(io: Io, prefix = 'itemlogistics-update') {
        this.io = io;
        this.prefix = prefix;
    }

    /** Opens the run log in the state folder; from now on every line is kept there too. */
    async open(stateDir: string, command: string, now = new Date()): Promise<void> {
        // Two runs in the same second get -2, -3, ... (prune.ts knows the pattern).
        for (let n = 1; ; n++) {
            const path = join(stateDir, `${stamp(now)}-${command}${n > 1 ? `-${n}` : ''}.log`);
            try {
                this.file = await createNew(path, 0o600);
                this.path = path;
                return;
            } catch (error) {
                if (errno(error) !== 'EEXIST' || n >= 100) throw error;
            }
        }
    }

    /** The run log's file name, or null before open. */
    get name(): string | null {
        return this.path === null ? null : basename(this.path);
    }

    private keep(line: string): void {
        // One write after the other, so the lines keep their order; a failed write to the log must not stop the run.
        const file = this.file;
        if (!file) return;
        const text = `${new Date().toISOString()} ${line}\n`;
        this.pending = this.pending.then(() => file.write(text, null, 'utf8')).catch(() => {});
    }

    info(line: string): void {
        this.io.out(line);
        this.keep(line);
    }

    error(line: string): void {
        this.io.err(`${this.prefix}: ${line}`);
        this.keep(`ERROR ${line}`);
    }

    /** What was said so far is on the disk, as far as the disk takes it. */
    async sync(): Promise<void> {
        await this.pending;
        await this.file?.sync().catch(() => {});
    }

    async close(): Promise<void> {
        const file = this.file;
        this.file = null;
        if (!file) return;
        try {
            await this.pending;
            await file.sync();
        } finally {
            await file.close();
        }
    }
}
