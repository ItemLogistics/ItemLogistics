// `node server.mjs database check` and `node server.mjs database put-back --from <file>`: what an administrator does with the PostgreSQL database
// that ITEMLOGISTICS_DATABASE names (#50), its password in ITEMLOGISTICS_DATABASE_PASSWORD; `sudo itemlogistics-server database ...` gives both.
//   check      whether the app can work with it: it is reached, has the version, the encoding and the rights the app needs, and is empty or ours
//              (db/postgres/migrate.ts). It makes the tables and takes them back, and changes nothing. When tables have to change, a start needs
//              ITEMLOGISTICS_DATA for the copy before that, or ITEMLOGISTICS_DATABASE_COPY=off, and so does this
//   put-back   reads a copy that migrate wrote before it changed tables, <data>/backups/<time>-migrate-to-<id>.db, into this database, which
//              must be new and empty, while no server uses it (db/postgres/put-back.ts). The file is only read
// One JSON line per step on stdout (log.ts), as migrate. Exit codes: 0 done, 1 refused or failed, the database is as it was unless the line's
// "note" says otherwise, 2 wrong use.
import { isAbsolute } from 'node:path';
import { EXIT, type Log } from './db/migrator.ts';
import { copyFolder, DATABASE, PlaceError, readPlace, takePassword } from './db/place.ts';
import { checkPlace } from './db/postgres/migrate.ts';
import { putBackAt } from './db/postgres/put-back.ts';
import { log } from './log.ts';

const USAGE = 'usage: node server.mjs database check\n'
    + '       node server.mjs database put-back --from <absolute file>   (a copy from the folder backups)\n'
    + `for the PostgreSQL database that ${DATABASE} names`;

/** Runs `database ...`; the exit code. */
export function databaseCommand(args: readonly string[], err: (line: string) => void = (line) => process.stderr.write(`${line}\n`), env: Record<string, string | undefined> = process.env): number {
    const [command, option, from] = args;
    try {
        const place = readPlace(env, ''), say: Log = (level, event, fields = {}) => log(level, event, { event, ...fields });
        if (place.kind === 'postgres' && command === 'check' && args.length === 1) return checkPlace(place, takePassword(env), say, copyFolder(env));
        if (place.kind === 'postgres' && command === 'put-back' && args.length === 3 && option === '--from' && isAbsolute(from!)) return putBackAt(place, takePassword(env), { from: from!, log: say });
        err(place.kind === 'sqlite' && (command === 'check' || command === 'put-back') ? `${DATABASE} is not set, so the data is in the SQLite file\n${USAGE}` : USAGE);
    } catch (error) {
        if (!(error instanceof PlaceError)) throw error;
        err(error.message);
    }
    return EXIT.usage;
}
