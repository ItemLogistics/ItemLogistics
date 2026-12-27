// The note of the last entry of the audit history beside the database (src/audit/head-note.ts, #236): an end that was cut off, an
// older database put back by hand and a rollback leave the entry HistoryGap; a restore in the app and the end of the keep time do not.
// Runs on both databases: a restore, a copy by hand and the command with --db are about a file
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { append, headOf, SHORTENED } from '../src/audit/chain.ts';
import { auditCommand } from '../src/audit/cli.ts';
import { HEAD_NOTE, HEAD_NOTE_TEMP, noteText, readNote } from '../src/db/audit-head-file.ts';
import { HeadKeeper } from '../src/audit/head-note.ts';
import { SERVER } from '../src/audit/who.ts';
import { REPAIRED_KEY } from '../src/db/audit-guard.ts';
import { migrate } from '../src/db/migrator.ts';
import { placeAt, placeText } from '../src/db/place.ts';
import { openParts } from '../src/start-parts.ts';
import { accessTo, execute, fileOf, folderOf, onlySqlite, POSTGRES, type At } from './any-db.ts';
import { actions, inOne, lines, NO_HISTORY, OTHER_SERVER, recording, said, sound, tamper } from './audit-restore-helpers.ts';
import { until } from './notify-helpers.ts';
import { change, damageTable, value, type Line } from './restore-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

const head = (file: At) => inOne(file, headOf)!;
/** What a note says of the database it is about. */
const ABOUT = (at: At): object => (POSTGRES ? { file: 'PostgreSQL', place: placeText(placeAt(at)) } : { file: basename(fileOf(at)) });
const cutOff = (file: At, after: number): void =>
    tamper(file, `DELETE FROM AuditValues WHERE EntryId > ${after}; DELETE FROM AuditEntries WHERE Id > ${after}`);

/** A site with six entries, whose last one is noted. */
async function noted(t: TestContext) {
    const s = await recording(t), log: Line[] = [];
    for (const name of ['A', 'B', 'C', 'D']) await s.rename(s.screws, name);
    const keeper = (): HeadKeeper => new HeadKeeper(accessTo(s.live), '1.0', (level, msg, fields = {}) => void log.push({ level, msg, ...fields }));
    await keeper().keep();
    assert.deepEqual([head(s.live).id, readNote(s.live, s.folder)?.id, log], [6, 6, []]);
    const note = join(s.folder, HEAD_NOTE);
    return { ...s, note, log, keeper, warnings: () => log.filter((l) => l.level !== 'info').map((l) => l['event']) };
}
const isNoted = (at: At): void => assert.deepEqual([readNote(at, folderOf(at))?.id, readNote(at, folderOf(at))?.hash], [head(at).id, head(at).hash]);
const gaps = (file: At) => lines(file).filter((line) => line.action === 'HistoryGap');

test('the note says which history, which entry and when, and only a new entry changes it', async (t) => {
    const s = await noted(t);
    const last = lines(s.live).at(-1)!, before = statSync(s.note);
    assert.deepEqual(JSON.parse(readFileSync(s.note, 'utf8')), { ...ABOUT(s.live), startHash: lines(s.live)[0]!.hash, id: 6, hash: last.hash, at: last.at });
    assert.equal(before.mode & 0o777, 0o600);
    await s.keeper().atStart();
    await s.keeper().keep();
    s.keeper().keepNow();
    assert.equal(statSync(s.note).ino, before.ino);
    await s.rename(s.screws, 'E');
    s.keeper().keepNow();
    isNoted(s.live);
    assert.deepEqual([existsSync(join(s.folder, HEAD_NOTE_TEMP)), s.log, gaps(s.live)], [false, [], []]);
    s.keeper().logHead();
    assert.deepEqual(s.log, [{ level: 'info', msg: 'the last entry of the audit history', event: 'audit-head', id: 7, hash: head(s.live).hash }]);
});

test('an end that was cut off is an entry and a warning, once', async (t) => {
    const s = await noted(t);
    const before = readNote(s.live, s.folder)!;
    cutOff(s.live, 4);
    // The check of the chain finds nothing
    await sound(s.live, 4);
    // It does not go away while the server stops, and not behind new entries with the same numbers
    s.keeper().keepNow();
    assert.deepEqual(readNote(s.live, s.folder), before);
    await s.rename(s.screws, 'E');
    const last = head(s.live);
    await s.keeper().atStart();
    const [gap] = gaps(s.live);
    assert.deepEqual([gap?.type, gap?.about, gap?.origin, gap?.user, gap?.data.values], ['Server', null, 'server', null,
        { expected: 6, expectedHash: before.hash, expectedAt: before.at, last: 5, lastHash: last.hash }]);
    assert.deepEqual(s.log.map(({ level, event, expected, last: here }) => [level, event, expected, here]), [['warn', 'audit-gap', 6, 5]]);
    await s.keeper().keep();
    await s.keeper().keep();
    assert.deepEqual([gaps(s.live).length, s.warnings()], [1, ['audit-gap']]);
    isNoted(s.live);
    await sound(s.live, 6);
    // Written anew with as many entries and more
    cutOff(s.live, 3);
    for (const name of ['F', 'G', 'H', 'I']) await s.rename(s.screws, name);
    await s.keeper().keep();
    assert.deepEqual(gaps(s.live).map((line) => [line.data.values!['expected'], line.data.values!['last']]), [[6, 7]]);
});

test('a history that is gone altogether begins anew, with what was expected', async (t) => {
    const s = await noted(t);
    tamper(s.live, 'DELETE FROM AuditValues; DELETE FROM AuditEntries');
    await Promise.all([s.keeper().keep(), s.keeper().keep()]);
    assert.deepEqual([actions(lines(s.live)), gaps(s.live)[0]!.data.values!['last']], [['HistoryStarted', 'HistoryGap'], 0]);
    isNoted(s.live);
    await sound(s.live, 2);
});

test('without a note, or with a broken one, the log says so and a new one is made', async (t) => {
    const s = await noted(t);
    unlinkSync(s.note);
    const first = s.keeper();
    await first.atStart();
    await first.keep();
    assert.deepEqual(s.log.map(({ level, event, note }) => [level, event, note]), [['warn', 'audit-note', 'missing']]);
    isNoted(s.live);
    for (const text of ['', '{', 'null', '[]', '{"id":6}', 'x'.repeat(5_000), readFileSync(s.note, 'utf8').replace('"id": 6', '"id": -6')]) {
        s.log.length = 0;
        writeFileSync(s.note, text);
        const keeper = s.keeper();
        await keeper.atStart();
        await keeper.keep();
        assert.deepEqual(s.warnings(), ['audit-note'], text.slice(0, 20));
        isNoted(s.live);
    }
    assert.deepEqual(gaps(s.live), []);
});

test('a note of another history', async (t) => {
    const s = await noted(t), other = await noted(t);
    writeFileSync(s.note, noteText({ ...readNote(other.live, other.folder)!, ...ABOUT(s.live) }));
    await s.keeper().atStart();
    assert.deepEqual([gaps(s.live)[0]?.data.values!['expectedHash'], gaps(s.live)[0]?.data.values!['last']], [head(other.live).hash, 6]);
});

test('a note that cannot be written is one warning, and what is missing is recorded once', async (t) => {
    const s = await noted(t), keeper = s.keeper();
    cutOff(s.live, 4);
    mkdirSync(join(s.folder, HEAD_NOTE_TEMP));
    for (let i = 0; i < 3; i++) await keeper.keep();
    assert.deepEqual([gaps(s.live).length, s.warnings(), readNote(s.live, s.folder)?.id], [1, ['audit-gap', 'audit-note'], 6]);
    // One that cannot be read either is one line more, not two in each minute
    writeFileSync(s.note, 'x');
    for (let i = 0; i < 4; i++) await keeper.keep();
    assert.deepEqual(s.warnings(), ['audit-gap', 'audit-note', 'audit-note']);
    // Once a note was written, the next trouble is said again
    rmdirSync(join(s.folder, HEAD_NOTE_TEMP));
    await keeper.keep();
    isNoted(s.live);
    writeFileSync(s.note, 'x');
    await keeper.keep();
    assert.deepEqual([gaps(s.live).length, s.warnings().length], [1, 4]);
    isNoted(s.live);
});

test('a gap that is recorded, but whose next note was not written, is known also after a restore took it over', onlySqlite('a restore puts a SQLite file back'), async (t) => {
    const s = await noted(t);
    cutOff(s.live, 4);
    mkdirSync(join(s.folder, HEAD_NOTE_TEMP));
    await s.keeper().keep();
    rmdirSync(join(s.folder, HEAD_NOTE_TEMP));
    assert.equal(await s.restore(s.backup(`${NO_HISTORY} ${OTHER_SERVER}`)), null);
    assert.equal(said(s.live)!['history'], 'joined');
    assert.notEqual(gaps(s.live)[0]!.from, null);
    await s.keeper().keep();
    assert.equal(gaps(s.live).length, 1);
    isNoted(s.live);
});

test('the name of a backup set goes when the noted entry is there after all', async (t) => {
    const s = await noted(t), before = readNote(s.live, s.folder)!;
    writeFileSync(s.note, noteText({ ...before, backupSet: 'a set' }));
    await s.keeper().keep();
    assert.deepEqual([readNote(s.live, s.folder), gaps(s.live)], [before, []]);
});

test('a note about another database file of the folder stays, and nothing is said of this one but a warning', onlySqlite('another file in the same folder; postgres-history-note.test.ts has another address'), async (t) => {
    const s = await noted(t), copy = join(s.folder, 'copy.db'), before = readFileSync(s.note, 'utf8');
    copyFileSync(s.backup(), copy);
    cutOff(copy, 3);
    const log: Line[] = [], other = new HeadKeeper(accessTo(copy), '1.0', (level, msg, fields = {}) => void log.push({ level, msg, ...fields }));
    await other.atStart();
    for (let i = 0; i < 3; i++) {
        await other.keep();
        await s.keeper().keep();
    }
    other.keepNow();
    assert.deepEqual([lines(copy).length, gaps(s.live), s.log, readFileSync(s.note, 'utf8')], [3, [], [], before]);
    assert.deepEqual(log.map(({ level, event, note, file }) => [level, event, note, file]), [['warn', 'audit-note', 'other-file', basename(fileOf(s.live))]]);
    // A file that was renamed is still the one the note is about
    writeFileSync(s.note, before.replace(basename(fileOf(s.live)), 'old.db'));
    await s.keeper().keep();
    assert.deepEqual([s.log, readFileSync(s.note, 'utf8')], [[], before]);
    writeFileSync(s.note, before.replace(basename(fileOf(s.live)), 'old.db'));
    cutOff(s.live, 5);
    await s.keeper().keep();
    assert.equal(gaps(s.live).length, 1);
    isNoted(s.live);
});

test('every minute a new entry is noted, once a day it is in the log, until the end', async (t) => {
    const s = await noted(t), keeper = s.keeper();
    const logged = (): number => s.log.filter((l) => l['event'] === 'audit-head').length;
    const end = keeper.schedule({ everyMs: 20, dayMs: 30 });
    t.after(end);
    await s.rename(s.screws, 'E');
    await until(() => readNote(s.live, s.folder)?.id === 7 && logged() >= 2);
    end();
    await keeper.keep();
    const before = logged();
    await s.rename(s.screws, 'F');
    await pause(200);
    assert.deepEqual([readNote(s.live, s.folder)?.id, logged()], [7, before]);
    // Calls at the same time share one comparison
    assert.equal(keeper.keep(), keeper.keep());
    await keeper.keep();
});

test('while the module is off nothing is recorded or logged, and a gap waits until it is on', async (t) => {
    const s = await noted(t);
    await s.module('false');
    await s.keeper().keep();
    isNoted(s.live);
    const before = readNote(s.live, s.folder);
    cutOff(s.live, 3);
    for (const work of [() => s.keeper().atStart(), () => s.keeper().keep(), async () => s.keeper().keepNow(), async () => s.keeper().logHead()]) await work();
    assert.deepEqual([lines(s.live).length, s.log, readNote(s.live, s.folder)], [3, [], before]);
    await s.module();
    await s.keeper().keep();
    assert.deepEqual([gaps(s.live)[0]?.data.values!['expected'], s.warnings()], [7, ['audit-gap']]);
    isNoted(s.live);
    // The same for a note that cannot be read, is missing, or cannot be written
    await s.module('false');
    s.log.length = 0;
    const all = async (keeper = s.keeper()): Promise<HeadKeeper> => {
        await keeper.atStart();
        await keeper.keep();
        keeper.keepNow();
        return keeper;
    };
    writeFileSync(s.note, 'x');
    const keeper = await all();
    assert.deepEqual([s.log, readFileSync(s.note, 'utf8')], [[], 'x']);
    await s.module();
    await keeper.keep();
    assert.deepEqual(s.warnings(), ['audit-note']);
    isNoted(s.live);
    await s.module('false');
    s.log.length = 0;
    mkdirSync(join(s.folder, HEAD_NOTE_TEMP));
    await all();
    unlinkSync(s.note);
    await all();
    assert.deepEqual(s.log, []);
});

test('a new installation without an entry logs nothing about a missing note', async (t) => {
    const s = await noted(t);
    tamper(s.live, 'DELETE FROM AuditValues; DELETE FROM AuditEntries');
    unlinkSync(s.note);
    await s.keeper().atStart();
    await s.keeper().keep();
    assert.deepEqual([s.log, existsSync(s.note)], [[], false]);
});

/** Deletes the entries up to this number, as the end of the keep time does; said: how many the entry of it names. */
const shorten = (file: At, last: number, said = last): void => inOne(file, (db) => {
    const one = (sql: string): string => String(Object.values(db.prepare(sql).get()!)[0]);
    const cut = { startHash: one('SELECT Hash FROM AuditEntries WHERE Id = 1'), lastId: last, lastHash: one(`SELECT Hash FROM AuditEntries WHERE Id = ${last}`), entries: said };
    const { id } = append(db, SERVER, new Date(), [{ action: SHORTENED, entityType: null, entityId: null, data: { cut } }])!;
    db.prepare("INSERT INTO AuditCuts (EntryId, StartHash, LastId, LastHash, Entries, At) VALUES (?, ?, ?, ?, ?, 'x')").run(id, cut.startHash, last, cut.lastHash, last);
    execute(db, `DELETE FROM AuditValues WHERE EntryId <= ${last}; DELETE FROM AuditEntries WHERE Id <= ${last}`);
});

test('a noted entry that went at the end of the keep time is no gap, one that a made-up cut covers is', async (t) => {
    for (const [last, said, missing] of [[6, 6, 0], [7, 7, 0], [6, 5, 1]] as const) {
        const s = await noted(t);
        await s.rename(s.screws, 'E');
        shorten(s.live, last, said);
        await s.keeper().keep();
        assert.deepEqual([gaps(s.live).length, s.warnings()], missing === 0 ? [0, []] : [1, ['audit-gap']], `${last}, ${said}`);
        isNoted(s.live);
    }
    // A right cut, but of another history, or with another entry of this number
    for (const wrong of [{ startHash: '0'.repeat(64) }, { hash: '0'.repeat(64) }]) {
        const s = await noted(t);
        shorten(s.live, 6);
        writeFileSync(s.note, noteText({ ...readNote(s.live, s.folder)!, ...wrong }));
        await s.keeper().keep();
        assert.equal(gaps(s.live).length, 1);
    }
});

test('after a restore the note goes on: the noted entry stayed or was taken over; only a history that was lost is a gap', onlySqlite('a restore puts a SQLite file back'), async (t) => {
    const cases: [string, number, (s: Awaited<ReturnType<typeof noted>>, early: string) => string][] = [
        ['current', 0, (_, early) => early],
        ['current', 0, (s) => s.backup(NO_HISTORY)],
        ['joined', 0, (s) => s.backup(`${NO_HISTORY} ${OTHER_SERVER}`)],
        ['lost', 1, (s, early) => {
            damageTable(fileOf(s.live), 'AuditEntries');
            return early;
        }],
    ];
    for (const [way, missing, make] of cases) {
        const s = await recording(t), early = s.backup();
        for (const name of ['A', 'B']) await s.rename(s.screws, name);
        const keeper = new HeadKeeper(accessTo(s.live), '1.0', () => {});
        await keeper.keep();
        assert.equal(readNote(s.live, s.folder)?.id, 4);
        const file = make(s as never, early);
        assert.equal(await s.restore(file), null, JSON.stringify(s.lines.filter((l) => l.level !== 'info')));
        assert.equal(said(s.live)!['history'], way);
        await keeper.keep();
        assert.equal(gaps(s.live).length, missing, way);
        isNoted(s.live);
    }
    // The backup has all entries of the data in use and more
    const s = await noted(t);
    await s.rename(s.screws, 'E');
    const more = s.backup();
    cutOff(s.live, 6);
    assert.equal(await s.restore(more), null);
    assert.equal(said(s.live)!['history'], 'backup');
    await s.keeper().keep();
    assert.deepEqual(gaps(s.live), []);
    // Twice without a note in between: the entry has its first number behind the newer one
    const twice = await noted(t), foreign = `${NO_HISTORY} ${OTHER_SERVER}`;
    const [one, two] = [twice.backup(foreign), twice.backup(foreign.replace('2020', '2021'))];
    for (const file of [one, two]) {
        assert.equal(await twice.restore(file), null);
        assert.equal(said(twice.live)!['history'], 'joined');
    }
    await twice.keeper().keep();
    assert.deepEqual(gaps(twice.live), []);
});

test('an older database put back by hand, or by a rollback, whose backup set the entry names', onlySqlite('it copies the file by hand; postgres-history-note.test.ts has an older copy of PostgreSQL'), async (t) => {
    for (const backupSet of [undefined, '1.10.0-to-1.9.0-20270116T080000Z']) {
        const s = await recording(t), older = s.backup();
        await s.rename(s.screws, 'A');
        await new HeadKeeper(accessTo(s.live), '1.0', () => {}).keep();
        change(fileOf(s.live), 'PRAGMA wal_checkpoint(TRUNCATE)');
        for (const end of ['-wal', '-shm']) if (existsSync(`${fileOf(s.live)}${end}`)) unlinkSync(`${fileOf(s.live)}${end}`);
        copyFileSync(older, fileOf(s.live));
        if (backupSet !== undefined) writeFileSync(join(s.folder, HEAD_NOTE), noteText({ ...readNote(s.live, s.folder)!, backupSet }));
        const parts = openParts({ db: s.live, version: '1.0', env: {}, texts: repositoryTexts(), log: () => {}, cleanUp: undefined, notify: { second: 100, outbound: 'loopback' } });
        t.after(parts.stop);
        parts.begin();
        await until(() => gaps(s.live).length === 1 && readNote(s.live, s.folder)?.id === head(s.live).id);
        const { expected, last, backupSet: named } = gaps(s.live)[0]!.data.values!;
        assert.deepEqual([expected, last, named, readNote(s.live, s.folder)!.backupSet], [3, 2, backupSet, undefined]);
        parts.stop();
    }
});

test('a trigger that was missing is made again at the start, and the history says so', onlySqlite('that of PostgreSQL makes none again but refuses the database: postgres-migrate.test.ts'), async (t) => {
    const s = await noted(t);
    const start = (mode: 'start' | 'restore' = 'start'): void => assert.equal(migrate(fileOf(s.live), { mode, log: () => {} }), 0);
    const waiting = (): unknown => value(fileOf(s.live), `SELECT count(*) FROM NodeState WHERE Key = '${REPAIRED_KEY}'`);
    const drop = (): void => change(fileOf(s.live), 'DROP TRIGGER TR_AuditValues_Delete; DROP TRIGGER TR_AuditEntries_Update');
    const told = () => lines(s.live).filter((line) => line.action === 'HistoryUnprotected').map((line) => line.data.values!['triggers']);
    start();
    await s.keeper().atStart();
    assert.deepEqual([waiting(), told()], [0, []]);
    // While the module is off it waits
    await s.module('false');
    drop();
    start();
    await s.keeper().atStart();
    assert.deepEqual([waiting(), told()], [1, []]);
    await s.module();
    await s.keeper().keep();
    await s.keeper().keep();
    assert.deepEqual([waiting(), told()], [0, [['TR_AuditEntries_Update', 'TR_AuditValues_Delete']]]);
    assert.match(String(lines(s.live).at(-1)!.data.values!['repaired']), /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/);
    isNoted(s.live);
    // Together with a cut end: first what was the last one
    drop();
    cutOff(s.live, 5);
    start();
    await s.keeper().keep();
    assert.deepEqual(lines(s.live).slice(-2).map((line) => [line.action, line.data.values!['last']]), [['HistoryGap', 5], ['HistoryUnprotected', undefined]]);
    // Any text there is only that
    change(fileOf(s.live), `INSERT INTO NodeState (Key, Value) VALUES ('${REPAIRED_KEY}', '{"at":1}')`);
    await s.keeper().keep();
    assert.deepEqual(told().at(-1), []);
    // What an uploaded file says of its triggers is not about the data in use
    change(fileOf(s.live), `INSERT INTO NodeState (Key, Value) VALUES ('${REPAIRED_KEY}', 'x')`);
    start('restore');
    assert.equal(waiting(), 0);
});

test('a repair that waits while the module is off stays over a restore, as the history does', onlySqlite('a restore puts a SQLite file back'), async (t) => {
    const s = await noted(t), backup = s.backup();
    await s.rename(s.screws, 'E');
    await s.module('false');
    change(fileOf(s.live), 'DROP TRIGGER TR_AuditValues_Delete');
    assert.equal(migrate(fileOf(s.live), { mode: 'start', log: () => {} }), 0);
    assert.equal(await s.restore(backup), null);
    assert.equal(said(s.live)!['history'], 'current');
    await s.module();
    await s.keeper().keep();
    assert.deepEqual(lines(s.live).filter((line) => line.action === 'HistoryUnprotected').map((line) => line.data.values!['triggers']), [['TR_AuditValues_Delete']]);
});

test('audit check compares the history with the note beside the file', onlySqlite('with --db it is about a file; postgres-history-note.test.ts has the command without it'), async (t) => {
    const s = await noted(t);
    const run = async (file: At = s.live): Promise<[number, unknown, string]> => {
        const out: string[] = [], err: string[] = [];
        const code = await auditCommand(['check', '--db', fileOf(file)], { out: (text) => void out.push(text), err: (text) => void err.push(text), uid: () => 1_000 });
        return [code, (JSON.parse(out.join('')) as { note?: unknown }).note, err.join('')];
    };
    const { id, hash, at } = readNote(s.live, s.folder)!;
    await s.rename(s.screws, 'E');
    assert.deepEqual(await run(), [0, { id, hash, at, found: true }, '']);
    // Another file in the same folder, such as the copy a restore leaves
    const copy = join(s.folder, 'older.db');
    copyFileSync(s.backup(), copy);
    assert.deepEqual(await run(copy), [0, undefined, '']);
    cutOff(s.live, 5);
    assert.deepEqual(await run(), [1, { id, hash, at, found: false }, '']);
    writeFileSync(s.note, 'x');
    const [code, note, said] = await run();
    assert.deepEqual([code, note], [0, undefined]);
    assert.match(said, /^audit: the note of the last entry cannot be read: /);
    // The server has recorded the gap, but not yet noted the next entry
    writeFileSync(s.note, noteText({ file: basename(fileOf(s.live)), startHash: null, id, hash, at }));
    await s.keeper().atStart();
    assert.deepEqual(await run(), [0, { id, hash, at, found: true }, '']);
});
