// Unit tests of the database rows and their diff (lib/db-rows.mjs), which db-writes.mjs and phase B use, and of the
// relative ids of phase B (lib/write-ids.mjs). Needs no server: node --test tests/contract/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keyFileToEncrypt } from '../../server/src/db/licence-key-file.ts';
import { encrypted } from '../../server/src/stock/licence-key.ts';
import { diffRows, keyHash, maskDbValue, maskDiff, readRows, signInRow, todays } from './lib/db-rows.mjs';
import { RunIds, answerTable, labelCases, newIds, pointsTo, relabelAnswer, relabelDiff, relabelPayload } from './lib/write-ids.mjs';
import { API_KEY, SEED_TIME } from './lib/fixtures.mjs';
import { markTables, removeRows } from './lib/data-fixtures.mjs';

const state = (tables, keys) => ({ tables, keys, sequence: {}, top: {} });

test('diffRows: rows added, changed (only the changed columns, with the key) and removed, in key order', () => {
    const keys = { Items: ['Id'], Tags: ['ItemId', 'TagId'] };
    const before = state({
        Items: [{ Id: 2, Name: 'b', Qty: 5 }, { Id: 10, Name: 'x', Qty: 1 }, { Id: 3, Name: 'c', Qty: 1 }],
        Tags: [{ ItemId: 1, TagId: 1 }],
    }, keys);
    const after = state({
        Items: [{ Id: 2, Name: 'b', Qty: 4 }, { Id: 11, Name: 'y', Qty: 2 }, { Id: 9, Name: 'n', Qty: 0 }, { Id: 3, Name: 'c', Qty: 1 }],
        Tags: [{ ItemId: 1, TagId: 1 }, { ItemId: 1, TagId: 2 }],
    }, keys);
    assert.deepEqual(diffRows(before, after), {
        Items: {
            added: [{ Id: 9, Name: 'n', Qty: 0 }, { Id: 11, Name: 'y', Qty: 2 }],
            changed: [{ Id: 2, Qty: [5, 4] }],
            removed: [{ Id: 10, Name: 'x', Qty: 1 }],
        },
        Tags: { added: [{ ItemId: 1, TagId: 2 }] },
    });
});

test('diffRows: no change gives an empty diff; a value that becomes null is a change', () => {
    const keys = { T: ['Id'] };
    const rows = [{ Id: 1, A: 'x', B: null }];
    assert.deepEqual(diffRows(state({ T: rows }, keys), state({ T: rows.map(r => ({ ...r })) }, keys)), {});
    assert.deepEqual(diffRows(state({ T: rows }, keys), state({ T: [{ Id: 1, A: null, B: null }] }, keys)),
        { T: { changed: [{ Id: 1, A: ['x', null] }] } });
});

test('diffRows and maskDiff: a changed setting keeps its key; the values of secret settings are masked, null stays', () => {
    const keys = { AppSettings: ['Id'] };
    const before = state({ AppSettings: [{ Id: 1, Key: 'ntfy.token', Value: 'abc' }, { Id: 2, Key: 'ntfy.topic', Value: 't' }] }, keys);
    const after = state({
        AppSettings: [{ Id: 1, Key: 'ntfy.token', Value: null }, { Id: 2, Key: 'ntfy.topic', Value: 'u' },
            { Id: 3, Key: 'module.email.smtpPassword', Value: 'key' }],
    }, keys);
    const diff = diffRows(before, after);
    assert.deepEqual(diff.AppSettings.changed, [{ Id: 1, Key: 'ntfy.token', Value: ['abc', null] }, { Id: 2, Key: 'ntfy.topic', Value: ['t', 'u'] }]);
    assert.deepEqual(maskDiff(diff).AppSettings, {
        added: [{ Id: 3, Key: 'module.email.smtpPassword', Value: '<secret>' }],
        changed: [{ Id: 1, Key: 'ntfy.token', Value: ['<secret>', null] }, { Id: 2, Key: 'ntfy.topic', Value: ['t', 'u'] }],
    });
});

test('maskDbValue: server timestamps masked, the seed\'s and plain midnight ones kept, today\'s date marked', () => {
    const today = new Set(['2026-12-17']);
    const m = v => maskDbValue('T', 'C', v, { today });
    assert.equal(m(SEED_TIME), SEED_TIME);
    assert.equal(m('2026-03-01 00:00:00'), '2026-03-01 00:00:00');
    assert.equal(m('2026-12-17 04:07:49.7908562'), '<ts>');
    assert.equal(m('2026-12-17T04:07:49Z'), '<ts>');
    assert.equal(m('2026-12-17'), '<today>');
    assert.equal(m('2026-06-01'), '2026-06-01');
    assert.equal(m('FBC1956199320A0CE6D45D8C010CA1AF'), '<hex>');
    assert.equal(m('http://127.0.0.1:41234/hook'), 'http://<host>/hook');
    assert.equal(m('Shelf A'), 'Shelf A');
    assert.equal(m(42), 42);
    assert.equal(m(null), null);
});

test('maskDbValue: password hashes and sign-in times always, API key prefixes unless seeded', () => {
    assert.equal(maskDbValue('Users', 'PasswordHash', 'AQAAAAIAAYagAAAAE'), '<hash>');
    assert.equal(maskDbValue('Users', 'LastLoginAt', SEED_TIME), '<ts>');
    assert.equal(maskDbValue('Users', 'LastLoginAt', null), null);
    assert.equal(maskDbValue('ApiKeys', 'Prefix', 'inv_Xy9_'), '<prefix>');
    assert.equal(maskDbValue('ApiKeys', 'Prefix', API_KEY.slice(0, 8)), API_KEY.slice(0, 8));
    assert.equal(maskDbValue('ApiKeys', 'Prefix', 'inv_wrot'), 'inv_wrot');
    assert.equal(maskDbValue('Other', 'Prefix', 'inv_Xy9_'), 'inv_Xy9_');
});

test('maskDbValue: the next check that is counted from today, not the days the cases send', () => {
    const m = v => maskDbValue('SoftwareEntries', 'NextCheckOn', v);
    assert.deepEqual([m('2027-01-29'), m('2099-01-01'), m('2099-01-31'), m(null)], ['<next check>', '2099-01-01', '2099-01-31', null]);
});

test('maskDbValue: a licence key is what comes out of the stored text, and one that is not encrypted, or with another key, does not look so', () => {
    const [dataDir, other] = [0, 1].map(() => mkdtempSync(join(tmpdir(), 'db-rows-')));
    try {
        const m = v => maskDbValue('SoftwareEntries', 'LicenceKey', v, { dataDir }), before = m('S-KEY-1');
        const [ours, theirs] = [dataDir, other].map(dir => encrypted('S-KEY-1', keyFileToEncrypt(dir).keys[0]));
        assert.deepEqual([before, m(ours), m('S-KEY-1'), m(theirs), m(null)], ['S-KEY-1', '<encrypted S-KEY-1>', 'S-KEY-1', theirs, null]);
    } finally {
        for (const dir of [dataDir, other]) rmSync(dir, { recursive: true });
    }
});

test('maskDbValue: the hashes of the seeded API keys stay, other hashes are masked', () => {
    const seeded = keyHash(API_KEY);
    assert.match(seeded, /^[0-9a-f]{64}$/);
    assert.equal(maskDbValue('ApiKeys', 'KeyHash', seeded), seeded);
    assert.equal(maskDbValue('ApiKeys', 'PreviousKeyHash', seeded), seeded);
    assert.equal(maskDbValue('ApiKeys', 'KeyHash', 'b'.repeat(64)), '<hex>');
});

test('maskDiff masks the values of added, changed and removed rows and keeps the ids', () => {
    const today = new Set(['2026-12-17']);
    const diff = {
        Logs: { added: [{ Id: 7, At: '2026-12-17 10:00:00.5', Text: 'ok' }] },
        Items: { changed: [{ Id: 5, Qty: [3, 2], UpdatedAt: [SEED_TIME, '2026-12-17 10:00:00.5'] }] },
        Keys: { removed: [{ Id: 2, KeyHash: 'a'.repeat(64) }] },
    };
    assert.deepEqual(maskDiff(diff, { today }), {
        Logs: { added: [{ Id: 7, At: '<ts>', Text: 'ok' }] },
        Items: { changed: [{ Id: 5, Qty: [3, 2], UpdatedAt: [SEED_TIME, '<ts>'] }] },
        Keys: { removed: [{ Id: 2, KeyHash: '<hex>' }] },
    });
});

test('todays: the day in UTC, in the zone of the machine and in Europe/Berlin', () => {
    const days = todays(new Date('2026-12-31T23:30:00Z'));
    assert.ok(days.has('2026-12-31'));
    assert.ok(days.has('2027-01-01'));
});

test('readRows: rows in key order, the primary keys, the counters, and the sign-ins left out unless asked for', () => {
    const dir = mkdtempSync(join(tmpdir(), 'db-rows-'));
    try {
        const file = join(dir, 'inventory-dev.db');
        const db = new DatabaseSync(file);
        for (const sql of [
            'CREATE TABLE Users (Id INTEGER PRIMARY KEY AUTOINCREMENT, Username TEXT, LastLoginAt TEXT)',
            'CREATE TABLE ActivityLogs (Id INTEGER PRIMARY KEY AUTOINCREMENT, Action TEXT)',
            'CREATE TABLE Tags (ItemId INTEGER, TagId INTEGER, PRIMARY KEY (ItemId, TagId))',
            "INSERT INTO Users (Id, Username, LastLoginAt) VALUES (2, 'b', 'x'), (1, 'a', NULL)",
            "INSERT INTO ActivityLogs (Action) VALUES ('Login'), ('Consume')",
            'INSERT INTO Tags VALUES (2, 1), (1, 3)',
            // The audit history is never compared, its counter neither
            'CREATE TABLE AuditEntries (Id INTEGER PRIMARY KEY AUTOINCREMENT, Action TEXT)',
            'CREATE TABLE AuditValues (EntryId INTEGER PRIMARY KEY, Data TEXT)',
            'CREATE TABLE AuditCuts (Id INTEGER PRIMARY KEY AUTOINCREMENT, LastId INTEGER)',
            "INSERT INTO AuditEntries (Action) VALUES ('Exported')", "INSERT INTO AuditValues VALUES (1, '{}')", 'INSERT INTO AuditCuts (LastId) VALUES (1)',
        ]) db.prepare(sql).run();
        db.close();
        const { tables, keys, sequence } = readRows(file);
        assert.deepEqual(tables.Users, [{ Id: 1, Username: 'a' }, { Id: 2, Username: 'b' }]);
        assert.deepEqual(tables.ActivityLogs, [{ Id: 2, Action: 'Consume' }]);
        assert.deepEqual(tables.Tags, [{ ItemId: 1, TagId: 3 }, { ItemId: 2, TagId: 1 }]);
        assert.deepEqual(keys, { ActivityLogs: ['Id'], Tags: ['ItemId', 'TagId'], Users: ['Id'] });
        assert.deepEqual(sequence, { ActivityLogs: 2, Users: 2 });
        // The highest id counts the rows left out too (the first ActivityLogs row is a sign-in)
        assert.deepEqual(readRows(file).top, { ActivityLogs: 2, Users: 2 });
        // Phase B keeps the sign-ins
        const all = readRows(file, { signIns: true }).tables;
        assert.deepEqual(all.Users, [{ Id: 1, Username: 'a', LastLoginAt: null }, { Id: 2, Username: 'b', LastLoginAt: 'x' }]);
        assert.deepEqual(all.ActivityLogs, [{ Id: 1, Action: 'Login' }, { Id: 2, Action: 'Consume' }]);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

const TABLES = new Set(['ActivityLogs', 'Clients', 'InventoryItems', 'KitCheckouts', 'CheckoutRecords', 'Users', 'WebhookEndpoints']);

test('pointsTo: XxxId to the table Xxxs, the named exceptions, EntityId by EntityType, nothing for other columns', () => {
    assert.equal(pointsTo('ClientId', {}, TABLES), 'Clients');
    assert.equal(pointsTo('KitCheckoutId', {}, TABLES), 'KitCheckouts');
    assert.equal(pointsTo('ComponentItemId', {}, TABLES), 'InventoryItems');
    assert.equal(pointsTo('EntityId', { EntityType: 'InventoryItem' }, TABLES), 'InventoryItems');
    assert.equal(pointsTo('EntityId', { EntityType: null }, TABLES), null);
    assert.equal(pointsTo('RequestId', {}, TABLES), null);
    assert.equal(pointsTo('Quantity', {}, TABLES), null);
});

test('newIds and relabelDiff: rows a case adds count from the highest id before it, seeded ids stay', () => {
    // Ids 1 to 7 were taken before (the counter says 7, though row 7 is gone), the case adds 8 and 9
    const before = {
        tables: {}, keys: {}, sequence: { ActivityLogs: 7, KitCheckouts: 2, CheckoutRecords: 3 },
        top: { ActivityLogs: 6, KitCheckouts: 2, CheckoutRecords: 3 },
    };
    const diff = {
        ActivityLogs: { added: [{ Id: 8, EntityType: 'InventoryItem', EntityId: 5 }, { Id: 9, EntityType: 'InventoryItem', EntityId: 5 }] },
        KitCheckouts: { added: [{ Id: 3, ClientId: 1 }], changed: [{ Id: 2, ClientId: [null, 1] }] },
        CheckoutRecords: { added: [{ Id: 4, KitCheckoutId: 3 }] },
    };
    const fresh = newIds(before, diff);
    assert.deepEqual(fresh.ActivityLogs, new Map([[8, 1], [9, 2]]));
    const run = new RunIds();
    assert.deepEqual(relabelDiff(diff, run.labeler(fresh), TABLES), {
        ActivityLogs: {
            added: [
                { Id: '<new:ActivityLogs:1>', EntityType: 'InventoryItem', EntityId: 5 },
                { Id: '<new:ActivityLogs:2>', EntityType: 'InventoryItem', EntityId: 5 },
            ],
        },
        KitCheckouts: { added: [{ Id: '<new:KitCheckouts:1>', ClientId: 1 }], changed: [{ Id: 2, ClientId: [null, 1] }] },
        CheckoutRecords: { added: [{ Id: '<new:CheckoutRecords:1>', KitCheckoutId: '<new:KitCheckouts:1>' }] },
    });
    assert.equal(answerTable(diff), null, 'two tables besides the logs');
    assert.equal(answerTable({ ActivityLogs: diff.ActivityLogs, KitCheckouts: diff.KitCheckouts }), 'KitCheckouts');
});

test('RunIds: the rows of an earlier case keep its name, in records and in the paths of the cases after it', () => {
    const run = new RunIds();
    run.remember('webhook-create', { WebhookEndpoints: new Map([[3, 1]]) });
    const label = run.labeler({});
    assert.equal(label('WebhookEndpoints', 3), '<webhook-create:WebhookEndpoints:1>');
    assert.equal(label('WebhookEndpoints', 2), 2);
    assert.equal(label('Clients', 3), 3);
    assert.equal(run.resolve('/api/webhooks/<webhook-create:WebhookEndpoints:1>/test'), '/api/webhooks/3/test');
    assert.throws(() => run.resolve('/api/webhooks/<webhook-create:WebhookEndpoints:2>/test'), /no case before added this row/);
    // In a JSON body the id is a number; other values stay as they are
    assert.deepEqual(run.resolveJson({ id: '<webhook-create:WebhookEndpoints:1>', name: 'a <b:C:1>', to: null, n: 5 }), { id: 3, name: 'a <b:C:1>', to: null, n: 5 });
    assert.throws(() => run.resolveJson({ id: '<webhook-create:WebhookEndpoints:2>' }), /no case before added this row/);
    for (const body of [undefined, null, [1], 'x']) assert.equal(run.resolveJson(body), body);
    assert.deepEqual(labelCases('/a/<webhook-create:WebhookEndpoints:1>/b'), ['webhook-create']);
});

test('relabelAnswer: "id" as a row of the answer table, "xxxId" by its name, nested too; text bodies stay', () => {
    const label = new RunIds().labeler({ Clients: new Map([[9, 1]]), KitCheckouts: new Map([[4, 1]]) });
    const answer = { status: 200, type: 'application/json', body: { id: 9, clientId: 9, rows: [{ kitCheckoutId: 4, inventoryItemId: 9 }] } };
    assert.deepEqual(relabelAnswer(answer, label, TABLES, 'Clients').body,
        { id: '<new:Clients:1>', clientId: '<new:Clients:1>', rows: [{ kitCheckoutId: '<new:KitCheckouts:1>', inventoryItemId: 9 }] });
    assert.equal(relabelAnswer(answer, label, TABLES, null).body.id, 9);
    const text = { status: 400, type: 'text/plain', body: 'Item 9 not found' };
    assert.deepEqual(relabelAnswer(text, label, TABLES, 'Clients'), text);
});

// #65 step 6c: a queued message names its item inside the JSON text of Payload
test('relabelPayload: the item ids of a queued message, added ones as labels, seeded ones and other numbers as they are', () => {
    const label = new RunIds().labeler({ InventoryItems: new Map([[9, 1]]) });
    assert.equal(relabelPayload('{"item":{"id":9,"name":"N"},"quantity":9,"kit":{"id":2}}', label),
        '{"item":{"id":"<new:InventoryItems:1>","name":"N"},"quantity":9,"kit":{"id":2}}');
    assert.equal(relabelPayload('{"itemId":9,"item":"N","available":3,"minimum":4}', label),
        '{"itemId":"<new:InventoryItems:1>","item":"N","available":3,"minimum":4}');
    assert.equal(relabelPayload(null, label), null);
});

test('signInRow: the Login rows of ActivityLogs and the login notices, nothing else', () => {
    assert.ok(signInRow('ActivityLogs', { Action: 'Login' }));
    assert.ok(signInRow('Notifications', { Kind: 'notice', Name: 'login' }));
    assert.ok(!signInRow('Notifications', { Kind: 'notice', Name: 'checkout' }));
    assert.ok(!signInRow('Notifications', { Kind: 'event', Name: 'login' }));
    assert.ok(!signInRow('ActivityLogs', { Action: 'Checkout' }));
});

test('removeRows (pages-data): the rows above the marks go, each counter back, and one the inserts made goes too', () => {
    const db = new DatabaseSync(':memory:');
    const tables = ['ActivityLogs', 'Categories', 'CheckoutRecords', 'Clients', 'InventoryItems', 'KitCheckouts', 'KitComponents', 'Locations',
        'MaintenanceSchedules', 'MaintenanceVisits', 'Users'];
    for (const t of tables) db.exec(`CREATE TABLE ${t} (Id INTEGER PRIMARY KEY AUTOINCREMENT, V TEXT)`);
    db.exec('CREATE TABLE Sessions (Id INTEGER PRIMARY KEY, UserId INTEGER); CREATE TABLE CheckRecords (CheckoutRecordId INTEGER PRIMARY KEY)');
    const add = t => db.prepare(`INSERT INTO ${t} (V) VALUES ('x')`).run();
    // Every table but KitComponents has had a row (one of them since deleted: its counter is above its rows)
    for (const t of tables.filter(t => t !== 'KitComponents')) add(t), add(t);
    db.exec('DELETE FROM Clients WHERE Id = 2');
    const counters = () => db.prepare('SELECT name, seq FROM sqlite_sequence ORDER BY name').all().map(r => ({ ...r }));
    const was = counters();
    const marks = markTables(db);
    assert.equal(marks.KitComponents.seq, undefined);
    for (const t of tables) add(t), add(t);
    db.exec('INSERT INTO Sessions (UserId) VALUES (3), (1); INSERT INTO CheckRecords VALUES (3), (1)');
    removeRows(db, marks);
    assert.deepEqual(counters(), was, 'KitComponents has no counter again, Clients is back at 2');
    assert.deepEqual(tables.map(t => db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n), [2, 2, 2, 1, 2, 2, 0, 2, 2, 2, 2]);
    assert.deepEqual(db.prepare('SELECT UserId FROM Sessions').all().map(r => r.UserId), [1]);
    assert.deepEqual(db.prepare('SELECT CheckoutRecordId AS id FROM CheckRecords').all().map(r => r.id), [1]);
    db.close();
});
