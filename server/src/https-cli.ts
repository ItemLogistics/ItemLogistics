// `node server.mjs https use-local|restore|status --data <folder> [--port <n>]`: the app's HTTPS settings in the shared
// database, for the certificate tool (itemlogistics-cert, docs/https-local-ca.md). Root runs it as the service user, so
// the database and its -wal and -shm files stay the service user's; it refuses to run as root. use-local and restore run
// while the app is stopped (`runuser -u itemlogistics -- ...`), status beside it in a unit of its own
// (update/service.ts).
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
// Exit codes: 0 done, 1 refused or failed, 2 wrong use.
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { audited } from './audit/record.ts';
import { CLI } from './audit/who.ts';
import { get, openDb, withImmediate, type Db } from './db/sqlite.ts';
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

function openDatabase(data: string, readOnly = false): Db {
    if (!isAbsolute(data)) throw new Refused(`--data ${JSON.stringify(data)} is not an absolute path`);
    const file = join(data, 'inventory.db');
    let stat;
    try {
        stat = lstatSync(file);
    } catch {
        throw new Refused(`${file} is missing: start the app once first, it makes the database`);
    }
    if (!stat.isFile()) throw new Refused(`${file} is not a regular file`);
    const db = openDb(file, { readOnly, timeoutMs: 30_000 });
    if (get(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'AppSettings'") === undefined) {
        db.close();
        throw new Refused(`${file} has no AppSettings table: start the app once first, it sets up the database`);
    }
    return db;
}

/** Runs body in one transaction, with its entries of the audit history (audit/record.ts). */
const write = <T>(db: Db, body: () => T): T => withImmediate(db, () => audited(db, CLI, new Date(), body), 0);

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

/** Runs `https <command> ...`; the exit code. */
export function httpsCommand(args: readonly string[], io: HttpsIo): number {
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
            throw new Refused('runs as the app\'s service user, never as root (runuser -u itemlogistics -- ...), so the database '
                + 'files stay the service user\'s');
        }
        const before = command === 'restore' ? parseBefore(io.stdin()) : null;
        const given = flags.has('--port') ? port(flags.get('--port')!) : null;
        const db = openDatabase(flags.get('--data')!, command === 'status');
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
            const was = write(db, () => {
                const old = readSettings(db);
                setSettings(db, {
                    'https.enabled': 'true', 'https.mode': 'manual', 'https.cert.password': null, ...(given ? { 'https.port': given } : {}),
                });
                return old;
            });
            const effective = Number(readSettings(db)['https.port']);
            io.out(JSON.stringify({ event: 'https-use-local', before: was, port: Number.isInteger(effective) && effective > 0 ? effective : 443 }));
            return 0;
        } finally {
            db.close();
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
