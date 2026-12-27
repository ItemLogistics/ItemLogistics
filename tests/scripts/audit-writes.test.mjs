// Nothing changes the database past the recorder of the audit history (server/src/audit/record.ts, #236): every place that opens the
// file to write, or begins a write, is DbAccess.write or listed with its reason in audit-writes-allowed.json.
// Run with: node --test tests/scripts/audit-writes.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { findWriters, writesOf } from './audit-writes.mjs';

const root = new URL('../../', import.meta.url).pathname;
const DOOR = 'server/src/lib/db-access.ts';
const allowed = JSON.parse(readFileSync(new URL('audit-writes-allowed.json', import.meta.url), 'utf8'));
// part: why a listed file needs no entries. One without a part writes only what the history leaves out: tables is all of it, that of
// the files in with too, whose statements run on its connection
const PARTS = { migration: /^server\/src\/db\//, restore: /^server\/src\/(?:(?:db|restore)\/|audit\/carry\.ts$)/, copy: /^/, opener: /^server\/src\/(?:db\/(?:db|open|sqlite|postgres\/writer)|front\/start)\.ts$/, recorded: /^/ };

test('only DbAccess.write writes to the database, in the recorder; every other writer is listed, with a reason and what it writes', t => {
    const places = findWriters(root), writes = writesOf(root);
    for (const p of places) t.diagnostic(`${p.recorded ? 'recorded' : 'listed'}: ${p.file}:${p.line} ${p.what}`);
    assert.deepEqual(places.filter(p => p.file !== DOOR && !(p.file in allowed)).map(p => `${p.file}:${p.line} ${p.what}`), [],
        'A new place that writes to the database. Let it use DbAccess.write, or add the file to tests/scripts/audit-writes-allowed.json '
        + 'with the reason why the audit history needs no entry of it.');
    for (const [file, { reason, part, tables, with: others = [] }] of Object.entries(allowed)) {
        assert.ok(reason.length > 20, `${file}: give the reason`);
        assert.ok(places.some(p => p.file === file), `${file}: no longer found, remove it from the list`);
        const found = writes.filter(w => [file, ...others].includes(w.file));
        for (const other of others) assert.ok(writes.some(w => w.file === other), `${file}: ${other} writes nothing`);
        assert.equal(part === undefined, tables !== undefined, `${file}: a part, or the tables`);
        if (part !== undefined) assert.ok(PARTS[part]?.test(file), `${file}: part ${part}`);
        else assert.deepEqual([...new Set(found.map(w => w.name))].sort(), tables, `${file}: the tables`);
        if (part !== 'migration' && part !== 'restore')
            assert.deepEqual(found.filter(w => w.recorded).map(w => `${w.file}:${w.line} ${w.name}`), [], `${file} writes what the history has to hold`);
    }
    const begun = file => places.filter(p => p.file === file && p.what === 'begins a write').map(p => p.recorded);
    assert.deepEqual(begun(DOOR), [true]);
    // The door has no statement of its own beside its transaction, and what it runs after the recorder writes only what is left out
    const [own, index] = [DOOR, 'server/src/modules/search/keep.ts'].map(file => writes.filter(w => w.file === file));
    assert.deepEqual([...own, ...index.filter(w => w.recorded)].map(w => `${w.file}:${w.line} ${w.name}`), []);
    for (const [file, { part }] of Object.entries(allowed)) if (part === 'recorded') assert.ok(begun(file).length > 0 && begun(file).every(Boolean), `${file}: a write past the recorder`);
    // What the scans must find, so that a broken one cannot pass by finding nothing
    for (const place of ['server/src/signin/store.ts begins a write', 'server/src/notify/sender.ts opens the file', 'server/src/restore/copy.ts copies a file',
        'server/src/db/migrator.ts begins a write']) assert.ok(places.some(p => `${p.file} ${p.what}` === place), place);
    for (const write of ['stock/new-rows.ts InventoryItems(INSERT)', 'accounts/users.ts Users(DELETE)', 'lib/settings.ts AppSettings(UpdatedAt,Value)'])
        assert.ok(writes.some(w => w.recorded && `${w.file} ${w.name}` === `server/src/${write}`), write);
    assert.ok(writes.some(w => !w.recorded && w.name === 'WebhookEndpoints(LastSentAt,LastStatus)'));
});

/** The scans of a folder with these files under server/src. */
function planted(files, scan) {
    const dir = mkdtempSync(join(tmpdir(), 'audit-writes-'));
    try {
        for (const [name, text] of Object.entries(files)) {
            const file = join(dir, 'server', 'src', name);
            mkdirSync(dirname(file), { recursive: true });
            writeFileSync(file, text);
        }
        return scan(dir);
    } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('the scan finds a new writer in any shape, and no reader', () => {
    const [opens, begins, renamed] = ['opens the file', 'begins a write', 'under another name'];
    const cases = {
        'open.ts': ['const db = openDb(file);', opens],
        'options.ts': ['const db = openDb(\n    file,\n    { timeoutMs: 5, readOnly: false });', opens],
        'variable.ts': ['const db = openDb(file, options);', opens],
        'choice.ts': ["const db = check ? copy() : openDb(file, { untrusted: mode === 'x' });", opens],
        'class.ts': ['const db = new DatabaseSync(file);', opens],
        'reads-by-class.ts': ['const db = new DatabaseSync(file, { timeout: 5 });', opens],
        'module.ts': ["import * as sqlite from 'node:sqlite';\nconst db = new sqlite.DatabaseSync(file);", renamed, opens],
        'transaction.ts': ['withImmediate(db, () => run(db, text));', begins],
        'typed.ts': ['return withImmediate<number>(db, () => audit(() => work()), 0);', begins],
        'text.ts': ["run(db, 'BEGIN IMMEDIATE');", begins],
        'small.ts': ['db.exec(`begin exclusive`);', begins],
        'copy.ts': ["import { backup, type BackupProgressInfo } from 'node:sqlite';", 'copies a file'],
        'as.ts': ["import { openDb as open } from '../db/sqlite.ts';", renamed],
        'handed-on.ts': ["import { openDb } from './db/sqlite.ts';\nwork(openDb, file);", renamed],
        'kept.ts': ['const begin = withImmediate;', renamed],
        'constructor.ts': ['const Kind = DatabaseSync;', renamed],
        'server.ts': ['const server = new Postgres(place, null);', opens],
        'connect.ts': ["import { connectTo } from './db/open.ts';\nconst db = connectTo(place, password).open();\nrun(db, 'BEGIN');\nrun(db, 'UPDATE Users SET Role = 0');", opens],
        'connect-as.ts': ["import { connectTo as server } from './db/open.ts';", renamed],
        'connect-handed-on.ts': ['const begin = connectTo;', renamed],
        'lock.ts': ["db.postgres!.own('BEGIN; SELECT pg_advisory_xact_lock(1)').run();", begins],
        'writer.ts': ['return db.postgres!.writeAlone(() => work(db), 0);', begins],
        'class-as.ts': ["import { Postgres as Pool } from './db/postgres/client.ts';", renamed],
        'reader.ts': ["import { openDb, withImmediate, type Db } from './db/sqlite.ts';\nconst db = openDb(file, { readOnly: true, timeoutMs: 5 });\nrun(db, 'BEGIN');"],
        'memory.ts': ["const [a, b] = [openDb(':memory:'), new DatabaseSync(':memory:', { allowExtension: false })];"],
        'comment.ts': ["// openDb(file) and withImmediate(db)\n/* run(db, 'BEGIN IMMEDIATE') */ export const x = 1;"],
    };
    const found = planted(Object.fromEntries(Object.entries(cases).map(([name, [text]]) => [name, text])), findWriters);
    for (const [name, [, ...what]] of Object.entries(cases))
        assert.deepEqual(found.filter(p => p.file === `server/src/${name}`).map(p => p.what), what, name);
    assert.equal(found.some(p => p.recorded), false);
});

test('a write is recorded only when the recorder does all of its work', () => {
    const audited = 'audited(db, who, new Date(), () => body(db))';
    const deadline = "if (signal !== null && performance.now() >= until) throw notMade('too late');";
    const block = (before, after) => `withImmediate(db, () => {\n    ${before}const result = ${audited};\n    ${after}\n    return result;\n}, 0);`;
    const cases = {
        'alone.ts': [`withImmediate(db, () => ${audited}, 0);`, true],
        'no-wait.ts': [`withImmediate(db, () => ${audited});`, true],
        'door.ts': [block('', `left = refreshSearch(db);\n    ${deadline}`), true],
        'before.ts': [block('work(db); ', `left = refreshSearch(db);\n    ${deadline}`), false],
        'statement-after.ts': [block('', `left = refreshSearch(db);\n    run(db, 'UPDATE InventoryItems SET Name = 1');\n    ${deadline}`), false],
        'call-after.ts': [block('', `left = refreshSearch(db);\n    ${deadline}\n    setValue(db, 'x', 'y');`), false],
        'only-call-after.ts': [block('', "setValue(db, 'x', 'y');"), false],
        'in-the-condition.ts': [block('', `left = refreshSearch(db);\n    ${deadline.replace('until', "until && setValue(db, 'x', 'y')")}`), false],
        'joined.ts': [`withImmediate(db, () => ${audited} ?? setValue(db, 'x', 'y'), 0);`, false],
        'comma.ts': [`withImmediate(db, () => (${audited}, setValue(db, 'x', 'y')), 0);`, false],
        'in-the-wait.ts': [`withImmediate(db, () => ${audited}, setValue(db, 'x', 'y'));`, false],
        'other-connection.ts': ['withImmediate(db, () => audited(other, who, new Date(), body), 0);', false],
    };
    const found = planted(Object.fromEntries(Object.entries(cases).map(([name, [text]]) => [name, text])), findWriters);
    assert.deepEqual(Object.fromEntries(found.map(p => [p.file.slice('server/src/'.length), p.recorded])),
        Object.fromEntries(Object.entries(cases).map(([name, [, recorded]]) => [name, recorded])));
});

test('a write is to be recorded by the list of the tables: not one that is left out, nor columns that are', () => {
    const found = planted({ 'a.ts': ["run(db, 'DELETE FROM Sessions');", "run(db, 'UPDATE WebhookEndpoints SET LastStatus = ?, LastSentAt = ?');",
        "run(db, 'UPDATE WebhookEndpoints SET LastStatus = ?, Enabled = 0');", "run(db, 'INSERT INTO Users (Username) VALUES (1)');", "run(db, `DELETE FROM ${table}`);"].join('\n') }, writesOf);
    assert.deepEqual(found.toSorted((a, b) => a.line - b.line).map(w => [w.name, w.recorded]), [['Sessions', false], ['WebhookEndpoints(LastSentAt,LastStatus)', false],
        ['WebhookEndpoints(Enabled,LastStatus)', true], ['Users(INSERT)', true], ['<dynamic>(DELETE)', true]]);
});
