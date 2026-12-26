// For the tests on PostgreSQL (#50): tests/postgres/run.sh starts one and says in TEST_POSTGRES where it is. Without it these tests are
// skipped; with TEST_POSTGRES_REQUIRED=1 that is a fault, so that a CI job cannot be green without them.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const address = process.env['TEST_POSTGRES'] ?? '';
if (address === '' && process.env['TEST_POSTGRES_REQUIRED'] === '1') throw new Error('TEST_POSTGRES_REQUIRED is 1 and there is no TEST_POSTGRES: start the tests with tests/postgres/run.sh');

/** The options of a test that needs PostgreSQL. */
export const onPostgres = { skip: address === '' ? 'needs PostgreSQL: tests/postgres/run.sh' : false };

/** Runs SQL with psql and gives its output, rows and columns apart as said. The first error ends it and is thrown. */
export const psql = (database: string, sql: string, options: readonly string[] = []): string =>
    execFileSync(process.env['TEST_POSTGRES_PSQL'] ?? 'psql', ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', ...options, '-d', database],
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
    if (!existsSync(join(scripts, 'sql-texts.mjs'))) return simpleTexts();
    const { readSqlTexts } = await import(join(scripts, 'sql-texts.mjs')) as { readSqlTexts(root: string): { statements: Place[] } };
    const { notYet } = await import(join(scripts, 'sql-both.mjs')) as { notYet(place: Place): boolean };
    return readSqlTexts(root).statements.map((s) => ({ place: `${s.file}:${s.line}`, later: notYet(s),
        sql: s.sql.replace(/"⟨[^⟩]*⟩"|⟨[^⟩]*⟩/g, '"open"') }));
}

/**
 * Until sql-texts.mjs is there (G1 of #50): the strings that begin like a statement, with the constants put in that stand in them by
 * their name. LATER has the files with statements that G1 and those after it change, and those that are for SQLite only.
 */
const LATER: readonly (readonly [files: RegExp, why: string])[] = [
    [/^(db\/migrations\/|db\/(migrator|rebuild|schema|backup|wipe|upload-check|sessions-carry-file)\.|restore\/|update\/|audit\/(carry|size)\.)/, 'for a SQLite file only'],
    [/^(accounts\/users|modules\/email\/mail-notify|modules\/lookup\/cache|notify\/mail-plan|notify\/mail-write|stock\/item-fields)\./, 'G1: last_insert_rowid, LIKE, rowid, typeof, INSERT OR IGNORE'],
    [/^(db|signin|audit|lib|front|modules\/settings)\/|^https-cli\./, 'G4: sqlite_master, PRAGMA, INSERT OR, random values'],
    [/^modules\/audit\/check-now\./, 'G7: the values are read in the code'],
    [/^modules\/search\//, 'G8: a search of its own'],
];
async function simpleTexts(): Promise<SourceText[]> {
    const { blankTsComments } = await import(join(root, 'tests/scripts/stock-writes.mjs')) as { blankTsComments(source: string, strings: [number, number, string][]): string };
    const from = join(root, 'server/src'), found: SourceText[] = [];
    const files = new Map(readdirSync(from, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && !/(^|\/)js\//.test(f)).map((f) => {
        const strings: [number, number, string][] = [];
        return [join(from, f), { code: blankTsComments(readFileSync(join(from, f), 'utf8'), strings), strings }];
    }));
    /** The text of a string, or undefined when it is put together of more than constants. */
    const text = (path: string, start: number, end: number): string => {
        const { code } = files.get(path)!;
        return code.slice(start + 1, end - 1).replace(/\\(\n|[\s\S])/g, (_, c: string) => ({ '\n': '', n: '\n', t: '\t' })[c] ?? c)
            .replace(/\$\{([^{}]*)\}/g, (_, name: string) => (/^\w+$/.test(name) ? constant(path, name) : undefined) ?? '"open"');
    };
    const constant = (path: string, name: string): string | undefined => {
        const { code, strings } = files.get(path)!, at = new RegExp(`^(?:export )?const ${name}(?:: string)? = (?=['\`"])`, 'm').exec(code);
        if (at !== null) { const [start, end] = strings.find(([from]) => from === at.index + at[0].length)!; return text(path, start, end); }
        const other = new RegExp(`import \\{[^}]*\\b${name}\\b[^}]*\\} from '(\\.[^']+)'`).exec(code)?.[1];
        return other === undefined ? undefined : constant(join(dirname(path), other), name);
    };
    for (const [path, { code, strings }] of files) for (const [start, end, quote] of strings) {
        if (quote === '/' || !/^\s*(SELECT|INSERT|UPDATE|DELETE|WITH|REPLACE|PRAGMA)\b/.test(code.slice(start + 1, end))) continue;
        if (/^\s*\+/.test(code.slice(end)) || /\+\s*$/.test(code.slice(0, start))) continue;
        const file = relative(root, path), place = `${file}:${code.slice(0, start).split('\n').length}`;
        const sql = text(path, start, end);
        // What is made by a function in the text is for the reader of G1
        if (!sql.includes('${')) found.push({ place, sql, later: LATER.some(([files]) => files.test(relative('server/src', file))) });
    }
    return found;
}
