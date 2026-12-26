// converge() (src/db/rebuild.ts), which a migration that rebuilds a table calls: which columns it may drop and add, and which links that
// lead nowhere it empties. What a repair at a start does with it is in db-safety.test.ts.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { converge, RefusedError, type ConvergeOptions } from '../src/db/rebuild.ts';
import { readSchema } from '../src/db/schema.ts';

const rows = (db: DatabaseSync, sql: string): string[] => db.prepare(sql).all().map((r) => Object.values(r).map((v) => String(v)).join(' '));

const T = 'CREATE TABLE "T" ("Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, "A" TEXT NULL';
/** converge() of a table "T" with two rows, a third deleted, to the given target text. */
function convergeT(t: { after(fn: () => void): void }, target: string, options: Partial<ConvergeOptions> = {}, before = ''): DatabaseSync {
    const goal = new DatabaseSync(':memory:');
    goal.exec(target);
    const tables = readSchema(goal).filter((o) => o.type === 'table');
    goal.close();
    const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false });
    t.after(() => db.close());
    db.exec(`${T}, "Old" INTEGER NULL REFERENCES "T" ("Id")); INSERT INTO T (Id, A) VALUES (1, 'one'), (5, 'five'), (9, 'gone'); DELETE FROM T WHERE Id = 9; ${before}`);
    converge(db, { tables, indexes: [] }, { note: () => {}, ...options });
    // One row, as it was: with a second one SQLite may take the lower number
    assert.deepEqual(rows(db, 'SELECT name, seq FROM sqlite_sequence'), ['T 9'], 'no Id is given again');
    return db;
}
const refuses = (what: RegExp, body: () => void): void => assert.throws(body, (e) => e instanceof RefusedError && what.test(e.message));
const OLD = '"Old" INTEGER NULL REFERENCES "T" ("Id")';

test('a missing column is added only when it may be, nullable and without a default; NULL in every row', (t) => {
    const target = (b: string): string => `${T}, ${OLD}, ${b})`;
    const db = convergeT(t, target('"B" INTEGER NULL'), { mayAdd: new Set(['T.B']) });
    assert.deepEqual(rows(db, 'SELECT Id, A, B FROM T ORDER BY Id'), ['1 one null', '5 five null']);
    // Without mayAdd, as every repair: refused
    refuses(/T lacks the column\(s\) B/, () => convergeT(t, target('"B" INTEGER NULL')));
    refuses(/T lacks the column\(s\) B/, () => convergeT(t, target('"B" INTEGER NULL'), { mayAdd: new Set(['T.C']) }));
    for (const column of ['"B" INTEGER NOT NULL', '"B" INTEGER NULL DEFAULT 0'])
        refuses(/cannot be added/, () => convergeT(t, target(column), { mayAdd: new Set(['T.B']) }));
});

test('a column goes only when it may and no row has a value in it', (t) => {
    const mayDrop = new Set(['T.Old']);
    assert.deepEqual(rows(convergeT(t, `${T})`, { mayDrop }), 'SELECT * FROM T ORDER BY Id'), ['1 one', '5 five']);
    refuses(/T\.Old is not part of this version's tables; it is kept/, () => convergeT(t, `${T})`));
    refuses(/T\.Old would be dropped, but 1 row\(s\) have a value in it/, () => convergeT(t, `${T})`, { mayDrop }, 'UPDATE T SET Old = 1 WHERE Id = 5;'));
});

test('a link that leads nowhere is emptied only in the columns named', (t) => {
    const lost = 'UPDATE T SET Old = 77 WHERE Id = 5; UPDATE T SET Old = 5 WHERE Id = 1;', said: unknown[] = [];
    assert.deepEqual(rows(convergeT(t, `${T}, ${OLD})`, {}, lost), 'SELECT Id, Old FROM T ORDER BY Id'), ['1 5', '5 77']);
    const db = convergeT(t, `${T}, ${OLD})`, { orphansToNull: new Set(['T.Old']), note: (event, fields) => void said.push([event, fields]) }, lost);
    assert.deepEqual(rows(db, 'SELECT Id, Old FROM T ORDER BY Id'), ['1 5', '5 null']);
    assert.deepEqual(said.at(-1), ['orphans-cleared', { column: 'T.Old', rows: 1 }]);
    assert.deepEqual(rows(db, 'PRAGMA foreign_key_check'), []);
});

for (const [how, target] of [['in a table that is built anew', `${T}, ${OLD} )`], ['and no table is built anew', `${T}, ${OLD})`]] as const) test(`no trigger of an admin's own fires when a link is emptied ${how}, and a view with a trigger of its own comes back`, (t) => {
    const trigger = "CREATE TRIGGER t_own AFTER UPDATE OF Old ON T BEGIN INSERT INTO Seen VALUES (old.Id); END";
    // DROP VIEW takes the trigger of a view with it
    const view = 'CREATE VIEW t_view AS SELECT Id, A FROM T', instead = 'CREATE TRIGGER t_instead INSTEAD OF UPDATE ON t_view BEGIN UPDATE T SET A = new.A WHERE Id = old.Id; END';
    const db = convergeT(t, target, { orphansToNull: new Set(['T.Old']) }, `UPDATE T SET Old = 77 WHERE Id = 5; CREATE TABLE Seen (Id INTEGER); ${view}; ${instead}; ${trigger}`);
    assert.deepEqual(rows(db, 'SELECT Id, Old FROM T ORDER BY Id'), ['1 null', '5 null']);
    assert.deepEqual(rows(db, 'SELECT Id FROM Seen'), []);
    // It is there again and works
    db.exec('UPDATE T SET Old = 1 WHERE Id = 5');
    assert.deepEqual(rows(db, 'SELECT Id FROM Seen'), ['5']);
    db.exec("UPDATE t_view SET A = 'new' WHERE Id = 1");
    assert.deepEqual(rows(db, 'SELECT A FROM T WHERE Id = 1'), ['new']);
    assert.deepEqual(rows(db, "SELECT sql FROM sqlite_master WHERE type IN ('view', 'trigger') ORDER BY rowid"), [view, instead, trigger]);
});
