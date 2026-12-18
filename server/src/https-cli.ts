// `node server.mjs https use-local|restore --data <folder> [--port <n>]`: the app's HTTPS settings in the shared
// database, for the certificate tool (itemlogistics-cert use, docs/https-local-ca.md). Root runs it as the service
// user (`runuser -u itemlogistics -- ...`) while the app is stopped, so the database and its -wal and -shm files stay
// the service user's; it refuses to run as root.
//
//   use-local  sets the app's manual HTTPS mode for the .pfx the tool wrote: https.enabled = true, https.mode = manual,
//              https.cert.password = NULL (the .pfx has no password) and https.port when --port is given. Prints one
//              JSON line: the four settings as they were ("before") and the HTTPS port that now applies ("port").
//   restore    puts the four settings back from such a "before" object, read as JSON from stdin (a NULL setting is
//              removed): the way back when the new certificate is not served.
//
// The settings are the keys the .NET app reads at its start (LoadHttpsConfig in src/InventoryStore.App/Program.cs) and
// the Settings page writes; for Kestrel a local-CA certificate is just a manual .pfx. The write runs in one
// BEGIN IMMEDIATE transaction, as every write to the shared database does (server/README.md, "One database file").
// Exit codes: 0 done, 1 refused or failed, 2 wrong use.
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const HTTPS_KEYS = ['https.enabled', 'https.mode', 'https.port', 'https.cert.password'] as const;
type Key = typeof HTTPS_KEYS[number];
export type HttpsSettings = Record<Key, string | null>;

const USAGE = 'usage: node server.mjs https use-local --data <data folder> [--port <https port>]\n'
    + '       node server.mjs https restore --data <data folder>   (the settings as JSON on stdin)';

export interface HttpsIo {
    out(line: string): void;
    err(line: string): void;
    /** The text on stdin (restore). */
    stdin(): string;
    readonly uid: number;
}

class Refused extends Error {}

/** The way EF Core writes a DateTime: UTC, a space, up to seven digits of the second, no zone. */
const efDate = (d = new Date()): string => d.toISOString().replace('T', ' ').replace('Z', '').replace(/\.?0+$/, '');

const sql = (db: DatabaseSync, text: string): void => {
    db.prepare(text).run();
};

function openDatabase(data: string): DatabaseSync {
    if (!isAbsolute(data)) throw new Refused(`--data ${JSON.stringify(data)} is not an absolute path`);
    const file = join(data, 'inventory.db');
    let stat;
    try {
        stat = lstatSync(file);
    } catch {
        throw new Refused(`${file} is missing: start the app once first, it makes the database`);
    }
    if (!stat.isFile()) throw new Refused(`${file} is not a regular file`);
    const db = new DatabaseSync(file, { timeout: 30_000, allowExtension: false });
    const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'AppSettings'").get();
    if (!table) {
        db.close();
        throw new Refused(`${file} has no AppSettings table: start the app once first, it sets up the database`);
    }
    return db;
}

/** Runs body in BEGIN IMMEDIATE ... COMMIT (ROLLBACK on an error). */
function write<T>(db: DatabaseSync, body: () => T): T {
    sql(db, 'BEGIN IMMEDIATE');
    try {
        const result = body();
        sql(db, 'COMMIT');
        return result;
    } catch (error) {
        sql(db, 'ROLLBACK');
        throw error;
    }
}

function readSettings(db: DatabaseSync): HttpsSettings {
    const get = db.prepare('SELECT Value FROM AppSettings WHERE Key = ?');
    const out = {} as HttpsSettings;
    for (const key of HTTPS_KEYS) {
        const row = get.get(key) as { Value: string | null } | undefined;
        out[key] = row?.Value ?? null;
    }
    return out;
}

function setSettings(db: DatabaseSync, values: Partial<HttpsSettings>): void {
    const upsert = db.prepare('INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, ?) '
        + 'ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value, UpdatedAt = excluded.UpdatedAt');
    const remove = db.prepare('DELETE FROM AppSettings WHERE Key = ?');
    for (const [key, value] of Object.entries(values)) {
        if (value === null) remove.run(key);
        else upsert.run(key, value, efDate());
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
    if (!['use-local', 'restore'].includes(command) || !flags.has('--data') || (command === 'restore' && flags.has('--port'))) {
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
        const db = openDatabase(flags.get('--data')!);
        try {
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
