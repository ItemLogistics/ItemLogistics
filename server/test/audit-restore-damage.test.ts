// A restore when the audit history of the data in use is damaged, or that of the backup was made to take entries out of it
// (src/audit/carry.ts, #236): the first never stops a restore, which is the way out of it, and the second never loses an entry. Each
// case runs that step alone, on a prepared backup; the last three are whole restores.
import assert from 'node:assert/strict';
import { closeSync, copyFileSync, openSync, readSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { before, test, type TestContext } from 'node:test';
import { carryHistory } from '../src/audit/carry.ts';
import { append, SHORTENED } from '../src/audit/chain.ts';
import { migrate } from '../src/db/migrator.ts';
import { openDb, withImmediate } from '../src/db/sqlite.ts';
import { check, lines, on, OTHER_SERVER, recording, said, sound, SWITCH, type Line as Entry } from './audit-restore-helpers.ts';
import { change, damageTable, intact, value, type Line } from './restore-helpers.ts';
import { ALEX } from './stock-helpers.ts';

const OPEN = ['TR_AuditEntries_Update', 'TR_AuditEntries_Delete', 'TR_AuditValues_Update', 'TR_AuditValues_Delete'].map((name) => `DROP TRIGGER IF EXISTS ${name};`).join(' ');
const NO_HISTORY = `${OPEN} DELETE FROM AuditCuts; DELETE FROM AuditValues; DELETE FROM AuditEntries;`;
const LAST = '(SELECT max(Id) FROM AuditEntries)', MAX = Number.MAX_SAFE_INTEGER;

/** Enough entries for several pages. */
function fill(file: string): void {
    const db = openDb(file), data = { name: 'Drill', rows: [{ table: 'InventoryItems', id: 1, old: { Name: 'x'.repeat(200) }, new: { Name: 'y'.repeat(200) } }] };
    try {
        withImmediate(db, () => append(db, ALEX, new Date(), Array.from({ length: 200 }, () => ({ action: 'Updated', entityType: 'InventoryItem', entityId: 1, data }))));
    } finally {
        db.close();
    }
}

/** Deletes the first two entries as the history allows it: the row of the cut, and an entry at the end that says the same. */
function shorten(file: string): void {
    const [first, last] = lines(file), cut = { startHash: first!.hash, lastId: 2, lastHash: last!.hash, entries: 2 }, db = openDb(file);
    try {
        const said = withImmediate(db, () => append(db, ALEX, new Date(), [{ action: SHORTENED, entityType: null, entityId: null, data: { name: null, rows: [], cut } }]))!;
        db.exec(`${OPEN} DELETE FROM AuditValues WHERE EntryId <= 2; DELETE FROM AuditEntries WHERE Id <= 2`);
        db.prepare("INSERT INTO AuditCuts (EntryId, StartHash, LastId, LastHash, Entries, At) VALUES (?, ?, 2, ?, 2, '2026-12-15 12:00:00')").run(said.id, cut.startHash, cut.lastHash);
    } finally {
        db.close();
    }
}

/** Overwrites the third leaf page of a table from the end, or another one, with nonsense or with the one before it. */
function damageLeaf(file: string, table: string, how: 'nonsense' | 'twice', back = 2): void {
    value(file, 'PRAGMA wal_checkpoint(TRUNCATE)');
    const page = (skip: number): number => Number(value(file, `SELECT pageno FROM dbstat WHERE name = '${table}' AND pagetype = 'leaf' ORDER BY path DESC LIMIT 1 OFFSET ${skip}`));
    const size = Number(value(file, 'PRAGMA page_size')), bytes = Buffer.alloc(size, 0xab), fd = openSync(file, 'r+');
    try {
        if (how === 'twice') readSync(fd, bytes, 0, size, (page(back + 1) - 1) * size);
        writeSync(fd, bytes, 0, size, (page(back) - 1) * size);
    } finally {
        closeSync(fd);
    }
}

/** An entry without its time, which no statement can write: the column is one that may be empty for as long. */
function withoutTime(file: string): void {
    const db = new DatabaseSync(file, { defensive: false });
    try {
        const allow = (from: string, to: string): void => db.exec(`PRAGMA writable_schema = ON;
            UPDATE sqlite_schema SET sql = replace(sql, '${from}', '${to}') WHERE name = 'AuditEntries'; PRAGMA writable_schema = RESET;`);
        allow('"At" TEXT NOT NULL', '"At" TEXT NULL');
        db.exec(`DROP TRIGGER TR_AuditEntries_Update; UPDATE AuditEntries SET At = NULL WHERE Id = ${LAST}`);
        allow('"At" TEXT NULL', '"At" TEXT NOT NULL');
    } finally {
        db.close();
    }
}

const EARLY = "DROP TRIGGER IF EXISTS TR_AuditValues_Update; UPDATE AuditValues SET Data = replace(Data, 'A', 'Q') WHERE EntryId = 3;", LATER = EARLY.replace("'A', 'Q') WHERE EntryId = 3", "'y', 'Q') WHERE EntryId = 20");
const KINDS = ['older', 'empty', 'went-on', 'foreign', 'newer'] as const;
/** What the entry of the restore says for a backup of each kind: what became of the history, and the first fault of that of the data in use. */
type Expected = Readonly<Record<Kind, string>>;
const each = (older: string, wentOn: string, foreign: string, newer: string): Expected => ({ older, empty: older, 'went-on': wentOn, foreign, newer });
const always = (what: string): Expected => each(what, what, what, what);

const DAMAGES: Readonly<Record<string, readonly [(file: string) => void, Expected]>> = {
    'no damage': [() => {}, each('current', 'joined', 'joined', 'backup')],
    'values with the number of the next entry': [(file) => change(file, `INSERT INTO AuditValues (EntryId, Data) VALUES (${LAST} + 1, '{}')`),
        each('current missing', 'joined missing', 'joined missing', 'backup missing')],
    'the last entry deleted, its values not': [(file) => change(file, `${OPEN} DELETE FROM AuditEntries WHERE Id = ${LAST}`),
        each('current missing', 'joined missing', 'joined missing', 'backup missing')],
    'values with a number no program can read': [(file) => change(file, "INSERT INTO AuditValues (EntryId, Data) VALUES (9223372036854775807, '{}')"),
        each('current missing', 'joined missing', 'joined missing', 'backup missing')],
    'all entries deleted, their values not': [(file) => change(file, `${OPEN} DELETE FROM AuditEntries`), always('backup missing')],
    'a last entry with a number behind which there is none': [(file) => change(file, `${OPEN} UPDATE AuditEntries SET Id = 9223372036854775807 WHERE Id = ${LAST}`),
        always('joined missing')],
    'a last entry with a number behind which there is one': [(file) => change(file, `${OPEN} UPDATE AuditEntries SET Id = ${MAX - 1} WHERE Id = ${LAST}`), always('joined missing')],
    'a last entry with a high number': [(file) => change(file, `${OPEN} UPDATE AuditEntries SET Id = ${2 ** 41} WHERE Id = ${LAST}`),
        each('current', 'joined missing', 'joined missing', 'joined missing')],
    'numbers that are none': [(file) => change(file, `${OPEN} UPDATE AuditEntries SET EntityId = 1e300 WHERE Id = ${LAST}; DROP TRIGGER TR_AuditCuts_Insert;
        INSERT INTO AuditCuts (Id, EntryId, StartHash, LastId, LastHash, Entries, At) VALUES (9223372036854775807, 1.5, 'x', 0, 'x', 1, 'x')`), each('current', 'joined cut', 'joined cut', 'joined cut')],
    'an early fault, and a page of the entries behind it': [(file) => (change(file, EARLY), damageLeaf(file, 'AuditEntries', 'nonsense')), always('lost values-changed')],
    'an early fault, and a page of the values behind it': [(file) => (change(file, EARLY), damageLeaf(file, 'AuditValues', 'nonsense')), always('lost values-changed')],
    'a fault behind the entries of two deleted clients, and a page before the second one was deleted': [(file) => (change(file, LATER), damageLeaf(file, 'AuditEntries', 'nonsense')),
        always('lost values-changed')],
    'an early fault, and the page of the entry that says that older ones were deleted': [(file) => (shorten(file), change(file, EARLY), damageLeaf(file, 'AuditEntries', 'nonsense', 0)),
        always('lost values-changed')],
    'a page of the entries': [(file) => damageLeaf(file, 'AuditEntries', 'nonsense'), always('lost')],
    'entries that come twice': [(file) => damageLeaf(file, 'AuditEntries', 'twice'), each('lost changed', 'joined changed', 'joined changed', 'backup changed')],
    'an entry without its time': [withoutTime, always('lost changed')],
    'the first page of the values': [(file) => damageTable(file, 'AuditValues'), always('lost')],
    'the page of the cuts': [(file) => damageTable(file, 'AuditCuts'), always('lost')],
    'an early fault, and the page of the cuts': [(file) => (change(file, EARLY), damageTable(file, 'AuditCuts')), always('lost values-changed')],
    'an early fault, and the page of the cuts when older entries were deleted': [(file) => (shorten(file), change(file, EARLY), damageTable(file, 'AuditCuts')), always('lost')],
    'the indexes, but no entry': [(file) => ['IX_AuditEntries_At', 'IX_AuditEntries_EntityType_EntityId_At', 'IX_AuditEntries_Erased', 'IX_AuditEntries_UserId_At']
        .forEach((index) => damageTable(file, index)), each('current', 'joined', 'joined', 'backup')],
};

/** Faults inside a history that stays as it is, which are still there to be found. */
const STAYS: Readonly<Record<string, string>> = { 'numbers that are none': 'cut', 'a last entry with a high number': 'missing' };

type Kind = (typeof KINDS)[number];
let files: Record<Kind | 'live', string>, screws: number;
/** The data in use with a history of several pages, a client deleted at its start and one at its end, and a backup of each kind. */
before(async (t) => {
    const s = await recording(t as TestContext), foreign = s.backup(`${NO_HISTORY} ${OTHER_SERVER}`);
    await on(foreign).rename(s.screws, 'Cable');
    await s.rename(s.screws, 'A');
    await s.forget(await s.client('Ann'));
    const older = s.backup(), empty = s.backup(NO_HISTORY), wentOn = s.again(older);
    await on(wentOn).rename(s.screws, 'There');
    const bea = await s.client('Bea');
    fill(s.live);
    await s.forget(bea);
    await s.rename(s.screws, 'B');
    const newer = s.backup();
    await on(newer).rename(s.screws, 'C');
    screws = s.screws;
    files = { live: s.backup(), older, empty, 'went-on': wentOn, foreign, newer };
});
let count = 0;
/** The files of one case: the data in use, and a backup of this kind. */
function made(kind: Kind): { readonly live: string; readonly upload: string } {
    const own = ['live', 'upload'].map((name) => join(dirname(files.live), `${name}-${count}.db`)) as [string, string];
    count++;
    copyFileSync(files.live, own[0]);
    copyFileSync(files[kind], own[1]);
    return { live: own[0], upload: own[1] };
}
/** Prepares the backup as a restore does and takes the history over into it; the lines of the log. */
async function carry(live: string, upload: string): Promise<Line[]> {
    assert.equal(migrate(upload, { mode: 'restore', log: () => {} }), 0);
    const logged: Line[] = [], copy = openDb(upload, { untrusted: true });
    try {
        await carryHistory(copy, live, { who: ALEX, version: '1.0' }, (level, msg, fields) => void logged.push({ level, msg, ...fields }));
        return logged;
    } finally {
        copy.close();
    }
}

test('no damage to the history of the data in use stops a restore, whatever backup it is, and each is named', async (t) => {
    for (const [name, [damage, expected]] of Object.entries(DAMAGES)) for (const kind of KINDS) await t.test(`${name}: ${kind}`, async () => {
        const { live, upload } = made(kind);
        damage(live);
        const logged = (await carry(live, upload)).findLast((line) => line['event'] === 'restore-history')!;
        const { history, fault, note } = said(upload)!;
        assert.equal([history, ...(fault === undefined ? [] : [fault])].join(' '), expected[kind]);
        assert.equal(note !== undefined, history === 'lost' || history === 'joined');
        assert.deepEqual([logged.level, logged['history'], logged['fault']], [fault === undefined ? 'info' : 'warn', history, fault]);
        // The site can be used again
        await on(upload).rename(screws, 'Goes on');
        assert.equal(lines(upload).at(-1)!.action, 'Updated');
        // In the usual case only values without an entry go; another fault stays to be found
        assert.equal((await check(upload)).fault?.kind, history === 'current' ? STAYS[name] : undefined);
        intact(upload);
    });
});

/** Backups of the same data and of other data that somebody changed; each with the kinds that nothing can be added to. */
const FORGED: Readonly<Record<string, readonly [sql: string, kinds: readonly Kind[]]>> = {
    'values where the next entries go': [`INSERT INTO AuditValues (EntryId, Data) VALUES (${LAST} + 1, '{}'), (${LAST} + 2, '{}'), (9000000, '{}')`, []],
    'its entries changed under their old hash': [`${OPEN} UPDATE AuditEntries SET Username = 'x', Action = 'Nothing' WHERE Id > 1`, []],
    'its values changed': [`${OPEN} UPDATE AuditValues SET Data = '{}'`, []],
    'its entries said to be taken over from this server': [`${OPEN} UPDATE AuditEntries SET TakenFrom = Id || ':' || Hash, Action = 'Nothing'`, []],
    'its values gone': [`${OPEN} DELETE FROM AuditValues`, []],
    'a cut that says it all was deleted': [`${OPEN} DROP TRIGGER TR_AuditCuts_Insert; INSERT INTO AuditCuts (EntryId, StartHash, LastId, LastHash, Entries, At)
        SELECT 1.5, Hash, 9000000, 'x', 9000000, 'x' FROM AuditEntries WHERE Id = 1`, []],
    'numbers left for the entry of the restore only': [`${OPEN} DELETE FROM AuditValues WHERE EntryId = ${LAST}; UPDATE AuditEntries SET Id = ${MAX - 2} WHERE Id = ${LAST}`, ['went-on', 'foreign']],
    'no number left': [`${OPEN} UPDATE AuditEntries SET Id = 9223372036854775807 WHERE Id = ${LAST}`, ['went-on', 'foreign', 'newer']],
};

test('no backup that was changed by hand takes an entry out of the history of the data in use', async (t) => {
    /** Every entry by where it was first written, with what stays of it when it is taken over */
    const told = (all: readonly Entry[]): string[] => all.map(({ id, hash, from, at, user, action, type, data }) =>
        JSON.stringify([from?.split(' ').at(-1) ?? `${id}:${hash}`, at, user, action, type, type === 'Client' || type === 'User' ? null : data]));
    for (const [name, [sql, refused]] of Object.entries(FORGED)) for (const kind of ['went-on', 'foreign', 'newer'] as const) await t.test(`${name}: ${kind}`, async () => {
        const { live, upload } = made(kind), old = lines(live);
        change(upload, sql);
        if (refused.includes(kind)) await assert.rejects(carry(live, upload), /no numbers left|too large/);
        else {
            await carry(live, upload);
            const after = new Set(told(lines(upload)));
            assert.deepEqual(told(old).filter((one) => !after.has(one)), []);
            assert.notEqual(said(upload)!['history'], 'lost');
            await on(upload).rename(screws, 'Goes on');
            intact(upload);
        }
        assert.deepEqual(lines(live), old);
        assert.equal((await check(live)).fault, null);
    });
});

test('damage to the data in use does not hide that the error comes from the backup: the restore is refused', async () => {
    const { live, upload } = made('went-on');
    DAMAGES['numbers that are none']![0](live);
    change(upload, FORGED['numbers left for the entry of the restore only']![0]);
    const old = lines(live);
    await assert.rejects(carry(live, upload), /no numbers left/);
    assert.deepEqual(lines(live), old);
});

test('the module is off and only values are left of the history: no entry is written, but the log names the fault', async () => {
    const { live, upload } = made('empty');
    DAMAGES['all entries deleted, their values not']![0](live);
    change(upload, `UPDATE AppSettings SET Value = 'false' WHERE Key = '${SWITCH}'`);
    const found = (await check(live)).fault!, logged = (await carry(live, upload)).find((line) => line['event'] === 'restore-history');
    assert.deepEqual([logged?.level, logged?.['history'], logged?.['fault'], logged?.['faultAt']], ['warn', 'backup', found.kind, found.id]);
    assert.deepEqual(lines(upload), []);
});

test('an entry about a client whose number is none, without its values: named on either side, and no restore stops', async () => {
    const strange = (file: string): void => {
        const db = openDb(file);
        try {
            withImmediate(db, () => append(db, ALEX, new Date(), [{ action: 'Updated', entityType: 'Client', entityId: 1e300, data: { name: null, rows: [] } }]));
            db.exec(`${OPEN} DELETE FROM AuditValues WHERE EntryId = ${LAST}`);
        } finally {
            db.close();
        }
    };
    for (const side of ['live', 'upload'] as const) {
        const files = made('went-on');
        strange(files[side]);
        const { id, kind } = (await check(files[side])).fault!;
        assert.equal(kind, 'values-missing');
        await carry(files.live, files.upload);
        const { history, fault, faultAt, backupFault, backupFaultAt } = said(files.upload)!;
        assert.deepEqual([history, fault, faultAt, backupFault, backupFaultAt], ['joined', ...(side === 'live' ? [kind, id, undefined, undefined] : [undefined, undefined, kind, id])]);
    }
});

test('high numbers that a backup brought: the entries since the own backup stay as they are at every later restore', async (t) => {
    const s = await recording(t);
    await s.rename(s.screws, 'A');
    const other = s.backup(`${OTHER_SERVER}; ${OPEN} UPDATE AuditEntries SET Id = ${2 ** 41} WHERE Id = ${LAST}; UPDATE AuditValues SET EntryId = ${2 ** 41} WHERE EntryId = 3`);
    await s.rename(s.screws, 'B');
    assert.equal(await s.restore(other), null);
    assert.equal(said(s.live)!['history'], 'joined');
    for (const name of ['Ann', 'Bea']) {
        const own = s.backup();
        await s.client(name);
        await s.rename(s.screws, name);
        const old = lines(s.live);
        assert.ok(old.at(-1)!.id > 2 ** 41);
        assert.equal(await s.restore(own), null);
        assert.deepEqual([said(s.live)!['history'], said(s.live)!['takenOver']], ['current', 2]);
        assert.deepEqual(lines(s.live).slice(0, -1), old);
    }
});

test('a broken page behind an early fault: the server is restored from its own backup', async (t) => {
    const s = await recording(t);
    await s.rename(s.screws, 'A');
    const upload = s.backup();
    fill(s.live);
    change(s.live, EARLY);
    damageLeaf(s.live, 'AuditEntries', 'nonsense');
    assert.equal(await s.restore(upload), null, JSON.stringify(s.lines.filter((l) => l.level !== 'info')));
    const { history, fault, faultAt } = said(s.live)!;
    assert.deepEqual([history, fault, faultAt], ['lost', 'values-changed', 3]);
    await s.rename(s.screws, 'Goes on');
    await sound(s.live, 5);
});

test('the last entry deleted by hand, but not its values, so that no change can be saved: after a restore it can', async (t) => {
    const s = await recording(t);
    await s.rename(s.screws, 'A');
    const upload = s.backup();
    for (const name of ['B', 'C']) await s.rename(s.screws, name);
    change(s.live, 'DROP TRIGGER TR_AuditEntries_Delete; DELETE FROM AuditEntries WHERE Id = 5');
    await assert.rejects(s.rename(s.screws, 'D'), /only added to/);
    const fault = (await check(s.live)).fault!;
    assert.equal(await s.restore(upload), null, JSON.stringify(s.lines.filter((l) => l.level !== 'info')));
    assert.deepEqual(said(s.live), { backupUntil: lines(s.live)[2]!.at, history: 'current', takenOver: 1, fault: fault.kind, faultAt: fault.id });
    assert.equal(s.event('restore-history')!.level, 'warn');
    await s.rename(s.screws, 'D');
    await sound(s.live, 6);
});
