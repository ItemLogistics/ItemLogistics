// The rows of the write area services (#461): what is agreed with the client of the seed, in each state, and two that a checkout and a kit name.
// Added when the area starts and removed when it is over, as those of order-fixtures.mjs.
import { FIXTURES as F, SEED_TIME as T, SEED_TIME_LATER as T2 } from './fixtures.mjs';
import { dbFile, inWrite } from './app-db.mjs';
import { adder } from './item-write-fixtures.mjs';

// The ids are those of order-fixtures.mjs, whose rows are gone by then
const REUSABLE = 1, KIT = 2, FIRST = 66001, ITEM = FIRST, KIT_ITEM = FIRST + 1;

// read, forever, planned, ended: only the reads are about them. Every day is long over or far off, so that no state changes with the day of a run
const ENTRIES = {
    read: { Name: 'S <b>updates</b>', Number: 'S-1; "x"', StartsOn: '2025-01-01', EndsOn: '2099-12-31', Notes: 'S by phone\nonly' },
    forever: { Name: '=S+1' }, planned: { Name: 'S later', StartsOn: '2099-01-01' }, ended: { Name: 'S old', EndsOn: '2025-12-31' },
    change: { Name: 'S change', Number: 'S-2' }, remove: { Name: 'S remove' }, record: { Name: 'S record' }, kit: { Name: 'S kit' },
};
export const S = Object.fromEntries(Object.keys(ENTRIES).map((name, i) => [name, FIRST + i]));

export function setUpServices({ dataDir }) {
    const file = dbFile(dataDir);
    inWrite(file, db => {
        const { add, item } = adder(db);
        for (const [name, more] of Object.entries(ENTRIES)) add('ClientServices', { Id: S[name], ClientId: F.client, CreatedAt: T, UpdatedAt: T, ...more });
        item(ITEM, 'S drill', REUSABLE, 2);
        item(KIT_ITEM, 'S kit', KIT, 1);
        // Both came back: an entry that a checkout named once is kept too
        add('CheckoutRecords', { Id: FIRST, InventoryItemId: ITEM, CheckedOutBy: 'Ada Example', ClientId: F.client, Quantity: 1, CheckedOutAt: T, CheckedInAt: T2, IsLost: 0, ServiceId: S.record });
        add('KitCheckouts', { Id: FIRST, KitItemId: KIT_ITEM, CheckedOutBy: 'Ada Example', ClientId: F.client, Quantity: 1, CheckedOutAt: T, CheckedInAt: T2, IsLost: 0, NeedsReconciliation: 0, ServiceId: S.kit });
    });
    return () => inWrite(file, db => {
        db.prepare('DELETE FROM ClientServices WHERE Id >= ?').run(FIRST);
        // The checkouts of other areas have higher ids and stay
        for (const table of ['CheckoutRecords', 'KitCheckouts']) db.prepare(`DELETE FROM ${table} WHERE Id = ?`).run(FIRST);
        db.prepare('DELETE FROM InventoryItems WHERE Id IN (?, ?)').run(ITEM, KIT_ITEM);
        db.prepare("DELETE FROM ScanRequests WHERE substr(RequestId, 1, 9) = 'services-'").run();
    });
}
