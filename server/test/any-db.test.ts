// The databases of the tests (any-db.ts), and what tests/scripts/any-db.mjs changes in a test so that it does not name its database (#50).
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { hasTable, insert, isBusy, run, scalar, waitAtMost, type Db } from '../src/db/db.ts';
import { asSqlite } from '../src/db/sqlite.ts';
import { execute, folderOf, onPrepare, openDb, testPlace, THREAD_OPEN, type Place } from './any-db.ts';

const server = fileURLToPath(new URL('../', import.meta.url));

test('two places in one test do not see each other, and nothing is left behind', async (t) => {
    const places: Place[] = [];
    await t.test('two places', (t) => {
        places.push(testPlace(t), testPlace(t));
        const [one, two] = places.map((place) => openDb(place)) as [ReturnType<typeof openDb>, ReturnType<typeof openDb>];
        try {
            insert(one, "INSERT INTO Tags (Name) VALUES ('red')");
            assert.deepEqual([one, two].map((db) => scalar(db, 'SELECT count(*) FROM Tags')), [1, 0]);
            assert.deepEqual(['Users', 'AuditEntries', 'NodeState', 'none'].map((table) => hasTable(two, table)), [true, true, true, false]);
            assert.equal(scalar(two, 'SELECT count(*) FROM Users'), 0);
        } finally {
            one.close();
            two.close();
        }
        assert.ok(places.every((place) => existsSync(folderOf(place))));
    });
    assert.deepEqual(places.map((place) => existsSync(folderOf(place))), [false, false]);
});

test('execute: several statements up to the first that fails; onPrepare sees each statement and can make it fail, until its end', (t) => {
    const db = openDb(testPlace(t)), seen: string[] = [];
    t.after(() => db.close());
    assert.throws(() => execute(db, "INSERT INTO Tags (Name) VALUES ('red'); INSERT INTO Tags (Name) VALUES (NULL); INSERT INTO Tags (Name) VALUES ('blue')"), /NOT NULL|null value/);
    assert.equal(scalar(db, 'SELECT count(*) FROM Tags'), 1);
    const end = onPrepare((sql) => {
        seen.push(sql);
        if (sql.startsWith('DELETE')) throw new Error('not now');
    });
    try {
        assert.equal(scalar(db, 'SELECT count(*) FROM Tags'), 1);
        assert.throws(() => run(db, 'DELETE FROM Tags'), /not now/);
    } finally {
        end();
    }
    assert.equal(run(db, 'DELETE FROM Tags'), 1);
    assert.deepEqual(seen, ['SELECT count(*) FROM Tags', 'DELETE FROM Tags']);
});

test('THREAD_OPEN: a thread holds the write lock of the same database, on a connection with the rules of openDb', async (t) => {
    const place = testPlace(t), db = openDb(place), RULES = ['PRAGMA foreign_keys', 'PRAGMA busy_timeout'];
    t.after(() => db.close());
    const thread = new Worker(`const { parentPort, workerData } = require('node:worker_threads');
        ${THREAD_OPEN}
        open(workerData).then((db) => {
            const rules = ${JSON.stringify(RULES)}.map((sql) => Object.values(db.prepare(sql).get())[0]);
            db.prepare('BEGIN IMMEDIATE').run();
            parentPort.postMessage(rules);
            parentPort.once('message', () => { db.prepare('COMMIT').run(); db.close(); });
        });`, { eval: true, workerData: place });
    // Else a check that fails below leaves the thread waiting, and the run never ends
    t.after(() => thread.terminate());
    const [rules] = await once(thread, 'message') as [unknown[]];
    assert.deepEqual([rules, RULES.map((sql) => scalar(db, sql))], [[0, 2_000], [0, 2_000]]);
    waitAtMost(db, 0);
    assert.throws(() => run(db, 'BEGIN IMMEDIATE'), isBusy);
    thread.postMessage('end');
    await once(thread, 'exit');
    run(db, 'BEGIN IMMEDIATE');
    run(db, 'COMMIT');
});

interface Script { convert(server: string, kindOf: (file: string) => string, planted: Map<string, string>): { texts: Map<string, string>; left: { file: string; line: number; why: string }[] } }
/** What the script makes of these files; only is about SQLite. */
async function converted(files: Record<string, string>, only = ''): ReturnType<typeof run> {
    const { convert } = await import(join(server, '../tests/scripts/any-db-convert.mjs')) as Script;
    const run = async (texts: Record<string, string>) => {
        const { texts: changed, left } = convert(server, (file) => (!(file in files) ? 'maker' : file === only ? 'sqlite' : 'both'), new Map(Object.entries(texts)));
        return { changed: Object.fromEntries(changed), left: left.map(({ file, line }) => `${file}:${line}`) };
    };
    const first = await run(files);
    // Once more: what is right stays as it is, and what is left is named again
    assert.deepEqual(await run({ ...files, ...first.changed }), { changed: {}, left: first.left });
    return first;
}

test('any-db.mjs: a connection of SQLite becomes one of any-db.ts, and the imports follow', async () => {
    const { changed, left } = await converted({ 'planted.test.ts': `// A test.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { all, runScript, type Db } from '../src/db/sqlite.ts';
import { signinDb } from './signin-helpers.ts';

const open = (file: string): DatabaseSync => new DatabaseSync(file, { enableForeignKeyConstraints: false, timeout: 5_000 });
export function names(t: { after(fn: () => void): void }): unknown[] {
    const file = signinDb(t), db = open(file), more = new DatabaseSync(file), last = new DatabaseSync(file, { readOnly: true });
    db.exec("INSERT INTO Tags (Name) VALUES ('ü')");
    runScript(more, 'DELETE FROM Tags;');
    const session = more.createSession();
    session.close();
    const both: Db[] = [db, last];
    assert.ok(/x/.exec('x'));
    return both.flatMap((one) => all(one, 'SELECT Name FROM Tags'));
}
export async function late(t: { after(fn: () => void): void }): Promise<void> {
    // A second program
    const { DatabaseSync } = await import('node:sqlite');
    new DatabaseSync(signinDb(t)).close();
}
` });
    assert.deepEqual(left, []);
    assert.equal(changed['planted.test.ts'], `// A test.
import assert from 'node:assert/strict';
import { all, type Db } from '../src/db/db.ts';
import { asSqlite } from '../src/db/sqlite.ts';
import { execute, openDb, type At } from './any-db.ts';
import { signinDb } from './signin-helpers.ts';

const open = (file: At): Db => openDb(file, { timeoutMs: 5_000 });
export function names(t: { after(fn: () => void): void }): unknown[] {
    const file = signinDb(t), db = open(file), more = openDb(file), last = openDb(file, { readOnly: true });
    execute(db, "INSERT INTO Tags (Name) VALUES ('ü')");
    execute(more, 'DELETE FROM Tags;');
    const session = asSqlite(more).createSession();
    session.close();
    const both: Db[] = [db, last];
    assert.ok(/x/.exec('x'));
    return both.flatMap((one) => all(one, 'SELECT Name FROM Tags'));
}
export async function late(t: { after(fn: () => void): void }): Promise<void> {
    // A second program
    openDb(signinDb(t)).close();
}
`);
});

test('any-db.mjs: the place of a database goes through parameters, members and results; the path of a file is taken only where nothing else will do', async () => {
    const { changed, left } = await converted({
        'planted-helpers.ts': `import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { signinDb } from './signin-helpers.ts';
type T = { after(fn: () => void): void };

export interface Shop { readonly file: string; readonly folder: string }
export function shop(t: T, file: string | null = signinDb(t)): Shop {
    if (file === null) throw new Error('none');
    return { file, folder: dirname(file) };
}
export function fresh(t: T): string {
    let file = '';
    file = signinDb(t);
    return file;
}
export const hasWal = (file: string): boolean => existsSync(\`\${file}-wal\`) || existsSync(file);
export const other = (name: string): boolean => existsSync(join(name, 'x'));
`,
        'planted.test.ts': `import { hasWal, other, shop } from './planted-helpers.ts';
import { signinDb } from './signin-helpers.ts';
type T = { after(fn: () => void): void };
export const has = (t: T): boolean[] => [hasWal(signinDb(t)), hasWal(shop(t).file), other(shop(t).folder)];
export const args = (t: T): string[] => ['--db', shop(t).file];
`,
        'planted-only.test.ts': `import { existsSync } from 'node:fs';
import { hasWal } from './planted-helpers.ts';
import { signinDb } from './signin-helpers.ts';
export function both(t: { after(fn: () => void): void }): boolean[] {
    const file = signinDb(t);
    return [existsSync(file), hasWal(file), file.endsWith('.db')];
}
`,
    }, 'planted-only.test.ts');
    assert.deepEqual(left, []);
    assert.equal(changed['planted-helpers.ts'], `import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileOf, folderOf, type At } from './any-db.ts';
import { signinDb } from './signin-helpers.ts';
type T = { after(fn: () => void): void };

export interface Shop { readonly file: At; readonly folder: string }
export function shop(t: T, file: At | null = signinDb(t)): Shop {
    if (file === null) throw new Error('none');
    return { file, folder: folderOf(file) };
}
export function fresh(t: T): At {
    let file: At = '';
    file = signinDb(t);
    return file;
}
export const hasWal = (file: At): boolean => existsSync(\`\${fileOf(file)}-wal\`) || existsSync(fileOf(file));
export const other = (name: string): boolean => existsSync(join(name, 'x'));
`);
    assert.ok(changed['planted.test.ts']!.includes("=> ['--db', fileOf(shop(t).file)];"), changed['planted.test.ts']);
    assert.ok(changed['planted.test.ts']!.includes('[hasWal(signinDb(t)), hasWal(shop(t).file), other(shop(t).folder)]'));
    assert.ok(changed['planted-only.test.ts']!.includes("const file = fileOf(signinDb(t));\n    return [existsSync(file), hasWal(file), file.endsWith('.db')];"), changed['planted-only.test.ts']);
});

test('any-db.mjs names what it cannot change, with the line in the changed text', async () => {
    const { changed, left } = await converted({ 'planted.test.ts': `import { DatabaseSync } from 'node:sqlite';
import { signinDb } from './signin-helpers.ts';
export const raw = (file: string): DatabaseSync => new DatabaseSync(file, { defensive: false });
export function args(t: { after(fn: () => void): void }): string[] {
    const list = ['--db', signinDb(t)];
    return list;
}
` });
    assert.deepEqual(left, ['planted.test.ts:4', 'planted.test.ts:7']);
    assert.ok(changed['planted.test.ts']!.includes('new DatabaseSync(file, { defensive: false })'));
});

test('any-db.mjs: a place joined to a text or compared with a path becomes the path; what may be something else, and two places, are named', async () => {
    const { changed, left } = await converted({ 'planted.test.ts': `import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { signinDb } from './signin-helpers.ts';
export function wal(t: { after(fn: () => void): void }, seen: { [key: string]: unknown }): string {
    const file = signinDb(t), more = signinDb(t);
    let text = file + '-wal';
    text += file;
    assert.ok(!existsSync(file + '-wal'));
    assert.notEqual('/x', file);
    assert.deepEqual([file, 1], ['/x', 1]);
    assert.equal(1 + 1, 2);
    assert.notEqual(file, null);
    assert.deepEqual(file, more);
    assert.equal(seen['file'], file);
    assert.deepEqual(file, { kind: 'sqlite', file: more });
    assert.notEqual(file, more);
    assert.ok(file !== more);
    return text;
}
` });
    const text = changed['planted.test.ts']!;
    for (const line of ["let text = fileOf(file) + '-wal';", 'text += fileOf(file);', "existsSync(fileOf(file) + '-wal')", "assert.notEqual('/x', fileOf(file));", "assert.deepEqual([fileOf(file), 1], ['/x', 1]);",
        'assert.equal(1 + 1, 2);', 'assert.notEqual(file, null);', 'assert.deepEqual(file, more);']) assert.ok(text.includes(line), `${line}\n${text}`);
    const at = (part: string): string => `planted.test.ts:${text.split('\n').findIndex((line) => line.includes(part)) + 1}`;
    assert.deepEqual(left, [at("seen['file'], file"), at("kind: 'sqlite'"), at('notEqual(file, more)'), at('ok(file !== more)')]);
});

test('any-db.mjs: foreign keys that a test switches on are named, not dropped; a new import goes behind those of node:, whatever their form', async () => {
    const { changed, left } = await converted({ 'planted.test.ts': `import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { signinDb } from './signin-helpers.ts';

test('x', (t) => {
    const db = new DatabaseSync(signinDb(t), { enableForeignKeyConstraints: false });
    db.exec('DELETE FROM Tags');
    assert.ok(db.isOpen);
});
`, 'planted-keys.test.ts': `import { DatabaseSync } from 'node:sqlite';
export const keys = (file: string): DatabaseSync => new DatabaseSync(file, { enableForeignKeyConstraints: true });
` });
    assert.deepEqual(left, ['planted-keys.test.ts:3']);
    assert.ok(changed['planted-keys.test.ts']?.includes('new DatabaseSync(file, { enableForeignKeyConstraints: true })'));
    assert.equal(changed['planted.test.ts']!.split('\n\n')[0], `import assert from 'node:assert/strict';
import test from 'node:test';
import { asSqlite } from '../src/db/sqlite.ts';
import { execute, openDb } from './any-db.ts';
import { signinDb } from './signin-helpers.ts';`);
});
