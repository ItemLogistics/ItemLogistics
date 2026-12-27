// Entry point: node src/main.ts <command> (development) or node server.mjs <command> (the bundle).
//   start           the server (front/start.ts); its settings come from the environment, it takes no arguments
//   https           sets or shows the HTTPS settings for the certificate tool and exits (https-cli.ts)
//   migrate         sets up or updates the tables of the database and exits (migrate-cli.ts, src/db)
//   database        looks at a PostgreSQL database, moves the data of a SQLite file into one, or puts a copy of one back (database-cli.ts)
//   notify          shows or brakes the notification sender (notify/cli.ts)
//   audit           checks the audit history of a database (audit/cli.ts)
//   keys            lists the signing keys this server trusts, as `update.mjs keys` does (update/keys.ts); the release check reads them
//   restore|backup  the children of a restore and a backup in the server (restore/command.ts)
// Exit codes: those of the command, 2 for wrong use.
import { fileURLToPath } from 'node:url';
import { auditCommand } from './audit/cli.ts';
import { databaseCommand } from './database-cli.ts';
import { startServer } from './front/start.ts';
import { httpsCommand, processIo } from './https-cli.ts';
import { migrateCommand } from './migrate-cli.ts';
import { notifyCommand } from './notify/cli.ts';
import { backupCommand, restoreCommand } from './restore/command.ts';
import { builtInKeys, isTestBuild, keyLines } from './update/keys.ts';

const [command, ...args] = process.argv.slice(2);
if (command === 'https') process.exit(httpsCommand(args, processIo()));
if (command === 'migrate') process.exit(migrateCommand(args));
if (command === 'database') process.exit(databaseCommand(args));
if (command === 'restore') process.exit(await restoreCommand(args));
if (command === 'backup') process.exit(backupCommand(args));
if (command === 'notify') process.exit(notifyCommand(args));
if (command === 'audit') process.exit(await auditCommand(args));
if (command === 'keys' && args.length === 0) {
    const io = processIo();
    if (isTestBuild()) io.err('server.mjs: THIS IS A TEST BUILD: it trusts test keys');
    for (const line of keyLines(builtInKeys())) io.out(line);
    process.exit(0);
}
// It never comes back here
if (command === 'start' && args.length === 0) await startServer(process.env, fileURLToPath(import.meta.url));
process.stderr.write('usage: node server.mjs start   (the server; its settings come from the environment)\n'
    + '       node server.mjs https use-local|restore|status ...   (the certificate tool runs it)\n'
    + '       node server.mjs migrate [--check | --for-restore | --wipe] [--db <file>]   (the server runs it before it starts)\n'
    + '       node server.mjs database check|move|use|put-back ...   (a PostgreSQL database, the move to it, and the copies of it)\n'
    + '       node server.mjs restore|backup ...   (the server runs them)\n'
    + '       node server.mjs notify status|pause|resume [--db <file>]   (the notification sender)\n'
    + '       node server.mjs audit check [--db <file>] [--entry <number>]   (whether the audit history is complete and unchanged)\n'
    + '       node server.mjs keys   (the signing keys this server trusts)\n'
    + 'Without --db it is the PostgreSQL database that ITEMLOGISTICS_DATABASE names.\n');
process.exit(2);
