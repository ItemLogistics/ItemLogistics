// The rows of the write area services (#461): what is agreed with the client of the seed, in each state, two that a checkout and a kit named that came back, and what is out: under an
// entry, lost, free, of nobody, of another client, and a kit with its member. Added when the area starts and removed when it is over, as those of order-fixtures.mjs.
import { FIXTURES as F, SEED_TIME as T, SEED_TIME_LATER as T2 } from './fixtures.mjs';
import { dbFile, inWrite } from './app-db.mjs';
import { adder } from './item-write-fixtures.mjs';

// The ids are those of order-fixtures.mjs, whose rows are gone by then
const REUSABLE = 1, KIT = 2, FIRST = 66001, ITEM = FIRST, KIT_ITEM = FIRST + 1, OTHER = FIRST;

// read, forever, planned, ended: only the reads are about them. Every day is long over or far off, so that no state changes with the day of a run
const ENTRIES = {
    read: { Name: 'S <b>updates</b>', Number: 'S-1; "x"', StartsOn: '2025-01-01', EndsOn: '2099-12-31', Notes: 'S by phone\nonly' },
    forever: { Name: '=S+1' }, planned: { Name: 'S later', StartsOn: '2099-01-01' }, ended: { Name: 'S old', EndsOn: '2025-12-31' },
    change: { Name: 'S change', Number: 'S-2' }, remove: { Name: 'S remove' }, record: { Name: 'S record' }, kit: { Name: 'S kit' },
    other: { Name: 'S other', ClientId: OTHER },
};
const ids = names => Object.fromEntries(names.map((name, i) => [name, FIRST + i]));
export const S = {
    ...ids(Object.keys(ENTRIES)),
    item: ITEM, kitItem: KIT_ITEM,
    // back: it is over. under, lost and the member of the kit that is out: under `read`. free, second: without an entry. nobody: of no client. others: of another one
    out: ids(['back', 'under', 'lost', 'free', 'second', 'nobody', 'others', 'member']),
    kitOut: ids(['back', 'out']),
};

export function setUpServices({ dataDir }) {
    const file = dbFile(dataDir);
    inWrite(file, db => {
        const { add, item } = adder(db);
        add('Clients', { Id: OTHER, FirstName: 'S', LastName: 'Other', CreatedAt: T, UpdatedAt: T });
        for (const [name, more] of Object.entries(ENTRIES)) add('ClientServices', { Id: S[name], ClientId: F.client, CreatedAt: T, UpdatedAt: T, ...more });
        item(ITEM, 'S drill', REUSABLE, 30, { SKU: 'S-DRILL', CheckedOutCount: 8, LostCount: 1 });
        item(KIT_ITEM, 'S kit', KIT, 0);
        add('KitComponents', { KitItemId: KIT_ITEM, ComponentItemId: ITEM, Quantity: 1 });
        const WHO = { CheckedOutBy: 'Ada Example', ClientId: F.client }, whole = { Quantity: 1, CheckedOutAt: T, IsLost: 0 };
        // Both came back: an entry that a checkout named once is kept too
        add('KitCheckouts', { Id: S.kitOut.back, KitItemId: KIT_ITEM, ...WHO, ...whole, CheckedInAt: T2, NeedsReconciliation: 0, ServiceId: S.kit });
        add('KitCheckouts', { Id: S.kitOut.out, KitItemId: KIT_ITEM, ...WHO, ...whole, NeedsReconciliation: 0, ServiceId: S.read });
        const record = (name, more) => add('CheckoutRecords', { Id: S.out[name], InventoryItemId: ITEM, ...WHO, ...whole, ...more });
        record('back', { CheckedInAt: T2, ServiceId: S.record });
        record('under', { Quantity: 2, JobNumber: 'S-J1', ServiceId: S.read });
        record('lost', { IsLost: 1, ServiceId: S.read });
        record('free'); record('second', { Quantity: 2 });
        record('nobody', { CheckedOutBy: 'Paula Person', ClientId: null });
        record('others', { CheckedOutBy: 'S Other', ClientId: OTHER });
        record('member', { KitCheckoutId: S.kitOut.out, ServiceId: S.read });
    });
    return () => inWrite(file, db => {
        for (const table of ['CheckRecords', 'PreparedRecords']) db.prepare(`DELETE FROM ${table} WHERE CheckoutRecordId IN (SELECT Id FROM CheckoutRecords WHERE InventoryItemId = ?)`).run(ITEM);
        // Only the order of this area is there: those of the orders are gone
        db.prepare('DELETE FROM PreparedOrders WHERE Id >= ?').run(FIRST);
        // The checkouts of other areas have higher ids and stay
        for (const table of ['StockMovements', 'CheckoutRecords']) db.prepare(`DELETE FROM ${table} WHERE InventoryItemId = ?`).run(ITEM);
        db.prepare('DELETE FROM KitCheckouts WHERE KitItemId = ?').run(KIT_ITEM);
        db.prepare('DELETE FROM KitComponents WHERE KitItemId = ?').run(KIT_ITEM);
        db.prepare('DELETE FROM InventoryItems WHERE Id IN (?, ?)').run(ITEM, KIT_ITEM);
        db.prepare('DELETE FROM ClientServices WHERE Id >= ?').run(FIRST);
        db.prepare('DELETE FROM Clients WHERE Id = ?').run(OTHER);
        db.prepare("DELETE FROM ScanRequests WHERE substr(RequestId, 1, 9) = 'services-'").run();
    });
}
