// `node server.mjs https use-local|restore|status --data <folder> [--port <n>]`: the app's HTTPS settings in the shared
// database, for the certificate tool (itemlogistics-cert, docs/https-local-ca.md). Root runs it as the service user, so
// the database and its -wal and -shm files stay the service user's; it refuses to run as root. use-local and restore run
// while the app is stopped (`runuser -u itemlogistics -- ...`), status beside it in a unit of its own
// (update/service.ts).
// When ITEMLOGISTICS_DATABASE names a PostgreSQL database (#50), the settings are there, and an inventory.db in the folder is not looked at:
// it could be an old one.
//
//   use-local  sets the app's manual HTTPS mode for the .pfx the tool wrote: https.enabled = true, https.mode = manual,
//              https.cert.password = NULL (the .pfx has no password) and https.port when --port is given. Prints one
//              JSON line: the four settings as they were ("before") and the HTTPS port that now applies ("port").
//   restore    puts the four settings back from such a "before" object, read as JSON from stdin (a NULL setting is
//              removed): the way back when the new certificate is not served.
//   status     changes nothing; prints one JSON line: whether HTTPS is on, its mode (manual or letsencrypt) and port, as
//              the server takes them at its start. Never the password.
//
// The settings are the keys the server reads at its start (hosting/settings.ts) and
// the Settings page writes; for the server a local-CA certificate is just a manual .pfx. The write runs in one
// BEGIN IMMEDIATE transaction, as every write to the shared database does (server/README.md, "One database file"), and
// is in the audit history as one of the command line (audit/record.ts).
// Exit codes: 0 done, 1 refused or failed, 2 wrong use. The certificate tool takes 2 for a release that does not know the command, so an
// address that cannot be used is 1 here.
// use-local prints its line before it saves, and {"event":"https-unchanged"} after it when nothing was saved. So whoever finds the line as
// the last one, with whatever exit code, also of a command that was ended in the middle, has what was there before, to put it back.
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { audited } from './audit/record.ts';
import { CLI } from './audit/who.ts';
import { hasTable, withImmediate, type Db } from './db/db.ts';
import { openDb } from './db/open.ts';
import { DATABASE, placeText, readPlace, takePassword, type Place } from './db/place.ts';
import { NotKnown, Postgres } from './db/postgres/client.ts';
import { httpsSettings } from './hosting/settings.ts';
import { deleteSetting, setting, setValue } from './lib/settings.ts';

export const HTTPS_KEYS = ['https.enabled', 'https.mode', 'https.port', 'https.cert.password'] as const;
type Key = typeof HTTPS_KEYS[number];
export type HttpsSettings = Record<Key, string | null>;

const USAGE = 'usage: node server.mjs https use-local --data <data folder> [--port <https port>]\n'
    + '       node server.mjs https restore --data <data folder>   (the settings as JSON on stdin)\n'
    + '       node server.mjs https status --data <data folder>   (reads only)';

export interface HttpsIo {
    out(line: string): void;
    err(line: string): void;
    /** The text on stdin (restore). */
    stdin(): string;
    readonly uid: number;
}

class Refused extends Error {}

interface Opened { readonly db: Db; close(): void }

function openDatabase(data: string, env: Env, readOnly = false): Opened {
    if (!isAbsolute(data)) throw new Refused(`--data ${JSON.stringify(data)} is not an absolute path`);
    const place = readPlace(env, join(data, 'inventory.db'));
    if (place.kind === 'sqlite') {
        const db = openFile(place.file, { readOnly, timeoutMs: 30_000 });
        return withSettings(place, { db, close: () => db.close() });
    }
    const server = new Postgres(place, takePassword(env));
    try {
        // With the limits of a request no statement waits longer than 15 s, also a COMMIT that is never answered
        const db = server.open({ readOnly, timeoutMs: 10_000 });
        return withSettings(place, { db, close: () => { try { db.close(); } finally { server.close(); } } });
    } catch (error) {
        server.close();
        throw error;
    }
}

function openFile(file: string, options: { readonly readOnly: boolean; readonly timeoutMs: number }): Db {
    let stat;
    try {
        stat = lstatSync(file);
    } catch {
        throw new Refused(`${file} is missing: start the app once first, it makes the database`);
    }
    if (!stat.isFile()) throw new Refused(`${file} is not a regular file`);
    return openDb(file, options);
}

function withSettings(place: Place, opened: Opened): Opened {
    if (hasTable(opened.db, 'AppSettings')) return opened;
    opened.close();
    throw new Refused(`${placeText(place)} has no AppSettings table: start the app once first, it sets up the database`);
}

/** Runs body in one transaction, with its entries of the audit history (audit/record.ts). Another writer is waited for up to 30 s. */
function write<T>(db: Db, body: () => T): T {
    const retries = db.postgres === undefined ? 0 : 2;
    return withImmediate(db, () => audited(db, CLI, new Date(), body), retries);
}

const readSettings = (db: Db): HttpsSettings =>
    Object.fromEntries(HTTPS_KEYS.map((key) => [key, setting(db, key) ?? null])) as HttpsSettings;

function setSettings(db: Db, values: Partial<HttpsSettings>): void {
    for (const [key, value] of Object.entries(values)) {
        if (value === null) deleteSetting(db, key);
        else setValue(db, key, value);
    }
}

function port(text: string): string {
    const n = Number(text);
    if (!/^\d{1,5}$/.test(text) || n < 1 || n > 65535) throw new Refused(`--port ${JSON.stringify(text)} is not a port`);
    // The app binds port 80 for the redirect beside HTTPS, and serves plain HTTP on 5050.
    if (n === 80 || n === 5050) throw new Refused(`--port ${n}: the app uses that port for plain HTTP; take 443 or another one`);
    return String(n);
}

/** The "before" object of use-local, checked strictly: exactly the four keys, each a string or null. */
function parseBefore(text: string): HttpsSettings {
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch {
        throw new Refused('stdin is not JSON');
    }
    const o = value as Record<string, unknown>;
    const keys = typeof o === 'object' && o !== null && !Array.isArray(o) ? Object.keys(o) : [];
    if (keys.length !== HTTPS_KEYS.length || !HTTPS_KEYS.every((k) => keys.includes(k))) {
        throw new Refused(`stdin must name exactly ${HTTPS_KEYS.join(', ')}`);
    }
    for (const key of HTTPS_KEYS) {
        if (o[key] !== null && (typeof o[key] !== 'string' || (o[key] as string).length > 1000)) throw new Refused(`${key} is not a setting value`);
    }
    return o as HttpsSettings;
}

type Env = Record<string, string | undefined>;

/** Runs `https <command> ...`; the exit code. */
export function httpsCommand(args: readonly string[], io: HttpsIo, env: Env = process.env): number {
    const [command = '', ...rest] = args;
    const flags = new Map<string, string>();
    for (let i = 0; i < rest.length; i += 2) {
        const [flag, value] = [rest[i]!, rest[i + 1]];
        if (!['--data', '--port'].includes(flag) || value === undefined || flags.has(flag)) {
            io.err(USAGE);
            return 2;
        }
        flags.set(flag, value);
    }
    if (!['use-local', 'restore', 'status'].includes(command) || !flags.has('--data') || (command !== 'use-local' && flags.has('--port'))) {
        io.err(USAGE);
        return 2;
    }
    try {
        if (io.uid === 0) {
            throw new Refused(`runs as the app's service user, never as root (${(env[DATABASE]?.trim() ?? '') === ''
                ? 'runuser -u itemlogistics -- ...), so the database files stay the service user\'s' : 'sudo itemlogistics-server https ...)'}`);
        }
        const before = command === 'restore' ? parseBefore(io.stdin()) : null;
        const given = flags.has('--port') ? port(flags.get('--port')!) : null;
        const opened = openDatabase(flags.get('--data')!, env, command === 'status'), { db } = opened;
        try {
            if (command === 'status') {
                const { enabled, mode, port: applies } = httpsSettings(db);
                // The server takes every mode but this one as manual
                io.out(JSON.stringify({ event: 'https-status', enabled, mode: mode === 'letsencrypt' ? mode : 'manual', port: applies }));
                return 0;
            }
            if (before) {
                write(db, () => setSettings(db, before));
                io.out(JSON.stringify({ event: 'https-restored' }));
                return 0;
            }
            let reported = false;
            try {
                write(db, () => {
                    const was = readSettings(db), effective = Number(given ?? was['https.port']);
                    setSettings(db, {
                        'https.enabled': 'true', 'https.mode': 'manual', 'https.cert.password': null, ...(given ? { 'https.port': given } : {}),
                    });
                    io.out(JSON.stringify({ event: 'https-use-local', before: was, port: Number.isInteger(effective) && effective > 0 ? effective : 443 }));
                    reported = true;
                });
            } catch (error) {
                if (reported && !(error instanceof NotKnown)) io.out(JSON.stringify({ event: 'https-unchanged' }));
                throw error;
            }
            return 0;
        } finally {
            opened.close();
        }
    } catch (error) {
        io.err(`server.mjs https ${command}: ${error instanceof Refused ? 'refused' : 'failed'}: ${(error as Error).message}`);
        return 1;
    }
}

/** The process's own io: stdout, stderr, the whole of stdin, the user id. */
export const processIo = (): HttpsIo => ({
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
    stdin: () => readFileSync(0, 'utf8'),
    uid: process.getuid?.() ?? -1,
});
