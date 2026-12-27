// `node server.mjs migrate --db <file> [--for-restore | --wipe]` and `node server.mjs migrate --check --db <file>`: sets up
// the tables of a database file or brings them up to date (src/db, #65 step 4). --wipe also rebuilds the file at the end
// (db/wipe.ts), for an admin after a "wipe-skipped" warning, once there is room. The server runs it before it opens a port
// (and nothing listens before it is done), and on the uploaded copy of a restore before that replaces the data. It runs
// as the user that owns the data folder, never as root for another user's folder. One JSON line per step on stdout
// (log.ts), each with "event"; a refusal is {"level":"error","event":"refused","reason":...}.
// Without --db it is the PostgreSQL database that ITEMLOGISTICS_DATABASE names (#50, db/postgres/migrate.ts); --for-restore and --wipe are
// for a file only. Before it changes tables there, a copy goes into the folder backups of ITEMLOGISTICS_DATA, unless ITEMLOGISTICS_DATABASE_COPY=off.
// Exit codes: 0 the database is ready (or, with --check, needs no change); 1 refused or failed, the database is as it
// was, unless the line's "note" says it was brought up to date (with --for-restore, whose last step rebuilds the file
// and needs room for it in its folder and in SQLite's temporary folder: run it again once the reason is fixed); 2 wrong
// use; 3 (--check only) changes are pending and would succeed; 4 (--wipe only) the database is ready, but the rebuild
// was skipped ("wipe-skipped" says why; also when the database comes from a newer release).
import { commandPlace, notOfTheApp, rootRefused } from './db/command-rules.ts';
import { EXIT, migrate, type Log, type Mode } from './db/migrator.ts';
import { copyFolder, DATABASE, PlaceError, takePassword, type PostgresPlace } from './db/place.ts';
import { migratePlace } from './db/postgres/migrate.ts';
import { log } from './log.ts';

const USAGE = 'usage: node server.mjs migrate --db <absolute database file> [--for-restore | --wipe]\n'
    + '       node server.mjs migrate --check --db <absolute database file>\n'
    + `       node server.mjs migrate [--check]   (the PostgreSQL database that ${DATABASE} names)`;

/** Runs `migrate ...`; the exit code. */
export function migrateCommand(args: readonly string[], err: (line: string) => void = (line) => process.stderr.write(`${line}\n`), env: Record<string, string | undefined> = process.env, uid = process.getuid?.() ?? -1): number {
    let file: string | undefined;
    const flags = new Set<string>();
    for (let i = 0; i < args.length; i++) {
        const arg = args[i]!;
        if (arg === '--db' && file === undefined && args[i + 1] !== undefined) file = args[++i];
        else if ((arg === '--check' || arg === '--for-restore' || arg === '--wipe') && !flags.has(arg)) flags.add(arg);
        else file = '';
    }
    let place: PostgresPlace | undefined, copyTo: string | null | undefined;
    try {
        const named = file === undefined ? commandPlace(file, env) : null;
        if (named?.kind === 'postgres') place = named;
        if (place !== undefined) copyTo = copyFolder(env);
    } catch (error) {
        if (!(error instanceof PlaceError)) throw error;
        err(error.message);
        return EXIT.usage;
    }
    if (place === undefined ? !file || flags.size > 1 : flags.has('--for-restore') || flags.has('--wipe')) {
        err(USAGE);
        return EXIT.usage;
    }
    const say: Log = (level, event, fields = {}) => log(level, event, { event, ...fields });
    if (place !== undefined) {
        const root = rootRefused(uid, place, env);
        if (root === null) return migratePlace(place, takePassword(env), { mode: flags.has('--check') ? 'check' : 'start', log: say, copyTo });
        say('error', 'usage', { reason: root });
        return EXIT.usage;
    }
    const other = notOfTheApp(file!, env);
    if (other !== null) say('warn', 'other-database', { db: file!, note: other });
    const mode: Mode = flags.has('--check') ? 'check' : flags.has('--for-restore') ? 'restore' : 'start';
    return migrate(file!, {
        mode,
        wipe: flags.has('--wipe'),
        log: say,
    });
}
