// What a run says: every line goes to stdout or stderr (the journal, when a unit runs it) and, once the run holds the
// lock, also into its run log, /var/lib/itemlogistics-update/state/<UTC time>-<command>.log (root 0600).
import { basename, join } from 'node:path';
import type { FileHandle } from 'node:fs/promises';
import { createNew, errno, stamp } from './files.ts';

export interface Io {
    out(line: string): void;
    err(line: string): void;
}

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
