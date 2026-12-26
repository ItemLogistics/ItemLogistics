// For the tests on PostgreSQL (#50): tests/postgres/run.sh starts one and says in TEST_POSTGRES where it is. Without it these tests are
// skipped; with TEST_POSTGRES_REQUIRED=1 that is a fault, so that a CI job cannot be green without them.
import { execFile, execFileSync, type PromiseWithChild } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { connectTo } from '../src/db/open.ts';
import { DATABASE, readPlace, type PostgresPlace } from '../src/db/place.ts';
import { Postgres } from '../src/db/postgres/client.ts';
import { POSTGRES_START } from '../src/db/start/postgres.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const address = process.env['TEST_POSTGRES'] ?? '';
if (address === '' && process.env['TEST_POSTGRES_REQUIRED'] === '1') throw new Error('TEST_POSTGRES_REQUIRED is 1 and there is no TEST_POSTGRES: start the tests with tests/postgres/run.sh');

/** The options of a test that needs PostgreSQL. */
export const onPostgres = { skip: address === '' ? 'needs PostgreSQL: tests/postgres/run.sh' : false };

/** Runs SQL with psql (program: the one of another cluster) and gives its output, rows and columns apart as said. The first error ends it and is thrown. */
export const psql = (database: string, sql: string, options: readonly string[] = [], program = process.env['TEST_POSTGRES_PSQL'] ?? 'psql'): string =>
    execFileSync(program, ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', ...options, '-d', database],
        { input: sql, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] });

/**
 * A database for one test, dropped at its end; its address. Copied from the template file by file: 14 tests at a time wait 40 ms
 * each for a copy of all our tables, and 185 ms with the way PostgreSQL takes by itself.
 */
export function testDatabase(t: TestContext, template = 'template0'): string {
    const name = `t_${randomBytes(8).toString('hex')}`;
    psql(address, `CREATE DATABASE ${name} TEMPLATE ${template} STRATEGY FILE_COPY`);
    t.after(() => psql(address, `DROP DATABASE ${name} WITH (FORCE)`));
    return address.replace(/^(postgres:\/\/[^/]*\/)[^?]*/, `$1${name}`);
}

/** Every table and column of schema/sqlite/current.sql, for the translator. */
export function headNames(): Set<string> {
    const sql = readFileSync(join(root, 'schema/sqlite/current.sql'), 'utf8'), names = new Set<string>();
    for (const [, table, body] of sql.matchAll(/^CREATE TABLE "(\w+)" \(([\s\S]*?)\);$/gm))
        for (const name of [table, ...[...body!.matchAll(/(?:^|,)\s*"(\w+)" [A-Z]+/gm)].map((m) => m[1])]) names.add(name!);
    for (const [, table, columns] of sql.matchAll(/^CREATE VIRTUAL TABLE "(\w+)" USING fts5\((.*), tokenize/gm))
        for (const name of [table, ...[...columns!.matchAll(/"(\w+)"/g)].map((m) => m[1])]) names.add(name!);
    return names;
}

/** A statement of the source; later: a pull request of #50 still changes it, or it is for SQLite only. */
export interface SourceText { readonly place: string; readonly sql: string; readonly later: boolean }
interface Place { readonly file: string; readonly line: number; readonly sql: string }

/** Every statement of the server, a part that only a running server knows as "open". */
export async function sourceTexts(): Promise<SourceText[]> {
    const scripts = join(root, 'tests/scripts');
    const { readSqlTexts } = await import(join(scripts, 'sql-texts.mjs')) as { readSqlTexts(root: string): { statements: Place[] } };
    const { notYet } = await import(join(scripts, 'sql-both.mjs')) as { notYet(place: Place): boolean };
    return readSqlTexts(root).statements.map((s) => ({ place: `${s.file}:${s.line}`, later: notYet(s),
        sql: s.sql.replace(/"⟨[^⟩]*⟩"|⟨[^⟩]*⟩/g, '"open"') }));
}

/** The place an address names, as the server reads it from its environment. */
export const placeOf = (address: string): PostgresPlace => readPlace({ [DATABASE]: address }, '') as PostgresPlace;

/** A server's connections to a new database of this test; both go at its end. */
export function testServer(t: TestContext, template?: string): { server: Postgres; address: string } {
    const address = testDatabase(t, template), server = new Postgres(placeOf(address), null);
    t.after(() => server.close());
    return { server, address };
}

/** A new database with our tables, and what openDb takes for it: the one of this process, so one at a time in a test file. */
export function ourDatabase(t: TestContext): { readonly place: PostgresPlace; readonly address: string } {
    const address = testDatabase(t), place = placeOf(address), server = connectTo(place, null), db = server.open({ limits: 'command' });
    t.after(() => server.close());
    db.own([...POSTGRES_START.tables, ...POSTGRES_START.indexes, ...POSTGRES_START.triggers, ...POSTGRES_START.rows].join(';\n')).run();
    db.close();
    return { place, address };
}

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
