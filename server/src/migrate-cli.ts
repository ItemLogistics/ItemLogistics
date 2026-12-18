// `node server.mjs migrate --db <file> [--for-restore]` and `node server.mjs migrate --check --db <file>`: sets up the
// tables of a database file or brings them up to date (src/db, #65 step 4). The .NET app runs it before it starts
// (and nothing listens before it is done), and on the uploaded copy of a restore before that replaces the data. It runs
// as the user that owns the data folder, never as root for another user's folder. One JSON line per step on stdout
// (log.ts), each with "event"; a refusal is {"level":"error","event":"refused","reason":...}.
// Exit codes: 0 the database is ready (or, with --check, needs no change); 1 refused or failed, the database is as it
// was; 2 wrong use; 3 (--check only) changes are pending and would succeed.
import { EXIT, migrate, type Mode } from './db/migrator.ts';
import { log } from './log.ts';

const USAGE = 'usage: node server.mjs migrate --db <absolute database file> [--for-restore]\n'
    + '       node server.mjs migrate --check --db <absolute database file>';

/** Runs `migrate ...`; the exit code. */
export function migrateCommand(args: readonly string[], err: (line: string) => void = (line) => process.stderr.write(`${line}\n`)): number {
    let file: string | undefined;
    const flags = new Set<string>();
    for (let i = 0; i < args.length; i++) {
        const arg = args[i]!;
        if (arg === '--db' && file === undefined && args[i + 1] !== undefined) file = args[++i];
        else if ((arg === '--check' || arg === '--for-restore') && !flags.has(arg)) flags.add(arg);
        else file = '';
    }
    if (!file || flags.size > 1) {
        err(USAGE);
        return EXIT.usage;
    }
    const mode: Mode = flags.has('--check') ? 'check' : flags.has('--for-restore') ? 'restore' : 'start';
    return migrate(file, {
        mode,
        log: (level, event, fields = {}) => log(level, event, { event, ...fields }),
    });
}
