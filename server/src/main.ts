// Entry point: node src/main.ts serve (development) or node server.mjs serve (the bundle).
//
// 1. Reads the internal key from the first line of stdin.
// 2. Listens on 127.0.0.1, on ITEMLOGISTICS_NODE_PORT or a free port.
// 3. Prints one JSON line with "event":"ready" and the port.
// 4. Stops when stdin closes (the parent is gone), on SIGTERM and on SIGINT.
//
// Exit codes: 0 stopped, 1 could not listen or stop in time, 2 wrong use (command, key, port).

import { serve } from '@hono/node-server';
import type { Server } from 'node:http';
import { createApp } from './app.ts';
import { ConfigError, loadConfig } from './config.ts';
import { KeyError, watchStdin } from './key.ts';
import { errorText, log } from './log.ts';

const KEY_TIMEOUT_MS = 10_000;
const STOP_TIMEOUT_MS = 5_000;
const STOP_GRACE_MS = 500;

if (process.argv[2] !== 'serve' || process.argv.length !== 3) {
    process.stderr.write('usage: node server.mjs serve   (the internal key is the first line on stdin)\n');
    process.exit(2);
}

const stdin = watchStdin(process.stdin, KEY_TIMEOUT_MS);

// A wrong port or key is a usage error: log it and exit 2. Anything else is a bug and crashes with its stack.
function usageError(error: unknown): never {
    if (!(error instanceof ConfigError || error instanceof KeyError)) throw error;
    log('error', error.message);
    process.exit(2);
}

const config = (() => {
    try {
        return loadConfig(process.env);
    } catch (error) {
        return usageError(error);
    }
})();
const key = await stdin.key.catch(usageError);

// serve() gives an HTTP/1.1 server here, because no HTTP/2 options are passed.
const server = serve({ fetch: createApp(key).fetch, hostname: config.hostname, port: config.port }, (info) => {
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
