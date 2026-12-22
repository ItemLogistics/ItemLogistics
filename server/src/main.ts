// Entry point: node src/main.ts serve (development) or node server.mjs serve --db <file> [--wwwroot <folder>]
// [--zones <file>] (the bundle, as the .NET app starts it). `server.mjs https ...` sets the app's HTTPS settings for
// the certificate tool instead and exits
// (https-cli.ts); `server.mjs migrate ...` sets up or updates the tables of the database file and exits (migrate-cli.ts,
// src/db); `server.mjs notify status|pause|resume ...` shows or brakes the notification sender (notify/cli.ts).
//
// 1. Reads the internal key from the first line of stdin, and the translations (modules/texts/catalog.ts). Finds the
//    pages' scripts and style sheets (pages/assets.ts, --wwwroot): without them, a warning and links without versions.
//    Reads the user guide's files (modules/guide/files.ts): one warning for each that is missing, which answers 404.
//    Reads the time zones of the setup page (lib/time-zones.ts, --zones): without them, a warning and none to choose.
// 2. Opens the sign-ins in the database file of --db (signin/store.ts) and starts their clean-up. Without --db, or
//    without the Sessions table, the session routes and the routes of #65 step 7 answer 503 (lib/db-access.ts stepDbAccess).
//    Sets the proxy of the environment (lib/outbound/proxy.ts).
//    With the queue tables there, starts the notification sender (notify/sender.ts) and the plan of the mails
//    (notify/mail-plan.ts); they stop first when the server stops, the sender writing the results that came.
// 3. Listens on 127.0.0.1, on ITEMLOGISTICS_NODE_PORT or a free port.
// 4. Prints one JSON line with "event":"ready" and the port.
// 5. Stops when stdin closes (the parent is gone), on SIGTERM and on SIGINT.
//
// Exit codes: 0 stopped, 1 could not listen or stop in time, 2 wrong use (command, key, port, translations, clean-up
// interval, notification settings of the tests).

import { serve } from '@hono/node-server';
import type { Server } from 'node:http';
import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';
import { stepDbAccess } from './lib/db-access.ts';
import { createLookups } from './lib/outbound/get.ts';
import { schedulePrune } from './modules/lookup/cache.ts';
import { httpsCommand, processIo } from './https-cli.ts';
import { migrateCommand } from './migrate-cli.ts';
import { cleanUpTimes, ConfigError, loadConfig, notifySecond, outbound } from './config.ts';
import { KeyError, watchStdin } from './key.ts';
import { errorText, log } from './log.ts';
import { LANGUAGES, loadTexts, textsFolder, type Texts } from './modules/texts/catalog.ts';
import { notifyCommand } from './notify/cli.ts';
import { startMailPlan } from './notify/mail-plan.ts';
import { useProxy } from './lib/outbound/proxy.ts';
import { openNotify, startSender } from './notify/sender.ts';
import { CLEANUP_TIMES, openSessionStore, scheduleCleanUp } from './signin/store.ts';
import { loadAssets, webrootFolder } from './pages/assets.ts';
import { guideFolder, loadGuide } from './modules/guide/files.ts';
import { parseServeArgs } from './serve-args.ts';
import { loadTimeZones } from './lib/time-zones.ts';

const KEY_TIMEOUT_MS = 10_000;
const STOP_TIMEOUT_MS = 5_000;
const STOP_GRACE_MS = 500;

if (process.argv[2] === 'https') process.exit(httpsCommand(process.argv.slice(3), processIo()));
if (process.argv[2] === 'migrate') process.exit(migrateCommand(process.argv.slice(3)));
if (process.argv[2] === 'notify') process.exit(notifyCommand(process.argv.slice(3)));
// serve, with --db <absolute database file>, --wwwroot <absolute folder> and --zones <absolute file> in any order (serve-args.ts)
const serveArgs = parseServeArgs(process.argv.slice(3));
if (process.argv[2] !== 'serve' || serveArgs === null) {
    process.stderr.write('usage: node server.mjs serve [--db <absolute database file>] [--wwwroot <absolute folder>] [--zones <absolute file>]   (the internal key is the first line on stdin)\n'
        + '       node server.mjs https use-local|restore ...   (the certificate tool runs it)\n'
        + '       node server.mjs migrate [--check | --for-restore | --wipe] --db <file>   (the app runs it before it starts)\n'
        + '       node server.mjs notify status|pause|resume --db <file>   (the notification sender)\n');
    process.exit(2);
}

const stdin = watchStdin(process.stdin, KEY_TIMEOUT_MS);

// A wrong port, key or translation file is a usage error: log it and exit 2. Anything else is a bug and crashes with
// its stack.
function usageError(error: unknown): never {
    if (!(error instanceof ConfigError || error instanceof KeyError)) throw error;
    log('error', error.message);
    process.exit(2);
}

const [config, cleanUp, notifyTimes] = (() => {
    try {
        return [loadConfig(process.env), cleanUpTimes(process.env), { second: notifySecond(process.env), outbound: outbound(process.env) }] as const;
    } catch (error) {
        return usageError(error);
    }
})();
// The folder of this file: src/ in development, the folder of server.mjs in the bundle.
const serverFolder = dirname(fileURLToPath(import.meta.url));
const texts = ((): Texts => {
    try {
        return loadTexts(textsFolder(process.env, serverFolder));
    } catch (error) {
        return usageError(error);
    }
})();
// The versions are the ?v= of the pages' script links, which the .NET app writes from its own copy of the files.
const versions = Object.fromEntries(LANGUAGES.map((code) => [`version_${code}`, texts.version(code) ?? null]));
log('info', 'texts loaded', { folder: texts.folder, ...versions });
const assets = loadAssets(webrootFolder(serveArgs.wwwroot, process.env, serverFolder), log.bind(null, 'warn'));
if (existsSync(assets.folder)) log('info', 'assets folder', { folder: assets.folder });
else log('warn', 'no assets folder: the pages link their scripts without versions', { folder: assets.folder });
const guide = await loadGuide(guideFolder(serverFolder), log.bind(null, 'warn'));
log('info', 'guide loaded', { folder: guide.folder, files: guide.files.size, bytes: guide.bytes });
const zones = loadTimeZones(serveArgs.zones, log.bind(null, 'warn'));
if (zones.file !== null) log('info', 'time zones loaded', { file: zones.file, zones: zones.options.length });
const key = await stdin.key.catch(usageError);

const sessions = openSessionStore(serveArgs.db, log);
if (sessions !== null) scheduleCleanUp(sessions, log, cleanUp);
// The proxy variables as HttpClient read them (lib/outbound/proxy.ts), for every hop of the notifications (lib/outbound/http.ts)
useProxy(process.env, log);
const notify = sessions === null ? null : openNotify(serveArgs.db, log, notifyTimes);
const sender = notify === null ? null : startSender(notify, cleanUp ?? CLEANUP_TIMES);
const mailPlan = notify === null ? null : startMailPlan(notify, texts);
// The database and the online lookups of the routes of #65 step 7: no database (the routes answer 503) without the
// session store, that is without --db, without the file or without its tables.
const db = stepDbAccess(serveArgs.db, sessions);
const lookups = createLookups({ log, outbound: notifyTimes.outbound });
// The saved lookups (modules/lookup/cache.ts): expired rows and the limits, every hour, beside the session clean-up
if (db !== null) schedulePrune(db, log, cleanUp ?? CLEANUP_TIMES);

// serve() gives an HTTP/1.1 server here, because no HTTP/2 options are passed. Its headers may take up to 128 KiB: the
// .NET app adds the shell context of a page (pages/context.ts) to a request line and headers Kestrel allows up to 40 KB.
const app = createApp(key, texts, log, { sessions, notify, db, outbound: lookups, assets, guide, zones });
const server = serve({ fetch: app.fetch, hostname: config.hostname, port: config.port, serverOptions: { maxHeaderSize: 131_072 } }, (info) => {
    log('info', 'ready', { event: 'ready', hostname: info.address, port: info.port, pid: process.pid });
}) as Server;

server.on('error', (error: NodeJS.ErrnoException) => {
    log('error', server.listening ? 'server error' : 'cannot listen', { hostname: config.hostname, port: config.port, error: errorText(error) });
    process.exit(1);
});

let stopping = false;
function stop(reason: string): void {
    if (stopping) return;
    stopping = true;
    log('info', 'stopping', { reason });
    // Claims no more and writes the results that came; a send still in flight is cut and sent again after its lease.
    mailPlan?.stop();
    sender?.stop();
    setTimeout(() => {
        log('error', `not stopped within ${STOP_TIMEOUT_MS} ms`);
        process.exit(1);
    }, STOP_TIMEOUT_MS).unref();
    server.close(() => {
        log('info', 'stopped');
        process.exit(0);
    });
    server.closeIdleConnections();
    // A client that sent only part of a request would hold the close until the timeout. Requests here are short, so
    // whatever is still open after a moment is cut.
    setTimeout(() => server.closeAllConnections(), STOP_GRACE_MS).unref();
}

process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
void stdin.closed.then(() => stop('stdin closed'));
