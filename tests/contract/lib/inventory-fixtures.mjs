// The rows of the write area inventory-data (#65 step 10h, writes/inventory-data.mjs): what the list of /Inventory can show.
// setUpInventory adds them when the area starts and returns the function that removes them, puts the id counters back and
// fails when anything else is left, as the reports do (lib/report-fixtures.mjs), so no other record changes. Their ids are
// far above those of the seeds, so a row added there moves none of them.
//
// Expiry dates: two are fixed, years away in both directions; those near today are relative to the day of the run, and
// the page's dates for them are masked as any date (lib/mask.mjs).
import { HOSTILE } from './data-fixtures.mjs';
import { dbFile, diffRows, readRows } from './db-rows.mjs';
import { SEED_TIME as T, SEED_TIME_LATER as T2 } from './fixtures.mjs';
import { adder } from './item-write-fixtures.mjs';
import { addDays, inWrite, siteToday } from './report-fixtures.mjs';

const CONSUMABLE = 0, REUSABLE = 1, KIT = 2;
const FIRST = 20001;
const TABLES = ['Categories', 'Tags', 'InventoryItems', 'KitComponents', 'SafetyDataSheets', 'CheckoutRecords', 'KitCheckouts', 'MaintenanceSchedules', 'MaintenanceVisits'];

export const INVENTORY = {
    // Every row but the plain one and the parts of the kit is in the category shelf
    category: { shelf: 9001, hostile: 9002 },
    tag: { zulu: 9001, alpha: 9002, hostile: 9003 },
    // The item opened by ?open=
    open: FIRST,
    // The days from today of the relative expiry dates
    expiresIn: [-1, 0, 30, 31],
};

export function addInventory(db, today) {
    const { add, item: addItem } = adder(db);
    const { category, tag } = INVENTORY;
    add('Categories', { Id: category.shelf, Name: 'I Shelf Goods', Color: '#0d6efd', LocationRequired: 0 });
    add('Categories', { Id: category.hostile, Name: HOSTILE.script, Color: HOSTILE.colour, LocationRequired: 0 });
    for (const [key, Name] of [['zulu', 'i-zulu'], ['alpha', 'I-Alpha'], ['hostile', HOSTILE.scriptEnd]]) add('Tags', { Id: tag[key], Name });
    let next = FIRST;
    const item = (Name, ItemType, Quantity, more = {}) => {
        addItem(next, Name, ItemType, Quantity, { CategoryId: category.shelf, Location: 'I Rack', ...more });
        return next++;
    };
    const tagged = (InventoryItemId, ...tags) => tags.forEach(TagId => add('InventoryItemTags', { InventoryItemId, TagId }));
    const sheet = (InventoryItemId, Pictograms, FetchedAt) =>
        add('SafetyDataSheets', { InventoryItemId, Source: 'PubChem', ChemicalName: 'I Chemical', Pictograms, FetchedAt });

    tagged(item('I Tagged', CONSUMABLE, 7, { SKU: 'I-TAG', Description: 'Only the description says quokka' }), tag.zulu, tag.alpha);
    // Expiry
    item('I Expired', CONSUMABLE, 4, { ExpiryDate: '2025-03-03' });
    for (const n of INVENTORY.expiresIn) item(`I Expires ${n}`, CONSUMABLE, 4, { ExpiryDate: addDays(today, n) });
    item('I Expires Later', CONSUMABLE, 4, { ExpiryDate: '2099-12-31' });
    // Status: low before lost before out; pieces in maintenance are not there either
    item('I Low', CONSUMABLE, 2, { MinimumQuantity: 5 });
    item('I At Minimum', CONSUMABLE, 5, { MinimumQuantity: 5 });
    item('I Empty', CONSUMABLE, 0);
    item('I Below Zero', CONSUMABLE, -3);
    item('I Low And Lost', REUSABLE, 3, { MinimumQuantity: 3, LostCount: 1, CheckedOutCount: 1 });
    item('I Lost And Out', REUSABLE, 9, { LostCount: 1, CheckedOutCount: 2 });
    const out = item('I Out', REUSABLE, 3, { CheckedOutCount: 3 });
    const inMaintenance = item('I In Maintenance', REUSABLE, 4, { OutForMaintenanceCount: 1 });
    // What ?state= asks for (#199): out since today, overdue, in check, all of it in check
    const checkout = (InventoryItemId, CheckedOutAt, inCheck = false) => {
        add('CheckoutRecords', { InventoryItemId, CheckedOutBy: 'I Borrower', Quantity: 1, CheckedOutAt, IsLost: 0 });
        if (inCheck) db.exec('INSERT INTO CheckRecords (CheckoutRecordId) SELECT max(Id) FROM CheckoutRecords');
    };
    checkout(out, `${today} 00:00:00`);
    checkout(out, T, true);
    checkout(item('I Overdue', REUSABLE, 3, { CheckedOutCount: 1 }), T);
    checkout(item('I In Check', REUSABLE, 3, { CheckedOutCount: 1 }), T, true);
    // Maintenance long due: of an item that is out for it, and of one that is here
    for (const InventoryItemId of [inMaintenance, item('I Maintenance Due', REUSABLE, 2)])
        add('MaintenanceSchedules', { InventoryItemId, LastMaintainedDate: T, IntervalValue: 1, IntervalUnit: 1, UpdatedAt: T });
    add('MaintenanceVisits', { InventoryItemId: inMaintenance, Quantity: 1, OutForMaintenanceAt: T });
    // Kits: the torch limits the full one to 2
    const battery = item('I Part Battery', CONSUMABLE, 11, { CategoryId: null }), torch = item('I Part Torch', REUSABLE, 3, { CategoryId: null, CheckedOutCount: 1 });
    const kit = item('I Kit', KIT, 1, { SKU: 'I-KIT', AllowPartial: 1 });
    add('KitComponents', { KitItemId: kit, ComponentItemId: battery, Quantity: 4 });
    add('KitComponents', { KitItemId: kit, ComponentItemId: torch, Quantity: 1 });
    add('KitCheckouts', { KitItemId: kit, CheckedOutBy: 'I Borrower', Quantity: 1, CheckedOutAt: T, IsLost: 0, NeedsReconciliation: 0 });
    item('I Kit Without Parts', KIT, 1, { Location: null });
    // Without a category, a place and a SKU, and with a SKU and a place of blanks
    item('I Plain', CONSUMABLE, 1, { CategoryId: null, Location: null });
    item('I Blank Texts', CONSUMABLE, 1, { SKU: '  ', Location: '' });
    // Safety data sheets: each name once per item in any case, the newest sheet first; every picture, and a name without one
    const solvent = item('I Solvent', CONSUMABLE, 3);
    sheet(solvent, 'Flammable; Corrosive;flammable', T);
    sheet(solvent, 'Irritant;Flammable; ;Unknown Hazard', T2);
    sheet(item('I Every Pictogram', CONSUMABLE, 3), 'Explosive;Oxidizing;Compressed Gas;Gas cylinder;Acute Toxic;Toxic;Environmental Hazard;Health Hazard;Harmful', T);
    sheet(item('I Sheet Without Pictograms', CONSUMABLE, 3), null, T);
    // The search of the page finds both, whichever way it is typed (#199); SQLite alone lowers only A to Z
    item('I Öltuch', CONSUMABLE, 2);
    item('I öllappen', CONSUMABLE, 2);
    item('I {0} Braces', CONSUMABLE, 2);
    tagged(item(HOSTILE.script, CONSUMABLE, 2, { SKU: HOSTILE.attribute, Location: HOSTILE.single, CategoryId: category.hostile }), tag.hostile);
}

export function setUpInventory({ dataDir }) {
    const file = dbFile(dataDir), was = readRows(file);
    const marks = {};
    inWrite(file, db => {
        for (const table of TABLES) marks[table] = {
            top: db.prepare(`SELECT coalesce(max(Id), 0) AS id FROM ${table}`).get().id,
            seq: db.prepare('SELECT seq FROM sqlite_sequence WHERE name = ?').get(table)?.seq,
        };
        addInventory(db, siteToday());
    });
    return function tearDown() {
        inWrite(file, db => {
            db.prepare('DELETE FROM InventoryItemTags WHERE InventoryItemId > ?').run(marks.InventoryItems.top);
            db.prepare('DELETE FROM CheckRecords WHERE CheckoutRecordId > ?').run(marks.CheckoutRecords.top);
            for (const table of [...TABLES].reverse()) {
                db.prepare(`DELETE FROM ${table} WHERE Id > ?`).run(marks[table].top);
                if (marks[table].seq === undefined) db.prepare('DELETE FROM sqlite_sequence WHERE name = ?').run(table);
                else db.prepare('UPDATE sqlite_sequence SET seq = ? WHERE name = ?').run(marks[table].seq, table);
            }
        });
        const now = readRows(file), left = diffRows(was, now);
        const counters = Object.keys({ ...was.sequence, ...now.sequence }).filter(t => t !== 'Notifications' && was.sequence[t] !== now.sequence[t]);
        if (Object.keys(left).length || counters.length)
            throw new Error(`inventory-data left rows behind: ${JSON.stringify(left).slice(0, 500)} ${counters.join(', ')}`);
    };
}
