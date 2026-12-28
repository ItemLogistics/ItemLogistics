// The rows of the write area asset-number (#457): one item whose pieces have an additional number or none. Added when the area starts,
// with ids far above those of the seeds, like those of lib/unit-fixtures.mjs; they stay.
import { SEED_TIME_LATER as T2 } from './fixtures.mjs';
import { dbFile, inWrite } from './app-db.mjs';
import { adder } from './item-write-fixtures.mjs';

const REUSABLE = 1, FIRST = 80001;

// The pieces by the name of the case that changes them; the reads are about read, twin and readRemoved, which no write touches
const PIECES = {
    set: {}, change: { asset: 'B-OLD' }, clear: { asset: 'B-CLEAR' }, taker: {},
    // The number of the last one is free: only its serial number was removed
    holder: { asset: 'B-HELD' }, gone: { asset: 'B-GONE', RetiredAt: T2, LeftStock: 1 }, removed: { asset: 'B-FREE', RetiredAt: T2 },
    read: { asset: 'B-Read' }, twin: {}, readRemoved: { asset: 'B-REMOVED', RetiredAt: T2 },
    back: { asset: 'B-BACK', RetiredAt: T2 },
};

export const B = {
    item: FIRST, read: FIRST + 1,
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
    });
}
