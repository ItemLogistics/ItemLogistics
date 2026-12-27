// The tests of the server do not name their database (#50): the list server/test/sqlite-only.json fits the tests, and no
// test for both databases opens SQLite by itself. What any-db.mjs changes in a test is in server/test/any-db.test.ts, as it needs TypeScript.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { isPostgres, listOf, MAKERS, namesIn, noReason, testFiles, withDatabase, wrongIn, wrongPlaces } from './any-db.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url)), PUT_RIGHT = 'node tests/scripts/any-db.mjs puts it right or names what is to do by hand (it needs npm ci in server/)';
const read = (file) => readFileSync(join(root, 'server/test', file), 'utf8');

test('sqlite-only.json: each file is there, works on a database or reads its files, and has a reason', () => {
    const only = listOf(root, 'sqlite-only.json'), files = testFiles(root);
    assert.ok(Object.keys(only).length > 30);
    assert.deepEqual(Object.keys(only).filter((file) => !files.includes(file)), [], 'gone: take it out');
    assert.deepEqual(Object.keys(only).filter((file) => namesIn(read(file)).length === 0 && !withDatabase(root).includes(file)), [], 'nothing of SQLite in it: take it out');
    assert.deepEqual(Object.entries(only).filter(([, reason]) => typeof reason !== 'string' || reason.length < 20), []);
    assert.deepEqual(Object.keys(only).filter((file) => MAKERS.includes(file) || isPostgres(file)), []);
});

test('a test for both databases that names something only SQLite knows says why', () => {
    assert.deepEqual(noReason(root), [], 'take it out, or say why: // Runs on both databases: ...');
});

test('a test for both databases opens them with any-db.ts and takes nothing from SQLite that both have', () => {
    assert.deepEqual(wrongPlaces(root).map(({ file, line }) => `${file}:${line}`), [], PUT_RIGHT);
});

/** A folder with these files in server/test. */
function planted(t, files) {
    const folder = mkdtempSync(join(tmpdir(), 'any-db-'));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    mkdirSync(join(folder, 'server/test'), { recursive: true });
    for (const [file, text] of Object.entries(files)) writeFileSync(join(folder, 'server/test', file), text);
    return folder;
}

test('a test has a database when one reaches it through the helpers, and not when it takes something else from them', (t) => {
    const folder = planted(t, {
        'any-db.ts': 'export function testPlace(t) {\n    return t;\n}\n',
        'a-helpers.ts': "import { testPlace } from './any-db.ts';\nexport const NOW = 1;\nexport const shop = (t) => testPlace(t);\n",
        'b-helpers.ts': "import { NOW, shop } from './a-helpers.ts';\n\nexport function app(t) {\n    return shop(t);\n}\nexport const later = NOW + 1;\n",
        'one.test.ts': "import { app as started } from './b-helpers.ts';\ntest('x', (t) => started(t));\n",
        'two.test.ts': "import { later } from './b-helpers.ts';\ntest('x', () => later);\n",
        'three.test.ts': "test('x', () => start({ env: { ITEMLOGISTICS_DATA: '/x' } }));\n",
    });
    assert.deepEqual(withDatabase(folder), ['a-helpers.ts', 'any-db.ts', 'b-helpers.ts', 'one.test.ts', 'three.test.ts']);
});

test('--run without a PostgreSQL is an error that names run.sh, and starts no test', () => {
    const { TEST_POSTGRES: _, ...env } = process.env;
    for (const none of [env, { ...env, TEST_POSTGRES: '' }]) {
        const { status, stdout, stderr } = spawnSync(process.execPath, [join(root, 'tests/scripts/any-db.mjs'), '--run', '--test-name-pattern=no test has this name'], { env: none, encoding: 'utf8', timeout: 60_000 });
        assert.deepEqual([status, stdout], [2, '']);
        assert.match(stderr, /tests\/postgres\/run\.sh npm run test:postgres/);
    }
});

test('what a test for both databases must not have is found', (t) => {
    const wrong = ["import { DatabaseSync } from 'node:sqlite';", '    const db = new DatabaseSync(file);', "import { run } from '../src/db/sqlite.ts';", "import { openDb } from '../src/db/open.ts';",
        "    db.exec('DELETE FROM Users');", '    runScript(db, sql);'];
    // In the text of a thread or a program, in place of a method, and under another name
    const hidden = ["    const { DatabaseSync } = require('node:sqlite');", '    DatabaseSync.prototype.prepare = seen;', "import { DatabaseSync as Raw } from 'node:sqlite';"];
    const right = ["import { asSqlite } from '../src/db/sqlite.ts';", '// new DatabaseSync(file)', "    const found = /x/.exec('a text');", "import { run, type Db } from '../src/db/db.ts';"];
    assert.deepEqual(wrongIn([...wrong, ...hidden, ...right].join('\n')), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const text = hidden.join('\n'), folder = planted(t, { 'a.test.ts': text, 'b.test.ts': text, 'c.test.ts': right.join('\n'), 'any-db.ts': text, 'postgres-x.test.ts': text, 'sqlite-only.json': '{ "b.test.ts": "about SQLite" }' });
    assert.deepEqual(wrongPlaces(folder), [1, 2, 3].map((line) => ({ file: 'a.test.ts', line })));
    // The script looks at what it has changed
    assert.deepEqual(wrongPlaces(folder, new Map([['a.test.ts', right.join('\n')], ['c.test.ts', text]])).map(({ file }) => file), ['c.test.ts', 'c.test.ts', 'c.test.ts']);
});

test('a test or a helper that names something of SQLite is found, but not one that says why, is about SQLite alone, or has no database', (t) => {
    const use = "import { testPlace } from './any-db.ts';\n", text = `${use}test('x', (t) => run(testPlace(t), 'VACUUM') + rowid);\n`;
    const folder = planted(t, {
        'any-db.ts': 'export const testPlace = (t) => process.env.TEST_POSTGRES ?? t;\n', 'sqlite-only.json': '{ "db-x.test.ts": "about SQLite" }',
        'db-x.test.ts': text, 'postgres-x.test.ts': text, 'mail-x.test.ts': `${use}// PRAGMA in a comment is nothing\ntest('x', testPlace);\n`, 'none.test.ts': "test('x', () => 'VACUUM');\n",
        'item-a.test.ts': text, 'item-b.test.ts': `// About items.\n// Runs on both databases: VACUUM is only for a SQLite file\n${text}`, 'item-c.test.ts': `// Runs on both databases: yes\n${text}`,
        'stock-helpers.ts': `${use}export const stock = (t) => run(testPlace(t), 'PRAGMA user_version');\n`,
    });
    assert.deepEqual(noReason(folder), [{ file: 'item-a.test.ts', line: 2, names: ['VACUUM', 'rowid'] }, { file: 'item-c.test.ts', line: 3, names: ['VACUUM', 'rowid'] }, { file: 'stock-helpers.ts', line: 2, names: ['PRAGMA'] }]);
    // The script looks at what it has changed
    assert.deepEqual(noReason(folder, new Map([['item-a.test.ts', use], ['item-c.test.ts', use], ['stock-helpers.ts', use]])), []);
});

test('what only SQLite reads is named, and what both read is not', () => {
    const only = ["CREATE TRIGGER X BEFORE DELETE ON Tags BEGIN SELECT RAISE(ABORT, 'no'); END", 'DROP TRIGGER X', "SELECT strftime('%Y', 1, 'unixepoch')", "SELECT datetime('now')", 'SELECT hex(zeroblob(4))',
        "SELECT x'00ff'", "SELECT json_object('a', 1)", 'SELECT value FROM json_each(Data)', "SELECT printf('%04d', 1)", 'SELECT last_insert_rowid()', 'VACUUM INTO ?', 'EXPLAIN QUERY PLAN SELECT 1'];
    assert.deepEqual(only.filter((sql) => namesIn(sql).length === 0), []);
    assert.deepEqual(namesIn(['SELECT value FROM json_each(?)', 'WITH RECURSIVE n(i) AS (SELECT 1) SELECT i FROM n', 'BEGIN IMMEDIATE', 'INSERT INTO Tags (Name) VALUES (?) ON CONFLICT (Name) DO NOTHING'].join('\n')), []);
});
