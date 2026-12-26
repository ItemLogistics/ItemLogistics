// What a restore makes of the audit history (src/audit/carry.ts, #236): what happened after the backup is still in it, whoever made
// the backup and however it was stopped, and no number means two things afterwards. The restore itself is in restore-*.test.ts.
import assert from 'node:assert/strict';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { append, SHORTENED } from '../src/audit/chain.ts';
import { historyBytes } from '../src/audit/size.ts';
import { SERVER, type Who } from '../src/audit/who.ts';
import { databaseBytes } from '../src/db/backup.ts';
import { asSqlite, openDb, withImmediate, type Db } from '../src/db/sqlite.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { saveWho } from '../src/restore/who-file.ts';
import { fileOf } from './any-db.ts';
import { actions, check, hashes, lines, NO_HISTORY, on, OTHER_SERVER, recording, said, sound, SWITCH } from './audit-restore-helpers.ts';
import { fileHash } from './db-helpers.ts';
import { change, damageTable, site, value } from './restore-helpers.ts';
import { ALEX, rows } from './stock-helpers.ts';
import { NOW } from './step7-helpers.ts';

const LOST = 'The history since the backup could not be taken over.', TAKEN = 'Taken over from the data before the restore';

const inOne = <T>(file: string, work: (db: Db) => T): T => {
    const db = openDb(file);
    try {
        return withImmediate(db, () => work(db));
    } finally {
        db.close();
    }
};
/** Deletes the entries up to this number, as the end of the keep time does. */
const shorten = (file: string, last: number): void => inOne(file, (db) => {
    const one = (text: string, ...values: number[]): string => String(Object.values(db.prepare(text).get(...values) ?? {})[0] ?? '');
    const startHash = one('SELECT StartHash FROM AuditCuts ORDER BY Id LIMIT 1') || one('SELECT Hash FROM AuditEntries WHERE Id = 1');
    const lastHash = one('SELECT Hash FROM AuditEntries WHERE Id = ?', last), entries = Number(one('SELECT count(*) FROM AuditEntries WHERE Id <= ?', last));
    const { id } = append(db, SERVER, new Date(NOW), [{ action: SHORTENED, entityType: null, entityId: null, data: { cut: { startHash, lastId: last, lastHash, entries } } }])!;
    db.prepare("INSERT INTO AuditCuts (EntryId, StartHash, LastId, LastHash, Entries, At) VALUES (?, ?, ?, ?, ?, 'x')").run(id, startHash, last, lastHash, entries);
    db.prepare('DELETE FROM AuditValues WHERE EntryId <= ?').run(last);
    db.prepare('DELETE FROM AuditEntries WHERE Id <= ?').run(last);
});

test('the usual case: the history of the data in use stays, line for line, with an entry of the restore', async (t) => {
    const s = await recording(t);
    await s.rename(s.screws, 'Before');
    const upload = s.backup(), until = lines(upload).at(-1)!.at;
    await s.rename(s.screws, 'After');
    await s.consume();
    const before = lines(s.live);
    saveWho(dirname(upload), { who: ALEX, version: '1.0' });
    assert.equal(await s.restore(upload), null, JSON.stringify(s.lines.filter((l) => l.level !== 'info')));
    assert.equal(value(fileOf(s.live), `SELECT Name FROM InventoryItems WHERE Id = ${s.screws}`), 'Before');
    assert.deepEqual(lines(s.live).slice(0, -1), before);
    assert.deepEqual(said(s.live), { backupUntil: until, history: 'current', takenOver: 2 });
    const { user, userId, origin } = lines(s.live).at(-1)!;
    assert.deepEqual([user, userId, origin], ['alex', 1, 'page']);
    await sound(s.live, 6);
    // By an admin who came after the backup, so that nobody has this number any more, nor will
    const upload2 = s.backup(), id = await s.account('later');
    saveWho(dirname(upload2), { who: { ...ALEX, id, username: 'later' }, version: '1.0' });
    assert.equal(await s.restore(upload2), null);
    assert.deepEqual([lines(s.live).at(-1)!.user, lines(s.live).at(-1)!.userId, value(fileOf(s.live), 'SELECT max(Id) FROM Users') === id], ['later', id, false]);
    await sound(s.live, 8);
    // It goes on, and an entry about the same item is one of the same item
    await s.rename(s.screws, 'Again');
    await sound(s.live, 9);
});

test('a backup without entries behind the last one of the data in use, and the same one twice', async (t) => {
    const s = await recording(t);
    const upload = s.backup(), again = s.again(upload);
    assert.equal(await s.restore(upload), null);
    assert.deepEqual([said(s.live)!['history'], said(s.live)!['takenOver']], ['current', 0]);
    assert.equal(await s.restore(again), null);
    assert.deepEqual([said(s.live)!['takenOver'], actions(lines(s.live)).slice(2)], [1, ['BackupRestored', 'BackupRestored']]);
    // Nobody signed in: a command on the server
    assert.deepEqual([lines(s.live).at(-1)!.origin, lines(s.live).at(-1)!.user], ['cli', null]);
    await sound(s.live, 4);
});

test('a kept time: the last entry of the backup is gone from the data in use, or from the backup too', async (t) => {
    const s = await recording(t);
    const upload = s.backup();
    for (const name of ['A', 'B', 'C']) await s.rename(s.screws, name);
    const other = s.backup();
    shorten(fileOf(s.live), 3);
    const both = s.backup();
    await s.rename(s.screws, 'D');
    shorten(fileOf(s.live), 6);
    const before = lines(s.live);
    assert.deepEqual(before.map(({ id }) => id), [7, 8]);
    for (const file of [upload, both]) {
        assert.equal(await s.restore(file), null);
        assert.equal(said(s.live)!['history'], 'current');
        assert.deepEqual(lines(s.live).slice(0, before.length), before);
    }
    const found = await check(s.live);
    assert.deepEqual([found.fault, found.shortened?.entries, found.entries], [null, 6, 4]);
    assert.equal(value(fileOf(s.live), 'SELECT count(*) FROM AuditCuts'), 2);
    // Its oldest entries were deleted there on its own: both went on, and the cut that counts is the one of the backup
    shorten(other, 4);
    const own = lines(s.live).length;
    assert.equal(await s.restore(other), null);
    assert.deepEqual([said(s.live)!['history'], said(s.live)!['takenOver']], ['joined', own]);
    const joined = await check(s.live);
    assert.deepEqual([joined.fault, joined.shortened?.entries, joined.entries], [null, 4, 2 + own + 1]);
});

test('a backup without a history: of this server it gets all of it, of another one a new history begins', async (t) => {
    for (const older of [NO_HISTORY, `DELETE FROM AppSettings WHERE Key = '${SWITCH}'`]) {
        const s = site(t);
        const upload = s.backup(older), foreign = s.backup(`${older}; ${OTHER_SERVER}`.replace(';;', ';'));
        await on(s.live).module();
        await on(s.live).rename(s.screws, 'After');
        const before = lines(s.live);
        assert.equal(await s.restore(upload), null, JSON.stringify(s.lines.filter((l) => l.level !== 'info')));
        assert.deepEqual(lines(s.live).slice(0, -1), before);
        assert.deepEqual(said(s.live), { backupUntil: null, history: 'current', takenOver: 3 });
        assert.equal(value(fileOf(s.live), `SELECT Value FROM AppSettings WHERE Key = '${SWITCH}'`), 'true', 'it is not switched off unseen');
        await sound(s.live, 4);

        saveWho(dirname(foreign), { who: ALEX, version: '1.0' });
        assert.equal(await s.restore(foreign), null);
        const after = lines(s.live);
        assert.deepEqual(actions(after), ['HistoryStarted', ...actions(before), 'BackupRestored', 'BackupRestored']);
        assert.equal(after[0]!.data.values!['version'], '1.0');
        assert.deepEqual(after.map(({ from }) => from !== null), [false, true, true, true, true, false]);
        assert.deepEqual([said(s.live)!['history'], said(s.live)!['takenOver'], said(s.live)!['note']], ['joined', 4, TAKEN]);
        assert.deepEqual([after.at(-1)!.user, after.at(-1)!.userId], ['alex', null], 'the account of this number is another one there');
        await sound(s.live, 6);
    }
});

test('a backup that went on after the data in use: its own history stays', async (t) => {
    const s = await recording(t);
    const upload = s.backup();
    await on(upload).rename(s.screws, 'Later');
    const its = lines(upload);
    assert.equal(await s.restore(upload), null);
    assert.deepEqual(lines(s.live).slice(0, -1), its);
    assert.deepEqual([said(s.live)!['history'], said(s.live)!['takenOver']], ['backup', 0]);
    await sound(s.live, 4);
});

test('both went on since the backup: what only the data in use has comes behind, its transactions together, with where it was', async (t) => {
    const s = await recording(t);
    const upload = s.backup();
    await on(upload).rename(s.screws, 'There');
    await dbAccess(s.live).write(ALEX, (db) => void asSqlite(db).exec("UPDATE InventoryItems SET Name = 'Here'; INSERT INTO Tags (Name) VALUES ('red')"));
    await s.rename(s.screws, 'And here');
    const [its, own] = [lines(upload), lines(s.live)];
    assert.equal(await s.restore(upload), null);
    const after = lines(s.live), taken = after.slice(its.length, -1);
    assert.deepEqual(after.slice(0, its.length), its);
    assert.deepEqual(taken.map(({ at, user, userId, action, type, about, data }) => ({ at, user, userId, action, type, about, data })),
        own.slice(2).map(({ at, user, userId, action, type, about, data }) => ({ at, user, userId, action, type, about, data })));
    assert.deepEqual(taken.map(({ from }) => from), own.slice(2).map(({ id, hash }) => `${id}:${hash}`));
    assert.deepEqual(taken.map(({ batch }) => batch), [4, 4, 6]);
    assert.deepEqual([said(s.live)!['history'], said(s.live)!['takenOver']], ['joined', 3]);
    await sound(s.live, 7);
});

test('a backup of another server with things of the same numbers: neither is mixed up, and no name of its people is left', async (t) => {
    const s = site(t), foreign = s.backup(`${OTHER_SERVER}; UPDATE InventoryItems SET Name = 'Cable'`), there = on(foreign), here = on(s.live);
    await here.module();
    await here.rename(s.screws, 'Drill');
    const [client, account] = [await here.client('Rumpelstilz'), await here.account('rumpel')];
    await here.forget(await here.client('Rumpel-gone'));
    await there.module();
    await there.rename(s.screws, 'Long cable');
    assert.deepEqual([await there.client('Ann'), await there.account('bea')], [client, account]);
    const own = lines(s.live), its = lines(foreign);
    assert.equal(await s.restore(foreign), null, JSON.stringify(s.lines.filter((l) => l.level !== 'info')));

    const after = lines(s.live), taken = after.filter(({ from }) => from !== null);
    assert.equal(taken.length, own.length);
    assert.deepEqual(after.slice(0, its.length), its);
    assert.doesNotMatch(JSON.stringify(['AuditEntries', 'AuditValues'].map((table) => rows(s.live, `SELECT * FROM ${table}`))), /Rumpel|rumpel/);
    for (const { type, data } of taken) assert.equal(data.leftOut === true, ['Client', 'User'].includes(type!), String(type));
    /** As the history of one thing is found: only the entries of these data */
    const about = (type: string, id: number): string => JSON.stringify(after.filter((line) => line.type === type && line.about === id && line.from === null));
    assert.match(about('InventoryItem', s.screws), /Long cable/);
    assert.doesNotMatch(about('InventoryItem', s.screws), /Drill/);
    assert.match(JSON.stringify(taken), /Drill/);
    await sound(s.live, its.length + own.length + 1);

    // The deletion of the client does not touch the entries of the other one
    await on(s.live).forget(client);
    const later = lines(s.live);
    assert.deepEqual(later.filter(({ from }) => from !== null), taken);
    assert.doesNotMatch(JSON.stringify(later), /Ann-Last/);
    const found = await check(s.live);
    assert.deepEqual([found.fault, found.erased], [null, 1]);
});

test('the wrong backup and then the right one: nothing is in the history twice', async (t) => {
    const s = site(t), foreign = s.backup(OTHER_SERVER);
    await on(foreign).module();
    await on(s.live).module();
    await on(s.live).rename(s.screws, 'Before');
    const right = s.backup();
    await on(s.live).rename(s.screws, 'After');
    const own = lines(s.live);
    assert.equal(await s.restore(foreign), null);
    assert.equal(await s.restore(right), null);
    const after = lines(s.live);
    assert.deepEqual(after.slice(0, 3), own.slice(0, 3));
    // Only what the backup lacks: the change after it, those of the other server, and that this one was restored
    assert.deepEqual(actions(after.slice(3)), ['HistoryStarted', 'Created', 'Updated', 'BackupRestored', 'BackupRestored']);
    assert.match(after[5]!.from!, new RegExp(`^\\d+:[0-9a-f]{64} 4:${own[3]!.hash}$`));
    await sound(s.live, 8);
});

test('to and fro between two sets of data: each change stays once, and only what is new is counted', async (t) => {
    const s = site(t), foreign = s.backup(OTHER_SERVER);
    await on(foreign).module();
    await on(foreign).client('Ann');
    await on(s.live).module();
    await on(s.live).client('Bea');
    /** Every change by where it was first written */
    const origins = (): string[] => lines(s.live).map(({ id, hash, from }) => from?.split(' ').at(-1) ?? `${id}:${hash}`);
    const taken: unknown[] = [];
    let there = foreign;
    for (const name of ['1', '2', '3', '4']) {
        await on(s.live).rename(s.screws, name);
        const here = s.backup();
        assert.equal(await s.restore(there), null, JSON.stringify(s.lines.filter((l) => l.level !== 'info')));
        assert.deepEqual([said(s.live)!['history'], new Set(origins()).size], ['joined', origins().length], name);
        taken.push(said(s.live)!['takenOver']);
        await sound(s.live, origins().length);
        there = here;
    }
    // At first all of it, then only the entry of the restore before and the change behind it
    assert.deepEqual(taken, [4, 5, 2, 2]);
});

test('a backup in which entries were changed under their old hash, or lost their values: those of the data in use come behind, and its fault is named', async (t) => {
    for (const [kind, last, sql] of [
        ['changed', 5, "DROP TRIGGER TR_AuditEntries_Update; UPDATE AuditEntries SET Username = 'somebody-else', Action = 'Nothing' WHERE Id > 2"],
        ['values-changed', 4, "DROP TRIGGER TR_AuditValues_Update; DROP TRIGGER TR_AuditValues_Delete; UPDATE AuditValues SET Data = '{}' WHERE EntryId = 3; DELETE FROM AuditValues WHERE EntryId = 4"],
    ] as const) {
        const s = await recording(t);
        for (const name of ['A', 'B', 'C']) await s.rename(s.screws, name);
        const own = lines(s.live), gone = own.slice(2, last), file = s.backup(sql);
        await on(file).rename(s.screws, 'D');
        assert.equal(await s.restore(file), null, JSON.stringify(s.lines.filter((l) => l.level !== 'info')));
        const taken = lines(s.live).filter(({ from }) => own.some(({ id, hash }) => from === `${id}:${hash}`));
        assert.deepEqual(taken.map(({ user, action, data }) => [user, action, data]), gone.map(({ user, action, data }) => [user, action, data]));
        const { history, backupFault, backupFaultAt, fault } = said(s.live)!;
        assert.deepEqual([history, backupFault, backupFaultAt, fault], ['joined', kind, 3, undefined]);
        assert.equal(s.event('restore-history')!.level, 'warn');
        assert.deepEqual((await check(s.live)).fault, { id: 3, kind }, 'it stays to be found');
    }
});

test('values without an entry in a backup keep nothing out, neither the entries of the data in use nor later ones', async (t) => {
    const s = await recording(t), upload = s.backup();
    const stray = "INSERT INTO AuditValues (EntryId, Data) VALUES (4, '{}'), (9, '{}')";
    await on(upload).rename(s.screws, 'There');
    change(upload, stray);
    for (const name of ['A', 'B']) await s.rename(s.screws, name);
    assert.equal(await s.restore(upload), null, JSON.stringify(s.lines.filter((l) => l.level !== 'info')));
    const { history, takenOver, backupFault, backupFaultAt } = said(s.live)!;
    assert.deepEqual([history, takenOver, backupFault, backupFaultAt], ['joined', 2, 'missing', 5]);
    await sound(s.live, 6);
    // Nor on a server without a history
    const fresh = site(t);
    change(upload, `${OTHER_SERVER}; DELETE FROM AuditValues WHERE EntryId > 100; ${stray.replace('(4', '(44')}`);
    assert.equal(await fresh.restore(fresh.again(upload)), null, JSON.stringify(fresh.lines.filter((l) => l.level !== 'info')));
    await on(fresh.live).rename(s.screws, 'Goes on');
    assert.equal((await check(fresh.live)).fault, null);
});

test('a backup whose history nothing can be added to: refused, with the data in use and its history as they were', async (t) => {
    const s = await recording(t), upload = s.backup();
    await s.rename(s.screws, 'After');
    const before = lines(s.live);
    change(upload, `DROP TRIGGER TR_AuditEntries_Update; UPDATE AuditEntries SET Id = ${Number.MAX_SAFE_INTEGER} WHERE Id = 2`);
    assert.deepEqual(await s.restore(upload), { code: 'failed' });
    assert.deepEqual(lines(s.live), before);
    await sound(s.live, 3);
});

test('a fault of the history before is named, as its entries get new hashes; one of the usual case stays to be found', async (t) => {
    const s = await recording(t);
    await s.rename(s.screws, 'Before');
    const foreign = s.backup(`${OTHER_SERVER}; UPDATE AppSettings SET Value = NULL WHERE Key = '${SWITCH}'; DROP TRIGGER TR_AuditValues_Delete; DROP TRIGGER TR_AuditEntries_Delete; DELETE FROM AuditValues; DELETE FROM AuditEntries`);
    const same = s.backup();
    change(fileOf(s.live), "DROP TRIGGER TR_AuditEntries_Update; UPDATE AuditEntries SET Username = 'sam' WHERE Id = 2");
    assert.equal(await s.restore(same), null);
    assert.equal(said(s.live)!['history'], 'current');
    assert.deepEqual((await check(s.live)).fault, { id: 2, kind: 'changed' });
    assert.equal(await s.restore(foreign), null, JSON.stringify(s.lines.filter((l) => l.level !== 'info')));
    const { history, fault, faultAt } = said(s.live)!;
    assert.deepEqual([history, fault, faultAt], ['joined', 'changed', 2]);
    assert.equal(s.event('restore-history')!.level, 'warn');
    assert.equal((await check(s.live)).fault, null);
});

test('a backup that was made to look as if old entries had been deleted there takes nothing out of the history', async (t) => {
    const s = await recording(t);
    for (const name of ['A', 'B', 'C']) await s.rename(s.screws, name);
    const upload = s.backup(), own = lines(s.live);
    // All but the last entry, which it has in common with the data in use, and the check finds nothing wrong with it
    shorten(upload, own.length - 1);
    await on(upload).rename(s.screws, 'D');
    assert.equal((await check(upload)).fault, null);
    assert.equal(await s.restore(upload), null);
    const taken = lines(s.live).filter(({ from }) => from !== null);
    assert.deepEqual(taken.map(({ from }) => from), own.slice(0, -1).map(({ id, hash }) => `${id}:${hash}`));
    assert.equal((await check(s.live)).fault, null);
});

test('a damaged history of the data in use: the restore goes on, and its entry says what is missing', async (t) => {
    const s = await recording(t);
    const upload = s.backup();
    await s.rename(s.screws, 'After');
    const its = lines(upload);
    damageTable(fileOf(s.live), 'AuditEntries');
    saveWho(dirname(upload), { who: ALEX, version: '1.0' });
    assert.equal(await s.restore(upload), null, JSON.stringify(s.lines.filter((l) => l.level !== 'info')));
    assert.deepEqual(lines(s.live).slice(0, -1), its);
    assert.deepEqual(said(s.live), { backupUntil: its.at(-1)!.at, history: 'lost', takenOver: 0, note: LOST });
    assert.equal(lines(s.live).at(-1)!.userId, 1);
    assert.deepEqual(s.lines.filter((l) => l.level === 'warn').map((l) => l['event']), ['restore-keep']);
    await sound(s.live, 3);
});

test('the switch stays that of this server; switched off and without a history a restore begins none', async (t) => {
    const setTo = (file: string): unknown => value(file, `SELECT group_concat(coalesce(Value, 'null')) FROM AppSettings WHERE Key = '${SWITCH}'`);
    const off = site(t);
    change(fileOf(off.live), `INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('${SWITCH}', 'false', 'x')`);
    assert.equal(await off.restore(off.backup(`DELETE FROM AppSettings WHERE Key = '${SWITCH}'`)), null);
    assert.deepEqual([lines(off.live), off.event('restore-history'), setTo(fileOf(off.live))], [[], undefined, 'false']);
    // Never chosen: on, so the restore is the first thing of a history that had not begun
    const never = site(t);
    assert.equal(await never.restore(never.backup()), null);
    assert.deepEqual([actions(lines(never.live)), setTo(fileOf(never.live))], [['HistoryStarted', 'BackupRestored'], null]);
    // One that never chose, such as a new server, goes on with that of the backup, but only with one that is on
    assert.equal(await never.restore(never.backup(`INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('${SWITCH}', 'false', 'x')`)), null);
    assert.deepEqual([setTo(fileOf(never.live)), actions(lines(never.live))], [null, ['HistoryStarted', 'BackupRestored', 'BackupRestored']]);
    const its = never.backup();
    await on(its).module();
    assert.equal(await never.restore(its), null);
    assert.deepEqual([setTo(fileOf(never.live)), actions(lines(never.live))], ['true', ['HistoryStarted', 'BackupRestored', 'BackupRestored', 'Created', 'BackupRestored']]);

    // Switched off here: it stays off, and the history that is there says what happened to it
    const s = await recording(t), upload = s.backup();
    await s.module(null);
    assert.equal(await s.restore(upload), null);
    assert.deepEqual([setTo(fileOf(s.live)), actions(lines(s.live))], ['null', ['HistoryStarted', 'Created', 'Updated', 'BackupRestored']]);
    await s.rename(s.screws, 'Off');
    await sound(s.live, 4);
});

/** A long history, written as quickly as it goes. */
function fill(file: string, entries: number): void {
    const who: Who = ALEX, data = { name: 'Drill', rows: [{ table: 'InventoryItems', id: 1, old: { Name: 'x'.repeat(100) }, new: { Name: 'y'.repeat(100) } }] };
    inOne(file, (db) => append(db, who, new Date(NOW), Array.from({ length: entries }, () => ({ action: 'Updated', entityType: 'InventoryItem', entityId: 1, data }))));
}

test('no room for the history, seen before and in the middle, and a restore that is killed there: nothing has changed', async (t) => {
    const s = await recording(t), upload = s.backup();
    fill(fileOf(s.live), 20_000);
    const old = s.oldBak(), before = hashes(s.live);
    assert.ok(historyBytes(fileOf(s.live)) > 6 * 1024 * 1024);
    // Room for the rule without the history
    const enough = databaseBytes(fileOf(s.live)) + 2 * databaseBytes(upload) + 17 * 1024 * 1024;
    const small = await s.restore(s.again(upload), { statfs: () => ({ bavail: enough / 4096, bsize: 4096 }) });
    assert.equal(small?.code, 'room');
    const { need, free } = (small as { room: { need: number; free: number } }).room;
    assert.ok(need > free + 15, `${need} MB, ${free} MB free`);
    assert.equal(s.event('restore-kept'), undefined, 'nothing was begun');
    assert.equal((await s.restore(s.again(upload), { env: { RESTORE_FULL: 'history' } }))?.code, 'room');
    let reached = 0;
    assert.deepEqual(await s.restore(s.again(upload), { env: { RESTORE_STOP: 'history' }, at: (child) => { reached++; child.kill('SIGKILL'); } }), { code: 'failed' });
    assert.equal(reached, 1);
    assert.deepEqual([hashes(s.live), fileHash(s.bak), s.copies()], [before, old, ['inventory.db.bak']]);
    // Before the copy, the -wal file of the prepared backup is empty: the room for it is counted once only
    const last = s.again(upload), wal: number[] = [];
    await s.restore(last, { env: { RESTORE_STOP: 'adjusted' }, at: (child) => { wal.push(statSync(`${last}-wal`, { throwIfNoEntry: false })?.size ?? 0); child.kill('SIGKILL'); } });
    assert.deepEqual([wal, databaseBytes(last) > 6 * 1024 * 1024], [[0], true]);
    await sound(s.live, before.length);
    assert.equal(await s.restore(upload), null);
    await sound(s.live, before.length + 1);
});

test('100,000 entries, line for line and taken over; the estimate of their size is right', async (t) => {
    const s = await recording(t), upload = s.backup();
    fill(fileOf(s.live), 100_000);
    value(fileOf(s.live), 'PRAGMA wal_checkpoint(TRUNCATE)');
    const [estimate, bytes] = [historyBytes(fileOf(s.live)), databaseBytes(fileOf(s.live))];
    assert.ok(estimate > bytes * 0.8 && estimate <= bytes, `${estimate} of ${bytes}`);
    assert.equal(await s.restore(upload), null);
    await sound(s.live, 100_003);
    const other = s.backup(`${OTHER_SERVER}; DROP TRIGGER TR_AuditValues_Delete; DROP TRIGGER TR_AuditEntries_Delete; DELETE FROM AuditValues; DELETE FROM AuditEntries`);
    assert.equal(await s.restore(other), null, JSON.stringify(s.lines.filter((l) => l.level !== 'info')));
    assert.equal(said(s.live)!['takenOver'], 100_003);
    await sound(s.live, 100_005);
});

test('a file that says who restores and cannot be read: nothing is restored in the name of somebody else', async (t) => {
    const s = await recording(t), upload = s.backup();
    writeFileSync(join(dirname(upload), 'who.json'), '{"who":');
    assert.deepEqual(await s.restore(upload), { code: 'failed' });
    await sound(s.live, 2);
    saveWho(dirname(s.again(upload)), { who: ALEX, version: null });
    assert.throws(() => saveWho(dirname(upload), { who: ALEX, version: null }), /EEXIST/);
    assert.equal(readFileSync(join(dirname(upload), 'who.json'), 'utf8'), '{"who":');
});
