// src/audit/chain.ts and check.ts (#236): entries are added as a chain, and the check finds every change of a line, every line
// that is gone or was put in, and every cut that the history does not confirm. Whoever changes the database here switches the triggers
// off first (test/db-audit-triggers.test.ts tests those). Then `server.mjs audit check` (src/audit/cli.ts).
// Runs on both databases: the command with --db is about a file, and only SQLite takes bytes or infinity in any column
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chownSync, copyFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { append, headOf, type Addition, type Head } from '../src/audit/chain.ts';
import { checkHistory, type FaultKind, type HistoryCheck } from '../src/audit/check.ts';
import { auditCommand, type CliIo } from '../src/audit/cli.ts';
import type { Who } from '../src/audit/who.ts';
import { isBusy, waitAtMost, withImmediate, type Db } from '../src/db/db.ts';
import { accessTo, commandFor, execute, fileOf, folderOf, onlySqlite, openDb, triggersOff, type At } from './any-db.ts';
import { fileHash, MAIN } from './db-helpers.ts';
import { open, signinDb } from './signin-helpers.ts';
import { rows, sql } from './step7-helpers.ts';

type T = { after(fn: () => void): void };
const ALEX: Who = { id: 1, username: 'alex', origin: 'page' };
const SERVER: Who = { id: null, username: null, origin: 'server' };
const AT = new Date('2026-12-15T12:00:00.120Z'), AT_TEXT = '2026-12-15 12:00:00.12';
const NOTHING: HistoryCheck = { entries: 0, from: null, to: null, last: null, shortened: null, erased: 0, fault: null };

const about = (entityType: string | null, entityId: number | null, action = 'Updated', data: object = { name: 'Drill', rows: [] }): Addition => ({ action, entityType, entityId, data });
const item = (id = 5): Addition => about('InventoryItem', id);
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

function withDb<R>(file: At, work: (db: Db) => R): R {
    const db = openDb(file);
    try {
        return work(db);
    } finally {
        db.close();
    }
}
/** Each entry in a transaction of its own. */
const add = (file: At, ...entries: Addition[]): Head | null =>
    withDb(file, (db) => entries.map((entry) => withImmediate(db, () => append(db, ALEX, AT, [entry]))).at(-1) ?? null);
const check = (file: At, signal: AbortSignal | null = null): Promise<HistoryCheck> => accessTo(file).readPaged((db) => checkHistory(db, signal));
const faultOf = async (file: At): Promise<HistoryCheck['fault']> => (await check(file)).fault;
const entry = (file: At, id: number) => rows(file, 'SELECT * FROM AuditEntries WHERE Id = ?', id)[0]!;

/** A history of these entries, by default six about items. */
function history(t: T, ...entries: Addition[]): At {
    const file = signinDb(t);
    add(file, ...(entries.length > 0 ? entries : [1, 2, 3, 4, 5, 6].map(item)));
    return file;
}
/** Changes the database past the app: without the triggers of the history, for good. */
function tamper(file: At, ...statements: string[]): void {
    const db = open(file);
    try {
        triggersOff(db, 'Audit');
        for (const statement of statements) execute(db, statement);
    } finally {
        db.close();
    }
}

test('an entry holds who, when, what and the hash over it, its values are beside it with a salt', async (t) => {
    const file = signinDb(t);
    assert.deepEqual(await check(file), NOTHING);
    assert.equal(withDb(file, headOf), null);
    const key: Who = { id: null, username: null, origin: 'api', key: { id: 3, name: 'Shop' } };
    withDb(file, (db) => {
        assert.equal(withImmediate(db, () => append(db, ALEX, AT, [])), null);
        withImmediate(db, () => append(db, ALEX, AT, [item(5), about(null, null, 'BackupDownloaded', {})]));
        assert.deepEqual(withImmediate(db, () => append(db, key, AT, [item(6)])), headOf(db));
        assert.throws(() => append(db, ALEX, AT, [item()]), /only written inside the transaction/);
    });
    const [one, two, three] = rows(file, 'SELECT * FROM AuditEntries ORDER BY Id');
    const data = rows(file, 'SELECT Data FROM AuditValues ORDER BY EntryId').map((r) => String(r['Data']));
    assert.deepEqual({ ...JSON.parse(data[0]!) as object, salt: null }, { name: 'Drill', rows: [], salt: null });
    const salts = data.map((text) => (JSON.parse(text) as { salt: string }).salt);
    assert.ok(salts.every((salt) => /^[0-9a-f]{32}$/.test(salt)) && new Set(salts).size === 3);
    // Written out, as an entry that was saved must fit for good
    const first = sha256(`\n[1,"${AT_TEXT}",1,1,"alex","page",null,null,"Updated","InventoryItem",5,"${sha256(data[0]!)}",null]`);
    const second = sha256(`${first}\n[2,"${AT_TEXT}",1,1,"alex","page",null,null,"BackupDownloaded",null,null,"${sha256(data[1]!)}",null]`);
    const third = sha256(`${second}\n[3,"${AT_TEXT}",3,null,null,"api",3,"Shop","Updated","InventoryItem",6,"${sha256(data[2]!)}",null]`);
    assert.deepEqual([one, two, three].map((r) => r!['Hash']), [first, second, third]);
    assert.deepEqual({ ...three }, {
        Id: 3, At: AT_TEXT, Batch: 3, UserId: null, Username: null, Origin: 'api', ApiKeyId: 3, ApiKeyName: 'Shop',
        Action: 'Updated', EntityType: 'InventoryItem', EntityId: 6, ValuesHash: sha256(data[2]!), TakenFrom: null, Hash: third,
    });
    assert.deepEqual(await check(file), { ...NOTHING, entries: 3, from: AT_TEXT, to: AT_TEXT, last: { id: 3, hash: third } });
});

test('the check says from when to when the entries are', async (t) => {
    const file = signinDb(t);
    withDb(file, (db) => {
        for (const day of [1, 2, 3]) withImmediate(db, () => append(db, ALEX, new Date(Date.UTC(2026, 0, day)), [item()]));
    });
    const { from, to } = await check(file);
    assert.deepEqual([from, to], ['2026-01-01 00:00:00', '2026-01-03 00:00:00']);
});

test('unusual texts are saved and still fit', async (t) => {
    const odd = 'Müller \u0000 "\\\n\u2028 🔧 \ud83d';
    const file = signinDb(t);
    withDb(file, (db) => withImmediate(db, () => append(db, { id: 1, username: odd, origin: 'api', key: { id: 1, name: odd } }, AT,
        [about('InventoryItem', Number.MAX_SAFE_INTEGER, odd, { name: odd }), about(odd, -1, '', { salt: 'mine' })])));
    assert.deepEqual([(await check(file)).entries, await faultOf(file)], [2, null]);
    assert.notEqual((JSON.parse(String(rows(file, 'SELECT Data FROM AuditValues WHERE EntryId = 2')[0]!['Data'])) as { salt: string }).salt, 'mine');
});

test('no number is left out: after a rollback, after a refused entry, and with two connections in turns', async (t) => {
    const file = history(t);
    const [a, b] = [openDb(file), openDb(file)];
    t.after(() => [a, b].forEach((db) => db.close()));
    for (let i = 0; i < 20; i++) {
        const db = i % 2 === 0 ? a : b;
        if (i % 5 === 0) assert.throws(() => withImmediate(db, () => { append(db, ALEX, AT, [item(), item()]); throw new Error('no'); }), /^Error: no$/);
        withImmediate(db, () => append(db, i % 3 === 0 ? SERVER : ALEX, AT, [item(), item()]));
    }
    // The second waits for the first
    withDb(file, (db) => {
        waitAtMost(db, 5);
        withImmediate(a, () => assert.throws(() => withImmediate(db, () => append(db, ALEX, AT, [item()]), 0), isBusy));
    });
    const result = await check(file);
    assert.deepEqual([result.entries, result.last?.id, result.fault], [46, 46, null]);
    assert.deepEqual(rows(file, 'SELECT count(DISTINCT Batch) AS n FROM AuditEntries')[0]!['n'], 26);
});

const SET = (what: string, id = 3): string => `UPDATE AuditEntries SET ${what} WHERE Id = ${id}`;
/** What is done to a history of six entries, and the fault it leaves. */
const CHANGES: Record<string, readonly [statements: string[], id: number, kind: FaultKind]> = {
    'another user': [[SET("Username = 'kim'")], 3, 'changed'],
    'another time': [[SET("At = '2026-12-15 12:00:00'")], 3, 'changed'],
    'a number instead of none': [[SET('ApiKeyId = 1')], 3, 'changed'],
    'infinity instead of none': [[SET('ApiKeyId = 9e999')], 3, 'changed'],
    'a number no program can read': [[SET('EntityId = 9223372036854775807')], 3, 'changed'],
    'a mark that it was taken over': [[SET("TakenFrom = '{}'")], 3, 'changed'],
    'another hash of the values': [[SET("ValuesHash = 'x'")], 3, 'changed'],
    'no hash of the values': [[SET('ValuesHash = NULL')], 3, 'changed'],
    'another hash': [[SET("Hash = 'x'")], 3, 'changed'],
    'the hash as bytes': [[SET('Hash = CAST(Hash AS BLOB)')], 3, 'changed'],
    'the first entry': [[SET('Batch = 2', 1)], 1, 'changed'],
    'the last entry': [[SET('UserId = NULL', 6)], 6, 'changed'],
    'other values': [["UPDATE AuditValues SET Data = replace(Data, 'Drill', 'Saw') WHERE EntryId = 3"], 3, 'values-changed'],
    'the values as bytes': [['UPDATE AuditValues SET Data = CAST(Data AS BLOB) WHERE EntryId = 3'], 3, 'values-changed'],
    'no values': [['DELETE FROM AuditValues WHERE EntryId = 3'], 3, 'values-missing'],
    'an entry removed': [['DELETE FROM AuditValues WHERE EntryId = 3', 'DELETE FROM AuditEntries WHERE Id = 3'], 4, 'missing'],
    'the first entries removed': [['DELETE FROM AuditValues WHERE EntryId <= 2', 'DELETE FROM AuditEntries WHERE Id <= 2'], 3, 'missing'],
    'an entry removed and the others moved up': [['DELETE FROM AuditValues WHERE EntryId = 3', 'DELETE FROM AuditEntries WHERE Id = 3',
        ...[4, 5, 6].flatMap((id) => [SET(`Id = ${id - 1}`, id), `UPDATE AuditValues SET EntryId = ${id - 1} WHERE EntryId = ${id}`])], 3, 'changed'],
    'two entries swapped': [[SET('Id = 99', 3), SET('Id = 3', 4), SET('Id = 4', 99),
        'UPDATE AuditValues SET EntryId = 99 WHERE EntryId = 3', 'UPDATE AuditValues SET EntryId = 3 WHERE EntryId = 4', 'UPDATE AuditValues SET EntryId = 4 WHERE EntryId = 99'], 3, 'changed'],
    'the values of two entries swapped': [['UPDATE AuditValues SET EntryId = 99 WHERE EntryId = 3', 'UPDATE AuditValues SET EntryId = 3 WHERE EntryId = 4',
        'UPDATE AuditValues SET EntryId = 4 WHERE EntryId = 99'], 3, 'values-changed'],
    'an entry put in at the end': [["INSERT INTO AuditEntries (Id, At, Batch, Origin, Action, Hash) VALUES (7, 'x', 7, 'page', 'Updated', 'x')"], 7, 'changed'],
    'an entry far behind the end': [["INSERT INTO AuditEntries (Id, At, Batch, Origin, Action, Hash) VALUES (9223372036854775807, 'x', 7, 'page', 'Updated', 'x')"], 2 ** 63, 'missing'],
    'an entry before the first': [["INSERT INTO AuditEntries (Id, At, Batch, Origin, Action, Hash) VALUES (0, 'x', 0, 'page', 'Updated', 'x')"], 0, 'changed'],
    'values before the first': [["INSERT INTO AuditValues (EntryId, Data) VALUES (0, '{}')"], 0, 'values-changed'],
    'values without their entry': [['DELETE FROM AuditEntries WHERE Id >= 5'], 6, 'missing'],
    'a row in AuditCuts': [["INSERT INTO AuditCuts (EntryId, StartHash, LastId, LastHash, Entries, At) VALUES (6, 'x', 2, 'x', 2, 'x')"], 1, 'cut'],
};
const ONLY_THERE = new Set(['infinity instead of none', 'the hash as bytes', 'the values as bytes']);
for (const [name, [statements, id, kind]] of Object.entries(CHANGES))
    test(`the check finds ${name}`, onlySqlite(ONLY_THERE.has(name) && 'a column of PostgreSQL takes no such value'), async (t) => {
        const file = history(t);
        assert.equal(await faultOf(file), null);
        tamper(file, ...statements);
        const result = await check(file);
        assert.deepEqual(result.fault, { id, kind });
        // Only what is before the fault is said to be right
        if (kind !== 'missing' && id > 1) assert.deepEqual([result.entries, result.last], [id - 1, { id: id - 1, hash: entry(file, id - 1)['Hash'] }]);
    });

test('an end that was cut off is no fault: only the last number and hash, noted elsewhere, show it', async (t) => {
    const file = history(t);
    const { last } = await check(file);
    tamper(file, 'DELETE FROM AuditValues WHERE EntryId >= 5', 'DELETE FROM AuditEntries WHERE Id >= 5');
    const now = await check(file);
    assert.deepEqual([now.fault, now.entries, last?.id], [null, 4, 6]);
    // It goes on behind the entry that is the last one now, and the hash of the same number is another one
    assert.equal(add(file, item(), item())?.id, 6);
    const after = await check(file);
    assert.equal(after.fault, null);
    assert.notEqual(after.last?.hash, last?.hash);
});

test('the values of a client, of its machine and of an account may go behind a later ValuesErased about them', async (t) => {
    const erased = (type: string, id: number): Addition => about(type, id, 'ValuesErased', { entries: 2 });
    const file = history(t, about('Client', 7), about('User', 7), about('Client', 7), erased('Client', 7), about('Client', 7, 'Deleted'), erased('User', 7), item());
    // As the app does it: the triggers allow it
    withDb(file, (db) => execute(db, 'DELETE FROM AuditValues WHERE EntryId IN (1, 2, 3)'));
    const result = await check(file);
    assert.deepEqual([result.entries, result.erased, result.fault], [7, 3, null]);
    tamper(file, 'DELETE FROM AuditValues WHERE EntryId = 5');
    assert.deepEqual(await faultOf(file), { id: 5, kind: 'values-missing' });
    const machine = history(t, about('ClientMachine', 7), erased('ClientMachine', 7), about('ClientMachine', 7, 'Deleted'));
    withDb(machine, (db) => execute(db, ERASED));
    assert.deepEqual([(await check(machine)).erased, await faultOf(machine)], [1, null]);
});

test('the last ValuesErased about a client counts, not the first', async (t) => {
    const erased = about('Client', 7, 'ValuesErased');
    const file = history(t, about('Client', 7), erased, about('Client', 7), erased);
    withDb(file, (db) => execute(db, 'DELETE FROM AuditValues WHERE EntryId IN (1, 3)'));
    const result = await check(file);
    assert.deepEqual([result.entries, result.erased, result.fault], [4, 2, null]);
});

test('2,300 clients whose values were erased, read page by page when the file may be damaged', async (t) => {
    const file = signinDb(t), clients = Array.from({ length: 2_300 }, (_, i) => i + 1);
    withDb(file, (db) => {
        withImmediate(db, () => append(db, ALEX, AT, [...clients.map((id) => about('Client', id)), ...clients.map((id) => about('Client', id, 'ValuesErased'))]));
        execute(db, 'DELETE FROM AuditValues WHERE EntryId <= 2300');
    });
    const looked = (): Promise<HistoryCheck> => accessTo(file).readPaged((db) => checkHistory(db, null, { damaged: true }));
    assert.deepEqual([(await looked()).erased, (await looked()).fault], [2_300, null]);
    // The last one says nothing of the kind any more
    tamper(file, 'DELETE FROM AuditValues WHERE EntryId = 4600');
    assert.deepEqual((await looked()).fault, { id: 4_600, kind: 'values-missing' });
});

const ERASED = 'DELETE FROM AuditValues WHERE EntryId = 1';
for (const [name, entries, statements] of [
    ['an item', [item(7), about('InventoryItem', 7, 'ValuesErased')], [ERASED]],
    ['another client', [about('Client', 7), about('Client', 8, 'ValuesErased')], [ERASED]],
    ['an account with the number of the client', [about('Client', 7), about('User', 7, 'ValuesErased')], [ERASED]],
    ["a client's machine with the number of the client", [about('Client', 7), about('ClientMachine', 7, 'ValuesErased')], [ERASED]],
    ['no thing', [about(null, null), about(null, null, 'ValuesErased')], [ERASED]],
] as const)
    test(`ValuesErased about ${name} is no reason for missing values`, async (t) => {
        const file = history(t, ...entries);
        tamper(file, ...statements);
        assert.deepEqual(await faultOf(file), { id: 1, kind: 'values-missing' });
    });

/** Gives an entry another TakenFrom and makes the chain fit again from there on, as a restore writes it. */
function takenOver(file: At, id: number): void {
    tamper(file, SET(`TakenFrom = '{"id":1}'`, id));
    const names = 'Id, At, Batch, UserId, Username, Origin, ApiKeyId, ApiKeyName, Action, EntityType, EntityId, ValuesHash, TakenFrom'.split(', ');
    let before = '';
    for (const line of rows(file, 'SELECT * FROM AuditEntries ORDER BY Id')) {
        before = sha256(`${before}\n${JSON.stringify(names.map((name) => line[name]))}`);
        sql(file, 'UPDATE AuditEntries SET Hash = ? WHERE Id = ?', before, Number(line['Id']));
    }
}
test('entries taken over from other data: neither are their values erased by one of this data, nor do they erase any', async (t) => {
    for (const id of [1, 2]) {
        const file = history(t, about('Client', 7), about('Client', 7, 'ValuesErased'));
        takenOver(file, id);
        assert.equal(await faultOf(file), null);
        tamper(file, ERASED);
        assert.deepEqual(await faultOf(file), { id: 1, kind: 'values-missing' });
    }
});

/** Deletes the entries up to `last` as the app does: the entry, the row in AuditCuts, the deletion. */
function shorten(file: At, last: number, { entry: said = {}, row = {}, action = 'HistoryShortened', at = AT }: {
    entry?: object; row?: Partial<Record<'EntryId' | 'StartHash' | 'LastId' | 'LastHash' | 'Entries', string | number>>; action?: string; at?: Date;
} = {}): void {
    const [older] = rows(file, 'SELECT StartHash FROM AuditCuts ORDER BY Id LIMIT 1');
    const start = String(older?.['StartHash'] ?? entry(file, 1)['Hash']), hash = String(entry(file, last)['Hash']);
    const entries = Number(rows(file, 'SELECT count(*) AS n FROM AuditEntries WHERE Id <= ?', last)[0]!['n']);
    const by = withDb(file, (db) => withImmediate(db, () =>
        append(db, SERVER, at, [about(null, null, action, { cut: { startHash: start, lastId: last, lastHash: hash, entries, ...said } })])))!;
    const cut = { EntryId: by.id, StartHash: start, LastId: last, LastHash: hash, Entries: entries, ...row };
    sql(file, `INSERT INTO AuditCuts (${Object.keys(cut).join(', ')}, At) VALUES (?, ?, ?, ?, ?, 'x')`, ...Object.values(cut));
    sql(file, 'DELETE FROM AuditValues WHERE EntryId <= ?', last);
    sql(file, 'DELETE FROM AuditEntries WHERE Id <= ?', last);
}

test('a right cut is no fault, also a second one that takes the entry of the first; the history goes on', async (t) => {
    const file = history(t);
    shorten(file, 4);
    const one = await check(file);
    assert.deepEqual([one.entries, one.shortened, one.fault], [3, { entries: 4, at: AT_TEXT }, null]);
    add(file, item(), item());
    shorten(file, 8, { at: new Date('2027-01-01T00:00:00Z') });
    const two = await check(file);
    assert.deepEqual([two.entries, two.shortened, two.fault], [2, { entries: 8, at: '2027-01-01 00:00:00' }, null]);
    // Nothing but the entry of the cut is left
    shorten(file, 10);
    assert.deepEqual([(await check(file)).entries, await faultOf(file)], [1, null]);
});

type Wrong = Parameters<typeof shorten>[2];
for (const [name, wrong] of Object.entries({
    'its entry names another number': { entry: { lastId: 3 } }, 'its entry names another hash': { entry: { lastHash: 'x' } },
    'its entry names another start': { entry: { startHash: 'x' } }, 'its entry names another count': { entry: { entries: 3 } },
    'its row has another hash': { row: { LastHash: 'x' } }, 'its row has another start': { row: { StartHash: 'x' } }, 'its row has another count': { row: { Entries: 3 } },
    'its row names an entry about something else': { row: { EntryId: 6 } }, 'its row names no entry': { row: { EntryId: 99 } },
    'its entry is no HistoryShortened': { action: 'Updated' },
} satisfies Record<string, Wrong>))
    test(`a cut is a fault when ${name}`, async (t) => {
        const file = history(t);
        tamper(file);
        shorten(file, 4, wrong);
        const result = await check(file);
        assert.deepEqual([result.fault, result.shortened, result.entries], [{ id: 5, kind: 'cut' }, null, 0]);
    });

test('a cut without its entry, one after which too much is gone, and a changed entry of a cut are faults', async (t) => {
    const gone = (last: number): string[] => [`DELETE FROM AuditValues WHERE EntryId <= ${last}`, `DELETE FROM AuditEntries WHERE Id <= ${last}`];
    const planted = history(t);
    tamper(planted, "INSERT INTO AuditCuts (EntryId, StartHash, LastId, LastHash, Entries, At) SELECT 6, 'x', Id, Hash, 4, 'x' FROM AuditEntries WHERE Id = 4", ...gone(4));
    assert.deepEqual(await faultOf(planted), { id: 5, kind: 'cut' });

    const more = history(t);
    shorten(more, 3);
    tamper(more, ...gone(4));
    assert.deepEqual(await faultOf(more), { id: 5, kind: 'missing' });

    const all = history(t);
    shorten(all, 3);
    tamper(all, 'DELETE FROM AuditValues', 'DELETE FROM AuditEntries');
    assert.deepEqual(await faultOf(all), { id: 0, kind: 'cut' });

    // An entry taken over from other data tells of a cut there
    const other = history(t, item(), about(null, null, 'Updated'), item());
    const [first, second] = [entry(other, 1)['Hash'], entry(other, 2)['Hash']];
    add(other, about(null, null, 'HistoryShortened', { cut: { startHash: first, lastId: 2, lastHash: second, entries: 2 } }));
    tamper(other, `INSERT INTO AuditCuts (EntryId, StartHash, LastId, LastHash, Entries, At) VALUES (4, '${String(first)}', 2, '${String(second)}', 2, 'x')`, ...gone(2));
    assert.equal(await faultOf(other), null);
    tamper(other, SET("TakenFrom = '{}'", 4));
    assert.deepEqual(await faultOf(other), { id: 3, kind: 'cut' });

    // The entry of the cut is checked like every other one, and says nothing before that
    const changed = history(t);
    shorten(changed, 4);
    tamper(changed, SET("At = '2030-01-01 00:00:00'", 7));
    const result = await check(changed);
    assert.deepEqual([result.fault, result.shortened, result.entries], [{ id: 7, kind: 'changed' }, null, 2]);

    const broken = history(t);
    shorten(broken, 4);
    tamper(broken, "UPDATE AuditValues SET Data = '{' WHERE EntryId = 7");
    assert.deepEqual(await faultOf(broken), { id: 5, kind: 'cut' });
});

test('20,000 entries: with the event loop free in between, up to the last one, and given up on request', async (t) => {
    const file = signinDb(t);
    withDb(file, (db) => {
        for (let i = 0; i < 4; i++) withImmediate(db, () => append(db, ALEX, AT, Array.from({ length: 5_000 }, (_, n) => item(n + 1))));
    });
    let turns = 0;
    const timer = setInterval(() => turns++, 0);
    const result = await check(file);
    clearInterval(timer);
    assert.deepEqual([result.entries, result.last?.id, result.fault], [20_000, 20_000, null]);
    assert.ok(turns > 0);
    await assert.rejects(check(file, AbortSignal.abort()), { name: 'AbortError' });
    // At the end of a page, at the beginning of the next one, and the last of all
    for (const id of [20_000, 5_001, 5_000]) {
        tamper(file, SET('EntityId = 0', id));
        assert.deepEqual(await faultOf(file), { id, kind: 'changed' });
    }
});

function io(uid = 1000): CliIo & { readonly said: string[]; readonly errors: string[] } {
    const said: string[] = [], errors: string[] = [];
    return { said, errors, out: (text) => void said.push(text), err: (text) => void errors.push(text), uid: () => uid };
}

test('audit check: 0 without a fault, 1 with one, 2 for wrong use, and why a file cannot be checked', onlySqlite('with --db the command is about a file; postgres-history-note.test.ts has it without'), async (t) => {
    const file = history(t), good = io();
    shorten(file, 4);
    assert.equal(await auditCommand(['check', '--db', fileOf(file)], good), 0);
    assert.deepEqual(JSON.parse(good.said.join('')), await check(file));
    assert.deepEqual(good.errors, []);
    for (const args of [[], ['check'], ['check', '--db'], ['check', '--db', 'x.db'], ['check', '--db', fileOf(file), 'x'], ['repair', '--db', fileOf(file)], ['check', '-db', fileOf(file)],
        ...['', '0', '-1', '1.5', '1e3', 'x', '9007199254740993'].map((number) => ['check', '--db', fileOf(file), '--entry', number]),
        ['check', '--db', fileOf(file), '--entry'], ['check', '--db', fileOf(file), '-entry', '5'], ['check', '--db', fileOf(file), '--entry', '5', 'x']]) {
        const wrong = io();
        assert.equal(await auditCommand(args, wrong), 2, args.join(' '));
        assert.match(wrong.errors.join(''), /^usage: node server\.mjs audit check --db <absolute database file> \[--entry <number>\]/);
    }
    const noDatabase = join(folderOf(file), 'text.db'), older = signinDb(t);
    writeFileSync(noDatabase, 'not a database, but long enough to be read as one'.repeat(50));
    sql(older, 'DROP TABLE AuditCuts');
    for (const [path, why] of [[join(folderOf(file), 'none.db'), /is not a database file/], [folderOf(file), /is not a database file/],
        [noDatabase, /not a database/], [older, /no audit history, it is from an older version/]] as const) {
        const failed = io();
        assert.equal(await auditCommand(['check', '--db', fileOf(path)], failed), 1);
        assert.match(failed.errors.join(''), why);
        assert.deepEqual(failed.said, []);
    }
    // The folder belongs to whoever runs the tests; when that is root (CI in a container), it is given to nobody first
    if (process.getuid?.() === 0) chownSync(folderOf(file), 65534, 65534);
    const root = io(0);
    assert.equal(await auditCommand(['check', '--db', fileOf(file)], root), 2);
    assert.match(root.errors.join(''), /never as root/);
});

test('audit check as a program, on a backup: the file stays as it is', onlySqlite('the backup it checks is a SQLite file'), (t) => {
    const file = history(t), copy = join(folderOf(file), 'backup.db');
    withDb(file, (db) => db.prepare('VACUUM INTO ?').run(copy));
    const command = (): { status: number | null; fault: unknown } => {
        const { status, stdout, stderr } = spawnSync(process.execPath, [MAIN, 'audit', 'check', '--db', copy], { encoding: 'utf8', timeout: 60_000 });
        assert.equal(stderr, '');
        return { status, fault: (JSON.parse(stdout) as HistoryCheck).fault };
    };
    const before = fileHash(copy);
    assert.deepEqual(command(), { status: 0, fault: null });
    assert.equal(fileHash(copy), before);
    tamper(copy, SET("Action = 'Deleted'"));
    assert.deepEqual(command(), { status: 1, fault: { id: 3, kind: 'changed' } });
});

test('audit check --entry gives the hash of an earlier entry, to compare it with a noted one', async (t) => {
    const file = history(t), { args, env } = commandFor(file);
    const noted = (await check(file)).last!;
    const entryIn = async (number: number): Promise<unknown> => {
        const said = io();
        await auditCommand(['check', ...args, '--entry', String(number)], said, env);
        const { entry: found, ...rest } = JSON.parse(said.said.join('')) as HistoryCheck & { entry: unknown };
        assert.deepEqual(rest, await check(file));
        return found;
    };
    add(file, item(), item());
    assert.deepEqual(await entryIn(6), noted);
    assert.equal(await entryIn(9), null);
    // Deleted at the end of the keep time, the first one left, and the last one
    shorten(file, 4);
    assert.equal(await entryIn(4), null);
    for (const id of [5, 9]) assert.deepEqual(await entryIn(id), { id, hash: entry(file, id)['Hash'] });
    // Written anew as a whole
    tamper(file, 'DELETE FROM AuditCuts', 'DELETE FROM AuditValues', 'DELETE FROM AuditEntries');
    add(file, ...[1, 2, 3, 4, 5, 6, 7].map(item));
    assert.equal(await faultOf(file), null);
    assert.notDeepEqual(await entryIn(6), noted);
    // Behind a fault a hash proves nothing, also when it is still the noted one
    tamper(file, SET("Username = 'kim'", 5));
    assert.deepEqual([await entryIn(4), await entryIn(5), await entryIn(6)], [{ id: 4, hash: entry(file, 4)['Hash'] }, null, null]);
});

test('audit check opens the file read-only: also changes that are still in the -wal file stay there', onlySqlite('it is about the -wal file; postgres-history-note.test.ts has a connection that only reads'), async (t) => {
    const file = history(t), copy = join(folderOf(file), 'copy.db'), both = [copy, `${copy}-wal`];
    withDb(file, (db) => {
        withImmediate(db, () => append(db, ALEX, AT, [item()]));
        // As after a power cut. A connection that can write would move the -wal file into the database when it closes
        for (const end of ['', '-wal']) copyFileSync(`${fileOf(file)}${end}`, `${copy}${end}`);
    });
    const before = both.map(fileHash), said = io();
    assert.equal(await auditCommand(['check', '--db', copy], said), 0);
    assert.equal((JSON.parse(said.said.join('')) as HistoryCheck).entries, 7);
    assert.deepEqual(both.map(fileHash), before);
});

test('audit check sees one state of the database, while the app deletes the oldest entries', async (t) => {
    const file = signinDb(t), said = io(), { args, env } = commandFor(file);
    withDb(file, (db) => withImmediate(db, () => append(db, ALEX, AT, Array.from({ length: 2_500 }, () => item()))));
    // It gives way after the first 1,000 entries
    const running = auditCommand(['check', ...args], said, env);
    shorten(file, 1_500);
    assert.deepEqual(said.said, []);
    assert.equal(await running, 0);
    const { entries, shortened, fault } = JSON.parse(said.said.join('')) as HistoryCheck;
    assert.deepEqual([entries, shortened, fault], [2_500, null, null]);
    assert.deepEqual((await check(file)).shortened, { entries: 1_500, at: AT_TEXT });
});
