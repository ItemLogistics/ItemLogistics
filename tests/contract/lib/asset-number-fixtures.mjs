// The rows of the write area asset-number (#457): an item whose pieces have an additional number or none, one that only the reads name, and
// one for the lists of the Reports page with a piece in each state. Added when the area starts,
// with ids far above those of the seeds, like those of lib/unit-fixtures.mjs; they stay.
import { SEED_TIME as T, SEED_TIME_LATER as T2 } from './fixtures.mjs';
import { dbFile, inWrite } from './app-db.mjs';
import { adder } from './item-write-fixtures.mjs';

// The records are below those of machine-fixtures.mjs, whose area counts on from the last one
const REUSABLE = 1, FIRST = 80001, RECORDS = 69001;

// The pieces by the name of the case that changes them; the reads are about read, twin and readRemoved, which no write touches
const PIECES = {
    set: {}, change: { asset: 'B-OLD' }, clear: { asset: 'B-CLEAR' }, taker: {},
    // The number of the last one is free: only its serial number was removed
    holder: { asset: 'B-HELD' }, gone: { asset: 'B-GONE', RetiredAt: T2, LeftStock: 1 }, removed: { asset: 'B-FREE', RetiredAt: T2 },
    read: { asset: 'B-Read' }, twin: {}, readRemoved: { asset: 'B-REMOVED', RetiredAt: T2 },
    back: { asset: 'B-BACK', RetiredAt: T2 },
};

// On the shelf without an additional number, with a person, in check, lost, and written off on a day of its own
const BOOKS = { shelf: {}, out: { asset: 'B-OUT' }, check: { asset: 'B-CHECK' }, lost: { asset: '=B-LOST' }, off: { asset: 'B-OFF', RetiredAt: T2, LeftStock: 1 } };

export const B = {
    item: FIRST, read: FIRST + 1, books: FIRST + 2,
    /** When the last of those was written off */
    day: '2025-02-03',
    unit: Object.fromEntries(Object.keys(PIECES).map((name, i) => [name, FIRST + i])),
};

export function setUpAssetNumbers({ dataDir }) {
    inWrite(dbFile(dataDir), db => {
        const { add, item } = adder(db);
        item(B.item, 'B numbered', REUSABLE, 6);
        // Its SKU is the additional number of a piece of it, and the serial number of another piece is too
        item(B.read, 'B read', REUSABLE, 2, { SKU: 'B-SKU' });
        for (const [name, { asset = null, ...more }] of Object.entries(PIECES)) {
            const SerialNumber = name === 'twin' ? 'B-read' : `S-${name}`;
            add('ItemUnits', {
                Id: B.unit[name], InventoryItemId: ['read', 'twin', 'readRemoved'].includes(name) ? B.read : B.item, SerialNumber, SerialKey: SerialNumber.toUpperCase(),
                CreatedAt: T2, LeftStock: 0, AssetNumber: asset, AssetKey: asset?.toUpperCase() ?? null, ...more,
            });
        }
        item(B.books, 'B books', REUSABLE, 4, { SKU: 'B-BOOKS', Location: 'B shelf', CheckedOutCount: 2, LostCount: 1 });
        add('Locations', { Id: FIRST, Name: 'B check' });
        add('CheckPlaces', { LocationId: FIRST });
        for (const [i, [name, { asset = null, ...more }]] of Object.entries(BOOKS).entries()) {
            const Id = FIRST + 100 + i, SerialNumber = `S-books-${name}`;
            add('ItemUnits', { Id, InventoryItemId: B.books, SerialNumber, SerialKey: SerialNumber.toUpperCase(), CreatedAt: T2, LeftStock: 0, AssetNumber: asset, AssetKey: asset, ...more });
            const record = RECORDS + i;
            if (name !== 'shelf') add('CheckoutRecords', {
                Id: record, InventoryItemId: B.books, UnitId: Id, CheckedOutBy: 'Bob Builder', Quantity: 1, CheckedOutAt: T, IsLost: Number(name === 'lost'), CheckedInAt: ['lost', 'off'].includes(name) ? T2 : null,
                ...(name === 'off' ? { WrittenOffAt: `${B.day} 12:00:00`, WrittenOffBy: 'admin' } : {}),
            });
            if (name === 'check') add('CheckRecords', { CheckoutRecordId: record, LocationId: FIRST });
        }
    });
}
