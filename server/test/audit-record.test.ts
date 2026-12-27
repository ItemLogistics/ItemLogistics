// The recorder of the audit history in the one write function (src/audit/record.ts, src/lib/db-access.ts, #236): a change and its
// entries are saved together or not at all, only while the module is on, with whoever the request names, also with two servers on
// one file. What an entry says is in test/audit-entries.test.ts, the chain in test/audit-chain.test.ts.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Worker } from 'node:worker_threads';
import { checkHistory } from '../src/audit/check.ts';
import { SERVER, type Who } from '../src/audit/who.ts';
import { run, scalar, type Db, type Row } from '../src/db/db.ts';
import { httpsCommand } from '../src/https-cli.ts';
import { setSwitch } from '../src/lib/settings.ts';
import { isBusy } from '../src/signin/store.ts';
import { Refused, type StockChange } from '../src/stock/change.ts';
import { checkOut } from '../src/stock/records.ts';
import { SITE_HEADER, USER_HEADER } from '../src/visitor.ts';
import { accessTo, alter, commandFor, failing, folderOf, noting, type At } from './any-db.ts';
import { beginHistory, indexState } from './db-helpers.ts';
import { PATIENT_MS } from './helpers.ts';
import { addConsumable, addKey } from './public-api-helpers.ts';
import { holdLock } from './signin-helpers.ts';
import { ALEX, rows, stock } from './stock-helpers.ts';
import { setting, stepApp } from './step7-helpers.ts';

const SWITCH = 'module.audit.enabled';
const SITE = 'stock.example';

/** The entries after the first, which says that the history began, without what their hashes hold. */
const entries = (file: At): Row[] => rows(file, `SELECT Id, Batch, UserId, Username, Origin, ApiKeyId, ApiKeyName, Action, EntityType, EntityId FROM AuditEntries
    WHERE Action <> 'HistoryStarted' ORDER BY Id`);
const brief = (file: At): unknown[] => entries(file).map((e) => [e['Username'], e['Origin'], e['Action'], e['EntityType']]);
const check = (file: At) => accessTo(file).readPaged((db) => checkHistory(db, null));
/** The history has no fault, one beginning and this many entries after it. */
async function sound(file: At, count: number): Promise<void> {
    const { entries: found, fault } = await check(file);
    assert.deepEqual([rows(file, 'SELECT Action FROM AuditEntries WHERE Id = 1')[0]?.['Action'], entries(file).length, found, fault], ['HistoryStarted', count, count + 1, null]);
}

function fixture(t: TestContext, on = true) {
    const s = stock(t);
    setting(s.file, SWITCH, on ? 'true' : 'false');
    if (on) beginHistory(s.file);
    return { ...s, drill: s.reusable('Drill', 5) };
}
const out = (itemId: number, quantity = 1) => (change: StockChange) => checkOut(change, { itemId, checkedOutBy: 'Sam', quantity, notes: null });
const rename = (id: number, name: string) => (db: Db): number => run(db, 'UPDATE InventoryItems SET Name = ? WHERE Id = ?', name, id);

test('a booking and its entry are in one transaction; with the module off there is no entry', async (t) => {
    const s = fixture(t, false);
    await s.book(out(s.drill));
    assert.deepEqual(rows(s.file, 'SELECT * FROM AuditEntries'), []);
    setting(s.file, SWITCH, 'true');
    const before = Date.now();
    await s.book(out(s.drill));
    assert.deepEqual(entries(s.file), [{ Id: 2, Batch: 1, UserId: 1, Username: 'alex', Origin: 'page', ApiKeyId: null, ApiKeyName: null, Action: 'CheckOut', EntityType: 'InventoryItem', EntityId: s.drill }]);
    const at = Date.parse(`${String(rows(s.file, 'SELECT At FROM AuditEntries')[0]!['At']).replace(' ', 'T')}Z`);
    assert.ok(at >= before && at <= Date.now(), 'the time of the server, not of the request');
    // One write, two things: one batch. Nothing changed, or changed and changed back: nothing said
    const saw = s.reusable('Saw', 1);
    await s.access.write(ALEX, (db) => [s.drill, saw].map((id) => rename(id, 'Tool')(db)));
    assert.deepEqual(entries(s.file).slice(1).map((e) => [e['Id'], e['Batch'], e['EntityId']]), [[3, 3, s.drill], [4, 3, saw]]);
    await s.access.write(ALEX, (db) => [rename(saw, 'Tool')(db), rename(saw, 'Other')(db), rename(saw, 'Tool')(db)]);
    await s.access.write(ALEX, () => 1);
    await sound(s.file, 3);
    await s.access.write(SERVER, rename(saw, 'By the server'));
    assert.deepEqual(brief(s.file).at(-1), [null, 'server', 'Updated', 'InventoryItem']);
});

test('switching the module on and off is recorded, and after it is off nothing more', async (t) => {
    const s = fixture(t, false);
    const turn = (on: boolean) => s.access.write(ALEX, (db) => setSwitch(db, SWITCH, on));
    await turn(true);
    await turn(true);
    await turn(false);
    await s.book(out(s.drill));
    await turn(false);
    assert.deepEqual(brief(s.file), [['alex', 'page', 'Updated', 'AppSetting'], ['alex', 'page', 'Updated', 'AppSetting']]);
    await sound(s.file, 2);
});

test('nothing is saved when a rule refuses, the body throws, the deadline passes or an entry cannot be added', async (t) => {
    const s = fixture(t);
    const before = s.everything();
    const nothing = (why: string): void => assert.deepEqual([s.everything(), entries(s.file)], [before, []], why);
    await assert.rejects(s.book(out(s.drill, 99)), Refused);
    nothing('refused');
    await assert.rejects(s.access.write(ALEX, (db) => { rename(s.drill, 'Gone')(db); throw new Error('no'); }), /^Error: no$/);
    nothing('thrown');
    await assert.rejects(s.access.write(() => { throw new Error('nobody'); }, rename(s.drill, 'Gone')), /nobody/);
    nothing('without who');
    const slow = (db: Db): void => {
        rename(s.drill, 'Late')(db);
        for (const until = performance.now() + 300; performance.now() < until;);
    };
    await assert.rejects(s.access.write(ALEX, slow, { deadlineMs: 200, signal: new AbortController().signal }), isBusy);
    nothing('too late');
    // A table nobody has decided about
    alter(s.file, 'CREATE TABLE News (Id INTEGER PRIMARY KEY, Text TEXT)', `CREATE TABLE "News" ("Id" bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, "Text" text); ${noting('News')}`);
    await assert.rejects(s.access.write(ALEX, (db) => [rename(s.drill, 'Gone')(db), run(db, 'INSERT INTO "News" ("Text") VALUES (\'x\')')]), /does not know the table News/);
    assert.equal(rows(s.file, 'SELECT * FROM "News"').length, 0);
    nothing('not to be read');
    // The entry goes in, its values do not
    const room = failing(s.file, 'BEFORE INSERT', 'AuditValues', 'the disk is full');
    await assert.rejects(s.book(out(s.drill)), /the disk is full/);
    nothing('not added');
    room();
    await s.book(out(s.drill));
    await sound(s.file, 1);
});

test('a request names the account, the Terminal and the key of the public API', async (t) => {
    const s = fixture(t);
    setting(s.file, 'module.api.enabled', 'true');
    const glue = addConsumable(s.file, 'Glue', { quantity: 9 }), { id, key } = addKey(s.file, 'shop'), { call } = stepApp(s.file);
    const alex = Buffer.from(JSON.stringify({ id: 1, username: 'alex', account: '1-1' })).toString('base64url');
    for (const page of ['Terminal', 'Inventory']) {
        const headers = { [USER_HEADER]: alex, [SITE_HEADER]: SITE, Referer: `https://${SITE}/${page}` };
        assert.equal((await call('/api/inventory/consume', { method: 'POST', body: { itemId: glue, quantity: 1, notes: null }, headers })).status, 200);
    }
    assert.equal((await call(`/api/v1/consumables/${glue}/consume`, { method: 'POST', roles: null, body: { quantity: 1 }, headers: { 'X-Api-Key': key } })).status, 200);
    assert.deepEqual(entries(s.file).map(({ UserId, Username, Origin, ApiKeyId, ApiKeyName, Action, EntityId }) => [UserId, Username, Origin, ApiKeyId, ApiKeyName, Action, EntityId]), [
        [1, 'alex', 'terminal', null, null, 'Consume', glue], [1, 'alex', 'page', null, null, 'Consume', glue], [null, null, 'api', id, 'shop', 'Consume', glue],
    ], 'and the last use of the key is no change');
});

test('who is asked after the change, as with the first account', async (t) => {
    const s = fixture(t);
    const made = (db: Db): Who => ({ ...ALEX, id: Number(scalar(db, "SELECT Id FROM Users WHERE Username = 'first'")), username: 'first' });
    await s.access.write(made, (db) => run(db, "INSERT INTO Users (Username, PasswordHash, Role, IsActive, CreatedAt) VALUES ('first', 'geheim', 0, 1, '2026-01-01 00:00:00')"));
    const { UserId, EntityId, EntityType } = entries(s.file)[0]!;
    assert.deepEqual([UserId, EntityType], [EntityId, 'User']);
    assert.doesNotMatch(String(rows(s.file, 'SELECT Data FROM AuditValues WHERE EntryId = 2')[0]!['Data']), /geheim/);
});

test('the index of the search is in no entry, also when it is made in the background', async (t) => {
    const s = fixture(t);
    for (let i = 0; i < 400; i++) s.reusable(`Bolt ${i}`, 1);
    await s.access.write(ALEX, (db) => setSwitch(db, 'module.search.enabled', true));
    for (const until = performance.now() + PATIENT_MS; indexState(s.file).queue > 0 || indexState(s.file).items < 401;) {
        assert.ok(performance.now() < until, 'the index is not complete');
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await s.book(out(s.drill));
    assert.deepEqual(brief(s.file), [['alex', 'page', 'Created', 'AppSetting'], ['alex', 'page', 'CheckOut', 'InventoryItem']]);
    await sound(s.file, 2);
});

test('the HTTPS settings of the command line are in the history, the password without its value', (t) => {
    const s = fixture(t), folder = folderOf(s.file), { env } = commandFor(s.file);
    setting(s.file, 'https.cert.password', 'geheim');
    const said: string[] = [], file = s.file;
    const io = { out: (line: string) => void said.push(line), err: (line: string) => void said.push(line), stdin: () => JSON.stringify((JSON.parse(said[0]!) as { before: unknown }).before), uid: 1000 };
    assert.equal(httpsCommand(['use-local', '--data', folder, '--port', '8443'], io, env), 0, said.join('\n'));
    assert.deepEqual(brief(file).toSorted(), [['Created', 3], ['Deleted', 1]].flatMap(([action, n]) => Array.from({ length: Number(n) }, () => [null, 'cli', action, 'AppSetting'])));
    const values = rows(file, 'SELECT Data FROM AuditValues WHERE EntryId > 1').map((r) => String(r['Data'])).join('\n');
    assert.match(values, /https\.cert\.password[^]*8443/);
    assert.doesNotMatch(values, /geheim/);
    assert.equal(httpsCommand(['restore', '--data', folder], io, env), 0, said.join('\n'));
    assert.equal(entries(file).length, 8);
});

test('a write that waits for the lock is recorded once, behind what came before it', async (t) => {
    const s = fixture(t);
    const lock = await holdLock(s.file);
    let tries = 0;
    const waiting = s.access.write(ALEX, (db) => {
        tries++;
        return rename(s.drill, 'Later')(db);
    }, { deadlineMs: PATIENT_MS });
    await new Promise((resolve) => setTimeout(resolve, 60));
    await lock.release();
    await waiting;
    assert.equal(tries, 1);
    await sound(s.file, 1);
});

test('two servers on one database add to one chain', async (t) => {
    const s = fixture(t), EACH = 60;
    const code = `const { workerData, parentPort } = require('node:worker_threads');
        (async () => {
            const { accessTo, joinPlace } = await import(workerData.test), { run } = await import(workerData.db);
            joinPlace(workerData.file, workerData.folder);
            const db = accessTo(workerData.file), who = { id: 1, username: workerData.name, origin: 'page' };
            for (let i = 0; i < workerData.each; i++)
                await db.write(who, (d) => run(d, 'UPDATE InventoryItems SET Quantity = Quantity + 1 WHERE Id = ?', workerData.item), { deadlineMs: ${PATIENT_MS} });
            parentPort.postMessage('done');
        })().catch((error) => { throw error; });`;
    const [test, db] = ['./any-db.ts', '../src/db/db.ts'].map((path) => new URL(path, import.meta.url).href);
    await Promise.all(['one', 'two'].map((name) => new Promise((resolve, reject) => {
        const worker = new Worker(code, { eval: true, workerData: { test, db, file: s.file, folder: folderOf(s.file), name, each: EACH, item: BigInt(s.drill) } });
        worker.once('error', reject).once('exit', resolve);
    })));
    assert.equal(Number(s.item(s.drill)['Quantity']), 5 + 2 * EACH);
    const names = entries(s.file).map((e) => e['Username']);
    assert.deepEqual(['one', 'two'].map((name) => names.filter((n) => n === name).length), [EACH, EACH]);
    await sound(s.file, 2 * EACH);
});
