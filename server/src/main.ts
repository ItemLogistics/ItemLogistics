// Entry point: node src/main.ts <command> (development) or node server.mjs <command> (the bundle).
//   start           the server (front/start.ts); its settings come from the environment, it takes no arguments
//   https           sets or shows the HTTPS settings for the certificate tool and exits (https-cli.ts)
//   migrate         sets up or updates the tables of the database file and exits (migrate-cli.ts, src/db)
//   notify          shows or brakes the notification sender (notify/cli.ts)
//   audit           checks the audit history of a database file (audit/cli.ts)
//   restore|backup  the children of a restore and a backup in the server (restore/command.ts)
// Exit codes: those of the command, 2 for wrong use.
import { fileURLToPath } from 'node:url';
import { auditCommand } from './audit/cli.ts';
import { startServer } from './front/start.ts';
import { httpsCommand, processIo } from './https-cli.ts';
import { migrateCommand } from './migrate-cli.ts';
import { notifyCommand } from './notify/cli.ts';
import { backupCommand, restoreCommand } from './restore/command.ts';

const [command, ...args] = process.argv.slice(2);
if (command === 'https') process.exit(httpsCommand(args, processIo()));
if (command === 'migrate') process.exit(migrateCommand(args));
if (command === 'restore') process.exit(await restoreCommand(args));
if (command === 'backup') process.exit(backupCommand(args));
if (command === 'notify') process.exit(notifyCommand(args));
if (command === 'audit') process.exit(await auditCommand(args));
// It never comes back here
if (command === 'start' && args.length === 0) await startServer(process.env, fileURLToPath(import.meta.url));
process.stderr.write('usage: node server.mjs start   (the server; its settings come from the environment)\n'
    + '       node server.mjs https use-local|restore|status ...   (the certificate tool runs it)\n'
    + '       node server.mjs migrate [--check | --for-restore | --wipe] --db <file>   (the server runs it before it starts)\n'
    + '       node server.mjs restore|backup ...   (the server runs them)\n'
    + '       node server.mjs notify status|pause|resume --db <file>   (the notification sender)\n'
    + '       node server.mjs audit check --db <file> [--entry <number>]   (whether the audit history is complete and unchanged)\n');
process.exit(2);
