// A restore from the uploaded file to the data in use (src/restore, #65 step 11): what is replaced and what stays, the files
// that are refused and with which text, the numbers of locations and templates, other page sizes, damaged data. The cases of
// the .NET app's DatabaseBackupTests are here one by one.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, mkdirSync, statSync, writeFileSync, chmodSync } from 'node:fs';
import test from 'node:test';
import { problemText } from '../src/modules/settings/database.ts';
import type { SpaceProbe } from '../src/db/backup.ts';
import { migrate } from '../src/db/migrator.ts';
import type { Line, Ran } from '../src/restore/children.ts';
import { restoreInto, type Outcome } from '../src/restore/run.ts';
import { fileOf } from './any-db.ts';
import { rows, sql } from './step7-helpers.ts';
import { texts } from './pages-helpers.ts';
import { BEFORE_1_0, change, damageTable, intact, NO_INDEX, PLENTY, site, value } from './restore-helpers.ts';
import { ALEX, addSession } from './signin-helpers.ts';

const said = (problem: Outcome, lang = 'en'): string => problemText(texts.translator(lang), problem!);
const NOT_INTACT = 'This file is not an intact backup of ItemLogistics. Nothing was changed.';

test('a good file: the data is replaced, the .bak is the data before, every sign-in ends, every account has a new stamp', async (t) => {
    const s = site(t);
    const upload = s.backup();
    await s.consume();
    s.consumable('Added later', 1);
    addSession(s.live, { Id: 'a'.repeat(64), UserId: ALEX.id });
    chmodSync(fileOf(s.live), 0o640);

    assert.equal(await s.restore(upload), null);

    assert.equal(s.quantity(), PLENTY);
    assert.equal(value(fileOf(s.live), 'SELECT COUNT(*) FROM InventoryItems'), 1);
    assert.equal(s.quantity(s.bak), PLENTY - 1);
    assert.equal(value(s.bak, 'SELECT COUNT(*) FROM InventoryItems'), 2);
    assert.equal(value(s.bak, 'SELECT SecurityStamp FROM Users WHERE Id = 1'), ALEX.stamp);
    assert.equal(statSync(s.bak).mode & 0o777, 0o640, 'the .bak is as open as the data in use');
    assert.equal(value(fileOf(s.live), 'SELECT COUNT(*) FROM Sessions WHERE EndedAt IS NULL'), 0);
    const stamps = rows(s.live, 'SELECT SecurityStamp FROM Users').map((r) => String(r['SecurityStamp']));
    assert.equal(new Set(stamps).size, 3);
    assert.ok(stamps.every((stamp) => stamp.length > 10));
    for (const file of [s.live, s.bak]) intact(fileOf(file));
    assert.equal(value(fileOf(s.live), 'PRAGMA journal_mode'), 'wal');
    assert.equal(s.walBytes(), 0);
    assert.deepEqual(s.copies(), ['inventory.db.bak']);
    // The writes go on, and the next restore replaces the .bak
    await s.consume();
    assert.equal(await s.restore(s.backup()), null);
    assert.equal(s.quantity(s.bak), PLENTY - 1);
});

test('a backup of a database that was moved to PostgreSQL has no mark of that any more', async (t) => {
    const s = site(t), marked = s.backup("INSERT INTO NodeState (Key, Value) VALUES ('database.moving', '{}'), ('database.moved-to', '{}'), ('database.moved-from', '{}')");
    assert.equal(await s.restore(marked), null);
    assert.equal(value(fileOf(s.live), "SELECT COUNT(*) FROM NodeState WHERE Key LIKE 'database.%'"), 0);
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
    const newer = await s.restore(s.backup("INSERT INTO SchemaMigrations VALUES ('v9999_future', '2030-01-01 00:00:00')"));
    assert.equal(newer!.code, 'refused');
    assert.match(said(newer), /^Restore failed: .*newer release/);
    const high = await s.restore(s.backup("INSERT INTO AppSettings (Id, Key, Value, UpdatedAt) VALUES (9223372036854775807, 'x', 'x', 'x'); DELETE FROM sqlite_sequence"));
    assert.equal(high!.code, 'refused');
    assert.match(said(high), /^Restore failed: .*Ids beyond 2\^53, which the app cannot read, in AppSettings$/);
    assert.equal(s.quantity(), PLENTY - 1);
    assert.deepEqual(s.copies(), []);
});

test('a backup of a version before 1.0 is refused with its reason, and nothing changes', async (t) => {
    const s = site(t), good = s.backup(), early = s.backup(BEFORE_1_0), none = s.backup('DROP TABLE SchemaMigrations');
    await s.consume();
    for (const file of [early, none]) {
        const problem = await s.restore(file);
        assert.equal(problem!.code, 'refused');
        assert.match(said(problem), /^Restore failed: .*this database was made by a version before 1\.0 or by another program/);
        assert.equal(s.quantity(), PLENTY - 1);
        assert.deepEqual(s.copies(), []);
    }
    assert.equal(await s.restore(good), null);
});

test('a backup that lacks something of this release is brought up to date', async (t) => {
    const s = site(t), upload = s.backup(NO_INDEX);
    assert.equal(await s.restore(upload), null, JSON.stringify(s.lines.filter((l) => l.level !== 'info')));
    assert.equal(value(fileOf(s.live), "SELECT count(*) FROM sqlite_master WHERE name = 'IX_ActivityLogs_Timestamp'"), 1);
    assert.equal(s.quantity(), PLENTY);
    intact(fileOf(s.live));
});

test('the scanned lists come back with the backup, and none booked after it', async (t) => {
    const s = site(t);
    const booked = (id: string): void => sql(s.live, "INSERT INTO ScanRequests (UserId, RequestId, CreatedAt, Result, Discarded) VALUES (1, ?, '2026-12-01 08:00:00', '', 0)", id);
    const lists = (): unknown => value(fileOf(s.live), 'SELECT group_concat(RequestId) FROM ScanRequests');
    booked('before');
    await s.consume();
    const upload = s.backup();
    booked('after');
    await s.consume();
    assert.equal(await s.restore(upload), null);
    assert.deepEqual([lists(), s.quantity()], ['before', PLENTY - 1]);
    // The number of the one booked after it is free again: this server has not booked it
    booked('after');
    assert.equal(lists(), 'after,before');
});

const addLocation = (file: string, name: string): void => sql(file, 'INSERT INTO Locations (Name) VALUES (?)', name);
const locations = (file: string): string => rows(file, 'SELECT Id, Name FROM Locations ORDER BY Id').map((r) => `${r['Id']} ${r['Name']}`).join(', ');

test('the label of a location printed after the backup does not open a new one', async (t) => {
    const s = site(t);
    addLocation(fileOf(s.live), 'A');
    const upload = s.backup();
    addLocation(fileOf(s.live), 'X');
    assert.equal(await s.restore(upload), null);
    addLocation(fileOf(s.live), 'Y');
    assert.equal(locations(fileOf(s.live)), '1 A, 3 Y');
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
    change(fileOf(s.live), "UPDATE NumberTemplates SET NextNumber = 9 WHERE Id = 1; UPDATE NumberTemplates SET Id = 12, Prefix = 'ä-', NextNumber = 8 WHERE Id = 2;"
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
    assert.equal(value(fileOf(s.live), 'PRAGMA page_size'), 4096);
    intact(fileOf(s.live));
});

test('damaged data in use is replaced, also with a damaged page of the accounts', async (t) => {
    // What the restore takes over (keep.ts) may be in the damaged part: one warning, and it goes on
    const takenOver = { sqlite_sequence: 'the numbers already given', NumberTemplates: 'the number templates', AppSettings: 'the settings of this server' };
    for (const table of ['ActivityLogs', 'Users', ...Object.keys(takenOver)]) {
        const s = site(t);
        change(fileOf(s.live), "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 500) INSERT INTO ActivityLogs (Action, Username, Details, Timestamp) SELECT 'Old', 'alex', printf('%.200c', 'x'), '2026-01-01 00:00:00' FROM n");
        change(fileOf(s.live), "INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('https.port', '8443', '2026-01-01 00:00:00')");
        const upload = s.backup();
        damageTable(fileOf(s.live), table);
        assert.notEqual(value(fileOf(s.live), 'PRAGMA integrity_check'), 'ok');
        assert.equal(await s.restore(upload), null, table);
        intact(fileOf(s.live));
        assert.equal(value(fileOf(s.live), 'SELECT COUNT(*) FROM ActivityLogs'), 500);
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
    writeFileSync(`${fileOf(s.live)}.wipe-pending`, 'the rebuild was stopped before it ended\n');
    assert.equal(await s.restore(s.backup()), null);
    assert.ok(!existsSync(`${fileOf(s.live)}.wipe-pending`));
});

test('each reason why the file cannot be prepared has its own answer, and nothing is copied', async (t) => {
    const s = site(t);
    const upToDate = s.backup(), older = s.backup(NO_INDEX);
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
        const problem = await restoreInto(fileOf(s.live), upload, { log: s.log, run: prepare(statfs) });
        assert.equal(problem?.code, code);
        if ('room' in problem!) {
            assert.deepEqual([problem.room.folder, problem.room.free], [s.folder, 0], `${code}: the data folder, not that of the upload, which is gone afterwards`);
            assert.ok(problem.room.need >= 1, code);
        }
    }
    // It takes too long: killed at its limit
    assert.deepEqual(await s.restore(upToDate, { limits: { prepareMs: 1 }, started: (command) => started.push(command) }), { code: 'timeout' });
    assert.deepEqual(started, ['migrate', 'migrate', 'migrate', 'migrate']);
    assert.deepEqual(s.copies(), []);
});

test('no room for bringing the file up to date or for its rebuild: the texts in both languages', () => {
    const room = { folder: '/srv/data', free: 3, need: 120 };
    for (const code of ['room', 'wipe-room'] as const) assert.equal(said({ code, room }, 'de'), 'Im Datenordner /srv/data ist zu wenig Platz: 3 MB sind frei, 120 MB werden gebraucht. '
        + 'Speicherplatz freigeben und erneut wiederherstellen. Die Daten in Verwendung wurden nicht geändert.');
    assert.ok(said({ code: 'wipe-failed' }, 'de').startsWith('Die hochgeladene Sicherung konnte nicht neu aufgebaut werden. Erneut'));
    assert.equal(said({ code: 'refused', reason: 'newer' }, 'de'), 'Wiederherstellung fehlgeschlagen: newer');
    assert.equal(said({ code: 'open' }), "Restore failed: the server's log names the reason");
    assert.equal(said({ code: 'timeout' }), 'The restore took too long and was stopped. Nothing was changed.');
});
