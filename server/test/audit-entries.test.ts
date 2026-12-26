// src/audit/entries.ts on real databases: what the functions of the app write in a transaction, as entries of the audit history (#236). Which
// thing a row belongs to, what the entry is called, and what must never be in one: a secret, and the name of a client that was deleted.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { addUser, changeOwnPassword, editUser, ownPassword, setPassword, type By } from '../src/accounts/users.ts';
import { resetAdmin } from '../src/accounts/local-reset.ts';
import { readChangeset } from '../src/audit/changeset.ts';
import { entriesOf, LONGEST, type Entry, type EntryRow, type Stored, type Values } from '../src/audit/entries.ts';
import { SERVER } from '../src/audit/who.ts';
import type { Db } from '../src/db/db.ts';
import { asSqlite, run } from '../src/db/sqlite.ts';
import type { DbAccess } from '../src/lib/db-access.ts';
import { bookImport, readImport } from '../src/modules/inventory/import.ts';
import { createClient } from '../src/modules/clients/store.ts';
import { CacheLog } from '../src/modules/lookup/cache.ts';
import { deleteMetadata } from '../src/modules/lookup/explorer.ts';
import { checkInKit, checkOutKit } from '../src/modules/kits/kit-book.ts';
import { sendOut } from '../src/modules/maintenance/maintenance.ts';
import { deleteVendor } from '../src/modules/maintenance/vendors/store.ts';
import { addTemplate, editTemplate } from '../src/modules/numbers/number-templates.ts';
import { createFirst } from '../src/signin/pages/setup.ts';
import { issueToken, useToken } from '../src/signin/reset-tokens.ts';
import { addCategory, deleteCategory } from '../src/stock/categories.ts';
import type { StockChange } from '../src/stock/change.ts';
import { handIn } from '../src/stock/check.ts';
import { deleteClient } from '../src/stock/clients.ts';
import type { MachineRef, RecordRow } from '../src/stock/dto.ts';
import { deleteItem } from '../src/stock/item-delete.ts';
import { setItemTag } from '../src/stock/item-fields.ts';
import { createItem, updateItem, type ItemEdit, type NewItem } from '../src/stock/item-write.ts';
import { deleteLocation, renameLocation, setCheckPlace } from '../src/stock/locations.ts';
import { machinesNow } from '../src/stock/machines.ts';
import { CLIENT_NUMBER, ITEM_NUMBER } from '../src/stock/numbers.ts';
import { consume } from '../src/stock/consume.ts';
import { bookList } from '../src/stock/move.ts';
import { insertRecord, splitOff } from '../src/stock/record-rows.ts';
import { checkIn, checkOut, itemOr, setCheckedOut } from '../src/stock/records.ts';
import { deleteTag } from '../src/stock/tags.ts';
import { list, row } from './scan-helpers.ts';
import { ALEX, english, NOW_TEXT, rows, sql, stock } from './stock-helpers.ts';
import { NOW, setting } from './step7-helpers.ts';

/** The entries of what work writes on this connection. */
function noted(db: Db, work: () => unknown): Entry[] {
    const session = asSqlite(db).createSession();
    try {
        work();
        return entriesOf(db, readChangeset(session.changeset()));
    } finally {
        session.close();
    }
}

function fixture(t: TestContext) {
    const s = stock(t);
    const recorded = (entries: (found: Entry[]) => void): DbAccess => ({
        ...s.access,
        write: (who, body, options) => s.access.write(who, (db) => {
            let result!: ReturnType<typeof body>;
            entries(noted(db, () => result = body(db)));
            return result;
        }, options),
    });
    return {
        ...s,
        /** A write of the app, its messages too, and its entries */
        entries: async (body: (db: Db) => unknown): Promise<Entry[]> => {
            let found: Entry[] = [];
            await recorded((entries) => found = entries).write(SERVER, body);
            return found;
        },
        /** A booking and its entries, by default a day later than the last one, so that no two have the same time */
        booked: async (body: (change: StockChange) => unknown, now = clock += 86_400_000): Promise<Entry[]> => {
            let found: Entry[] = [];
            await s.book(body, { access: recorded((entries) => found = entries), now });
            return found;
        },
        id: (table: string, name: string): number => Number(rows(s.file, `SELECT max(Id) AS Id FROM ${table} WHERE Name = ?`, name)[0]!['Id']),
    };
}
let clock = NOW;

const brief = (entries: readonly Entry[]): unknown[] => entries.map((e) => [e.action, e.entityType, e.entityId, e.data.name]);
const rowsOf = (entry: Entry, table: string): EntryRow[] => entry.data.rows.filter((row) => row.table === table);
const only = (entries: readonly Entry[]): Entry => {
    assert.equal(entries.length, 1, JSON.stringify(brief(entries)));
    return entries[0]!;
};
const edit = (more: Partial<ItemEdit>): ItemEdit => ({
    name: 'Drill', quantity: 5, openingQuantity: 5, minimum: 0, sku: null, location: null, openingLocation: null, locationRequired: null, categoryId: null,
    selectedMetadataId: null, expiry: null, scanWarning: null, description: null, tags: [], allowPartial: false, templateId: null, ...more,
});
const item = (more: Partial<NewItem>): NewItem => ({
    name: 'Drill', quantity: 1, minimum: 0, type: 1, sku: null, location: null, locationRequired: false, categoryId: null, metadataId: null, expiry: null,
    scanWarning: null, description: null, tags: [], allowPartial: false, templateId: null, ...more,
});
const out = (itemId: number, more: Partial<Parameters<typeof checkOut>[1]> = {}) => (c: StockChange) =>
    checkOut(c, { itemId, checkedOutBy: 'Sam', quantity: 1, notes: null, ...more });

test('a check-out is one entry about the item, called as the log calls it', async (t) => {
    const f = fixture(t);
    const drill = f.reusable('Drill', 5);
    // The counter and the time of the change are not in it, as the record says both
    assert.deepEqual(await f.booked(out(drill, { quantity: 2, notes: 'süß', jobNumber: 'J-1' }), NOW), [{
        action: 'CheckOut', entityType: 'InventoryItem', entityId: drill, data: {
            name: 'Drill',
            rows: [{ table: 'CheckoutRecords', id: 1, new: { CheckedOutBy: 'Sam', Quantity: 2, CheckedOutAt: NOW_TEXT, IsLost: 0, Notes: 'süß', JobNumber: 'J-1' } }],
        },
    }]);
    // The update holds no item: it is read from the record. What came back names nobody
    const back = only(await f.booked((c) => checkIn(c, 1, null), NOW + 1000));
    assert.deepEqual([back.action, back.entityId, back.data.rows], ['CheckIn', drill,
        [{ table: 'CheckoutRecords', id: 1, old: { CheckedInAt: null }, new: { CheckedInAt: '2026-12-15 12:00:01' } }]]);
    // A client is there by Id only
    f.client(3, 'K-1', 'Ute', 'Kunde');
    const lent = await f.booked(out(drill, { clientId: 3, checkedOutBy: 'Ute Kunde' }));
    assert.deepEqual([only(lent).data.rows[0]!.new!['ClientId'], /Ute|Kunde/.test(JSON.stringify(lent))], [3, false]);
});

test('an edit: each field old and new, with the names behind the Ids; nothing changed is no entry', async (t) => {
    const f = fixture(t);
    const drill = f.reusable('Drill', 5);
    await f.book((c) => ['Tools', 'Metal'].map((name) => addCategory(c, { name, color: null, locationRequired: false })));
    const [tools, metal] = [f.id('Categories', 'Tools'), f.id('Categories', 'Metal')];
    await f.book((c) => updateItem(c, drill, edit({ categoryId: tools })));
    const changed = only(await f.booked((c) => updateItem(c, drill, edit({ name: 'Hammer', categoryId: metal }))));
    assert.deepEqual(changed, {
        action: 'Updated', entityType: 'InventoryItem', entityId: drill, data: {
            name: 'Hammer', rows: [{
                table: 'InventoryItems', id: drill, old: { Name: 'Drill', CategoryId: { id: tools, name: 'Tools' } },
                new: { Name: 'Hammer', CategoryId: { id: metal, name: 'Metal' } },
            }],
        },
    });
    // The log has its line all the same
    assert.deepEqual(await f.booked((c) => updateItem(c, drill, edit({ name: 'Hammer', categoryId: metal }))), []);
    // A category that goes: its name is read from the deleted row
    const gone = await f.booked((c) => deleteCategory(c, metal));
    assert.deepEqual(brief(gone), [['Updated', 'InventoryItem', drill, 'Hammer'], ['Deleted', 'Category', metal, 'Metal']]);
    assert.deepEqual(gone[0]!.data.rows[0], { table: 'InventoryItems', id: drill, old: { CategoryId: { id: metal, name: 'Metal' } }, new: { CategoryId: null } });
});

test('a tag belongs to the item, by its name, also when the tag is deleted', async (t) => {
    const f = fixture(t);
    const drill = f.reusable('Drill', 5);
    sql(f.file, "INSERT INTO Tags (Id, Name) VALUES (7, 'heavy')");
    assert.deepEqual(only(await f.booked((c) => setItemTag(c, drill, 7, true))), {
        action: 'TagAdded', entityType: 'InventoryItem', entityId: drill,
        data: { name: 'Drill', rows: [{ table: 'InventoryItemTags', id: [drill, 7], new: { TagId: { id: 7, name: 'heavy' } } }] },
    });
    const gone = await f.booked((c) => deleteTag(c, 7));
    assert.deepEqual(brief(gone), [['Updated', 'InventoryItem', drill, 'Drill'], ['Deleted', 'Tag', 7, 'heavy']]);
    assert.deepEqual(gone[0]!.data.rows[0]!.old, { TagId: { id: 7, name: 'heavy' } });
});

test('a kit goes out with two items: one entry for each of the three', async (t) => {
    const f = fixture(t);
    const drill = f.reusable('Drill', 5), screws = f.consumable('Screws', 20), kit = f.kit('Set', [[drill, 1], [screws, 2]]);
    const entries = await f.booked((c) => checkOutKit(c, { kitId: kit, quantity: 1, checkedOutBy: 'Sam', clientId: null, notes: null, allowPartialFallback: false, jobNumber: null }));
    const of = (id: number): Entry => entries.find((e) => e.entityId === id)!;
    assert.deepEqual([entries.length, of(kit).action, of(drill).action, of(screws).action], [3, 'KitCheckOut', 'Updated', 'Updated']);
    assert.deepEqual(of(kit).data.rows.map((row) => row.table).sort(), ['KitCheckouts', 'KitConsumableAllocations']);
    assert.equal(rowsOf(of(kit), 'KitCheckouts')[0]!.new!['CheckedOutBy'], 'Sam');
    assert.deepEqual(rowsOf(of(kit), 'KitConsumableAllocations')[0]!.new!['ConsumableItemId'], { id: screws, name: 'Screws' });
    assert.deepEqual(of(drill).data.rows.map((row) => row.table), ['CheckoutRecords']);
    assert.deepEqual(rowsOf(of(screws), 'InventoryItems')[0], { table: 'InventoryItems', id: screws, old: { Quantity: 20 }, new: { Quantity: 18 } });
    assert.equal(rowsOf(of(screws), 'StockMovements').length, 1);
});

test('a location: the lines of the log without a thing are its own, and each of its items has an entry', async (t) => {
    const f = fixture(t);
    const ids = ['A', 'B', 'C'].map((name) => f.reusable(name, 1));
    sql(f.file, "INSERT INTO Locations (Id, Name) VALUES (4, 'Shelf')");
    sql(f.file, "UPDATE InventoryItems SET Location = 'Shelf'");
    const renamed = await f.booked((c) => renameLocation(c, 4, 'Rack', null));
    assert.deepEqual(brief(renamed), [...ids.map((id, i) => ['Updated', 'InventoryItem', id, 'ABC'[i]]), ['LocationRenamed', 'Location', 4, 'Rack']]);
    assert.deepEqual(renamed[3]!.data.rows, [{ table: 'Locations', id: 4, old: { Name: 'Shelf' }, new: { Name: 'Rack' } }]);
    const deleted = await f.booked((c) => deleteLocation(c, 4, 3));
    assert.deepEqual(brief(deleted).at(-1), ['LocationDeleted', 'Location', 4, 'Rack']);
    sql(f.file, "INSERT INTO Locations (Id, Name) VALUES (5, 'Check')");
    assert.deepEqual(only(await f.booked((c) => setCheckPlace(c, 5, true, null))), {
        action: 'CheckPlaceOn', entityType: 'Location', entityId: 5, data: { name: 'Check', rows: [{ table: 'CheckPlaces', id: 5, new: { LocationId: { id: 5, name: 'Check' } } }] },
    });
    // A location that is made with an item has no line of its own, and gets none of the item's
    const made = await f.booked((c) => createItem(c, item({ location: 'Hook' })));
    assert.deepEqual(brief(made).map((e) => (e as unknown[]).slice(0, 2)).sort(), [['Created', 'InventoryItem'], ['Created', 'Location']]);
});

/** Puts pieces of an item into check at a check place with this Id. */
const intoCheck = (itemId: number, quantity: number, recordId: number | null, place: number) => (c: StockChange) =>
    handIn(c, itemOr(c, itemId), { quantity, recordId }, { id: place, name: 'Check' }, machinesNow(c.db, [itemId]));
function checkPlace(file: string): number {
    sql(file, "INSERT INTO Locations (Id, Name) VALUES (9, 'Check')");
    sql(file, 'INSERT INTO CheckPlaces (LocationId) VALUES (9)');
    return 9;
}

test('a deleted item: its rows and those that hang on them are one entry, though every parent is gone', async (t) => {
    const f = fixture(t);
    const drill = f.reusable('Drill', 5), place = checkPlace(f.file);
    const started = only(await f.booked(intoCheck(drill, 2, 0, place)));
    assert.equal(started.action, 'CheckStart');
    assert.deepEqual(rowsOf(started, 'CheckRecords'), [{ table: 'CheckRecords', id: 1, new: { LocationId: { id: 9, name: 'Check' } } }]);
    await f.book((c) => checkIn(c, 1, null));
    const gone = only(await f.booked((c) => deleteItem(c, drill)));
    assert.deepEqual(brief([gone]), [['Deleted', 'InventoryItem', drill, 'Drill']]);
    assert.deepEqual(gone.data.rows.map((row) => row.table).sort(), ['CheckRecords', 'CheckoutRecords', 'InventoryItems']);
    assert.ok(gone.data.rows.every((row) => row.new === undefined));
    assert.equal(rowsOf(gone, 'InventoryItems')[0]!.old!['Quantity'], 5);
});

test('a deleted kit with a closed checkout takes its allocations along; its items lose their link to it', async (t) => {
    const f = fixture(t);
    const drill = f.reusable('Drill', 5), screws = f.consumable('Screws', 20), kit = f.kit('Set', [[drill, 1], [screws, 2]]);
    await f.book((c) => checkOutKit(c, { kitId: kit, quantity: 1, checkedOutBy: 'Sam', clientId: null, notes: null, allowPartialFallback: false, jobNumber: null }));
    await f.book((c) => checkInKit(c, 1, null));
    const entries = await f.booked((c) => deleteItem(c, kit));
    const gone = entries.find((e) => e.entityId === kit)!;
    assert.deepEqual([gone.action, gone.data.name, gone.data.rows.map((row) => row.table).sort()],
        ['Deleted', 'Set', ['InventoryItems', 'KitCheckouts', 'KitComponents', 'KitComponents', 'KitConsumableAllocations']]);
    assert.deepEqual(brief(entries.filter((e) => e !== gone)), [['Updated', 'InventoryItem', drill, 'Drill']]);
});

test('a row whose parent was gone before goes to the first thing, else it is one for itself; nothing throws', async (t) => {
    const f = fixture(t);
    const drill = f.reusable('Drill', 5);
    const orphans = "INSERT INTO CheckRecords VALUES (88, NULL); INSERT INTO KitConsumableAllocations VALUES (5, 77, 1, 2, 2, NULL);";
    assert.deepEqual(await f.entries((db) => asSqlite(db).exec(orphans)), [
        { action: 'Created', entityType: 'CheckRecords', entityId: null, data: { name: null, rows: [{ table: 'CheckRecords', id: 88, new: {} }] } },
        { action: 'Created', entityType: 'KitConsumableAllocations', entityId: null, data: { name: null, rows: [
            { table: 'KitConsumableAllocations', id: 5, new: { ConsumableItemId: { id: 1, name: 'Drill' }, AllocatedQuantity: 2, UsedQuantity: 2 } }] } },
    ]);
    const both = only(await f.booked((c) => {
        run(c.db, 'DELETE FROM CheckRecords WHERE CheckoutRecordId = 88');
        deleteItem(c, drill);
    }));
    assert.deepEqual([both.action, both.entityId, both.data.rows.map((row) => row.table)], ['Deleted', drill, ['InventoryItems', 'CheckRecords']]);
});

const HASH = 'pbkdf2-marker-hash', by = (id = ALEX.id!): By => ({ id, t: english, now: new Date(NOW) });

test('an account: by the admin, the script, the mail or itself, the entry is about it and holds no secret', async (t) => {
    const f = fixture(t);
    const all: Entry[] = [];
    const account = async (work: (db: Db) => unknown): Promise<Entry> => {
        const entry = only(await f.entries(work));
        all.push(entry);
        return entry;
    };
    const secrets = { PasswordHash: 'changed', SecurityStamp: 'changed' };
    const named = { firstName: 'Samuel', lastName: ' ', email: null, role: 2, active: true };
    // Role and password at once: both lines of the log, one of which names no thing
    const both = await account((db) => editUser(db, 2, named, HASH, by()));
    assert.deepEqual(both, { action: 'PasswordReset', entityType: 'User', entityId: 2, data: {
        name: 'sam', steps: ['Updated', 'PasswordReset'],
        rows: [{ table: 'Users', id: 2, old: { FirstName: null, Role: 3 }, new: { FirstName: 'Samuel', Role: 2 }, hidden: { PasswordHash: 'changed', SecurityStamp: 'set' } }],
    } });
    const set = await account((db) => setPassword(db, { id: 2, username: 'sam' }, HASH + 1, new Date(NOW)));
    assert.deepEqual([set.action, set.entityId, set.data], ['PasswordReset', 2, { name: 'sam', rows: [{ table: 'Users', id: 2, old: {}, new: {}, hidden: secrets }] }]);
    const own = await account((db) => changeOwnPassword(db, ownPassword(db, 2, 'sam')!, HASH + 2, by(2)));
    const script = await account((db) => resetAdmin(db, HASH + 3, new Date(NOW)));
    const raw = await f.access.write(SERVER, (db) => issueToken(db, 2, NOW));
    const mail = await account((db) => useToken(db, raw, HASH + 4, NOW));
    assert.deepEqual(brief([own, script, mail]), [['PasswordReset', 'User', 2, 'sam'], ['PasswordReset', 'User', 1, 'alex'], ['PasswordResetCompleted', 'User', 2, 'sam']]);
    const added = await account((db) => addUser(db, { username: 'new', firstName: null, lastName: null, email: 'n@example.test', role: 2 }, HASH + 5, by()));
    assert.deepEqual([added.action, added.data.rows[0]!.new!['Email'], added.data.rows[0]!.hidden], ['Created', 'n@example.test', { PasswordHash: 'set', SecurityStamp: 'set' }]);
    const stamps = rows(f.file, 'SELECT SecurityStamp FROM Users').map((r) => String(r['SecurityStamp'])).filter((stamp) => stamp.length > 5);
    assert.ok(stamps.length >= 3);
    for (const secret of [HASH, ...stamps]) assert.ok(!JSON.stringify(all).includes(secret));
    // A sign-in changes only the time of the last one, and the wish for a mail nothing: neither is a changed row
    assert.deepEqual(await f.entries((db) => {
        run(db, "UPDATE Users SET LastLoginAt = '2026-12-15 13:00:00' WHERE Id = 1");
        run(db, "INSERT INTO ActivityLogs (UserId, Username, Action, Timestamp) VALUES (1, 'alex', 'Login', '2026-12-15 13:00:00')");
    }), []);
});

test('the first account: the line of the log is about it, and the time zone is a setting of its own', async (t) => {
    const f = fixture(t);
    sql(f.file, 'DELETE FROM Users');
    const entries = await f.entries((db) => createFirst(db, { username: 'boss', firstName: null, lastName: null, email: null, passwordHash: HASH, zone: 'Europe/Berlin' }, [], NOW, NOW));
    assert.deepEqual(brief(entries).map((e) => (e as unknown[]).slice(0, 2)), [['System', 'User'], ['Created', 'AppSetting']]);
    assert.equal(entries[0]!.data.name, 'boss');
    assert.deepEqual([entries[1]!.data.name, entries[1]!.data.rows[0]!.new], ['general.timezone', { Key: 'general.timezone', Value: 'Europe/Berlin' }]);
});

test('the next number of a template: only when somebody typed it', async (t) => {
    const f = fixture(t);
    sql(f.file, 'DELETE FROM NumberTemplates');
    setting(f.file, 'module.numbers.enabled', 'true');
    assert.deepEqual(only(await f.booked((c) => addTemplate(c, ITEM_NUMBER, 'K-0001'))).data.rows[0]!.new, { Kind: ITEM_NUMBER, Prefix: 'K-', NextNumber: 1, Digits: 4 });
    const id = Number(rows(f.file, 'SELECT Id FROM NumberTemplates')[0]!['Id']);
    assert.deepEqual(only(await f.booked((c) => editTemplate(c, id, 'K-0500'))), { action: 'Updated', entityType: 'NumberTemplate', entityId: id,
        data: { name: 'K-', rows: [{ table: 'NumberTemplates', id, old: { NextNumber: 1 }, new: { NextNumber: 500 } }] } });
    // Given to an item, a client, an import
    const made = only(await f.booked((c) => createItem(c, item({ templateId: id }))));
    assert.deepEqual([made.entityType, rowsOf(made, 'InventoryItems')[0]!.new!['SKU']], ['InventoryItem', 'K-0500']);
    await f.book((c) => addTemplate(c, CLIENT_NUMBER, 'C-01'));
    const clients = Number(rows(f.file, "SELECT Id FROM NumberTemplates WHERE Prefix = 'C-'")[0]!['Id']);
    const client = only(await f.booked((c) => createClient(c, { firstName: 'Ute', lastName: null, phone: null, email: null, dateOfBirth: null, address: null, notes: null,
        number: null, numberTemplateId: clients })));
    assert.deepEqual([client.action, client.entityType, client.data.name], ['Created', 'Client', 'C-01']);
    await f.book((c) => addCategory(c, { name: 'Tools', color: null, locationRequired: false, template: id }));
    const file = await readImport('Type,Name,Quantity,MinimumQuantity,SKU,Location,Category,ExpiryDate,Description,ScanWarning,Tags\n'
        + Array.from({ length: 12 }, (_, i) => `Reusable,Saw ${i},1,,,,Tools,,,,"a; b"\n`).join(''), english);
    const imported = await f.booked((c) => bookImport(c, file, true));
    const items = imported.filter((e) => e.entityType === 'InventoryItem');
    assert.deepEqual(items.map((e) => e.data.name), Array.from({ length: 12 }, (_, i) => `Saw ${i}`), 'in the order of the file');
    assert.ok(items.every((e) => e.action === 'Created' && rowsOf(e, 'InventoryItemTags').length === 2));
    assert.deepEqual(imported.filter((e) => e.entityType !== 'InventoryItem').map((e) => [e.entityType, e.data.name]), [['Tag', 'a'], ['Tag', 'b']]);
    assert.equal(rows(f.file, 'SELECT NextNumber FROM NumberTemplates WHERE Id = ?', id)[0]!['NextNumber'], 513);
});

test('a deleted client: its entry counts the loans it was taken out of, and its name never comes back', async (t) => {
    const f = fixture(t);
    const drill = f.reusable('Drill', 9), saw = f.reusable('Saw', 5), place = checkPlace(f.file);
    f.client(3, 'K-3', 'Rumpelstilz', 'Geheim');
    f.client(4, 'K-4', 'Other', null);
    for (const [id, clientId] of [[drill, 3], [drill, 3], [saw, 3], [saw, 4]] as const) await f.booked(out(id, { clientId, checkedOutBy: clientId === 3 ? 'Rumpelstilz Geheim' : 'Other', quantity: 2 }));
    await f.booked((c) => checkIn(c, 2, null));
    // A kit of the client, with a consumable whose movement says who used it: both name the client by Id only
    const screws = f.consumable('Screws', 20), kit = f.kit('Set', [[screws, 2]]);
    const kitOut = await f.booked((c) => checkOutKit(c, { kitId: kit, quantity: 1, checkedOutBy: 'Rumpelstilz Geheim', clientId: 3, notes: null, allowPartialFallback: false, jobNumber: null }));
    assert.deepEqual(kitOut.flatMap((e) => e.data.rows).flatMap((row) => row.new?.['ClientId'] ?? []), [3, 3]);
    assert.doesNotMatch(JSON.stringify(kitOut), /Rumpel/);
    const gone = only(await f.booked((c) => deleteClient(c, 3)));
    assert.deepEqual([gone.action, gone.entityType, gone.entityId, gone.data.name, gone.data.unlinked], ['Deleted', 'Client', 3, 'K-3', 3]);
    assert.deepEqual(gone.data.rows.map((row) => row.table), ['Clients']);

    // The record is copied with the name still in it, then booked, then all of it is deleted
    const later = [...await f.booked(intoCheck(drill, 1, 1, place)), ...await f.booked((c) => checkIn(c, 1, 'fine'))];
    const copies = rows(f.file, "SELECT count(*) AS n FROM CheckoutRecords WHERE InventoryItemId = ? AND CheckedOutBy LIKE '%Rumpel%' AND ClientId IS NULL", drill)[0]!;
    assert.equal(copies['n'], 3, 'the name is in the copy, too');
    for (const { Id } of rows(f.file, 'SELECT Id FROM CheckoutRecords WHERE InventoryItemId = ? AND CheckedInAt IS NULL', drill)) later.push(...await f.booked((c) => checkIn(c, Number(Id), null)));
    later.push(...await f.booked((c) => run(c.db, "UPDATE KitCheckouts SET CheckedOutBy = 'Rumpel', Notes = 'y'")), ...await f.booked((c) => checkInKit(c, 1, null)),
        ...await f.booked((c) => deleteItem(c, kit)), ...await f.booked((c) => deleteItem(c, screws)), ...await f.booked((c) => deleteItem(c, drill)));
    assert.equal(later.filter((e) => e.action === 'Deleted').length, 3);
    assert.doesNotMatch(JSON.stringify(later), /Rumpel|Geheim/);
    // Pieces in check are held by the place, which is in the entry of that booking only
    assert.match(JSON.stringify(later[0]), /In check: Check/);
    assert.doesNotMatch(JSON.stringify(later.slice(1)), /In check/);
    // Something else of the item in the same transaction: that is its entry, the link is still only counted
    const mixed = await f.booked((c) => {
        run(c.db, "UPDATE CheckoutRecords SET Notes = 'x' WHERE ClientId = 4");
        deleteClient(c, 4);
    });
    assert.deepEqual(mixed.map((e) => [e.entityType, e.data.unlinked, e.data.rows[0]!.new]), [['InventoryItem', undefined, { Notes: 'x' }], ['Client', 1, undefined]]);
});

test('a consumable handed to a client by a scanned list: the note the app writes with the name is not in it, before or after the deletion', async (t) => {
    const f = fixture(t), glue = f.consumable('Glue', 20);
    f.client(3, 'K-3', 'Rumpelstilz', 'Geheim');
    // As in every language the app has: the note is not looked for by its words
    const taken = (to: Parameters<typeof list>[1], word: string) => f.booked((c) => {
        const t: StockChange['t'] = (text, ...values) => english(text === 'Taken by {0}' ? word : text, ...values);
        bookList(Object.create(c, { t: { value: t } }) as StockChange, list([row(glue, 2)], to));
    });
    const movement = (entries: Entry[]): EntryRow => rowsOf(only(entries), 'StockMovements')[0]!;
    for (const [to, word] of [[{ clientId: 3 }, 'Taken by {0}'], [{ to: 'K-3' }, 'Mitgenommen von {0}']] as const) {
        const entries = await taken(to, word), { new: now, hidden } = movement(entries);
        assert.deepEqual([only(entries).action, now!['ClientId'], now!['Notes'], now!['UsedBy'], hidden], ['Consume', 3, undefined, undefined, { Notes: 'set' }]);
        assert.doesNotMatch(JSON.stringify(entries), /Rumpel|Geheim/);
    }
    assert.deepEqual(rows(f.file, 'SELECT Notes FROM StockMovements ORDER BY Id').map((r) => r['Notes']), ['Taken by Rumpelstilz Geheim', 'Mitgenommen von Rumpelstilz Geheim']);
    // Any other note is stored, and so is a name without a client
    const typed = movement(await f.booked((c) => consume(c, { itemId: glue, quantity: 1, notes: 'for the roof', clientId: 3 })));
    assert.deepEqual([typed.new!['Notes'], typed.hidden], ['for the roof', undefined]);
    const sam = movement(await taken({ to: 'Sam' }, 'Taken by {0}'));
    assert.deepEqual([sam.new!['Notes'], sam.new!['UsedBy'], sam.hidden], ['Taken by Sam', 'Sam', undefined]);
    // A note that changes, or loses its client, which the app never does: a movement keeps the Id of a deleted client
    const changed = [...await f.booked((c) => run(c.db, "UPDATE StockMovements SET Notes = 'x' WHERE Id = 1")),
        ...await f.booked((c) => run(c.db, "UPDATE StockMovements SET Notes = 'y', ClientId = NULL WHERE Id = 2"))];
    assert.deepEqual(changed.map((e) => e.data.rows[0]!.hidden), [{ Notes: 'changed' }, { Notes: 'changed' }]);
    sql(f.file, "UPDATE StockMovements SET Notes = 'Taken by Rumpelstilz Geheim', ClientId = 3 WHERE Id < 3");

    const later = [...await f.booked((c) => deleteClient(c, 3)), ...await f.booked((c) => deleteItem(c, glue))];
    assert.deepEqual(later.map((e) => [e.action, e.entityType]), [['Deleted', 'Client'], ['Deleted', 'InventoryItem']]);
    assert.deepEqual(rowsOf(later[1]!, 'StockMovements').map((gone) => gone.old!['Notes'] ?? gone.hidden), [{ Notes: 'removed' }, { Notes: 'removed' }, 'for the roof', 'Taken by Sam']);
    assert.doesNotMatch(JSON.stringify([...changed, later[1]]), /Rumpel|Geheim/);
});

test('a visit names its vendor and a loan its piece, also when they are deleted', async (t) => {
    const f = fixture(t), drill = f.reusable('Drill', 5);
    sql(f.file, "INSERT INTO Vendors (Id, Name, CreatedAt, UpdatedAt) VALUES (6, 'Repairs', '2026-01-01 00:00:00', '2026-01-01 00:00:00')");
    const sent = only(await f.booked((c) => sendOut(c, { itemId: drill, quantity: 1, vendorId: 6, notes: null })));
    assert.deepEqual([sent.action, rowsOf(sent, 'MaintenanceVisits')[0]!.new!['VendorId']], ['MaintenanceOut', { id: 6, name: 'Repairs' }]);
    const vendor = await f.entries((db) => deleteVendor(db, 6));
    assert.deepEqual(brief(vendor).sort(), [['Deleted', 'Vendor', 6, 'Repairs'], ['Updated', 'InventoryItem', drill, 'Drill']]);
    assert.deepEqual(rowsOf(vendor.find((e) => e.entityType === 'InventoryItem')!, 'MaintenanceVisits')[0]!.old, { VendorId: { id: 6, name: 'Repairs' } });

    sql(f.file, `INSERT INTO ItemUnits (Id, InventoryItemId, SerialNumber, SerialKey, CreatedAt) VALUES (8, ${drill}, 'SN-8', 'SN-8', '2026-01-01 00:00:00')`);
    const lent = only(await f.booked((c) => {
        const { record } = out(drill)(c);
        run(c.db, 'UPDATE CheckoutRecords SET UnitId = 8 WHERE Id = ?', BigInt(record.id));
    }));
    const piece = { id: 8, name: 'SN-8' };
    assert.deepEqual(rowsOf(lent, 'CheckoutRecords')[0]!.new!['UnitId'], piece);
    const gone = only(await f.entries((db) => asSqlite(db).exec('UPDATE CheckoutRecords SET UnitId = NULL; DELETE FROM ItemUnits WHERE Id = 8')));
    assert.deepEqual(rowsOf(gone, 'CheckoutRecords')[0], { table: 'CheckoutRecords', id: 1, old: { UnitId: piece }, new: { UnitId: null } });
});

/** Installs a part, as the booking writes it. */
const into = (itemId: number, installedIn: MachineRef, checkedOutBy: string, quantity = 1) => (c: StockChange): RecordRow => {
    setCheckedOut(c, itemOr(c, itemId), itemOr(c, itemId).checkedOut + quantity);
    c.log('CheckOut', itemId, 'in');
    return insertRecord(c, {
        itemId, checkedOutBy, quantity, checkedOutAt: c.at, checkedInAt: null, isLost: false, notes: null, clientId: null, jobNumber: null,
        writtenOffAt: null, writtenOffBy: null, kitCheckoutId: null, unit: null, installedIn, comesBack: installedIn.kind === 'client' ? true : null, installedFor: installedIn.kind === 'client' ? 3 : null,
    });
};
const MACHINE = "INSERT INTO ClientMachines (Id, ClientId, Name, Number, NumberKey, CreatedAt) VALUES (5, 3, 'PC of Geheim', 'p-1', 'P-1', 'x')";

test("a part names its machine, a client's by its Id only, which is a thing of its own", async (t) => {
    const f = fixture(t), laptop = f.reusable('Laptop', 1), ram = f.reusable('RAM', 5);
    f.client(3, 'K-3', 'Rumpelstilz', 'Geheim');
    sql(f.file, `INSERT INTO ItemUnits (Id, InventoryItemId, SerialNumber, SerialKey, CreatedAt) VALUES (8, ${laptop}, 'SN-8', 'SN-8', '2026-01-01 00:00:00')`);
    sql(f.file, 'INSERT INTO NumberTemplates VALUES (99, ?, ?, 1, 1)', CLIENT_NUMBER, 'p-');
    // The template that gave the number is no entry
    const added = only(await f.entries((db) => asSqlite(db).exec(`${MACHINE}; UPDATE NumberTemplates SET NextNumber = 2 WHERE Id = 99`)));
    assert.deepEqual([...brief([added]), added.data.rows], [['Created', 'ClientMachine', 5, 'p-1'],
        [{ table: 'ClientMachines', id: 5, new: { ClientId: 3, Name: 'PC of Geheim', Number: 'p-1', CreatedAt: 'x' } }]]);
    let part!: RecordRow;
    const own = only(await f.booked(into(ram, { kind: 'own', id: 8 }, 'Laptop (S/N SN-8)'))), theirs = only(await f.booked((c) => part = into(ram, { kind: 'client', id: 5 }, 'PC of Geheim (S/N p-1)', 3)(c)));
    const [mine, his] = [own, theirs].map((entry) => rowsOf(entry, 'CheckoutRecords')[0]!.new!) as [Values, Values];
    assert.deepEqual([own.entityId, mine['InstalledInUnitId'], mine['CheckedOutBy']], [ram, { id: 8, name: 'SN-8' }, 'Laptop (S/N SN-8)']);
    assert.deepEqual([theirs.entityId, his['InstalledInClientMachineId'], his['ComesBack'], his['InstalledForClientId'], his['CheckedOutBy']], [ram, 5, 1, 3, undefined]);
    // The text is in a copy, too, and in what is deleted with the item
    const later = await f.booked((c) => splitOff(c, part, 1));
    for (const id of [1, 2, 3]) later.push(...await f.booked((c) => checkIn(c, id, null)));
    assert.deepEqual(rows(f.file, "SELECT count(*) AS n FROM CheckoutRecords WHERE CheckedOutBy LIKE '%Geheim%'")[0]!['n'], 2);
    later.push(...await f.booked((c) => deleteItem(c, ram)));
    assert.deepEqual(later.map((e) => e.action), ['Updated', 'PartOut', 'PartOut', 'PartOut', 'Deleted']);
    assert.doesNotMatch(JSON.stringify([theirs, later]), /Geheim|p-1/);
});

test('a deleted client with a machine: both entries count what no longer points to them, and no part that was in it has one', async (t) => {
    const f = fixture(t), parts = ['RAM', 'SSD', 'Fan'].map((name) => f.reusable(name, 5));
    for (const id of [3, 4]) f.client(id, `K-${id}`, 'Rumpelstilz', 'Geheim');
    sql(f.file, `${MACHINE}, (6, 4, 'Mac', 'm', 'M', 'x')`);
    for (const [i, id] of [5, 5, 5, 6].entries()) await f.booked((c) => checkIn(c, into(parts[i % 3]!, { kind: 'client', id }, 'PC of Geheim (S/N p-1)')(c).id, null));
    await f.booked(out(parts[0]!, { clientId: 3, checkedOutBy: 'Rumpelstilz Geheim' }));
    const gone = await f.booked((c) => deleteClient(c, 3));
    assert.deepEqual(gone.map((e) => [e.action, e.entityType, e.entityId, e.data.unlinked]).sort(), [['Deleted', 'Client', 3, 1], ['Deleted', 'ClientMachine', 5, 3]]);
    // A machine alone. A link that is emptied while its machine stays is an entry
    const empty = 'UPDATE CheckoutRecords SET InstalledInClientMachineId = NULL WHERE InstalledInClientMachineId = 6';
    assert.deepEqual(only(await f.entries((db) => asSqlite(db).exec(empty))).data.rows[0]!.old, { InstalledInClientMachineId: 6 });
    sql(f.file, 'UPDATE CheckoutRecords SET InstalledInClientMachineId = 6 WHERE Id = 4');
    assert.equal(only(await f.entries((db) => asSqlite(db).exec(`${empty}; DELETE FROM ClientMachines WHERE Id = 6`))).data.unlinked, 1);
});

test('an address without what is behind the host, a key only by its start, a value that is long in parts', async (t) => {
    const f = fixture(t);
    const add = (url: string, secret: string | null) => (db: Db): void =>
        void run(db, "INSERT INTO WebhookEndpoints (Url, Events, Secret, Enabled, CreatedAt) VALUES (?, 'all', ?, 1, '2026-12-15 12:00:00')", url, secret);
    const hook = only(await f.entries(add('https://user:pw@hooks.example.test:8443/T0KEN?a=T0KEN', 'T0KEN')));
    assert.deepEqual([hook.data.name, hook.data.rows[0]!.new!['Url'], hook.data.rows[0]!.hidden], ['https://hooks.example.test:8443', 'https://hooks.example.test:8443', { Secret: 'set' }]);
    const change = (statement: string) => f.entries((db) => asSqlite(db).exec(statement));
    const path = only(await change("UPDATE WebhookEndpoints SET Url = 'https://hooks.example.test:8443/T0KEN2', Secret = NULL"));
    assert.deepEqual(path.data.rows[0], { table: 'WebhookEndpoints', id: 1, old: {}, new: {}, hidden: { Url: 'changed', Secret: 'removed' } });
    const host = only(await change("UPDATE WebhookEndpoints SET Url = 'http://other.test/T0KEN2'"));
    assert.deepEqual(host.data.rows[0], { table: 'WebhookEndpoints', id: 1, old: { Url: 'https://hooks.example.test:8443' }, new: { Url: 'http://other.test' } });
    const none = [...await change("UPDATE WebhookEndpoints SET Url = 'T0KEN'"), ...await change('DELETE FROM WebhookEndpoints')];
    assert.deepEqual(none.map((e) => [e.data.name, e.data.rows[0]!.hidden]), [[null, { Url: 'changed' }], [null, { Url: 'removed' }]]);
    const key = await change("INSERT INTO ApiKeys (Name, KeyHash, Prefix, Enabled, CreatedAt) VALUES ('Shop', 'T0KEN', 'inv_ab', 1, '2026-12-15 12:00:00')");
    assert.deepEqual([key[0]!.data.name, key[0]!.data.rows[0]!.new!['Prefix'], key[0]!.data.rows[0]!.hidden], ['Shop', 'inv_ab', { KeyHash: 'set' }]);
    assert.doesNotMatch(JSON.stringify([hook, path, host, none, key]), /T0KEN|pw/);

    const drill = f.reusable('Drill', 5), long = `${'x'.repeat(LONGEST - 1)}\u{1F600}`;
    const described = async (text: string): Promise<Stored> => only(await f.booked((c) => updateItem(c, drill, edit({ description: text })))).data.rows[0]!.new!['Description']!;
    const cut = await described(long) as { cut: string; length: number; sha256: string };
    assert.deepEqual([cut.cut, cut.length], ['x'.repeat(LONGEST - 1), LONGEST + 1], 'no half a character');
    const other = await described(`${long}!`) as typeof cut;
    assert.ok(other.cut === cut.cut && other.sha256 !== cut.sha256);
    assert.equal(await described('x'.repeat(LONGEST)), 'x'.repeat(LONGEST));
});

test('product data and safety data sheets: fetched again with the same content is no entry', async (t) => {
    const f = fixture(t);
    const glue = f.consumable('Glue', 5);
    const sheet = (id: number, word: string, at: string): string => 'DELETE FROM SafetyDataSheets; INSERT INTO SafetyDataSheets (Id, InventoryItemId, Source, ChemicalName, SignalWord, FetchedAt) '
        + `VALUES (${id}, ${glue}, 'pubchem', 'Acetone', '${word}', '${at}')`;
    const change = (statement: string) => f.entries((db) => asSqlite(db).exec(statement));
    assert.deepEqual(brief(await change(sheet(1, 'Danger', '2026-12-15 12:00:00'))), [['Updated', 'InventoryItem', glue, 'Glue']]);
    assert.deepEqual(await change(sheet(2, 'Danger', '2026-12-16 12:00:00')), []);
    assert.deepEqual(await change("UPDATE SafetyDataSheets SET FetchedAt = '2026-12-17 12:00:00'"), []);
    const changed = only(await change(sheet(3, 'Warning', '2026-12-18 12:00:00')));
    assert.deepEqual(changed.data.rows.map((row) => (row.new ?? row.old)!['FetchedAt']), ['2026-12-17 12:00:00', '2026-12-18 12:00:00']);

    sql(f.file, "INSERT INTO ProductMetadata (Id, Barcode, Source, Name, FetchedAt) VALUES (6, '4006381333931', 'test', 'Pen', '2026-01-01 00:00:00')");
    sql(f.file, 'UPDATE InventoryItems SET SelectedMetadataId = 6, IsMetadataMatched = 1 WHERE Id = ?', glue);
    assert.deepEqual(await change("UPDATE ProductMetadata SET FetchedAt = '2026-12-17 12:00:00'"), []);
    const gone = await f.entries((db) => deleteMetadata(db, 6, undefined, new CacheLog(() => {})));
    assert.deepEqual(brief(gone), [['Updated', 'InventoryItem', glue, 'Glue'], ['Deleted', 'ProductMetadata', 6, 'Pen']]);
    assert.deepEqual(gone[0]!.data.rows[0]!.old, { IsMetadataMatched: 1, SelectedMetadataId: { id: 6, name: 'Pen' } });
});

test('a table or a column the list does not know is an error, so that no value is read by a wrong name', async (t) => {
    const f = fixture(t);
    await assert.rejects(f.entries((db) => asSqlite(db).exec('CREATE TABLE "New" ("Id" INTEGER PRIMARY KEY); INSERT INTO "New" VALUES (1)')), /does not know the table New/);
    await assert.rejects(f.entries((db) => asSqlite(db).exec("ALTER TABLE Tags ADD COLUMN New TEXT; INSERT INTO Tags VALUES (1, 'a', 'b')")), /does not know the columns of Tags/);
});
