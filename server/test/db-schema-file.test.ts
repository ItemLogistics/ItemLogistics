// schema/sqlite/current.sql is up to date, the start schema stays as it shipped, and src/db needs nothing but Node.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { MIGRATIONS, start } from '../src/db/migrations.ts';
import { migrate } from '../src/db/migrator.ts';
import { renderCurrentSql } from '../src/db/schema-file.ts';
import { runScript } from '../src/db/sqlite.ts';
import { SQLITE_START } from '../src/db/start/sqlite.ts';
import { START_ID } from '../src/db/start/tables.ts';
import { CURRENT_SQL, tempFolder } from './db-helpers.ts';

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

test('schema/sqlite/current.sql is what the migrations give (cd server && npm run schema writes it)', () => {
    assert.equal(readFileSync(CURRENT_SQL, 'utf8'), renderCurrentSql());
});

// A database that has the start schema never gets it again, and a start repairs indexes and triggers only. So its tables must not
// change: that is a new migration at the end of migrations.ts. Should its text ever have to change all the same, the pin changes in the same pull request, with the reason.
test('the tables of the start schema are as they were released', () => {
    assert.equal(START_ID, 'v0001_start');
    assert.equal(MIGRATIONS[0], start);
    assert.equal(sha256(JSON.stringify(SQLITE_START.tables)), 'b092a4f30820ca0c4047d9ecd1eec954d23bd9154f8d8d1e081f21e3251060b2');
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
