// The frozen database of 1.0.0 as a SQLite file of its own, for the tests of a migration on it (asset-number-cases.ts, condition-cases.ts, order-cases.ts, seal-cases.ts, service-cases.ts, software-cases.ts).
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { TestContext } from 'node:test';
import type { Migration } from '../src/db/migration.ts';
import { migrate, type MigrateOptions } from '../src/db/migrator.ts';
import type { Held } from './asset-number-cases.ts';
import { tempFolder } from './db-helpers.ts';
import { frozenDb } from './db-next-cases.ts';

export type HeldFile = Held & { readonly file: string; readonly start: (list: readonly Migration[], mode?: MigrateOptions['mode']) => ReturnType<Held['start']> };
export function sqliteFile(t: TestContext): HeldFile {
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
