// The rows of the write area units (#10): items with single pieces that have a serial number, some of them out or lost. Added
// when the area starts, with ids far above those of the seeds, as lib/item-write-fixtures.mjs does; like the rows
// every other write leaves, they stay.
import { SEED_TIME as T, SEED_TIME_LATER as T2 } from './fixtures.mjs';
import { dbFile } from './db-rows.mjs';
import { adder } from './item-write-fixtures.mjs';
import { inWrite } from './report-fixtures.mjs';

const REUSABLE = 1, FIRST = 50001;
const counter = start => names => Object.fromEntries(names.map(name => [name, start++]));

// One item, piece and record per case, by the name of the case
export const U = {
    item: counter(FIRST)(['checkout', 'bySku', 'out', 'checkin', 'checkinPart', 'lost', 'found', 'writeOff', 'move', 'link', 'linkPart', 'linked']),
    unit: counter(60001)(['checkout', 'bySku', 'out', 'checkin', 'checkinPart', 'lost', 'found', 'writeOff', 'move', 'link', 'linkPart', 'linked', 'spare']),
    record: counter(FIRST)(['out', 'checkin', 'checkinPart', 'lost', 'found', 'writeOff', 'link', 'linkPart', 'linked']),
};

export function setUpUnits({ dataDir }) {
    inWrite(dbFile(dataDir), db => {
        const { add, item } = adder(db);
        const unit = (name, SerialNumber, more = {}) => add('ItemUnits', {
            Id: U.unit[name], InventoryItemId: U.item[name], SerialNumber, SerialKey: SerialNumber.toUpperCase(), CreatedAt: T2, LeftStock: 0, ...more,
        });
        const record = (name, more = {}) => add('CheckoutRecords', {
            Id: U.record[name], InventoryItemId: U.item[name], CheckedOutBy: 'Bob Builder', Quantity: 1, CheckedOutAt: T, IsLost: 0, ...more,
        });
        const lost = { IsLost: 1, CheckedInAt: T2 };
        for (const [name, Quantity, counts] of [
            ['checkout', 3], ['bySku', 1], ['out', 2, { CheckedOutCount: 1 }], ['checkin', 2, { CheckedOutCount: 1 }], ['checkinPart', 4, { CheckedOutCount: 3 }],
            ['lost', 2, { CheckedOutCount: 1 }], ['found', 2, { LostCount: 1 }], ['writeOff', 2, { LostCount: 1 }], ['move', 2],
            ['link', 1, { LostCount: 1 }], ['linkPart', 4, { CheckedOutCount: 3 }], ['linked', 3, { CheckedOutCount: 1 }],
        ]) item(U.item[name], `U ${name}`, REUSABLE, Quantity, counts);
        for (const name of Object.keys(U.item)) unit(name, `U-${name}`, name === 'writeOff' ? { LocationId: 2 } : {});
        add('ItemUnits', { Id: U.unit.spare, InventoryItemId: U.item.linked, SerialNumber: 'U-spare', SerialKey: 'U-SPARE', CreatedAt: T2, LeftStock: 0 });
        for (const name of ['out', 'checkin', 'lost', 'linked']) record(name, { UnitId: U.unit[name] });
        for (const name of ['found', 'writeOff']) record(name, { UnitId: U.unit[name], ...lost });
        record('checkinPart', { Quantity: 3, JobNumber: 'J-900' });
        record('linkPart', { Quantity: 3, JobNumber: 'J-900' });
        record('link', lost);
    });
}
