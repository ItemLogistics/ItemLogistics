// The rows of the write areas page-items-edge and page-import (#65 step 10h): the changes of an item, a quick-add and the CSV
// import, each on rows of its own as in every write area. They are added when the area starts, not by the seed, and with
// ids far above those of the seeds, so no other record depends on them and they depend on no other row. Like the
// rows every other write leaves, they stay.
import { FIXTURES, SEED_TIME as T, SEED_TIME_LATER as T2, USERS } from './fixtures.mjs';
import { dbFile } from './db-rows.mjs';
import { inWrite } from './report-fixtures.mjs';

const CONSUMABLE = 0, REUSABLE = 1, KIT = 2, ITEM_NUMBER = 1;
const counter = start => names => Object.fromEntries(names.map(name => [name, start++]));

// E: the ids of page-items-edge
export const E = {
    item: counter(30001)(['numberInUse',
        // edit
        'moved', 'untouched', 'emptied', 'fraction', 'noOpening', 'below', 'alreadyBelow', 'negative', 'skuRemoved', 'skuKept',
        'placeMoved', 'placeEmptied', 'placeCase', 'openedWithout', 'noPlace', 'needsPlace', 'keepsRequired', 'metadata', 'gone', 'blankName',
        'noTags', 'tagCase', 'kitFlag', 'categoryCleared',
        // delete
        'everything', 'memberKit', 'usedInKit', 'kitBack', 'kitBackPart', 'kitOut', 'kitOutPart',
        // convert
        'visitClosed', 'lost', 'inMaintenance', 'convertMinimum']),
    category: counter(8001)(['place']),
    template: counter(8001)(['taken', 'blank', 'kept']),
    tag: counter(8001)(['old', 'umlaut', 'deleted']),
    metadata: counter(8001)(['chosen']),
    record: counter(30001)(['open', 'closed', 'lost', 'kitBack', 'kitOut']),
    kitCheckout: counter(30001)(['usedPart', 'back', 'out']),
    // An id no row has: a category or product data deleted while the window was open
    gone: 999999,
};
// M: the ids of page-import
export const M = { category: counter(8101)(['place', 'numbered', 'umlaut']), template: counter(8101)(['numbered', 'umlaut']) };

// adder(db): add(table, row), and item(id, name, type, quantity, more) made by the first admin
export function adder(db) {
    const adminId = db.prepare('SELECT Id FROM Users WHERE Username = ?').get(USERS.admin.username).Id;
    const add = (table, row) => db.prepare(`INSERT INTO ${table} (${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`)
        .run(...Object.values(row));
    const item = (Id, Name, ItemType, Quantity, more = {}) => add('InventoryItems', {
        Id, Name, Quantity, Location: ItemType === KIT ? null : 'Shelf A', LocationRequired: 0, SKU: null, MinimumQuantity: 0,
        CategoryId: FIXTURES.category.tools, IsPublic: 0, IsMetadataMatched: 0, CreatedAt: T, UpdatedAt: T, CreatedByUserId: adminId, ItemType,
        ...(ItemType === REUSABLE ? { CheckedOutCount: 0, LostCount: 0, OutForMaintenanceCount: 0 } : {}),
        ...(ItemType === KIT ? { AllowPartial: 0 } : {}),
        ...more,
    });
    return { add, item, adminId };
}

export function setUpItemWrites({ dataDir }) {
    inWrite(dbFile(dataDir), db => {
        const { add, item, adminId } = adder(db);
        const I = E.item;
        // The rows that hang on an item, with an id far up too, as the record of a delete names it
        let next = 30001;
        const hang = (table, row) => add(table, { Id: next++, ...row });
        add('Categories', { Id: E.category.place, Name: 'E Needs Place', LocationRequired: 1 });
        for (const [key, Prefix] of [['taken', 'EA-'], ['blank', 'EB-'], ['kept', 'EC-']])
            add('NumberTemplates', { Id: E.template[key], Kind: ITEM_NUMBER, Prefix, NextNumber: 1, Digits: 4 });
        for (const [key, Name] of [['old', 'e-old'], ['umlaut', 'e-Übung'], ['deleted', 'e-deleted']]) add('Tags', { Id: E.tag[key], Name });
        add('ProductMetadata', { Id: E.metadata.chosen, Barcode: '4006381333955', Source: 'OpenFoodFacts', Name: 'Chosen Pen', FetchedAt: T });

        // The first number of a template is taken, in lower case
        item(I.numberInUse, 'E Number In Use', CONSUMABLE, 1, { SKU: 'ea-0001' });
        item(I.moved, 'E Stock Moved', CONSUMABLE, 12, { SKU: 'E-MOVED' });
        item(I.untouched, 'E Quantity Untouched', CONSUMABLE, 12);
        item(I.emptied, 'E Quantity Emptied', CONSUMABLE, 9);
        item(I.fraction, 'E Quantity Fraction', CONSUMABLE, 9);
        item(I.noOpening, 'E No Opening Quantity', CONSUMABLE, 9);
        item(I.below, 'E Pieces Out', REUSABLE, 6, { CheckedOutCount: 2, LostCount: 1, OutForMaintenanceCount: 1 });
        item(I.alreadyBelow, 'E Already Below', REUSABLE, 1, { CheckedOutCount: 3 });
        item(I.negative, 'E Negative', CONSUMABLE, 5);
        item(I.skuRemoved, 'E Sku Removed', CONSUMABLE, 5, { SKU: 'E-GONE' });
        item(I.skuKept, 'E Sku Kept', CONSUMABLE, 5, { SKU: 'E-KEPT' });
        item(I.placeMoved, 'E Place Moved', CONSUMABLE, 5, { Location: 'E Van' });
        item(I.placeEmptied, 'E Place Emptied', CONSUMABLE, 5);
        item(I.placeCase, 'E Place Case', CONSUMABLE, 5, { Location: 'Workbench' });
        item(I.openedWithout, 'E Opened Without', CONSUMABLE, 5, { Location: 'E Van' });
        item(I.noPlace, 'E No Place', CONSUMABLE, 5);
        item(I.needsPlace, 'E Needs Place', CONSUMABLE, 5, { CategoryId: E.category.place });
        item(I.keepsRequired, 'E Keeps Required', CONSUMABLE, 5, { LocationRequired: 1 });
        item(I.metadata, 'E Metadata', CONSUMABLE, 5);
        item(I.gone, 'E Category Gone', CONSUMABLE, 5, { CategoryId: null });
        item(I.blankName, 'E Blank Name', CONSUMABLE, 5);
        item(I.noTags, 'E No Tags Sent', CONSUMABLE, 5);
        item(I.tagCase, 'E Tag Case', CONSUMABLE, 5);
        item(I.kitFlag, 'E Kit Flag', KIT, 1);
        item(I.categoryCleared, 'E Category Cleared', CONSUMABLE, 5, { ExpiryDate: '2027-05-01', ScanWarning: 'Old', Description: 'Old' });
        for (const name of ['noTags', 'tagCase']) add('InventoryItemTags', { InventoryItemId: I[name], TagId: E.tag.old });

        // Deleted with a row in every table that hangs on an item
        item(I.everything, 'E Everything', REUSABLE, 6, { SKU: 'E-ALL', CheckedOutCount: 1, LostCount: 1, OutForMaintenanceCount: 1 });
        add('InventoryItemTags', { InventoryItemId: I.everything, TagId: E.tag.deleted });
        item(I.memberKit, 'E Member Kit', KIT, 1);
        item(I.usedInKit, 'E Used In Kit', CONSUMABLE, 18);
        hang('KitComponents', { KitItemId: I.memberKit, ComponentItemId: I.everything, Quantity: 1 });
        hang('KitComponents', { KitItemId: I.memberKit, ComponentItemId: I.usedInKit, Quantity: 2 });
        const record = (Id, InventoryItemId, more = {}) => add('CheckoutRecords',
            { Id, InventoryItemId, CheckedOutBy: 'Bob Builder', Quantity: 1, CheckedOutAt: T, IsLost: 0, ...more });
        record(E.record.open, I.everything, { JobNumber: 'J-900' });
        record(E.record.closed, I.everything, { CheckedInAt: T2 });
        record(E.record.lost, I.everything, { CheckedInAt: T2, IsLost: 1 });
        hang('ItemCosts', { InventoryItemId: I.everything, UnitCost: '12.50', UpdatedAt: T });
        hang('MaintenanceSchedules', { InventoryItemId: I.everything, IntervalValue: 6, IntervalUnit: 1, UpdatedAt: T });
        hang('MaintenanceVisits', { InventoryItemId: I.everything, Quantity: 1, OutForMaintenanceAt: T });
        hang('MaintenanceVisits', { InventoryItemId: I.everything, Quantity: 1, OutForMaintenanceAt: T, ReturnedAt: T2 });
        hang('SafetyDataSheets', { InventoryItemId: I.everything, Source: 'PubChem', ChemicalName: 'Acetone', FetchedAt: T });
        const used = (InventoryItemId, more = {}) => hang('StockMovements',
            { InventoryItemId, ChangeType: 'Consume', Quantity: 2, Timestamp: T, UserId: adminId, Username: USERS.admin.username, ...more });
        used(I.everything);

        // A consumable drawn by a kit checkout; a kit back with its history, and one still out
        const kit = (id, KitItemId, more = {}) => add('KitCheckouts',
            { Id: id, KitItemId, CheckedOutBy: 'Bob Builder', Quantity: 1, CheckedOutAt: T, IsLost: 0, NeedsReconciliation: 0, ...more });
        const drawn = (KitCheckoutId, ConsumableItemId) => {
            hang('KitConsumableAllocations', { KitCheckoutId, ConsumableItemId, AllocatedQuantity: 2, UsedQuantity: 2 });
            used(ConsumableItemId, { KitCheckoutId });
        };
        kit(E.kitCheckout.usedPart, I.memberKit, { CheckedInAt: T2 });
        drawn(E.kitCheckout.usedPart, I.usedInKit);
        for (const [name, back] of [['kitBack', true], ['kitOut', false]]) {
            const part = I[`${name}Part`], checkout = E.kitCheckout[back ? 'back' : 'out'];
            item(I[name], back ? 'E Kit Back' : 'E Kit Out', KIT, 1);
            item(part, `${back ? 'E Kit Back' : 'E Kit Out'} Part`, REUSABLE, 3, { CheckedOutCount: back ? 0 : 1 });
            hang('KitComponents', { KitItemId: I[name], ComponentItemId: part, Quantity: 1 });
            kit(checkout, I[name], back ? { CheckedInAt: T2 } : {});
            record(E.record[name], part, { KitCheckoutId: checkout, ...(back ? { CheckedInAt: T2 } : {}) });
        }

        item(I.visitClosed, 'E Visit Closed', REUSABLE, 2, { MinimumQuantity: 1, SKU: 'E-CONVERT' });
        hang('MaintenanceVisits', { InventoryItemId: I.visitClosed, Quantity: 1, OutForMaintenanceAt: T, ReturnedAt: T2 });
        hang('MaintenanceSchedules', { InventoryItemId: I.visitClosed, IntervalValue: 1, IntervalUnit: 2, UpdatedAt: T });
        item(I.lost, 'E Lost', REUSABLE, 3, { LostCount: 1 });
        item(I.inMaintenance, 'E In Maintenance', REUSABLE, 3, { OutForMaintenanceCount: 2 });
        item(I.convertMinimum, 'E Convert Minimum', CONSUMABLE, 0, { MinimumQuantity: 4, ExpiryDate: '2027-05-01' });
    });
}

export function setUpImports({ dataDir }) {
    inWrite(dbFile(dataDir), db => {
        const { add } = adder(db);
        add('NumberTemplates', { Id: M.template.numbered, Kind: ITEM_NUMBER, Prefix: 'MN-', NextNumber: 1, Digits: 4 });
        add('NumberTemplates', { Id: M.template.umlaut, Kind: ITEM_NUMBER, Prefix: 'GERÄT-', NextNumber: 1, Digits: 4 });
        add('Categories', { Id: M.category.place, Name: 'M Needs Place', LocationRequired: 1 });
        add('Categories', { Id: M.category.numbered, Name: 'M Numbered', LocationRequired: 0, NumberTemplateId: M.template.numbered });
        add('Categories', { Id: M.category.umlaut, Name: 'M Geräte', LocationRequired: 0, NumberTemplateId: M.template.umlaut });
    });
}
