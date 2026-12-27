// Which files may know SQLite (#50): the database can be PostgreSQL, so everything that is not for a SQLite file alone takes its helpers
// from src/db/db.ts and opens with src/db/open.ts (tests/scripts/db-imports.mjs puts that right), and asks place.ts whether there is a
// database, not the disk. An entry here is a file with the reason why it still may.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url)), src = join(root, 'server/src');
const sources = readdirSync(src, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith('.ts') && !e.name.endsWith('.d.ts'))
    .map((e) => { const path = join(e.parentPath, e.name); return { file: relative(src, path), text: readFileSync(path, 'utf8') }; });
const using = (words: RegExp): string[] => sources.filter(({ text }) => words.test(text)).map(({ file }) => file).sort();

interface Script { wrongImports(root: string, check?: boolean): unknown[]; withImports(file: string, text: string): string; byHand(file: string, text: string): number[] }
const script = await import(join(root, 'tests/scripts/db-imports.mjs')) as Script;

test('only files for SQLite alone take something from db/sqlite.ts; the others have what both databases have', () => {
    assert.deepEqual(script.wrongImports(root), [], 'node tests/scripts/db-imports.mjs puts them right, but for the lines it names');
});

test('the script finds a planted import of db/sqlite.ts, puts it right once, and names what it cannot change', () => {
    const file = 'server/src/lib/planted.ts', right = (text: string, of = file): string => script.withImports(of, text);
    for (const [wrong, now] of [
        ["import { all, type Db } from '../db/sqlite.ts';\n", "import { all, type Db } from '../db/db.ts';\n"],
        ["import type { Db, Value } from '../db/sqlite.ts';\n", "import type { Db, Value } from '../db/db.ts';\n"],
        ["import {\n    get,\n    openDb,\n    type Db,\n} from '../db/sqlite.ts';\n", "import { get, type Db } from '../db/db.ts';\nimport { openDb } from '../db/open.ts';\n"],
        ["import { run } from '../db/db.ts';\nimport { x } from './x.ts';\nimport { ident as quoted, run } from '../db/sqlite.ts';\nrun();\n",
            "import { run, ident as quoted } from '../db/db.ts';\nimport { x } from './x.ts';\nrun();\n"],
    ] as const) {
        assert.equal(right(wrong), now);
        assert.equal(right(now), now);
        assert.deepEqual(script.byHand(file, now), []);
        assert.equal(right(wrong, 'server/src/restore/planted.ts'), wrong, 'a file for SQLite alone');
    }
    assert.equal(right("import { asSqlite, run } from '../db/sqlite.ts';\n", 'server/src/audit/record.ts'), "import { run } from '../db/db.ts';\nimport { asSqlite } from '../db/sqlite.ts';\n");
    const others = ["import {\n    all,\n} from '../db/db.ts';", "export { ident } from '../db/sqlite.ts';", "import * as s from '../db/sqlite.ts';", 'import { run } from "../db/sqlite.ts";',
        "const { run } = await import('../db/sqlite.ts');", "// as in '../db/other/sqlite.ts'"].join('\n');
    assert.deepEqual(script.byHand(file, right(others)), [4, 5, 6, 7]);
    assert.deepEqual(script.byHand('server/src/restore/planted.ts', others), []);
});

test('--check names the lines of the file as it is, not as it would be', (t) => {
    const planted = mkdtempSync(join(tmpdir(), 'db-imports-')), lib = join(planted, 'server/src/lib');
    t.after(() => rmSync(planted, { recursive: true, force: true }));
    mkdirSync(lib, { recursive: true });
    writeFileSync(join(lib, 'planted.ts'), "import {\n    a,\n    b,\n    c,\n} from '../db/sqlite.ts';\nconst x = 1;\nexport { ident } from '../db/sqlite.ts';\n");
    const lines = (check: boolean): unknown => (script.wrongImports(planted, check) as { lines: number[] }[]).map((wrong) => wrong.lines);
    assert.deepEqual([lines(true), lines(false)], [[[7]], [[3]]]);
});

test('node:sqlite is named by its opener and by those that copy or look at a file', () => {
    assert.deepEqual(using(/(['"`])node:sqlite\1/), ['audit/carry.ts', 'db/migrator.ts', 'db/sqlite.ts', 'restore/copy.ts', 'update/dbcheck.ts', 'update/sessions-carry.ts']);
});

/** Files that may ask the disk about the database, but for those that work on a SQLite file alone; each with the reason. */
const ASK: Readonly<Record<string, string>> = {
    'audit/cli.ts': 'the file that --db names; without it the place comes from the environment',
    'https-cli.ts': 'the file in the data folder, when the environment names no other place',
    'notify/cli.ts': 'as audit/cli.ts',
    'db/command-rules.ts': 'whose the folder of the data is, before root may run a command there',
    'db/place.ts': 'isThere, which all others ask',
    'db/postgres/move.ts': 'whether the SQLite file that --from names is there, as SQLite would make it',
    'db/audit-head-file.ts': 'whether another SQLite file is in the same folder',
};
/** Files that ask about files of their own, such as the pages, the texts, the certificate and the log. */
const OTHERS = ['db/postgres/client.ts', 'front/api-docs.ts', 'front/start.ts', 'front/static.ts', 'hosting/acme/files.ts', 'hosting/cert-file.ts', 'hosting/log-file.ts', 'hosting/updater.ts',
    'lib/time-zones.ts', 'modules/settings/certificates.ts', 'modules/texts/catalog.ts', 'modules/updates/state.ts', 'pages/assets.ts', 'pages/module-scripts.ts'];
test('whether there is a database is asked in place.ts alone', async () => {
    const { SQLITE_ONLY } = await import(join(root, 'tests/scripts/sql-both.mjs')) as { SQLITE_ONLY: Record<string, string> };
    const forSqlite = (file: string): boolean => Object.keys(SQLITE_ONLY).some((entry) => (entry.endsWith('/') ? `server/src/${file}`.startsWith(entry) : `server/src/${file}` === entry));
    assert.deepEqual(using(/\b(?:existsSync|l?statSync|accessSync)\(/).filter((file) => !forSqlite(file)), [...Object.keys(ASK), ...OTHERS].sort(),
        'ask isThere of db/place.ts about the database; a file that asks about another file goes on the list');
});

test('insert() is for tables with an Id, as PostgreSQL is asked for it', () => {
    const sql = readFileSync(join(root, 'schema/sqlite/current.sql'), 'utf8');
    const withId = new Set([...sql.matchAll(/^CREATE TABLE "(\w+)" \(\s*"Id"/gm)].map((m) => m[1]!));
    const tables = sources.flatMap(({ text }) => [...text.matchAll(/\binsert\(\s*[\w.]+,\s*['"`]INSERT INTO "?(\w+)/g)].map((m) => m[1]!));
    assert.ok(tables.length > 15, `only ${tables.length} were found`);
    assert.deepEqual(tables.filter((table) => !withId.has(table)), []);
});
