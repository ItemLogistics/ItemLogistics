// The migration of the additional number (#457) on the frozen file of 1.0.0, with the cases of asset-number-cases.ts, and a backup of 1.0.0
// that is restored by this release.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import type { Migration } from '../src/db/migration.ts';
import { headSchema, migrate, type MigrateOptions } from '../src/db/migrator.ts';
import { compareSchema, readSchema } from '../src/db/schema.ts';
import { kept, NOW, NUMBERS, OLD_COLUMNS, wayBack, type Held } from './asset-number-cases.ts';
import { tempFolder } from './db-helpers.ts';
import { frozenDb, V1 } from './db-next-cases.ts';

type HeldFile = Held & { readonly file: string; readonly start: (list: readonly Migration[], mode?: MigrateOptions['mode']) => ReturnType<Held['start']> };
function sqliteFile(t: TestContext): HeldFile {
    const file = join(tempFolder(t), 'inventory.db');
    frozenDb(file);
    const on = <T>(body: (db: DatabaseSync) => T): T => {
        const db = new DatabaseSync(file, { enableForeignKeyConstraints: false });
        try { return body(db); } finally { db.close(); }
    };
    const rows = (sql: string): string[] => on((db) => db.prepare(sql).all().map((row) => Object.values(row).map((v) => v ?? '').join('|')));
    return {
        file, rows, run: (sql) => on((db) => db.exec(sql)),
        all: () => JSON.stringify(rows("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'Search%' ORDER BY name").map((name) => [name, rows(`SELECT * FROM "${name}"`)]).concat([rows('SELECT name, sql FROM sqlite_master ORDER BY name')])),
        start: (migrations, mode = 'start') => {
            const lines: [string, Record<string, unknown>][] = [];
            const code = migrate(file, { mode, migrations, log: (_level, event, fields = {}) => void lines.push([event, fields]) });
            return { code, events: lines.map(([event]) => event), unknown: lines.find(([event]) => event === 'newer')?.[1]['unknown'] };
        },
    };
}

test('the update of a 1.0.0 with data keeps every row, and the shape is that of a new database', (t) => {
    const held = sqliteFile(t);
    kept(held);
    const db = new DatabaseSync(held.file, { readOnly: true });
    try { assert.deepEqual(compareSchema(readSchema(db), headSchema(NOW)), { differs: [], extra: [] }); } finally { db.close(); }
});

test('back in 1.0.0 it writes on, and the numbers are there when the new release returns', (t) => {
    const held = sqliteFile(t);
    wayBack(held);
    assert.equal(held.start(V1, 'restore').code, 1, 'a backup with these tables is not put back into 1.0.0, as with any later release');
});

test('a backup of 1.0.0 is restored by this release, with its pieces and without a number', (t) => {
    const held = sqliteFile(t), before = held.rows(`SELECT ${OLD_COLUMNS} FROM "ItemUnits" ORDER BY "Id"`);
    const { code, events } = held.start(NOW, 'restore');
    assert.deepEqual([code, events.at(-1)], [0, 'restore-ready']);
    assert.deepEqual(held.rows(`SELECT ${OLD_COLUMNS} FROM "ItemUnits" ORDER BY "Id"`), before);
    assert.deepEqual(held.rows(NUMBERS), ['1||', '2||', '3||']);
});
