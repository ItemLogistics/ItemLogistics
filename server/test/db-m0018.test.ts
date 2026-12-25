// m0018_installed_for (#11): one column of the checkouts, the client an answer "comes back" was given for, filled from the records
// for the parts that are in a machine; nothing else changes, from every earlier release, at a start and at a restore.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { headSchema, migrate, type Log, type Mode } from '../src/db/migrator.ts';
import { MIGRATIONS } from '../src/db/migrations/index.ts';
import type { Migration } from '../src/db/migrations/types.ts';
import { openDb, type Db } from '../src/db/sqlite.ts';
import { currentShape, digest, HISTORY, historyDb, shapeOf, tempFolder, type Digest } from './db-helpers.ts';

type Line = Record<string, unknown>;
type T = { after(fn: () => void): void };
const AT = MIGRATIONS.findIndex((m) => m.id === 'm0018_installed_for');
/** The migrator of a release before the column. */
const BEFORE: readonly Migration[] = MIGRATIONS.slice(0, AT);
const UPTO18: readonly Migration[] = MIGRATIONS.slice(0, AT + 1);
const COLUMN = 'CheckoutRecords.InstalledForClientId';

function migrateIn(file: string, mode: Mode = 'start', migrations: readonly Migration[] = UPTO18): { code: number; lines: Line[] } {
    const lines: Line[] = [];
    const log: Log = (level, event, fields = {}) => void lines.push({ level, event, ...fields });
    return { code: migrate(file, { mode, log, migrations }), lines };
}
function withDb<R>(file: string, fn: (db: Db) => R): R {
    const db = openDb(file);
    try {
        return fn(db);
    } finally {
        db.close();
    }
}
const digestOf = (file: string, ignoreColumns: string[] = []): Digest => withDb(file, (db) => digest(db, { ignoreColumns }));
const said = (lines: Line[], event: string): boolean => lines.some((l) => l['event'] === event);

/** A database of an old release with its rows, brought up to the release before. */
function olderDb(t: T, name = '05923f4'): string {
    const file = join(tempFolder(t), 'inventory.db');
    historyDb(name, file);
    assert.equal(migrateIn(file, 'start', BEFORE).code, 0);
    return file;
}

test('m0018 adds the column at the end of the checkouts, nothing else', () => {
    const was = headSchema(BEFORE), now = headSchema(UPTO18);
    assert.deepEqual(now.map((o) => o.name), was.map((o) => o.name));
    const changed = now.filter((o, i) => o.sql !== was[i]!.sql);
    assert.deepEqual(changed.map((o) => [o.name, o.sql.replace(', "InstalledForClientId" INTEGER NULL', '')]), [['CheckoutRecords', was.find((o) => o.name === 'CheckoutRecords')!.sql]]);
});

for (const mode of ['start', 'restore'] as const) for (const name of HISTORY)
    test(`${name}, at a ${mode}: every row is kept, and nothing has a client`, (t) => {
        const file = olderDb(t, name), before = digestOf(file), result = migrateIn(file, mode);
        assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
        assert.ok(said(result.lines, 'migrated'), JSON.stringify(result.lines));
        const after = digestOf(file, [COLUMN]);
        // A restore gives every account a new stamp and sets the mark of the mails
        const { Users: users, NodeState: marks, ...rest } = after.tables, { Users: hadUsers, NodeState: hadMarks, ...was } = before.tables;
        assert.deepEqual(rest, was);
        assert.equal(users!.rows, hadUsers!.rows);
        if (mode === 'start') assert.deepEqual([users, marks], [hadUsers, hadMarks]);
        assert.deepEqual(after.sequences, before.sequences);
        withDb(file, (db) => {
            assert.equal(db.prepare('SELECT count(InstalledForClientId) AS n FROM CheckoutRecords').get()!['n'], 0);
            assert.equal(db.prepare('PRAGMA integrity_check').get()!['integrity_check'], 'ok');
            assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
            if (UPTO18.length === MIGRATIONS.length) assert.equal(shapeOf(db), currentShape());
        });
        assert.ok(said(migrateIn(file, mode).lines, 'up-to-date'));
    });

const ADA = 70, BEA = 71, PART = 5;
/** Twelve pieces of item 2, a machine of each client (7, 8) and one whose client is gone (9). */
function withMachines(file: string): { record(id: number, row: Line): void } {
    withDb(file, (db) => db.exec(`INSERT INTO Clients (Id, FirstName, CreatedAt, UpdatedAt) VALUES (${ADA}, 'Ada', 'x', 'x'), (${BEA}, 'Bea', 'x', 'x');
        INSERT INTO ClientMachines (Id, ClientId, Name, Number, NumberKey, CreatedAt) VALUES (7, ${ADA}, 'PC', 'p1', 'P1', 'x'), (8, ${BEA}, 'PC', 'p2', 'P2', 'x'), (9, 79, 'PC', 'p3', 'P3', 'x');
        ${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((id) => `INSERT INTO ItemUnits (Id, InventoryItemId, SerialNumber, SerialKey, CreatedAt) VALUES (${id}, 2, 'u${id}', 'U${id}', 'x')`).join(';')}`));
    return {
        record: (id, row) => withDb(file, (db) => {
            const all: Line = { Id: id, InventoryItemId: 'UnitId' in row ? 2 : PART, CheckedOutBy: 'x', Quantity: 1, IsLost: 0, ...row };
            db.prepare(`INSERT INTO CheckoutRecords (${Object.keys(all).join(', ')}) VALUES (${Object.keys(all).map(() => '?').join(', ')})`).run(...Object.values(all) as (string | number | null)[]);
        }),
    };
}
const day = (n: number, more = ''): string => `2026-12-${String(n).padStart(2, '0')} 08:00:00${more}`;

test('an answer gets the client who has had the machine since; one that is over says so; every other record stays as it is', (t) => {
    const file = olderDb(t), { record } = withMachines(file), part = (id: number, from: number, link: Line, more: Line = {}): void => record(id, { CheckedOutAt: day(from), ComesBack: 1, ...link, ...more });
    const own = (id: number): Line => ({ InstalledInUnitId: id }), theirs = (id: number): Line => ({ InstalledInClientMachineId: id }), want = new Map<number, [number | null, number | null]>();
    const is = (id: number, comes: number | null, client: number | null): void => void want.set(id, [comes, client]);
    // In a client's machine, also lost there; one whose client is gone; a stay, no answer, and one that came out
    part(1001, 1, theirs(7)); is(1001, 1, ADA);
    part(1002, 1, theirs(8), { IsLost: 1, CheckedInAt: day(2) }); is(1002, 1, BEA);
    part(1003, 1, theirs(9)); is(1003, 1, null);
    part(1004, 1, theirs(7), { ComesBack: 0 }); is(1004, 0, null);
    part(1005, 1, theirs(7), { ComesBack: null }); is(1005, null, null);
    part(1006, 1, theirs(7), { CheckedInAt: day(2) }); is(1006, 1, null);
    // Piece 1 was with Bea before, is lent to Ada, and has gone on into her PC, with piece 2 in it; the times have more or fewer digits
    record(1010, { UnitId: 1, ClientId: BEA, CheckedOutAt: day(1), CheckedInAt: day(3) });
    record(1011, { UnitId: 1, ClientId: ADA, CheckedOutAt: day(4), CheckedInAt: day(6, '.5') });
    record(1012, { UnitId: 1, ...theirs(7), CheckedOutAt: day(6, '.5') });
    record(1013, { UnitId: 2, ...own(1), CheckedOutAt: day(5) });
    part(1014, 4, own(1)); is(1014, 1, ADA);
    part(1015, 5, own(2)); is(1015, 1, ADA);
    part(1016, 2, own(1)); is(1016, 0, null);
    // Piece 3 is at home again, but its return can be undone; piece 4 was never with a client
    record(1020, { UnitId: 3, ClientId: ADA, CheckedOutAt: day(1), CheckedInAt: day(3) });
    part(1021, 2, own(3)); is(1021, 1, ADA);
    part(1022, 2, own(4)); is(1022, 1, null);
    // Piece 5 was in piece 6 while that one was lent; that loan is lost by now, and piece 5 is in Ada's PC
    record(1030, { UnitId: 6, ClientId: ADA, CheckedOutAt: day(1), CheckedInAt: day(3), IsLost: 1 });
    record(1031, { UnitId: 5, ...own(6), CheckedOutAt: day(2), CheckedInAt: day(4) });
    record(1032, { UnitId: 5, ...theirs(7), CheckedOutAt: day(4) });
    part(1033, 2, own(5)); is(1033, 1, ADA);
    // Piece 7 went from Bea's PC into Ada's; 8 is in itself, as a file can say that was changed by hand
    record(1040, { UnitId: 7, ...theirs(8), CheckedOutAt: day(1), CheckedInAt: day(3) });
    record(1041, { UnitId: 7, ...theirs(7), CheckedOutAt: day(3) });
    part(1042, 2, own(7)); is(1042, 0, null);
    part(1043, 3, own(7)); is(1043, 1, ADA);
    // Piece 9 was written off after its loan to Bea, and is there again; it is with Ada, and was in check there in between
    record(1060, { UnitId: 9, ClientId: BEA, CheckedOutAt: day(1), CheckedInAt: day(2), WrittenOffAt: day(3) });
    record(1061, { UnitId: 9, ClientId: ADA, CheckedOutAt: day(4), CheckedInAt: day(6) });
    record(1062, { UnitId: 9, CheckedOutAt: day(6), CheckedInAt: day(7) });
    record(1063, { UnitId: 9, ...theirs(7), CheckedOutAt: day(8) });
    withDb(file, (db) => db.exec('INSERT INTO CheckRecords (CheckoutRecordId, LocationId) VALUES (1062, 1)'));
    part(1064, 5, own(9)); is(1064, 1, ADA);
    // Piece 10 went from Ada's PC into piece 11, which somebody has who is no client, and back; piece 12 into a machine that is gone by now
    record(1070, { UnitId: 10, ...theirs(7), CheckedOutAt: day(1), CheckedInAt: day(3) });
    record(1071, { UnitId: 10, ...own(11), CheckedOutAt: day(3), CheckedInAt: day(4) });
    record(1072, { UnitId: 10, ...theirs(7), CheckedOutAt: day(4) });
    record(1073, { UnitId: 11, CheckedOutAt: day(1) });
    part(1074, 2, own(10)); is(1074, 0, null);
    part(1075, 4, own(10)); is(1075, 1, ADA);
    record(1080, { UnitId: 12, ...theirs(7), CheckedOutAt: day(1), CheckedInAt: day(3) });
    record(1081, { UnitId: 12, CheckedOutAt: day(3), CheckedInAt: day(4) });
    record(1082, { UnitId: 12, ...theirs(7), CheckedOutAt: day(4) });
    part(1083, 2, own(12)); is(1083, 0, null);
    part(1084, 4, own(12)); is(1084, 1, ADA);
    record(1050, { UnitId: 8, ...own(8), CheckedOutAt: day(1) });
    part(1051, 2, own(8)); is(1051, 1, null);

    const columns = [COLUMN, 'CheckoutRecords.ComesBack'], was = digestOf(file, columns).tables;
    assert.equal(migrateIn(file).code, 0);
    const now = new Map(withDb(file, (db) => db.prepare('SELECT Id, ComesBack, InstalledForClientId FROM CheckoutRecords WHERE Id > 1000').all()).map((r) => [r['Id'], [r['ComesBack'], r['InstalledForClientId']]]));
    for (const [id, expected] of want) assert.deepEqual(now.get(id), expected, `record ${id}`);
    for (const [id, found] of now) if (!want.has(id as number)) assert.deepEqual(found, [null, null], `record ${String(id)}`);
    assert.deepEqual(digestOf(file, columns).tables, was);
});

test('its database is copied first; a migrator of the release before finds the result newer and changes nothing, and refuses it as a backup', (t) => {
    const file = olderDb(t), was = digestOf(file);
    assert.equal(migrateIn(file).code, 0);
    const copies = readdirSync(join(dirname(file), 'backups')).filter((f) => f.endsWith('-migrate-to-m0018_installed_for.db'));
    assert.equal(copies.length, 1, copies.join());
    assert.deepEqual(digestOf(join(dirname(file), 'backups', copies[0]!)), was);
    const now = digestOf(file), result = migrateIn(file, 'start', BEFORE);
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    assert.equal(result.lines.find((l) => l['event'] === 'newer')?.['unknown'], 'm0018_installed_for');
    assert.notEqual(migrateIn(file, 'restore', BEFORE).code, 0);
    assert.deepEqual(digestOf(file), now);
});
