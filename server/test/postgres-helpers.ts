// For the tests on PostgreSQL (#50): tests/postgres/run.sh starts one and says in TEST_POSTGRES where it is. Without it these tests are
// skipped; with TEST_POSTGRES_REQUIRED=1 that is a fault, so that a CI job cannot be green without them.
import { execFile, execFileSync, type PromiseWithChild } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { connectTo } from '../src/db/open.ts';
import { DATABASE, readPlace, type PostgresPlace } from '../src/db/place.ts';
import { Postgres, type PostgresDb } from '../src/db/postgres/client.ts';
import { migratePostgres } from '../src/db/postgres/migrate.ts';
import { renderPostgresSql } from '../src/db/schema-file.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const address = process.env['TEST_POSTGRES'] ?? '';
if (address === '' && process.env['TEST_POSTGRES_REQUIRED'] === '1') throw new Error('TEST_POSTGRES_REQUIRED is 1 and there is no TEST_POSTGRES: start the tests with tests/postgres/run.sh');

/** The options of a test that needs PostgreSQL. */
export const onPostgres = { skip: address === '' ? 'needs PostgreSQL: tests/postgres/run.sh' : false };

/** Runs SQL with psql (program: the one of another cluster) and gives its output, rows and columns apart as said. The first error ends it and is thrown. */
export const psql = (database: string, sql: string, options: readonly string[] = [], program = process.env['TEST_POSTGRES_PSQL'] ?? 'psql'): string =>
    execFileSync(program, ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', ...options, '-d', database],
        { input: sql, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] });

export type Test = { after(fn: () => void): void };
let admin: Postgres | undefined;
/** Runs work on a connection of the superuser, which stays open for the whole file: quicker than a psql for each statement. */
function asAdmin<T>(work: (db: PostgresDb) => T): T {
    const db = (admin ??= new Postgres(placeOf(address), null)).open({ limits: 'command', timeoutMs: 60_000 });
    try { return work(db); } finally { db.close(); }
}

/**
 * A database for one test, dropped at its end; its address. Copied from the template file by file: 14 tests at a time wait 40 ms
 * each for a copy of all our tables, and 185 ms with the way PostgreSQL takes by itself.
 */
export function testDatabase(t: Test, template = 'template0'): string {
    const name = `t_${randomBytes(8).toString('hex')}`;
    asAdmin((db) => db.own(`CREATE DATABASE ${name} TEMPLATE ${template} STRATEGY FILE_COPY`).run());
    t.after(() => asAdmin((db) => void db.own(`DROP DATABASE ${name} WITH (FORCE)`).run()));
    return inDatabase(name);
}
/** The address of another database of the same server. */
export const inDatabase = (name: string): string => address.replace(/^(postgres:\/\/[^/]*\/)[^?]*/, `$1${name}`);

/** Every table and column of schema/sqlite/current.sql, for the translator. */
export function headNames(): Set<string> {
    const sql = readFileSync(join(root, 'schema/sqlite/current.sql'), 'utf8'), names = new Set<string>();
    for (const [, table, body] of sql.matchAll(/^CREATE TABLE "(\w+)" \(([\s\S]*?)\);$/gm))
        for (const name of [table, ...[...body!.matchAll(/(?:^|,)\s*"(\w+)" [A-Z]+/gm)].map((m) => m[1])]) names.add(name!);
    for (const [, table, columns] of sql.matchAll(/^CREATE VIRTUAL TABLE "(\w+)" USING fts5\((.*), tokenize/gm))
        for (const name of [table, ...[...columns!.matchAll(/"(\w+)"/g)].map((m) => m[1])]) names.add(name!);
    return names;
}

/** A statement of the source; other: it is for SQLite only, or about one database by itself. */
export interface SourceText { readonly place: string; readonly sql: string; readonly other: boolean }
interface Place { readonly file: string; readonly line: number; readonly sql: string }

/** Every statement of the server, a part that only a running server knows as "open". */
export async function sourceTexts(): Promise<SourceText[]> {
    const scripts = join(root, 'tests/scripts');
    const { readSqlTexts } = await import(join(scripts, 'sql-texts.mjs')) as { readSqlTexts(root: string): { statements: Place[] } };
    const { notForBoth } = await import(join(scripts, 'sql-both.mjs')) as { notForBoth(place: Place): boolean };
    return readSqlTexts(root).statements.map((s) => ({ place: `${s.file}:${s.line}`, other: notForBoth(s),
        sql: s.sql.replace(/"⟨[^⟩]*⟩"|⟨[^⟩]*⟩/g, '"open"') }));
}

/** The place an address names, as the server reads it from its environment. */
export const placeOf = (address: string): PostgresPlace => readPlace({ [DATABASE]: address }, '') as PostgresPlace;

/** A server's connections to a new database of this test; both go at its end. */
export function testServer(t: Test, template?: string): { server: Postgres; address: string } {
    const address = testDatabase(t, template), server = new Postgres(placeOf(address), null);
    t.after(() => server.close());
    return { server, address };
}

let head: string | null = null;
/**
 * The name of the template with our tables, made by `migrate` once for the whole run: whichever process is first makes it, behind a lock.
 * Nobody can connect to it, so that every test can copy it; one that somebody can is left from a process that was stopped.
 */
function headTemplate(): string {
    if (head !== null) return head;
    const name = `il_head_${createHash('sha256').update(renderPostgresSql()).digest('hex').slice(0, 16)}`, said: unknown[] = [];
    asAdmin((db) => {
        db.own('SELECT pg_advisory_lock(71)').run();
        try {
            if (db.own('SELECT 1 AS "Ready" FROM pg_database WHERE datname = $1 AND NOT datallowconn').get(name) !== undefined) return;
            db.own(`DROP DATABASE IF EXISTS ${name}`).run();
            db.own(`CREATE DATABASE ${name} TEMPLATE template0`).run();
            const made = new Postgres(placeOf(inDatabase(name)), null);
            try {
                if (migratePostgres(made, { mode: 'start', log: (...line) => void said.push(line) }) !== 0) throw new Error(JSON.stringify(said));
            } finally { made.close(); }
            db.own(`ALTER DATABASE ${name} ALLOW_CONNECTIONS false`).run();
        } finally { db.own('SELECT pg_advisory_unlock(71)').run(); }
    });
    return head = name;
}

/** A new database with our tables, or as another template has it, and what openDb takes for it. */
export function ourDatabase(t: Test, template = headTemplate()): { readonly place: PostgresPlace; readonly address: string } {
    const address = testDatabase(t, template), place = placeOf(address), server = connectTo(place, null);
    t.after(() => server.close());
    return { place, address };
}

/** The connections to a new database with our tables; both go at the end of the test. */
export const headDatabase = (t: Test): Postgres => testServer(t, headTemplate()).server;

/** A thread that talks to no database: say(answer) answers, and body does it for each ask. */
export const falseWorker = (body: string): URL => new URL(`data:text/javascript,${encodeURIComponent(`import { workerData } from 'node:worker_threads';
const { port, signal } = workerData, say = (answer) => { port.postMessage(answer); Atomics.add(signal, 0, 1); Atomics.notify(signal, 0); };
port.on('message', (ask) => { ${body} });`)}`);
/** A place where nothing is, for a false worker. */
export const NOWHERE = placeOf('postgres:///none?host=/nowhere&user=nobody');

/**
 * Runs work with Postgres, placeOf, the helpers of db.ts and args in a process of its own; what it returns goes to the output as JSON. Without --input-type, as
 * a thread gets the flags of its process and refuses this one.
 */
export const inProcess = (work: string, args: readonly string[] = [], options: { readonly env?: Record<string, string>; readonly flags?: readonly string[] } = {}): ChildProcessPromise =>
    promisify(execFile)(process.execPath, [...options.flags ?? [], '-e', `
        import { inspect } from 'node:util';
        import { Postgres } from ${JSON.stringify(new URL('../src/db/postgres/client.ts', import.meta.url).href)};
        import { readPlace } from ${JSON.stringify(new URL('../src/db/place.ts', import.meta.url).href)};
        import { all, get, insert, isBusy, run, scalar, withImmediate } from ${JSON.stringify(new URL('../src/db/db.ts', import.meta.url).href)};
        const placeOf = (address) => readPlace({ ITEMLOGISTICS_DATABASE: address }, ''), args = process.argv.slice(1);
        console.log(JSON.stringify(await (async () => { ${work} })()));`, ...args], { env: { PATH: process.env['PATH'] ?? '', ...options.env } });
type ChildProcessPromise = PromiseWithChild<{ stdout: string; stderr: string }>;
