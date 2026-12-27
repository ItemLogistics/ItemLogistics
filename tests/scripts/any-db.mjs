// any-db.mjs: the tests of the server do not name their database (#50). It changes server/test to the form of any-db.ts and keeps the list
// of the tests that are not ready for PostgreSQL yet. For a branch from before that, and for tests that came meanwhile:
//
//   node tests/scripts/any-db.mjs           changes the files, writes not-yet.json, and names what is left to do by hand
//   node tests/scripts/any-db.mjs --check   changes nothing, names the files it would change, and ends with 1 when there is one
//   node tests/scripts/any-db.mjs --left    lists every place of a test for both databases that still says something about SQLite
//   node tests/scripts/any-db.mjs --run     runs every test that is for PostgreSQL or ready for it (npm run test:postgres), with the options of
//                                           node --test that follow. Inside of tests/postgres/run.sh, which starts the PostgreSQL: without
//                                           one it ends with 2, as the tests would take a SQLite file
//
// It needs server/node_modules (npm ci in server/), as it asks TypeScript which value is the place of a database and which is a text. It
// writes what it can, names the rest with file and line, and ends with 1 when something is left. Run it as often as you like: what is
// right stays as it is. What it changes is in any-db-convert.mjs. This file has the lists and needs no package: any-db.test.mjs checks them.
//
// server/test/sqlite-only.json: tests and their helpers that are about SQLite itself, each with the reason; by hand.
// server/test/not-yet.json: the other tests with a database, each with the pull request of #50 that makes it run on PostgreSQL and takes it
// out, and what it names of SQLite until then (NAMES). A test with a database in neither list runs on both.
// How a line leaves not-yet.json, once testPlace makes PostgreSQL too: take it out, when the test names nothing of SQLite any more. One that
// runs on both and still names something, such as a case for SQLite alone behind a condition, says why in a comment line of its own (READY):
//   // Runs on both databases: the last case is for a SQLite file and is left out on PostgreSQL
// and the script takes its line out.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** What opens or makes a database for all others, and says itself which one it is. */
export const MAKERS = ['any-db.ts', 'db-helpers.ts'];
/** The tests of what only PostgreSQL has, some beside a SQLite file, run on it since they are there (npm run test:postgres). */
export const isPostgres = (file) => file.startsWith('postgres-');

/** What a test names that only SQLite has. */
export const NAMES = {
    'node:sqlite': /node:sqlite/, 'db/sqlite.ts': /db\/sqlite\.ts/, ':memory:': /:memory:/, 'inventory.db': /\binventory\.db\b/, fileOf: /\bfileOf\(/,
    PRAGMA: /\bPRAGMA\b|\bpragma_/, sqlite_schema: /\bsqlite_(?:schema|master|sequence)\b/, rowid: /\browid\b/, '-wal': /-wal\b/,
    'INSERT OR': /\b(?:INSERT|UPDATE) OR (?:IGNORE|REPLACE)\b/, 'BEGIN EXCLUSIVE': /\bBEGIN EXCLUSIVE\b/, 'WITHOUT wal': /\bwal: false\b|\{ wal \}/, 'instr()': /\binstr\(/, 'typeof()': /\btypeof\("?[A-Z]/,
    TRIGGER: /\b(?:CREATE(?: TEMP)?|DROP) TRIGGER\b/, 'RAISE()': /\bRAISE\(/, 'datetime()': /\b(?:datetime|julianday|strftime|unixepoch)\(/, 'zeroblob()': /\b(?:zero|random)blob\(/,
    BLOB: /\bBLOB\b|\bx'[0-9a-fA-F]*'/, 'json_...()': /\bjson_(?!each\(\?\))\w+\(/, 'printf()': /\bprintf\(/, 'ifnull()': /\bifnull\(/, 'group_concat()': /\bgroup_concat\(/,
    'last_insert_rowid()': /\blast_insert_rowid\(/, AUTOINCREMENT: /\bAUTOINCREMENT\b/, GLOB: /\bGLOB\b/, VACUUM: /\bVACUUM\b/, ATTACH: /\bATTACH\b/, 'EXPLAIN QUERY PLAN': /\bEXPLAIN QUERY PLAN\b/,
};
/** A test that runs on both databases although it names something of SQLite, with the reason. */
const READY = /^\/\/ Runs on both databases: \S.{19,}$/m;
/** The pull request of #50 that takes a file out of not-yet.json: the first that fits. */
const TAKES = [
    ['T2', /^(?:any-db|audit|check-places|client-history|forecast|inventory|item|machine|places|scan|search|sql-order|stock|unit)/],
    ['T4', /^(?:account|acme|bundle|cert|db-access|front|guide|host|https|local|main-args|not-found|server|shell|signin|start-parts|texts|time-zones)/],
    ['T3', /^/],
];

const testDir = (root) => join(root, 'server/test');
export const testFiles = (root) => readdirSync(testDir(root)).filter((name) => name.endsWith('.ts')).sort();
const read = (root, file) => readFileSync(join(testDir(root), file), 'utf8');
export const listOf = (root, name) => (existsSync(join(testDir(root), name)) ? JSON.parse(read(root, name)) : {});

/** The places in a text that name something of SQLite: { line, name }. */
export const namesIn = (text) => text.split('\n').flatMap((line, i) => (/^\s*(?:\/\/|\/?\*)/.test(line) ? [] : Object.keys(NAMES).filter((name) => NAMES[name].test(line)).map((name) => ({ line: i + 1, name }))));

/**
 * The files of server/test that work on a database: what a file declares at its top is followed from the makers of a database, or from the
 * start of a server on a data folder, through all helpers to the tests. So a test that takes only a clock from such a helper is none.
 */
export function withDatabase(root) {
    const files = new Map(testFiles(root).map((file) => {
        const text = read(root, file), parts = text.split(/\n(?=(?:export |async |function |const |let |class |interface |test\(|for \(|\{))/).filter((part) => !/^import /.test(part));
        const imports = [...text.matchAll(/^import (?:type )?\{([^}]*)\} from '\.\/([^']+)';/gm)].flatMap(([, names, from]) =>
            names.split(',').map((name) => name.trim().split(/ as /)).filter(([name]) => name !== '' && !name.startsWith('type ')).map(([there, here]) => ({ from, there, here: here ?? there })));
        return [file, { parts: parts.map((part) => ({ part, name: /^(?:export )?(?:async )?(?:function\*? |const |let |class )(\w+)/.exec(part)?.[1] })), imports, names: new Set(), has: false }];
    }));
    const MAKES = /\bDatabaseSync\b|\b(?:testPlace|currentDb|scriptDb|openDb|THREAD_OPEN)\b|\bITEMLOGISTICS_DATA\b/;
    for (let more = true; more;) {
        more = false;
        for (const file of files.values()) {
            for (const { from, there, here } of file.imports) if (!file.names.has(here) && files.get(from)?.names.has(there)) { file.names.add(here); more = true; }
            for (const { part, name } of file.parts) {
                if (name !== undefined ? file.names.has(name) : file.has) continue;
                if (!MAKES.test(part) && ![...file.names].some((known) => new RegExp(`\\b${known}\\b`).test(part))) continue;
                file.has = more = true;
                if (name !== undefined) file.names.add(name);
            }
        }
    }
    return [...files].filter(([, file]) => file.has).map(([name]) => name);
}

/** not-yet.json as it should be. As long as testPlace makes only SQLite files no test is ready, so every one is on it; then it only gets shorter. */
export function notYet(root, texts = new Map()) {
    const known = listOf(root, 'not-yet.json'), only = listOf(root, 'sqlite-only.json'), none = !/\bTEST_POSTGRES\b/.test(read(root, 'any-db.ts')), list = {};
    for (const file of withDatabase(root)) {
        if (file in only || MAKERS.includes(file) || isPostgres(file)) continue;
        const text = texts.get(file) ?? read(root, file);
        if (!none && READY.test(text)) continue;
        const names = [...new Set(namesIn(text).map(({ name }) => name))].sort(), isTest = file.endsWith('.test.ts');
        if (isTest ? !none && !(file in known) && names.length === 0 : names.length === 0) continue;
        const { in: takes = TAKES.find(([, files]) => files.test(file))[0] } = known[file] ?? {};
        list[file] = names.length === 0 ? { in: takes } : { in: takes, names };
    }
    return list;
}
export const listText = (list) => `{\n${Object.entries(list).map(([file, { in: takes, names }]) =>
    `    ${JSON.stringify(file)}: { "in": ${JSON.stringify(takes)}${names === undefined ? '' : `, "names": [${names.map((name) => JSON.stringify(name)).join(', ')}]`} }`).join(',\n')}\n}\n`;

/** The lines of a test for both databases that any-db.mjs changes or names: it opens SQLite by itself, or takes from there what both have. */
export const wrongIn = (text) => text.split('\n').flatMap((line, i) => (/^\s*(?:\/\/|\/?\*)/.test(line) ? []
    : /\bDatabaseSync\b|\brunScript\(|\.exec\((?=['"`]\s*[A-Z])|from '[^']*db\/open\.ts'/.test(line) || /^import .*db\/sqlite\.ts'/.test(line) && !/^import \{ asSqlite \} /.test(line) ? [i + 1] : []));
/** The same for all tests for both databases: { file, line }. Not of any-db.test.ts, whose planted tests open SQLite. */
export function wrongPlaces(root, texts = new Map()) {
    const only = listOf(root, 'sqlite-only.json');
    return testFiles(root).filter((file) => !(file in only) && !MAKERS.includes(file) && !isPostgres(file) && file !== 'any-db.test.ts')
        .flatMap((file) => wrongIn(texts.get(file) ?? read(root, file)).map((line) => ({ file, line })));
}

/** The tests that run on PostgreSQL, those that measure time (npm run test:timing) apart, as nothing else may run beside them. */
export function onPostgres(root) {
    const only = listOf(root, 'sqlite-only.json'), later = listOf(root, 'not-yet.json'), has = withDatabase(root);
    const timed = JSON.parse(readFileSync(join(root, 'server/package.json'), 'utf8')).scripts['test:timing'];
    const files = testFiles(root).filter((file) => file.endsWith('.test.ts') && (isPostgres(file) || has.includes(file) && !(file in only) && !(file in later)));
    return { files: files.filter((file) => !timed.includes(`test/${file}`)), timed: files.filter((file) => timed.includes(`test/${file}`)) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const root = fileURLToPath(new URL('../../', import.meta.url)), check = process.argv[2] === '--check', path = join(testDir(root), 'not-yet.json');
    if (process.argv[2] === '--left') {
        for (const [file, { in: takes }] of Object.entries(listOf(root, 'not-yet.json'))) for (const { line, name } of namesIn(read(root, file))) console.log(`${takes} server/test/${file}:${line}: ${name}`);
    } else if (process.argv[2] === '--run') {
        const { files, timed } = onPostgres(root), none = !process.env['TEST_POSTGRES'];
        if (none) {
            console.error('There is no PostgreSQL (TEST_POSTGRES), and the tests would run on SQLite. In server/: ../tests/postgres/run.sh npm run test:postgres');
            process.exitCode = 2;
        }
        for (const [list, ...options] of [[files], [timed, '--test-concurrency=1']]) {
            if (list.length === 0 || process.exitCode) continue;
            process.exitCode = spawnSync(process.execPath, ['--test', ...options, ...process.argv.slice(3), ...list.map((file) => `test/${file}`)], { cwd: join(root, 'server'), stdio: 'inherit' }).status ?? 1;
        }
    } else {
        const { convert } = await import('./any-db-convert.mjs'), only = listOf(root, 'sqlite-only.json');
        const { texts, left } = convert(join(root, 'server'), (file) => (MAKERS.includes(file) || isPostgres(file) ? 'maker' : file in only ? 'sqlite' : 'both'));
        for (const [file, text] of texts) {
            if (!check) writeFileSync(join(testDir(root), file), text);
            console.log(`server/test/${file}`);
        }
        const list = listText(notYet(root, texts));
        if (!existsSync(path) || readFileSync(path, 'utf8') !== list) {
            if (!check) writeFileSync(path, list);
            console.log('server/test/not-yet.json');
            if (check) process.exitCode = 1;
        }
        // What stands in the text of a thread or a program, or under another name, is nothing the types tell
        for (const { file, line } of wrongPlaces(root, texts)) if (!left.some((one) => one.file === file && one.line === line)) left.push({ file, line, why: 'opens SQLite by itself, or takes from it what both databases have (any-db.ts)' });
        for (const { file, line, why } of left) console.log(`server/test/${file}:${line}: by hand: ${why}`);
        if (left.length > 0 || check && texts.size > 0) process.exitCode = 1;
    }
}
