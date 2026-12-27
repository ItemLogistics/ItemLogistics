// The harness looks into the database of the running app through lib/app-db.mjs only (#50): a test that opened the file itself would read and fill
// one that an app with PostgreSQL never looks at, and stay green. How it works with PostgreSQL: server/test/postgres-app-db.test.ts. Also the
// list of what that app answers in another way (lib/postgres-differs.mjs).
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { LOCKED, closeGaps, counterOf, countersOf, dbFile, openAppDb } from './lib/app-db.mjs';
import { DIFFERS, unusedOf, wanted } from './lib/postgres-differs.mjs';

const tests = fileURLToPath(new URL('../', import.meta.url)), read = file => readFileSync(join(tests, file), 'utf8');
/** What names SQLite, and the files that may: they work on files of their own, or on what only an app with SQLite has. */
const SQLITE = /from 'node:sqlite'|DatabaseSync|sqlite_(?:master|schema|sequence)|\bPRAGMA\b|INSERT OR |VACUUM|BEGIN IMMEDIATE/;
const MAY = {
    'contract/lib/app-db.mjs': 'opens the database of either kind',
    'contract/lib/page-writes.mjs': 'makes the backup that a case restores',
    'contract/writes/restore.mjs': 'changes that backup',
    'contract/db-writes.mjs': 'calls the counters of either kind by the name SQLite has for them',
    'shared-db/race-http.mjs': 'asks the restored file whether it is intact, with SQLite only',
};
const code = text => text.split('\n').filter(line => !/^\s*(\/\/|\/?\*|#)/.test(line)).join('\n');

test('only lib/app-db.mjs opens the database of the app: nothing else names SQLite, and what may still does', () => {
    const files = ['contract', 'shared-db'].flatMap(folder => readdirSync(join(tests, folder), { recursive: true }).map(file => `${folder}/${file}`))
        .filter(file => /\.(mjs|sh)$/.test(file) && !file.endsWith('.test.mjs') || /^contract\/live\/.*\.mjs$/.test(file));
    assert.ok(files.length > 100 && files.includes('contract/live/writes.test.mjs') && files.includes('shared-db/run.sh'));
    assert.deepEqual(files.filter(file => SQLITE.test(code(read(file)))).sort(), Object.keys(MAY).sort());
});

test('with SQLite the same functions work on the file, and nothing closes a gap there', () => {
    const db = openAppDb(':memory:');
    assert.deepEqual([countersOf(db), dbFile('/data')], [{}, '/data/inventory-dev.db']);
    db.exec('CREATE TABLE Tags (Id INTEGER PRIMARY KEY AUTOINCREMENT, Name TEXT)');
    assert.deepEqual([counterOf(db, 'Tags'), countersOf(db)], [undefined, {}]);
    db.exec("INSERT INTO Tags (Name) VALUES ('one')");
    assert.deepEqual([counterOf(db, 'Tags'), countersOf(db)], [1, { Tags: 1 }]);
    db.close();
    closeGaps('/nowhere/inventory-dev.db', { sequence: { Tags: 1 }, top: { Tags: 1 } }, { sequence: { Tags: 2 }, top: { Tags: 1 } });
});

test('what the app logs about a lock is found, with either database, and nothing else is', t => {
    const dir = mkdtempSync(join(tmpdir(), 'app-db-')), open = () => openAppDb(dbFile(dir), { timeoutMs: 0 }), one = open(), two = open();
    t.after(() => { one.close(); two.close(); rmSync(dir, { recursive: true, force: true }); });
    one.exec('BEGIN EXCLUSIVE');
    assert.throws(() => two.exec('CREATE TABLE Tags (Id INTEGER)'), LOCKED);
    // Those of PostgreSQL for a lock and for connections are made by server/test/postgres-app-db.test.ts
    for (const text of ['deadlock detected', 'could not serialize access due to concurrent update', 'no connection to app on 127.0.0.1 was free within 5000 ms']) assert.match(text, LOCKED);
    for (const text of ['The account is locked', 'a device or resource is busy', 'connect ECONNREFUSED 127.0.0.1:5432']) assert.doesNotMatch(text, LOCKED);
});

test('lib/postgres-differs.mjs: each entry has a reason and a record, and is about the tabs Database and App Info, the backup or the restore', () => {
    assert.ok(DIFFERS.length > 0);
    for (const { file, name, reason, instead } of DIFFERS) {
        const keys = Object.keys(JSON.parse(read(`contract/expected/${file}.json`)));
        assert.ok(reason.length > 20 && typeof instead === 'function', `${file}: ${name}`);
        if (name !== undefined) assert.ok(keys.some(key => key.startsWith(`${name}|admin|`)), `${file} has no ${name} of an admin`);
        assert.match(name ?? file, /^(settings-(database|info)|network-info|download-backup|restore-backup-empty|writes-restore|assets)$/);
    }
});

test('without DB=postgres every record counts as it is', () => {
    const recorded = { status: 200 };
    for (const { file, name = 'x' } of DIFFERS) assert.equal(wanted(file, `${name}|admin|en`, recorded, '/data'), recorded);
    assert.deepEqual(unusedOf(DIFFERS.map(({ file }) => file)), []);
});
