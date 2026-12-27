// schema/sqlite/current.sql is up to date, the start schema stays as it shipped, and src/db needs nothing but Node.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { MIGRATIONS, start, statementsOf } from '../src/db/migrations.ts';
import { migrate } from '../src/db/migrator.ts';
import { renderCurrentSql } from '../src/db/schema-file.ts';
import { runScript } from '../src/db/sqlite.ts';
import { POSTGRES_START } from '../src/db/start/postgres.ts';
import { SQLITE_START } from '../src/db/start/sqlite.ts';
import { START_ID } from '../src/db/start/tables.ts';
import { CURRENT_SQL, tempFolder } from './db-helpers.ts';

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

test('schema/sqlite/current.sql is what the migrations give (cd server && npm run schema writes it)', () => {
    assert.equal(readFileSync(CURRENT_SQL, 'utf8'), renderCurrentSql());
});

// These texts are out there since 1.0.0 and must not change: a database that has the start schema never gets it again. PostgreSQL then refuses
// the start, as nothing is repaired there, and SQLite repairs indexes and triggers only. Every change is a new migration at the end of
// migrations.ts. Should a text ever have to change all the same, its pin changes in the same pull request, with the reason.
test('the start schema of both databases and the database of 1.0.0 are as they were released', () => {
    assert.equal(START_ID, 'v0001_start');
    assert.equal(MIGRATIONS[0], start);
    assert.equal(sha256(JSON.stringify(statementsOf(SQLITE_START))), '56ff6e0fd685fe1cb7fcd73e2f022e2c2564a70037d49814d68579f0a501ee66');
    assert.equal(sha256(JSON.stringify(statementsOf(POSTGRES_START))), '8dd58a5184228e32d05d5fb56162d8a963cd3511a598a800ac629b35674c15ae');
    assert.equal(sha256(readFileSync(new URL('./fixtures/db/v1.0.0.sql', import.meta.url), 'utf8')), 'edd9aa9c7b1ac4e3d7a2f36f1571d840496f682ab5416f3191be419a5bde0206');
});

/** Every row of every table (SchemaMigrations by Id only), as text. */
function rowsOf(db: DatabaseSync): string {
    const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'
        AND name <> 'sqlite_sequence' AND name NOT LIKE 'Search%\\_%' ESCAPE '\\' ORDER BY name`).all().map((r) => String(r.name));
    return JSON.stringify(tables.map((table) => [table, db.prepare(table === 'SchemaMigrations'
        ? 'SELECT Id FROM SchemaMigrations ORDER BY Id' : `SELECT * FROM "${table}" ORDER BY rowid`).all()]));
}

// The test databases come from current.sql and count as fully migrated, so they must have the rows a migration seeds, not only the
// tables.
test('a database made from current.sql has the rows of an empty database the migrator brought to head', (t) => {
    const file = join(tempFolder(t), 'inventory.db');
    assert.equal(migrate(file, { mode: 'start', log: () => {} }), 0);
    const migrated = new DatabaseSync(file, { readOnly: true });
    const made = new DatabaseSync(':memory:');
    try {
        runScript(made, readFileSync(CURRENT_SQL, 'utf8'));
        assert.equal(rowsOf(made), rowsOf(migrated));
        assert.deepEqual(made.prepare('SELECT Key, Value FROM NodeState').all().map((r) => ({ ...r })),
            [{ Key: 'notify.expanded-to', Value: '0' }]);
        assert.equal(made.prepare('SELECT count(*) AS n FROM AppSettings').get()!['n'], 0);
    } finally {
        made.close();
        migrated.close();
    }
});

// So the same code can run anywhere Node runs, also later in a check of the updater, without the server's packages.
test('src/db imports only node: modules and its own files', () => {
    const folder = new URL('../src/db/', import.meta.url).pathname;
    const files = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
    assert.ok(files.length >= 10);
    for (const file of files) {
        for (const [, from] of readFileSync(join(folder, file), 'utf8').matchAll(/^\s*(?:import|export)[^'"]*from\s+'([^']+)'/gm)) {
            assert.ok(from!.startsWith('node:') || from!.startsWith('./') || from!.startsWith('../'), `${file}: ${from}`);
            if (from!.startsWith('../')) assert.ok(file.includes('/'), `${file} reaches outside src/db: ${from}`);
        }
    }
});
