// What stands around the audit history on PostgreSQL (#50): the note of its last entry in the data folder (src/audit/head-note.ts), the check by
// hand and on the command line, the tables of a later release, and the pause of the notifications against a busy writer. Run with tests/postgres/run.sh.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { auditCommand } from '../src/audit/cli.ts';
import { HeadKeeper } from '../src/audit/head-note.ts';
import { audited } from '../src/audit/record.ts';
import { recordEvent } from '../src/audit/events.ts';
import { HEAD_NOTE, isAbout, noteText, parseNote, readNote, saveNote, subjectOf } from '../src/db/audit-head-file.ts';
import { columnsOf, run, withImmediate } from '../src/db/db.ts';
import { isPaused, setPaused } from '../src/db/notify-queue.ts';
import { openDb } from '../src/db/open.ts';
import { DATABASE, placeText, readPlace, type Place } from '../src/db/place.ts';
import { Postgres } from '../src/db/postgres/client.ts';
import { ConnectError, Lost, PostgresError } from '../src/db/postgres/errors.ts';
import { deleteUser, type By } from '../src/accounts/users.ts';
import { writeLogWith } from '../src/log.ts';
import { checkNow, factsOf } from '../src/modules/audit/check-now.ts';
import { deleteClient } from '../src/stock/clients.ts';
import { deleteItem } from '../src/stock/item-delete.ts';
import { checkIn, checkOut } from '../src/stock/records.ts';
import { nextId, tempFolder } from './db-helpers.ts';
import { ALEX, onBothTheSame, siteOn, switchTo, type Site } from './postgres-history.ts';
import { inProcess, onPostgres, psql } from './postgres-helpers.ts';

const PLACE = readPlace({ [DATABASE]: 'postgres://store@db.example:5433/stock' }, ''), OTHER = readPlace({ [DATABASE]: 'postgres://store@db2.example/stock' }, '');
const LINE = { startHash: 'a'.repeat(64), id: 7, hash: 'b'.repeat(64), at: '2026-12-15T12:00:00.000Z' };

test('the note names the database of PostgreSQL by its address, without a password, and is about no other place', (t) => {
    const folder = tempFolder(t), file: Place = { kind: 'sqlite', file: join(folder, 'inventory.db') };
    assert.equal(readNote(PLACE, folder), null);
    saveNote(PLACE, LINE, folder);
    const path = join(folder, HEAD_NOTE), text = readFileSync(path, 'utf8'), note = readNote(PLACE, folder)!;
    assert.deepEqual([JSON.parse(text), statSync(path).mode & 0o777], [{ file: 'PostgreSQL', place: placeText(PLACE), ...LINE }, 0o600]);
    assert.deepEqual([isAbout(PLACE, note), subjectOf(PLACE, note), subjectOf(OTHER, note), subjectOf(file, note)], [true, 'this', 'elsewhere', 'elsewhere']);
    // The updater adds the backup set and keeps the rest
    assert.deepEqual(parseNote(noteText({ ...note, backupSet: 'set' })), { ...note, backupSet: 'set' });
    for (const wrong of [{ file: 'inventory.db' }, { place: '' }, { place: 5 }]) assert.throws(() => parseNote(JSON.stringify({ ...note, ...wrong })));
    // A file: one that has another name now is the same, also when the other one is not there
    saveNote(file, LINE);
    const old = readNote(file)!;
    assert.deepEqual([old, subjectOf(PLACE, old), subjectOf({ kind: 'sqlite', file: join(folder, 'renamed.db') }, old)], [{ file: 'inventory.db', ...LINE }, 'elsewhere', 'this']);
    writeFileSync(join(folder, 'inventory.db'), '');
    assert.equal(subjectOf({ kind: 'sqlite', file: join(folder, 'renamed.db') }, old), 'file');
    // The way round: a note of PostgreSQL, and a file of that name beside this one
    writeFileSync(join(folder, 'PostgreSQL'), '');
    assert.equal(subjectOf(file, note), 'elsewhere');
});

/** A site whose history has entries, the last of them noted. */
async function noted(t: TestContext): Promise<{ site: Site; log: Record<string, unknown>[]; keeper(): HeadKeeper; add(name: string): Promise<unknown>; path: string; last(): Record<string, unknown> }> {
    const site = siteOn(t, 'postgres'), log: Record<string, unknown>[] = [];
    await switchTo(site, true);
    const add = (name: string): Promise<unknown> => site.access.write(ALEX, (db) => run(db, 'INSERT INTO Tags (Name) VALUES (?)', name));
    for (const name of ['a', 'b']) await add(name);
    const keeper = (): HeadKeeper => new HeadKeeper(site.access, '1.0', (level, msg, fields = {}) => void log.push({ level, msg, ...fields }));
    return { site, log, keeper, add, path: join(site.folder, HEAD_NOTE), last: () => site.rows('SELECT Id, Hash FROM AuditEntries ORDER BY Id DESC LIMIT 1')[0]! };
}
const gaps = (site: Site): unknown[] => site.entries().filter(({ action }) => action === 'HistoryGap').map(({ data }) => data!['values']);

test('an older copy put back in the same place is a gap; a note about another place is none and is replaced', onPostgres, async (t) => {
    const { site, log, keeper, add, path, last } = await noted(t);
    await keeper().keep();
    const note = readNote(site.place, site.folder)!;
    assert.deepEqual([note.id, note.hash, note.place, log], [last()['Id'], last()['Hash'], placeText(site.place), []]);
    assert.ok(!placeText(site.place).includes('password'));

    for (const [name, text] of [['another address', noteText({ ...note, place: placeText(OTHER), id: 900 })], ['the file from before', noteText({ file: 'inventory.db', ...LINE, id: 900 })]] as const) {
        log.length = 0;
        writeFileSync(path, text);
        const first = keeper();
        await first.atStart();
        await first.keep();
        await first.keep();
        assert.deepEqual([gaps(site), log.map(({ level, event, note: about }) => [level, event, about])], [[], [['warn', 'audit-note', 'elsewhere']]], name);
        assert.deepEqual(readNote(site.place, site.folder), note, name);
    }
    log.length = 0;
    // The last entries are gone, as after the copy of yesterday
    await add('c');
    await keeper().keep();
    const { id: expected, hash: expectedHash } = readNote(site.place, site.folder)!;
    site.own(`SET session_replication_role = replica; DELETE FROM "AuditValues" WHERE "EntryId" >= ${expected}; DELETE FROM "AuditEntries" WHERE "Id" >= ${expected}; SET session_replication_role = origin`);
    await keeper().atStart();
    const [gap] = gaps(site) as Record<string, unknown>[];
    assert.deepEqual([gap!['expected'], gap!['expectedHash'], gap!['last'], log.map(({ event }) => event)], [expected, expectedHash, expected - 1, ['audit-gap']]);
    assert.equal(await site.fault(), null);
});

test('while the module is off a note about another place stays, and the log says so once it is on', onPostgres, async (t) => {
    const { site, log, keeper, path } = await noted(t), text = noteText({ file: 'PostgreSQL', place: placeText(OTHER), ...LINE });
    await switchTo(site, false);
    writeFileSync(path, text);
    const one = keeper();
    await one.atStart();
    await one.keep();
    one.keepNow();
    assert.deepEqual([readFileSync(path, 'utf8'), log], [text, []]);
    await switchTo(site, true);
    await one.keep();
    assert.deepEqual([log.map(({ note, about }) => [note, about]), readNote(site.place, site.folder)!.place, gaps(site)], [[['elsewhere', placeText(OTHER)]], placeText(site.place), []]);
});

test('a note of PostgreSQL counts as none for a SQLite file', async (t) => {
    const site = siteOn(t, 'sqlite'), events: unknown[] = [];
    await switchTo(site, true);
    saveNote(PLACE, { ...LINE, id: 900 }, site.folder);
    const keeper = new HeadKeeper(site.access, '1.0', (_level, _msg, fields) => void events.push(fields?.['note'] ?? fields?.['event']));
    await keeper.atStart();
    await keeper.keep();
    assert.deepEqual([gaps(site), events, readNote(site.place)!.file], [[], ['elsewhere'], 'inventory.db']);
});

test('the check by hand: compares with the note, finds what was changed, and knows how much room the history takes', onPostgres, async (t) => {
    const { site, log, keeper, path } = await noted(t), warn = (level: string, msg: string, fields = {}): void => void log.push({ level, msg, ...fields });
    assert.equal((await checkNow(site.access, ALEX, warn))['note'], 'missing');
    await keeper().keep();
    const before = await checkNow(site.access, ALEX, warn);
    assert.deepEqual([before['note'], before['fault'], before['expected'], log.length], [undefined, undefined, undefined, 0]);
    const facts = site.access.read((db) => factsOf(db, site.place, 'en'));
    assert.match(facts.size, /^\d+ KB$/);
    assert.deepEqual([facts.entries, facts.last!.id], [String(site.entries().length), site.entries().length]);
    const good = readFileSync(path, 'utf8');
    writeFileSync(path, noteText({ ...readNote(site.place, site.folder)!, place: placeText(OTHER) }));
    assert.equal((await checkNow(site.access, ALEX, warn))['note'], 'missing');
    writeFileSync(path, good);
    // A gap and a restore that found a fault, here or in the backup, are counted, one that found none is not
    await site.access.write(ALEX, (db) => {
        recordEvent(db, { action: 'HistoryGap', about: { type: 'Server', id: null }, values: { expected: 1 } } as unknown as Parameters<typeof recordEvent>[1]);
        for (const values of [{ history: 'lost' }, { fault: 'cut' }, { history: 'joined', backupFault: 'missing' }, { history: 'joined' }]) recordEvent(db, { action: 'BackupRestored', about: { type: 'Server', id: null }, values } as unknown as Parameters<typeof recordEvent>[1]);
    });
    assert.equal((await checkNow(site.access, ALEX, warn))['gaps'], 4);
    site.own(`SET session_replication_role = replica; UPDATE "AuditEntries" SET "Username" = 'sam' WHERE "Id" = 2; SET session_replication_role = origin`);
    const after = await checkNow(site.access, ALEX, warn);
    assert.deepEqual([after['fault'], after['faultAt']], ['changed', 2]);
    // A history that cannot be read is a fault, a database that is away or stops the statement is not
    const failing = (error: PostgresError): Site['access'] => ({ ...site.access, readPaged: () => Promise.reject(error) });
    assert.equal((await checkNow(failing(new PostgresError('XX001', 'planted')), ALEX, warn))['fault'], 'unreadable');
    for (const error of [...['55P03', '57014', '53200'].map((code) => new PostgresError(code, 'planted')), new Lost('ECONNRESET', 'planted'), new ConnectError('28P01', 'planted')])
        await assert.rejects(checkNow(failing(error), ALEX, warn), (thrown) => thrown === error);
});

test('audit check on the command line: the database that the environment names, its note, and why it cannot', onPostgres, async (t) => {
    const { site, keeper } = await noted(t), { place } = site;
    await keeper().keep();
    assert.ok(place.kind === 'postgres');
    const address = `postgres:///${place.database}?host=${place.host}&user=${place.user}`, env = { [DATABASE]: address, ITEMLOGISTICS_DATA: site.folder };
    const ask = async (args: string[], more: Record<string, string | undefined> = env): Promise<{ code: number; said: Record<string, unknown>; errors: string }> => {
        const said: string[] = [], errors: string[] = [];
        const code = await auditCommand(['check', ...args], { out: (text) => void said.push(text), err: (text) => void errors.push(text), uid: () => 1000 }, { ...more });
        return { code, said: JSON.parse(said.join('') || '{}') as Record<string, unknown>, errors: errors.join('') };
    };
    // Its connection only reads
    const open = Postgres.prototype.open, writes: unknown[] = [];
    const opened = t.mock.method(Postgres.prototype, 'open', function (this: Postgres, ...given: Parameters<typeof open>) {
        const db = open.apply(this, given);
        try { writes.push(db.own(`INSERT INTO "Tags" ("Name") VALUES ('by the check')`).run().changes); } catch (error) { writes.push((error as PostgresError).code); }
        return db;
    });
    const good = await ask([]), { id, hash } = readNote(place, site.folder)!;
    opened.mock.restore();
    assert.deepEqual(writes, ['25006']);
    assert.deepEqual([good.code, good.errors, good.said['entries'], good.said['fault']], [0, '', id, null]);
    assert.deepEqual([(good.said['note'] as Record<string, unknown>)['hash'], (good.said['note'] as Record<string, unknown>)['found']], [hash, true]);
    assert.deepEqual((await ask(['--entry', '1'])).said['entry'], { id: 1, hash: site.rows('SELECT Hash FROM AuditEntries WHERE Id = 1')[0]!['Hash'] });
    // The folder is not named: the history alone
    const alone = await ask([], { [DATABASE]: address });
    assert.deepEqual([alone.code, alone.said['note']], [0, undefined]);
    assert.match(alone.errors, /ITEMLOGISTICS_DATA/);
    // The end is gone, which only the note says
    site.own(`SET session_replication_role = replica; DELETE FROM "AuditValues" WHERE "EntryId" = ${id}; DELETE FROM "AuditEntries" WHERE "Id" = ${id}; SET session_replication_role = origin`);
    const cut = await ask([]);
    assert.deepEqual([cut.code, cut.said['fault'], (cut.said['note'] as Record<string, unknown>)['found']], [1, null, false]);
    assert.equal((await ask([], { ITEMLOGISTICS_DATA: site.folder })).code, 2);
    const wrong = await ask([], { [DATABASE]: 'mysql://x' });
    assert.deepEqual([wrong.code, wrong.errors.startsWith('audit: ')], [2, true]);
    const away = await ask([], { [DATABASE]: 'postgres:///none?host=/nowhere&user=nobody' });
    assert.deepEqual([away.code, away.errors.startsWith('audit: ')], [1, true]);
    psql(address, 'DROP TABLE "AuditCuts"');
    assert.match((await ask([])).errors, /no audit history, it is from an older version/);
});

const SECRET = 'not for the history', LATER = nextId('later');
onBothTheSame('on the tables of a later release: what this one knows is in the history, by the names of the columns, and one line in the log', async (site, t) => {
    const lines: Record<string, unknown>[] = [];
    writeLogWith((_at, _level, line) => void lines.push(JSON.parse(line) as Record<string, unknown>));
    t.after(() => writeLogWith());
    await switchTo(site, true);
    site.sql(`INSERT INTO InventoryItems (Name, Quantity, MinimumQuantity, ItemType, IsPublic, IsMetadataMatched, LocationRequired, CreatedByUserId, CreatedAt, UpdatedAt, CheckedOutCount, LostCount, OutForMaintenanceCount)
        VALUES ('Drill', 5, 0, 1, 0, 0, 0, 1, '2026-01-01 00:00:00', '2026-01-01 00:00:00', 0, 0, 0)`);
    site.sql("INSERT INTO Clients (Number, FirstName, LastName, CreatedAt, UpdatedAt) VALUES ('K-7', 'Vera', 'Sommer', '2026-01-01 00:00:00', '2026-01-01 00:00:00')");
    const ours = site.kind === 'postgres';
    // Columns more, a table more that is noted too, and a table made again with a column between those it had
    for (const text of ['ALTER TABLE "InventoryItems" ADD COLUMN "Colour" TEXT', `ALTER TABLE "CheckoutRecords" ADD COLUMN "Reason" TEXT NOT NULL DEFAULT '${SECRET}'`,
        `ALTER TABLE "Users" ADD COLUMN "Token" TEXT NOT NULL DEFAULT '${SECRET}'`, 'DROP TABLE "Tags"',
        `CREATE TABLE "Tags" ("Id" ${ours ? 'bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT'}, "Shade" TEXT NOT NULL DEFAULT '${SECRET}', "Name" TEXT NOT NULL)`,
        `CREATE TABLE "Later" ("Key" TEXT PRIMARY KEY, "Text" TEXT)`,
        ...(ours ? ['Tags', 'Later'].map((name) => `CREATE TRIGGER "TR_Audit_${name}" AFTER INSERT OR UPDATE OR DELETE ON "${name}" FOR EACH ROW WHEN (current_setting('itemlogistics.audit', true) = 'on') EXECUTE FUNCTION "TR_Audit_Note"()`) : []),
    ]) site.own(text);
    site.sql('INSERT INTO SchemaMigrations (Id, AppliedAt) VALUES (?, ?)', LATER, '2027-01-01 00:00:00');
    const own = (text: string): Promise<unknown> => site.access.write(ALEX, (db) => (db.postgres === undefined ? run(db, text) : db.postgres.own(text).run().changes));
    await site.book((c) => checkOut(c, { itemId: 1, checkedOutBy: 'Sam', quantity: 2, notes: null }));
    await site.book((c) => void checkIn(c, 1, 'back again'));
    for (const text of [`INSERT INTO "Tags" ("Name") VALUES ('red')`, `UPDATE "Tags" SET "Name" = 'blue', "Shade" = 'dark'`, `UPDATE "Tags" SET "Shade" = 'light'`,
        `INSERT INTO "Later" ("Key", "Text") VALUES ('k', '${SECRET}')`, `UPDATE "Later" SET "Text" = 'x'`]) await own(text);
    await site.access.write(ALEX, (db) => deleteUser(db, 2, { id: 1, username: 'alex', now: new Date('2026-12-15T12:00:00Z'), t: (text: string) => text } as By));
    await site.book((c) => void deleteClient(c, 1));
    await site.book((c) => deleteItem(c, 1));
    const entries = site.entries().slice(2);
    assert.deepEqual(entries.map(({ action, type }) => `${action} ${String(type)}`), ['CheckOut InventoryItem', 'CheckIn InventoryItem', 'Created Tag', 'Updated Tag',
        'ValuesErased User', 'Deleted User', 'ValuesErased Client', 'Deleted Client', 'Deleted InventoryItem']);
    const tags = entries.slice(2, 4).map(({ data }) => (data!['rows'] as { old?: Record<string, unknown>; new?: Record<string, unknown> }[])[0]!);
    assert.deepEqual([tags[0]!.new!['Name'], tags[1]!.old!['Name'], tags[1]!.new!['Name']], ['red', 'red', 'blue']);
    const text = JSON.stringify(site.rows('SELECT * FROM AuditValues'));
    for (const word of [SECRET, 'Shade', 'Colour', 'Reason', 'Token', 'light', 'dark']) assert.ok(!text.includes(word), word);
    assert.deepEqual(lines.filter(({ event }) => event === 'audit-later-tables').map(({ migrations, columns }) => [migrations, columns]),
        [[LATER, 'CheckoutRecords.Reason, InventoryItems.Colour, Tags.Shade, Users.Token']]);
    // Without that migration, or without a column it knows, the change is refused as ever
    site.sql('DELETE FROM SchemaMigrations WHERE Id = ?', LATER);
    await assert.rejects(own(`UPDATE "Tags" SET "Name" = 'x'`), /does not know the columns of Tags/);
    await assert.rejects(own(`UPDATE "Later" SET "Text" = 'y'`), /does not know the table Later/);
    assert.ok(site.access.read((db) => columnsOf(db, 'Tags')).includes('Shade'));
});

test('the pause of the notifications waits for a booking of another process, and is in the history once', onPostgres, async (t) => {
    const { site } = await noted(t), { place } = site, gate = join(site.folder, 'gate'), held = join(site.folder, 'held');
    assert.ok(place.kind === 'postgres');
    const before = site.entries().length;
    const pause = (paused: boolean): boolean => {
        const db = openDb(place, { timeoutMs: 10_000 });
        try {
            return withImmediate(db, () => audited(db, { id: null, username: null, origin: 'cli' } as unknown as Parameters<typeof audited>[1], new Date(), () => {
                const other = setPaused(db, paused);
                if (other) recordEvent(db, { action: paused ? 'NotificationsPaused' : 'NotificationsResumed' });
                return other;
            }));
        } finally { db.close(); }
    };
    const holder = inProcess(`const { existsSync, writeFileSync } = await import('node:fs'), wait = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
        const db = new Postgres(placeOf(args[0]), null).open();
        return withImmediate(db, () => { writeFileSync(args[1], ''); for (let i = 0; i < 1_000 && !existsSync(args[2]); i++) wait(); insert(db, 'INSERT INTO "Tags" ("Name") VALUES (?)', 'theirs'); return Date.now(); });`,
    [`postgres:///${place.database}?host=${place.host}&user=${place.user}`, held, gate]);
    let ended = false;
    holder.then(() => { ended = true; }, () => { ended = true; });
    for (const until = Date.now() + 60_000; !existsSync(held);) {
        // Its own error, when it has one
        if (ended) await holder;
        assert.ok(!ended && Date.now() < until, 'the other process does not hold the lock');
        await new Promise((go) => { setTimeout(go, 10); });
    }
    // This thread sleeps while it waits for the lock, so the other one is told to go on by a third
    const opener = inProcess(`await new Promise((go) => setTimeout(go, 300)); (await import('node:fs')).writeFileSync(args[0], '')`, [gate]);
    assert.equal(pause(true), true);
    assert.ok(Date.now() >= Number((await holder).stdout), 'it came after the booking');
    await opener;
    assert.deepEqual([site.access.read(isPaused), site.rows("SELECT Name FROM Tags WHERE Name = 'theirs'").length], [true, 1]);
    assert.deepEqual([pause(true), pause(false)], [false, true]);
    assert.deepEqual(site.entries().slice(before).map(({ action }) => action), ['NotificationsPaused', 'NotificationsResumed']);
    assert.equal(await site.fault(), null);
});
