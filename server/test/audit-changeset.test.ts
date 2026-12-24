// src/audit/changeset.ts against what SQLite itself writes: each type of value, changed keys, rows changed and changed back,
// and bytes it must refuse, as a change that is read wrongly would be recorded wrongly (#236).
import assert from 'node:assert/strict';
import test from 'node:test';
import { readChangeset, type Change } from '../src/audit/changeset.ts';
import { openDb, run, type Db } from '../src/db/sqlite.ts';

const TABLES = `CREATE TABLE "Things" ("Id" INTEGER PRIMARY KEY, "A", "B" TEXT);
    CREATE TABLE "Wörter" ("Key" TEXT NOT NULL PRIMARY KEY, "Value" TEXT);
    CREATE TABLE "Pairs" ("Left" INTEGER, "Right" INTEGER, "Note" TEXT, PRIMARY KEY ("Right", "Left"));`;

/** What SQLite notes while work runs, after before. */
function noted(work: (db: Db) => void, before = '', schema = TABLES): Uint8Array {
    const db = openDb(':memory:');
    try {
        db.exec(schema + before);
        const session = db.createSession();
        work(db);
        const bytes = session.changeset();
        session.close();
        return bytes;
    } finally {
        db.close();
    }
}
const changes = (sql: string, before = '', schema = TABLES): Change[] => readChangeset(noted((db) => db.exec(sql), before, schema));
const added = (table: string, ...values: unknown[]): unknown => ({ table, op: 'insert', old: null, new: values });

test('an added, a changed and a deleted row, the values by the position of the column', () => {
    const before = `INSERT INTO "Things" VALUES (1, 5, 'one'), (2, 6, 'two')`;
    assert.deepEqual(changes(`INSERT INTO "Things" VALUES (3, 7, 'three')`, before), [added('Things', 3, 7, 'three')]);
    assert.deepEqual(changes('DELETE FROM "Things" WHERE "Id" = 2', before), [{ table: 'Things', op: 'delete', old: [2, 6, 'two'], new: null }]);
    // An update holds the key and what changed; the other values are not there, which is not NULL
    assert.deepEqual(changes('UPDATE "Things" SET "B" = NULL WHERE "Id" = 1', before),
        [{ table: 'Things', op: 'update', old: [1, undefined, 'one'], new: [undefined, undefined, null] }]);
});

test('several rows of several tables', () => {
    const found = changes(`INSERT INTO "Things" VALUES (1, 1, 'a'), (2, 2, 'b'); INSERT INTO "Wörter" VALUES ('x', 'y'); INSERT INTO "Pairs" VALUES (1, 2, 'c')`);
    assert.deepEqual(found.map((c) => c.table).sort(), ['Pairs', 'Things', 'Things', 'Wörter']);
    assert.deepEqual(found.find((c) => c.table === 'Pairs'), added('Pairs', 1, 2, 'c'));
    assert.deepEqual(readChangeset(new Uint8Array()), []);
});

test('each type of value arrives as it was', () => {
    const texts = ['', 'Größe „M“ – 5 €', '\u{1F600}', '\uFEFFwith a mark', 'a\nb\u0000c', 'x'.repeat(127), 'x'.repeat(128), 'ü'.repeat(20_000)];
    const values = [null, 0, 1, -1, 127, 128, 2 ** 31, -(2 ** 40), 0.1, -2.5, 1e300, ...texts];
    const bytes = noted((db) => values.forEach((value, i) =>
        run(db, 'INSERT INTO "Things" VALUES (?, ?, NULL)', BigInt(i), Number.isSafeInteger(value) ? BigInt(value as number) : value)));
    const byId = readChangeset(bytes).map((c) => c.new!).sort((a, b) => Number(a[0]) - Number(b[0]));
    assert.deepEqual(byId.map(([, value]) => value), values);
});

test('a blob is a copy of its own, also an empty one', () => {
    const bytes = noted((db) => run(db, `INSERT INTO "Things" VALUES (1, x'00ff54', x'')`));
    const [change] = readChangeset(bytes);
    bytes.fill(0);
    assert.deepEqual(change, added('Things', 1, Uint8Array.of(0, 255, 0x54), new Uint8Array()));
});

test('an integer beyond 2^53 is a text, so that no digit is lost', () => {
    const numbers = ['9007199254740991', '9007199254740992', '9007199254740993', '-9007199254740991', '-9007199254740993', '9223372036854775807', '-9223372036854775808'];
    const found = changes(`INSERT INTO "Things" VALUES ${numbers.map((n, i) => `(${i}, ${n}, NULL)`).join(', ')}`)
        .sort((a, b) => Number(a.new![0]) - Number(b.new![0])).map((c) => c.new![1]);
    assert.deepEqual(found, numbers.map((n, i) => (i === 0 || i === 3 ? Number(n) : n)));
});

test('a changed key is a deletion and an insertion; a key of two columns stays in an update', () => {
    const found = changes(`UPDATE "Wörter" SET "Key" = 'größer' WHERE "Key" = 'groß'`, `INSERT INTO "Wörter" VALUES ('groß', 'v')`);
    assert.deepEqual(found.sort((a, b) => a.op.localeCompare(b.op)), [
        { table: 'Wörter', op: 'delete', old: ['groß', 'v'], new: null }, added('Wörter', 'größer', 'v')]);
    assert.deepEqual(changes(`UPDATE "Pairs" SET "Note" = 'b'`, `INSERT INTO "Pairs" VALUES (1, 2, 'a')`),
        [{ table: 'Pairs', op: 'update', old: [1, 2, 'a'], new: [undefined, undefined, 'b'] }]);
});

test('what was rolled back, or set and set back, is not there', () => {
    const before = `INSERT INTO "Things" VALUES (1, 5, 'one')`;
    assert.deepEqual(changes(`BEGIN; INSERT INTO "Things" VALUES (2, 1, 'stays'); SAVEPOINT s; INSERT INTO "Things" VALUES (3, 1, 'goes');
        UPDATE "Things" SET "A" = 9; ROLLBACK TO s; RELEASE s; COMMIT`, before), [added('Things', 2, 1, 'stays')]);
    assert.deepEqual(changes('UPDATE "Things" SET "A" = 6; UPDATE "Things" SET "A" = 5', before), []);
    assert.deepEqual(changes('INSERT INTO "Things" VALUES (4, 1, NULL); DELETE FROM "Things" WHERE "Id" = 4', before), []);
});

test('a row that a trigger or a foreign key changed is there too', () => {
    const schema = `CREATE TABLE "P" ("Id" INTEGER PRIMARY KEY); CREATE TABLE "C" ("Id" INTEGER PRIMARY KEY, "PId" INTEGER REFERENCES "P" ("Id") ON DELETE CASCADE);
        CREATE TABLE "L" ("Id" INTEGER PRIMARY KEY); CREATE TRIGGER "T" AFTER DELETE ON "P" BEGIN INSERT INTO "L" VALUES (OLD."Id"); END;
        PRAGMA foreign_keys = ON; INSERT INTO "P" VALUES (7); INSERT INTO "C" VALUES (1, 7);`;
    const found = changes('DELETE FROM "P"', '', schema);
    assert.deepEqual(found.map((c) => `${c.op} ${c.table}`).sort(), ['delete C', 'delete P', 'insert L']);
});

test('a changeset that ends too early is refused, unless it ends after a whole row', () => {
    const bytes = noted((db) => db.exec(`INSERT INTO "Things" VALUES (1, 1.5, 'one'), (2, x'0102', '${'x'.repeat(200)}'); UPDATE "Things" SET "B" = 'z' WHERE "Id" = 9`),
        `INSERT INTO "Things" VALUES (9, 1, 'y')`);
    const whole = readChangeset(bytes);
    assert.equal(whole.length, 3);
    const read: number[] = [];
    for (let length = 0; length < bytes.length; length++) {
        let found: Change[];
        try {
            found = readChangeset(bytes.subarray(0, length));
        } catch (error) {
            assert.match(String(error), /^Error: Changeset not understood at byte \d+: /);
            continue;
        }
        assert.deepEqual(found, whole.slice(0, found.length), `${length} bytes`);
        read.push(found.length);
    }
    // Nothing at all, the table alone, one row, two rows
    assert.deepEqual(read, [0, 0, 1, 2]);
});

test('bytes that are not SQLite\'s format are refused', () => {
    const table = [0x54, 1, 1, 0x61, 0]; // The table "a" with one column, its key
    const one = [1, 0, 0, 0, 0, 0, 0, 0, 1];
    assert.deepEqual(readChangeset(Uint8Array.from([...table, 18, 0, ...one])), [added('a', 1)]);
    const wrong: [string, number[], RegExp][] = [
        ['a row before any table', [18, 0, ...one], /does not begin with a table/],
        ['a patchset', [0x50, 1, 1, 0x61, 0, 18, 0, ...one], /does not begin with a table/],
        ['another operation', [...table, 19, 0, ...one], /operation 19/],
        ['another flag', [...table, 18, 2, ...one], /flag 2 of a row/],
        ['another type', [...table, 18, 0, 6], /type 6 of a value/],
        ['an insertion without a value', [...table, 18, 0, 0], /a value is missing/],
        ['a deletion without a value', [...table, 9, 0, 0], /a value is missing/],
        ['a table without columns', [0x54, 0, 0x61, 0], /no columns/],
        ['a table without a name', [0x54, 1, 1, 0], /no name/],
        ['a name without an end', [0x54, 1, 1, 0x61], /no name/],
        ['a text longer than the rest', [...table, 18, 0, 3, 0x8f, 0xff, 0xff, 0xff, 0x7f, 0x61], /ends too early/],
        ['a length without an end', [...table, 18, 0, 3, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], /a length is too large/],
    ];
    for (const [what, bytes, message] of wrong) assert.throws(() => readChangeset(Uint8Array.from(bytes)), message, what);
});
