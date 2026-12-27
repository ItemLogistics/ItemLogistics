// Helpers of the database tests (db-*.test.ts): databases with synthetic rows, invented later releases, a digest of a
// database's shape and data, and `server.mjs migrate` run as a process.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { recordUpdate } from '../src/audit/updated.ts';
import type { Migration } from '../src/db/migration.ts';
import { MIGRATIONS } from '../src/db/migrations.ts';
import { openDb } from '../src/db/open.ts';
import { fileOf, placeAt, type At } from '../src/db/place.ts';
import { readSchema } from '../src/db/schema.ts';
import { isDerived } from '../src/db/search-names.ts';
import { ident, int, runScript, withImmediate } from '../src/db/sqlite.ts';
import type { Running } from './helpers.ts';

export const MAIN = new URL('../src/main.ts', import.meta.url).pathname;
export const CURRENT_SQL = new URL('../../schema/sqlite/current.sql', import.meta.url).pathname;

/** Begins the audit history of a file, whose module is on, as the first start of a server does (#236). */
export function beginHistory(at: At, version = '1.0'): void {
    const db = openDb(at);
    try {
        withImmediate(db, () => recordUpdate(db, version));
    } finally {
        db.close();
    }
}

type Test = { after(fn: () => void): void };
type Program = Pick<Running, 'kill' | 'exited'>;
const programs = new WeakMap<Test, Program[]>();

/** Ends the programs of endsFirst; undefined when the test has none, so that a caller without promises can remove its folder at once. */
function endPrograms(t: Test): Promise<unknown> | undefined {
    const mine = programs.get(t);
    for (const program of mine ?? []) program.kill();
    return mine && Promise.all(mine.map((program) => program.exited));
}

/**
 * Ends a program with its test, before the folders of tempFolder are removed. In the order of t.after the folder of a program
 * goes first, as it is made first, while the program still writes there.
 */
export function endsFirst<P extends Program>(t: Test, program: P): P {
    const mine = programs.get(t);
    if (mine !== undefined) mine.push(program);
    else {
        programs.set(t, [program]);
        t.after(() => endPrograms(t));
    }
    return program;
}

export function tempFolder(t: Test): string {
    const dir = mkdtempSync(join(tmpdir(), 'db-test-'));
    // Tried again, as a file that a program not in endsFirst writes meanwhile makes it fail
    const remove = (): void => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    t.after(() => endPrograms(t)?.then(remove) ?? remove());
    return dir;
}

type Value = string | number | null;
type Rows = Record<string, Record<string, Value>[]>;

// Synthetic rows: a checkout record of a deleted item, a deleted last row (sequence above the highest id), values of each item
// type, and values in the foreign keys that point at no row, as a database may have them since long.
const SEED: Rows = {
    Users: [
        { Id: 1, Username: 'alex', FirstName: 'Alex', LastName: 'Admin', Email: 'alex@example.test', PasswordHash: 'x', Role: 0, IsActive: 1, CreatedAt: '2026-01-02 03:04:05', SecurityStamp: 'S1' },
        { Id: 2, Username: 'sam', FirstName: null, LastName: null, Email: 'sam@example.test', PasswordHash: 'y', Role: 2, IsActive: 1, CreatedAt: '2026-01-03 03:04:05.1234567', SecurityStamp: null },
    ],
    ActivityLogs: [
        { Id: 1, UserId: 1, Username: 'Alex Admin', Action: 'Created', Timestamp: '2026-01-04 00:00:00' },
        { Id: 2, UserId: 99, Username: 'gone', Action: 'Created', Timestamp: '2026-01-04 00:00:01' },
        { Id: 3, UserId: null, Username: 'system', Action: 'Import', Timestamp: '2026-01-04 00:00:02' },
    ],
    AppSettings: [{ Id: 1, Key: 'app.name', Value: 'Test', UpdatedAt: '2026-01-01 00:00:00' }],
    Categories: [{ Id: 1, Name: 'Tools', Color: '#123456', LocationRequired: 0 }],
    ProductMetadata: [{ Id: 1, Barcode: '4006381333931', Source: 'test', Name: 'Pen', FetchedAt: '2026-01-01 00:00:00' }],
    InventoryItems: [
        { Id: 1, Name: 'Screws', Quantity: 100, Location: ' Shelf A ', MinimumQuantity: 5, CreatedAt: '2026-01-01 00:00:00', UpdatedAt: '2026-01-01 00:00:00', CreatedByUserId: 1, ItemType: 0, CategoryId: 1, IsPublic: 0, LocationRequired: 0, IsMetadataMatched: 1, SelectedMetadataId: 1, SKU: 'SCR-1' },
        { Id: 2, Name: 'Drill', Quantity: 2, Location: 'Shelf B', MinimumQuantity: 0, CreatedAt: '2026-01-01 00:00:00', UpdatedAt: '2026-01-01 00:00:00', CreatedByUserId: 1, ItemType: 1, CheckedOutCount: 1, LostCount: 0, OutForMaintenanceCount: 0, CategoryId: 42, IsPublic: 0, LocationRequired: 0, IsMetadataMatched: 0, SelectedMetadataId: 77 },
        { Id: 3, Name: 'Glue', Quantity: 7, Location: 'shelf a', MinimumQuantity: 0, CreatedAt: '2026-01-01 00:00:00', UpdatedAt: '2026-01-01 00:00:00', CreatedByUserId: 2, ItemType: 0, IsPublic: 1, LocationRequired: 0, IsMetadataMatched: 0 },
        { Id: 4, Name: 'Kit', Quantity: 1, Location: '', MinimumQuantity: 0, CreatedAt: '2026-01-01 00:00:00', UpdatedAt: '2026-01-01 00:00:00', CreatedByUserId: 1, ItemType: 2, AllowPartial: 1, IsPublic: 0, LocationRequired: 0, IsMetadataMatched: 0 },
        { Id: 5, Name: 'Lamp', Quantity: 1, Location: null, MinimumQuantity: 0, CreatedAt: '2026-01-01 00:00:00', UpdatedAt: '2026-01-01 00:00:00', CreatedByUserId: 1, ItemType: 1, CheckedOutCount: 0, LostCount: 0, IsPublic: 0, LocationRequired: 0, IsMetadataMatched: 0 },
        { Id: 9, Name: 'Deleted later', Quantity: 1, MinimumQuantity: 0, CreatedAt: '2026-01-01 00:00:00', UpdatedAt: '2026-01-01 00:00:00', CreatedByUserId: 1, ItemType: 0, IsPublic: 0, LocationRequired: 0, IsMetadataMatched: 0 },
    ],
    KitCheckouts: [{ Id: 1, KitItemId: 4, CheckedOutBy: 'sam', Quantity: 1, CheckedOutAt: '2026-01-05 00:00:00', IsLost: 0, NeedsReconciliation: 0 }],
    CheckoutRecords: [
        { Id: 1, InventoryItemId: 2, CheckedOutBy: 'sam', Quantity: 1, CheckedOutAt: '2026-01-05 00:00:00', IsLost: 0, KitCheckoutId: 1 },
        { Id: 2, InventoryItemId: 999, CheckedOutBy: 'sam', Quantity: 1, CheckedOutAt: '2026-01-05 00:00:00', IsLost: 0 },
        { Id: 3, InventoryItemId: 2, CheckedOutBy: 'kim', Quantity: 1, CheckedOutAt: '2026-01-06 00:00:00', CheckedInAt: '2026-01-07 00:00:00', IsLost: 0, KitCheckoutId: 55 },
    ],
    Clients: [{ Id: 1, FirstName: 'Kai', CreatedAt: '2026-01-01 00:00:00', UpdatedAt: '2026-01-01 00:00:00', Number: 'K-1' }],
    Vendors: [{ Id: 1, Name: 'Fixit', CreatedAt: '2026-01-01 00:00:00', UpdatedAt: '2026-01-01 00:00:00' }],
    MaintenanceVisits: [{ Id: 1, InventoryItemId: 2, Quantity: 1, VendorId: 8, OutForMaintenanceAt: '2026-01-08 00:00:00' }],
    StockMovements: [{ Id: 1, InventoryItemId: 1, ChangeType: 'Consume', Quantity: -2, Timestamp: '2026-01-09 00:00:00', UserId: 2, Username: 'sam' }],
    Tags: [{ Id: 1, Name: 'red' }, { Id: 2, Name: 'blue' }],
    InventoryItemTags: [{ InventoryItemId: 1, TagId: 2 }, { InventoryItemId: 1, TagId: 1 }],
};

const columns = (db: DatabaseSync, table: string): string[] =>
    (db.prepare(`PRAGMA table_info(${ident(table)})`).all() as { name: string }[]).map((c) => c.name);

/** Puts the seed rows into the tables (a value as BigInt when it is a whole number). */
function seed(db: DatabaseSync): void {
    for (const [table, rows] of Object.entries(SEED)) {
        for (const row of rows) {
            const names = Object.keys(row);
            const values = names.map((c) => {
                const v = row[c]!;
                return typeof v === 'number' ? int(v) : v;
            });
            db.prepare(`INSERT INTO ${ident(table)} (${names.map(ident).join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).run(...values);
        }
    }
    // The last item is deleted, so the sequence is above the highest id
    db.prepare('DELETE FROM InventoryItems WHERE Id = 9').run();
}

const images = new Map<string, Uint8Array>();
/** The database a script makes, as a file in rollback-journal mode, so the file alone is the database. Made in memory, once for each script. */
export function scriptDb(file: string, sql: string): void {
    let image = images.get(sql);
    if (image === undefined) {
        const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false });
        runScript(db, sql);
        image = db.serialize();
        db.close();
        images.set(sql, image);
    }
    writeFileSync(file, image);
}

/** A database file of this release, or of the given script, by default with the seed rows. */
export function currentDb(file: string, withRows = true, sql = readFileSync(CURRENT_SQL, 'utf8')): void {
    scriptDb(file, sql);
    if (!withRows) return;
    // Foreign keys off, as a value that points at no row is part of the seed
    const db = new DatabaseSync(file, { enableForeignKeyConstraints: false });
    try {
        seed(db);
    } finally {
        db.close();
    }
}

/** The id of an invented migration behind those of this release, whose number grows: 1 is the next one. */
export const nextId = (words: string, number = 1): string => `v${String(MIGRATIONS.length + number).padStart(4, '0')}_${words}`;

/**
 * The migrations of an invented later release: those of this one and one more, which makes a table unless told otherwise. What an
 * open database of this release has to do with them is pending.
 */
export const later = (migration: Partial<Migration> = {}): readonly Migration[] => [...MIGRATIONS, {
    id: nextId('next'),
    sqlite(db) {
        db.prepare('CREATE TABLE "Next" ("Id" INTEGER NOT NULL PRIMARY KEY)').run();
        return new Map();
    },
    postgres: { reason: 'only tried on SQLite' },
    ...migration,
}];

/** A connection to a SQLite file that may write what the app's are refused: the stored CREATE texts and the tables behind an index. */
export const openUnguarded = (at: At): DatabaseSync => new DatabaseSync(fileOf(placeAt(at)), { defensive: false });

/** Changes a stored CREATE text, as only a damaged or hand-edited file has it. */
export function editSchema(file: string, name: string, from: string, to: string): void {
    const db = openUnguarded(file);
    db.exec('PRAGMA writable_schema = ON');
    const { changes } = db.prepare('UPDATE sqlite_master SET sql = replace(sql, ?1, ?2) WHERE name = ?3 AND instr(sql, ?1) > 0').run(from, to, name);
    db.exec('PRAGMA writable_schema = OFF');
    db.close();
    if (changes !== 1) throw new Error(`${name} has no ${from}`);
}
/** Another text for the same columns, so that the next start builds the table anew (db/rebuild.ts). */
export const otherText = (file: string, table: string): void => editSchema(file, table, ' (\n', ' ( \n');

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

export interface Digest {
    schema: string;
    tables: Record<string, { rows: number; sha256: string }>;
    sequences: Record<string, string>;
}

/**
 * The shape (sqlite_master text, SchemaMigrations left out) and the data of every table: rows in rowid order with
 * each value's storage class, columns by name (so a rebuild that changes their order gives the same digest). The rows of the
 * full-text search are left out, as they are made from the others.
 */
export function digest(db: DatabaseSync): Digest {
    const objects = readSchema(db).filter((o) => o.table !== 'SchemaMigrations');
    const out: Digest = { schema: sha256(objects.map((o) => `${o.type} ${o.name}\n${o.sql}`).join('\n')), tables: {}, sequences: {} };
    for (const { name } of objects.filter((o) => o.type === 'table' && !isDerived(o.name))) {
        const cols = columns(db, name).sort();
        const select = cols.map((c) => `typeof(${ident(c)}) || ':' || quote(${ident(c)})`).join(', ');
        const lines = (db.prepare(`SELECT ${select} FROM ${ident(name)} ORDER BY rowid`).all() as Record<string, string>[])
            .map((r) => Object.values(r).join('|'));
        out.tables[name] = { rows: lines.length, sha256: sha256(lines.join('\n')) };
    }
    const hasSequence = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sqlite_sequence'").get();
    if (hasSequence) {
        for (const r of db.prepare('SELECT name, seq FROM sqlite_sequence ORDER BY name').all() as { name: string; seq: number }[]) {
            out.sequences[r.name] = String(r.seq);
        }
    }
    return out;
}

/** The objects of a database file in current.sql's order, SQLite's own left out. */
export const shapeOf = (db: DatabaseSync): string => readSchema(db).map((o) => `${o.sql};`).join('\n');

/** The CREATE statements of current.sql. */
export function currentShape(): string {
    const db = new DatabaseSync(':memory:');
    try {
        runScript(db, readFileSync(CURRENT_SQL, 'utf8'));
        return shapeOf(db);
    } finally {
        db.close();
    }
}

export interface Run {
    status: number | null;
    lines: Record<string, unknown>[];
    stderr: string;
}

/** `node src/main.ts migrate ...` as a process. */
export function migrateProcess(args: string[]): Run {
    const run = spawnSync(process.execPath, [MAIN, 'migrate', ...args], { encoding: 'utf8', timeout: 60_000 });
    const lines = run.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
    return { status: run.status, lines, stderr: run.stderr };
}

export const events = (run: Run): string[] => run.lines.map((l) => String(l.event));
export const fileHash = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex');

/** What a database keeps of the full-text search: its parts, what is still to do, and the rows of the three indexes. */
export function indexState(at: At): { parts: string[]; queue: number; items: number; checkouts: number; log: number } {
    const db = openDb(at, { readOnly: true, timeoutMs: 10_000 });
    try {
        const count = (table: string): number => Number(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!['n']);
        // An index of SQLite can be counted without its content, which a test may have damaged
        const rows = (index: string): number => count(db.postgres === undefined ? `${index}_docsize` : index);
        return {
            parts: db.prepare('SELECT Part FROM SearchState ORDER BY Part').all().map((r) => String(r['Part'])),
            queue: count('SearchQueue'), items: rows('SearchItems'), checkouts: rows('SearchCheckouts'), log: rows('SearchLog'),
        };
    } finally {
        db.close();
    }
}
