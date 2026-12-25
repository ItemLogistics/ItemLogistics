// A restore from the uploaded file to the data in use (src/restore, #65 step 11): what is replaced and what stays, the files
// that are refused and with which text, the numbers of locations and templates, other page sizes, damaged data. The cases of
// the .NET app's DatabaseBackupTests are here one by one.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, mkdirSync, statSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';
import test from 'node:test';
import { problemText } from '../src/modules/settings/database.ts';
import type { SpaceProbe } from '../src/db/backup.ts';
import { migrate } from '../src/db/migrator.ts';
import type { Line, Ran } from '../src/restore/children.ts';
import { restoreInto, type Outcome } from '../src/restore/run.ts';
import { historyDb, HISTORY } from './db-helpers.ts';
import { rows, sql } from './step7-helpers.ts';
import { texts } from './pages-helpers.ts';
import { BEFORE_MIGRATOR, change, damageTable, intact, PLENTY, site, value } from './restore-helpers.ts';
import { ALEX, addSession } from './signin-helpers.ts';

const said = (problem: Outcome, lang = 'en'): string => problemText(texts.translator(lang), problem!);
const NOT_INTACT = 'This file is not an intact backup of ItemLogistics. Nothing was changed.';

test('a good file: the data is replaced, the .bak is the data before, every sign-in ends, every account has a new stamp', async (t) => {
    const s = site(t);
    const upload = s.backup();
    await s.consume();
    s.consumable('Added later', 1);
    addSession(s.live, { Id: 'a'.repeat(64), UserId: ALEX.id });
    chmodSync(s.live, 0o640);

    assert.equal(await s.restore(upload), null);

    assert.equal(s.quantity(), PLENTY);
    assert.equal(value(s.live, 'SELECT COUNT(*) FROM InventoryItems'), 1);
    assert.equal(s.quantity(s.bak), PLENTY - 1);
    assert.equal(value(s.bak, 'SELECT COUNT(*) FROM InventoryItems'), 2);
    assert.equal(value(s.bak, 'SELECT SecurityStamp FROM Users WHERE Id = 1'), ALEX.stamp);
    assert.equal(statSync(s.bak).mode & 0o777, 0o640, 'the .bak is as open as the data in use');
    assert.equal(value(s.live, 'SELECT COUNT(*) FROM Sessions WHERE EndedAt IS NULL'), 0);
    const stamps = rows(s.live, 'SELECT SecurityStamp FROM Users').map((r) => String(r['SecurityStamp']));
    assert.equal(new Set(stamps).size, 3);
    assert.ok(stamps.every((stamp) => stamp.length > 10));
    for (const file of [s.live, s.bak]) intact(file);
    assert.equal(value(s.live, 'PRAGMA journal_mode'), 'wal');
    assert.equal(s.walBytes(), 0);
    assert.deepEqual(s.copies(), ['inventory.db.bak']);
    // The writes go on, and the next restore replaces the .bak
    await s.consume();
    assert.equal(await s.restore(s.backup()), null);
    assert.equal(s.quantity(s.bak), PLENTY - 1);
});

test('a file that is no backup is refused with its text, and nothing changes', async (t) => {
    const s = site(t);
    const good = s.backup();
    await s.consume();
    const text = s.again(good), empty = s.again(good), damaged = s.again(good), cut = s.again(good);
    writeFileSync(text, 'Name;Quantity');
    writeFileSync(empty, '');
    const bytes = readFileSync(good);
    writeFileSync(damaged, Buffer.concat([bytes.subarray(0, 8 * 4096), Buffer.alloc(bytes.length - 8 * 4096, 0xab)]));
    writeFileSync(cut, bytes.subarray(0, Math.floor(bytes.length / 2)));
    for (const [what, file] of [['text', text], ['empty', empty], ['damaged', damaged], ['cut off', cut],
        ['no user', s.backup('DELETE FROM Users')], ['no table of the users', s.backup('DROP TABLE Users')],
        ['another program', s.backup('DROP TABLE InventoryItems')]] as const) {
        const problem = await s.restore(file);
        assert.deepEqual(problem, { code: 'not-intact' }, what);
        assert.equal(said(problem), NOT_INTACT);
    }
    assert.equal(said({ code: 'not-intact' }, 'de'), 'Diese Datei ist keine unbeschädigte Sicherung von ItemLogistics. Es wurde nichts geändert.');
    // Refused by the migrator for a reason a visitor can use
    const foreign = await s.restore(s.backup('CREATE VIEW RefusedByMigrate AS SELECT 1'));
    assert.equal(foreign!.code, 'refused');
    assert.match(said(foreign), /^Restore failed: .*RefusedByMigrate/);
    const newer = await s.restore(s.backup("INSERT INTO SchemaMigrations VALUES ('m9999_future', '2030-01-01 00:00:00')"));
    assert.equal(newer!.code, 'refused');
    assert.match(said(newer), /^Restore failed: .*newer release/);
    assert.equal(s.quantity(), PLENTY - 1);
    assert.deepEqual(s.copies(), []);
});

test('a backup of the oldest release is brought up to date', async (t) => {
    const s = site(t);
    const upload = s.backup();
    rmSync(upload);
    historyDb(HISTORY[0]!, upload);
    if (value(upload, 'SELECT COUNT(*) FROM Users') === 0) change(upload, "INSERT INTO Users (Username, PasswordHash, Role, IsActive, CreatedAt) VALUES ('old', 'x', 0, 1, '2025-01-01 00:00:00')");
    const users = value(upload, 'SELECT COUNT(*) FROM Users');
    assert.equal(await s.restore(upload), null, JSON.stringify(s.lines.filter((l) => l.level !== 'info')));
    assert.equal(value(s.live, 'SELECT COUNT(*) FROM Users'), users);
    intact(s.live);
});

test('the scanned lists come back with the backup, and none booked after it', async (t) => {
    const s = site(t);
    const booked = (id: string): void => sql(s.live, "INSERT INTO ScanRequests (UserId, RequestId, CreatedAt, Result, Discarded) VALUES (1, ?, '2026-12-01 08:00:00', '', 0)", id);
    const lists = (): unknown => value(s.live, 'SELECT group_concat(RequestId) FROM ScanRequests');
    booked('before');
    await s.consume();
    const upload = s.backup(), old = s.backup(`${BEFORE_MIGRATOR} DROP TABLE ScanRequests`);
    booked('after');
    await s.consume();
    assert.equal(await s.restore(upload), null);
    assert.deepEqual([lists(), s.quantity()], ['before', PLENTY - 1]);
    // From before the table
    assert.equal(await s.restore(old), null, JSON.stringify(s.lines.filter((l) => l.level !== 'info')));
    assert.deepEqual([lists(), s.quantity()], [null, PLENTY - 1]);
    booked('before');
    assert.equal(lists(), 'before');
});

const addLocation = (file: string, name: string): void => sql(file, 'INSERT INTO Locations (Name) VALUES (?)', name);
const locations = (file: string): string => rows(file, 'SELECT Id, Name FROM Locations ORDER BY Id').map((r) => `${r['Id']} ${r['Name']}`).join(', ');

test('the label of a location printed after the backup does not open a new one', async (t) => {
    const s = site(t);
    addLocation(s.live, 'A');
    const upload = s.backup();
    addLocation(s.live, 'X');
    assert.equal(await s.restore(upload), null);
    addLocation(s.live, 'Y');
    assert.equal(locations(s.live), '1 A, 3 Y');
});

test('a backup from before the labels takes the labels in use; no other table refers to the id of a location, and no location is in another one', async (t) => {
    const s = site(t);
    for (const place of ['B', 'C', 'D']) sql(s.live, 'UPDATE InventoryItems SET Location = ? WHERE Id = ?', place, s.consumable('Tape', 1));
    const upload = s.backup(`${BEFORE_MIGRATOR} DROP TABLE Locations`);
    for (const place of ['A', 'D', 'C', 'E']) addLocation(s.live, place);
    assert.equal(await s.restore(upload), null, JSON.stringify(s.lines.filter((l) => l.level !== 'info')));
    addLocation(s.live, 'Y');
    assert.equal(locations(s.live), '2 D, 3 C, 5 B, 6 Y');
    // The renumbering would have to carry such a table along. A backup without locations has no check places and no numbered
    // pieces either: their tables are made after it, empty. Locations refers to itself, by a column that is added after it too,
    // so no row has a parent whose Id would have to be carried along
    assert.equal(value(s.live, 'SELECT count(ParentId) FROM Locations'), 0);
    assert.deepEqual(['CheckPlaces', 'CheckRecords', 'ItemUnits'].map((name) => value(s.live, `SELECT count(*) FROM ${name}`)), [0, 0, 0]);
    for (const { name } of rows(s.live, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT IN ('CheckPlaces', 'CheckRecords', 'ItemUnits')")) {
        if (name !== 'Locations') assert.ok(!rows(s.live, `PRAGMA foreign_key_list("${String(name)}")`).some((k) => k['table'] === 'Locations'), String(name));
        assert.ok(!rows(s.live, `PRAGMA table_info("${String(name)}")`).some((c) => c['name'] === 'LocationId'), String(name));
    }
});

test('a number given after the backup is not given again: by the id or by the prefix, whatever its case', async (t) => {
    const s = site(t);
    const template = (id: number, prefix: string, next: number): void =>
        sql(s.live, 'INSERT INTO NumberTemplates (Id, Kind, Prefix, NextNumber, Digits) VALUES (?, 0, ?, ?, 4)', id, prefix, next);
    template(1, 'K-', 5);
    template(2, 'Ä-', 5);
    template(3, 'ahead-', 50);
    template(4, 'gone-', 5);
    const upload = s.backup();
    change(s.live, "UPDATE NumberTemplates SET NextNumber = 9 WHERE Id = 1; UPDATE NumberTemplates SET Id = 12, Prefix = 'ä-', NextNumber = 8 WHERE Id = 2;"
        + 'UPDATE NumberTemplates SET NextNumber = 40 WHERE Id = 3; DELETE FROM NumberTemplates WHERE Id = 4');
    assert.equal(await s.restore(upload), null);
    assert.deepEqual(rows(s.live, 'SELECT Id, NextNumber FROM NumberTemplates ORDER BY Id').map((r) => [r['Id'], r['NextNumber']]), [[1, 9], [2, 8], [3, 50], [4, 5]]);
});

test('another page size', async (t) => {
    const s = site(t);
    const upload = s.backup('PRAGMA page_size = 8192; VACUUM');
    assert.equal(value(upload, 'PRAGMA page_size'), 8192);
    await s.consume();
    assert.equal(await s.restore(upload), null);
    assert.equal(s.quantity(), PLENTY);
    assert.equal(value(s.live, 'PRAGMA page_size'), 4096);
    intact(s.live);
});

test('damaged data in use is replaced, also with a damaged page of the accounts', async (t) => {
    // What the restore takes over (keep.ts) may be in the damaged part: one warning, and it goes on
    const takenOver = { sqlite_sequence: 'the numbers already given', NumberTemplates: 'the number templates', AppSettings: 'the settings of this server' };
    for (const table of ['ActivityLogs', 'Users', ...Object.keys(takenOver)]) {
        const s = site(t);
        change(s.live, "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 500) INSERT INTO ActivityLogs (Action, Username, Details, Timestamp) SELECT 'Old', 'alex', printf('%.200c', 'x'), '2026-01-01 00:00:00' FROM n");
        change(s.live, "INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('https.port', '8443', '2026-01-01 00:00:00')");
        const upload = s.backup();
        damageTable(s.live, table);
        assert.notEqual(value(s.live, 'PRAGMA integrity_check'), 'ok');
        assert.equal(await s.restore(upload), null, table);
        intact(s.live);
        assert.equal(value(s.live, 'SELECT COUNT(*) FROM ActivityLogs'), 500);
        assert.deepEqual(s.copies(), ['inventory.db.bak']);
        const what = (takenOver as Record<string, string>)[table];
        assert.deepEqual(s.lines.filter((l) => l['event'] === 'restore-keep').map((l) => [l.level, l.msg]),
            what === undefined ? [] : [['warn', `restore: the restore could not take over ${what} from the data in use`]], table);
    }
});

test('a safety copy that cannot be kept: nothing changes and nothing is left over', async (t) => {
    const s = site(t);
    const upload = s.backup();
    await s.consume();
    mkdirSync(s.bak);
    const problem = await s.restore(upload);
    assert.equal(said(problem), "The restore did not work. Nothing was changed; the server's log names the reason.");
    assert.equal(s.quantity(), PLENTY - 1);
    assert.deepEqual(s.copies(), ['inventory.db.bak']);
    assert.match(String(s.event('refused')!['reason']), /is not a file/);
    await s.consume();
});

test('a restore ends the reminder of a wipe that is still owed', async (t) => {
    const s = site(t);
    writeFileSync(`${s.live}.wipe-pending`, 'the rebuild was stopped before it ended\n');
    assert.equal(await s.restore(s.backup()), null);
    assert.ok(!existsSync(`${s.live}.wipe-pending`));
});

test('each reason why the file cannot be prepared has its own answer, and nothing is copied', async (t) => {
    const s = site(t);
    const upToDate = s.backup(), older = s.backup(BEFORE_MIGRATOR);
    const full = () => ({ bavail: 1, bsize: 4096 });
    const broken = (): never => {
        throw new Error('i/o error');
    };
    const started: string[] = [];
    // The preparing itself on a disk that is full or fails, in this process; its lines as the child prints them
    const prepare = (statfs: SpaceProbe) => async (args: readonly string[]): Promise<Ran> => {
        const lines: Line[] = [];
        started.push(args[0]!);
        const code = migrate(args[args.indexOf('--db') + 1]!, { mode: 'restore', statfs, log: (_level, event, fields) => void lines.push({ event, ...fields }) });
        return { code, timedOut: false, lines };
    };
    for (const [file, statfs, code] of [[older, full, 'room'], [upToDate, full, 'wipe-room'], [upToDate, broken, 'wipe-failed']] as const) {
        const upload = s.again(file);
        const problem = await restoreInto(s.live, upload, { log: s.log, run: prepare(statfs) });
        assert.equal(problem?.code, code);
        if ('room' in problem!) {
            assert.deepEqual([problem.room.folder, problem.room.free], [dirname(upload), 0], code);
            assert.ok(problem.room.need >= 1, code);
        }
    }
    // It takes too long: killed at its limit
    assert.deepEqual(await s.restore(upToDate, { limits: { prepareMs: 1 }, started: (command) => started.push(command) }), { code: 'timeout' });
    assert.deepEqual(started, ['migrate', 'migrate', 'migrate', 'migrate']);
    assert.deepEqual(s.copies(), []);
});

test('no room for bringing the file up to date or for its rebuild: the texts in both languages', () => {
    const room = { folder: '/var/tmp', free: 3, need: 120 };
    assert.equal(said({ code: 'wipe-room', room }, 'de'), 'Die hochgeladene Sicherung konnte nicht neu aufgebaut werden: in /var/tmp sind 3 MB frei, nötig sind 120 MB. '
        + 'Speicherplatz freigeben und erneut wiederherstellen. Die Daten in Verwendung wurden nicht geändert.');
    assert.ok(said({ code: 'wipe-failed' }, 'de').startsWith('Die hochgeladene Sicherung konnte nicht neu aufgebaut werden. Erneut'));
    assert.equal(said({ code: 'room', room }, 'de'), 'Die hochgeladene Sicherung konnte nicht auf den aktuellen Stand gebracht werden: in /var/tmp sind 3 MB frei, '
        + 'nötig sind 120 MB. Speicherplatz freigeben und erneut wiederherstellen. Die Daten in Verwendung wurden nicht geändert.');
    assert.equal(said({ code: 'refused', reason: 'newer' }, 'de'), 'Wiederherstellung fehlgeschlagen: newer');
    assert.equal(said({ code: 'open' }), "Restore failed: the server's log names the reason");
    assert.equal(said({ code: 'timeout' }), 'The restore took too long and was stopped. Nothing was changed.');
});
