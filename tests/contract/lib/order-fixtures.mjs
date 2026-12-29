// The rows of the write area orders (#454): prepared orders in each state, with pieces of reusable items and of consumables. Added when the area
// starts and removed when it is over, as those of condition-fixtures.mjs: as long as an order is open, the frame of every page links to the orders.
import { FIXTURES as F, SEED_TIME as T, SEED_TIME_LATER as T2 } from './fixtures.mjs';
import { dbFile, inWrite } from './app-db.mjs';
import { adder } from './item-write-fixtures.mjs';

// The ids are below those of write-off-fixtures.mjs
const CONSUMABLE = 0, REUSABLE = 1, KIT = 2, FIRST = 66001;
const ids = names => Object.fromEntries(names.map((name, i) => [name, FIRST + i]));

// read, empty, handed, cancelled: only the reads are about them. The day of the review is long over, or far off
const ORDERS = {
    read: { ClientId: F.client, ForName: 'Ada Example', Wanted: 'P <b>two</b> drills', JobNumber: 'P-1', LocationId: FIRST, ReviewOn: '2025-03-01', ReadyAt: T2, ReadyBy: 'c-staff', HandedOverAt: T2 },
    empty: { ForName: '=P <i>empty</i>; "x"' },
    handed: { ForName: 'Paula Person', HandedOverAt: T2, EndedAt: T2, EndedBy: 'c-staff', Outcome: 'HandedOver' },
    cancelled: { ForName: 'Paula Person', EndedAt: T2, EndedBy: 'c-staff', Outcome: 'Cancelled' },
    change: { ForName: 'Paula Person', Wanted: 'P old' }, add: { ForName: 'Paula Person' }, back: { ForName: 'Paula Person', ReadyAt: T2, ReadyBy: 'c-staff' },
    hand: { ClientId: F.client, ForName: 'Ada Example', JobNumber: 'P-2' }, cancel: { ForName: 'Paula Person' }, place: { ForName: 'Paula Person' }, finish: { ForName: 'Paula Person', HandedOverAt: T2 },
};
const UNITS = ['read', 'handed', 'cancelled', 'shelf', 'check', 'maybe', 'back', 'hand', 'place'];
// The records in check: of which order, how many, with which piece. gone: its hand over or its cancellation is over
const RECORDS = {
    read: { of: 'read', unit: 'read' }, readTwo: { of: 'read', Quantity: 2 }, handed: { of: 'handed', unit: 'handed', gone: T2 }, cancelled: { of: 'cancelled', unit: 'cancelled', gone: null },
    back: { of: 'back', unit: 'back' }, backTwo: { of: 'back', Quantity: 2 }, hand: { of: 'hand', unit: 'hand' }, handTwo: { of: 'hand', Quantity: 2 },
    cancel: { of: 'cancel', Quantity: 2 }, place: { of: 'place', unit: 'place' }, finish: { of: 'finish' },
};
const CONSUMABLES = { read: [5, 1], handed: [0, 3], cancelled: [4, 0], back: [6, 0], hand: [6, 0], cancel: [3, 0] };

export const P = {
    item: ids(['read', 'work', 'glue', 'paste', 'kit', 'none']), unit: ids(UNITS), order: ids(Object.keys(ORDERS)),
    record: ids([...Object.keys(RECORDS), 'check', 'lent']),
    shelf: FIRST, check: FIRST + 1,
};

export function setUpOrders({ dataDir }) {
    const file = dbFile(dataDir);
    inWrite(file, db => {
        const { add, item } = adder(db);
        add('Locations', { Id: P.shelf, Name: 'P <table>' });
        add('Locations', { Id: P.check, Name: 'P check' });
        add('CheckPlaces', { LocationId: P.check });
        item(P.item.read, 'P read', REUSABLE, 6, { SKU: 'P-READ', CheckedOutCount: 3 });
        item(P.item.work, 'P work', REUSABLE, 30, { SKU: 'P-WORK', CheckedOutCount: 12 });
        item(P.item.glue, 'P glue', CONSUMABLE, 10, { SKU: 'P-GLUE', ExpiryDate: '2099-01-31' });
        item(P.item.paste, 'P paste', CONSUMABLE, 40, { SKU: 'P-PASTE' });
        item(P.item.kit, 'P kit', KIT, 0);
        item(P.item.none, 'P none', REUSABLE, 0);
        for (const [name, more] of Object.entries(ORDERS)) add('PreparedOrders', { Id: P.order[name], ReviewOn: '2099-01-01', CreatedAt: T, CreatedBy: 'c-mgr', ...more });
        const itemOf = of => (['read', 'handed', 'cancelled'].includes(of) ? P.item.read : P.item.work);
        for (const name of UNITS) add('ItemUnits', { Id: P.unit[name], InventoryItemId: itemOf(name), SerialNumber: `P-${name}`, SerialKey: `P-${name}`.toUpperCase(), CreatedAt: name === 'maybe' ? T2 : T, LeftStock: 0 });
        const record = (Id, InventoryItemId, more) => add('CheckoutRecords', { Id, InventoryItemId, Quantity: 1, CheckedOutAt: T, IsLost: 0, ...more });
        for (const [name, { of, unit, gone, Quantity = 1 }] of Object.entries(RECORDS)) {
            record(P.record[name], itemOf(of), { CheckedOutBy: `Prepared order ${P.order[of]}`, Quantity, UnitId: unit === undefined ? null : P.unit[unit], CheckedInAt: gone === undefined ? null : T2 });
            add('CheckRecords', { CheckoutRecordId: P.record[name], LocationId: null });
            add('PreparedRecords', { CheckoutRecordId: P.record[name], OrderId: P.order[of], HandedOverAt: gone ?? null });
        }
        record(P.record.check, P.item.work, { CheckedOutBy: 'In check: P check', UnitId: P.unit.check });
        add('CheckRecords', { CheckoutRecordId: P.record.check, LocationId: P.check });
        record(P.record.lent, P.item.work, { CheckedOutBy: 'Paula Person', Quantity: 2 });
        for (const [i, [name, [Quantity, HandedOver]]] of Object.entries(CONSUMABLES).entries())
            add('PreparedConsumables', { Id: FIRST + i, OrderId: P.order[name], InventoryItemId: ['read', 'handed', 'cancelled'].includes(name) ? P.item.glue : P.item.paste, Quantity, HandedOver });
    });
    return () => inWrite(file, db => {
        const between = [P.item.read, P.item.none], records = 'SELECT Id FROM CheckoutRecords WHERE InventoryItemId BETWEEN ? AND ?';
        for (const table of ['CheckRecords', 'PreparedRecords']) db.prepare(`DELETE FROM ${table} WHERE CheckoutRecordId IN (${records})`).run(...between);
        for (const table of ['PreparedConsumables', 'PreparedOrders']) db.prepare(`DELETE FROM ${table} WHERE Id >= ?`).run(FIRST);
        for (const table of ['StockMovements', 'CheckoutRecords', 'ItemUnits']) db.prepare(`DELETE FROM ${table} WHERE InventoryItemId BETWEEN ? AND ?`).run(...between);
        db.prepare('DELETE FROM InventoryItems WHERE Id BETWEEN ? AND ?').run(...between);
        db.prepare('DELETE FROM CheckPlaces WHERE LocationId = ?').run(P.check);
        db.prepare('DELETE FROM Locations WHERE Id IN (?, ?)').run(P.shelf, P.check);
        db.prepare("DELETE FROM ScanRequests WHERE substr(RequestId, 1, 7) = 'orders-'").run();
    });
}
