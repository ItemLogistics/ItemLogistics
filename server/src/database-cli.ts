// `node server.mjs database check|move|use|put-back`: what an administrator does with the PostgreSQL database
// that ITEMLOGISTICS_DATABASE names (#50), its password in ITEMLOGISTICS_DATABASE_PASSWORD; `sudo itemlogistics-server database ...` gives both.
//   check      whether the app can work with it: it is reached, has the version, the encoding and the rights the app needs, and is empty or ours
//              (db/postgres/migrate.ts). It makes the tables and takes them back, and changes nothing. When tables have to change, a start needs
//              ITEMLOGISTICS_DATA for the copy before that, or ITEMLOGISTICS_DATABASE_COPY=off, and so does this
//   move       moves the data of a server from its SQLite file into this database, which must be new and empty, while no server runs
//              (db/postgres/move.ts). The address stands in database.env before that, as systemd gives it and the password to this command,
//              which could not write there: it runs as the service user, and the file is root's. The start is safe all the time: with the address
//              it refuses until everything is moved, without it the server goes on with its file until then and refuses after that
//   use        takes the mark off a file that was moved, so that a server starts with it again; its data is that of the day of the move
//   put-back   reads a copy that migrate wrote before it changed tables, <data>/backups/<time>-migrate-to-<id>.db, into this database, which
//              must be new and empty, while no server uses it (db/postgres/put-back.ts). The file is only read
// One JSON line per step on stdout (log.ts), as migrate. Exit codes: 0 done, 1 refused or failed, the database is as it was unless the line's
// "note" says otherwise, 2 wrong use.
import { isAbsolute } from 'node:path';
import { checkHistoryNow } from './audit/check.ts';
import { rootRefused } from './db/command-rules.ts';
import { EXIT, type Log } from './db/migrator.ts';
import { copyFolder, DATABASE, PlaceError, readPlace, takePassword, type Place } from './db/place.ts';
import { checkPlace } from './db/postgres/migrate.ts';
import { moveTo, useAgain } from './db/postgres/move.ts';
import { putBackAt } from './db/postgres/put-back.ts';
import { log } from './log.ts';

const USAGE = 'usage: node server.mjs database check\n'
    + '       node server.mjs database move --from <absolute file>   (the SQLite file of a stopped server, into an empty database)\n'
    + '       node server.mjs database put-back --from <absolute file>   (a copy from the folder backups)\n'
    + `for the PostgreSQL database that ${DATABASE} names\n`
    + '       node server.mjs database use --db <absolute file>   (to work again with a file whose data was moved)';
/** Which option each command takes; its value is a path. */
const OPTIONS: Readonly<Record<string, string | null>> = { check: null, move: '--from', use: '--db', 'put-back': '--from' };

type Env = Record<string, string | undefined>;
interface Asked { readonly place: Place; readonly file: string; readonly say: Log; readonly env: Env }

function runCommand(command: string, { place, file, say, env }: Asked): number {
    if (command === 'use') return useAgain(file, say);
    if (place.kind === 'sqlite') throw new PlaceError(`${DATABASE} is not set, so the data is in the SQLite file\n${USAGE}`);
    const password = takePassword(env);
    if (command === 'check') return checkPlace(place, password, say, copyFolder(env));
    if (command === 'move') return moveTo(place, password, { from: file, log: say, check: checkHistoryNow, dataDir: env['ITEMLOGISTICS_DATA']?.trim() || undefined });
    return putBackAt(place, password, { from: file, log: say });
}

/** Runs `database ...`; the exit code. */
export function databaseCommand(args: readonly string[], err: (line: string) => void = (line) => process.stderr.write(`${line}\n`), env: Env = process.env, uid = process.getuid?.() ?? -1): number {
    const [command = '', option, file = ''] = args, wanted = Object.hasOwn(OPTIONS, command) ? OPTIONS[command]! : undefined;
    if (wanted === undefined || (wanted === null ? args.length !== 1 : args.length !== 3 || option !== wanted || !isAbsolute(file))) {
        err(USAGE);
        return EXIT.usage;
    }
    // Both write into the file
    const root = command === 'move' || command === 'use' ? rootRefused(uid, { kind: 'sqlite', file }, env) : null;
    if (root !== null) {
        err(`database: ${root}`);
        return EXIT.usage;
    }
    try {
        return runCommand(command, { place: readPlace(env, ''), file, say: (level, event, fields = {}) => log(level, event, { event, ...fields }), env });
    } catch (error) {
        if (!(error instanceof PlaceError)) throw error;
        err(error.message);
    }
    return EXIT.usage;
}
