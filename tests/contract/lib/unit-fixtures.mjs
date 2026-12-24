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
    item: counter(FIRST)(['checkout', 'bySku', 'out', 'checkin', 'checkinPart', 'lost', 'found', 'writeOff', 'move', 'link', 'linkPart', 'linked', 'read',
        // Rows of a scanned list (/api/scan/move)
        'scanOut', 'scanBack', 'scanCheck', 'scanNumbered', 'scanAsk', 'scanChosen',
        // Numbers entered, changed and removed
        'add', 'full', 'gone', 'rename', 'remove', 'removeGone',
        // Returns taken back (#199); the first has no piece with a number
        'undo', 'undoCheck', 'undoPiece', 'undoTaken']),
    unit: counter(60001)(['checkout', 'bySku', 'out', 'checkin', 'checkinPart', 'lost', 'found', 'writeOff', 'move', 'link', 'linkPart', 'linked', 'spare',
        // The other pieces of read, which only the reads name
        'read', 'readOut', 'readCheck', 'readLost', 'readRemoved',
        'scanOut', 'scanBack', 'scanCheck', 'scanNumbered', 'scanAsk', 'scanChosen',
        'add', 'full', 'gone', 'rename', 'remove', 'removeGone', 'renameRemoved', 'undoPiece', 'undoTaken']),
    record: counter(FIRST)(['out', 'checkin', 'checkinPart', 'lost', 'found', 'writeOff', 'link', 'linkPart', 'linked', 'read', 'readOut', 'readBack', 'readCheck', 'readLost',
        'scanBack', 'scanCheck', 'scanNumbered', 'scanAsk', 'scanChosen', 'add',
        'undo', 'undoCheck', 'undoPiece', 'undoTaken', 'undoTakenAgain']),
    place: counter(FIRST)(['shelf', 'own', 'check', 'scan']),
};

/** When the returns that are taken back were made: as the area starts, as a return can be undone for some minutes only. */
export const undoFrom = { at: null };

export function setUpUnits({ dataDir }) {
    undoFrom.at = new Date().toISOString();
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
            ['link', 1, { LostCount: 1 }], ['linkPart', 4, { CheckedOutCount: 3 }], ['linked', 3, { CheckedOutCount: 1 }], ['read', 6, { CheckedOutCount: 3, LostCount: 1, Location: 'U shelf' }],
            ['scanOut', 2], ['scanBack', 2, { CheckedOutCount: 1 }], ['scanCheck', 2, { CheckedOutCount: 1 }], ['scanNumbered', 1, { CheckedOutCount: 1 }],
            ['scanAsk', 4, { CheckedOutCount: 2 }], ['scanChosen', 4, { CheckedOutCount: 2 }],
            ['add', 4, { CheckedOutCount: 2 }], ['full', 1], ['gone', 2], ['rename', 2], ['remove', 2], ['removeGone', 2],
            ['undo', 3], ['undoCheck', 2], ['undoPiece', 2], ['undoTaken', 2, { CheckedOutCount: 1 }],
        ]) item(U.item[name], `U ${name}`, REUSABLE, Quantity, counts);
        for (const name of Object.keys(U.item).filter(n => n !== 'undo' && n !== 'undoCheck')) unit(name, `U-${name}`, { writeOff: { LocationId: 2 }, read: { LocationId: U.place.own }, gone: { RetiredAt: T2, LeftStock: 1 }, remove: { LocationId: 2 } }[name] ?? {});
        add('ItemUnits', { Id: U.unit.spare, InventoryItemId: U.item.linked, SerialNumber: 'U-spare', SerialKey: 'U-SPARE', CreatedAt: T2, LeftStock: 0 });
        add('ItemUnits', { Id: U.unit.renameRemoved, InventoryItemId: U.item.rename, SerialNumber: 'U-renameRemoved', SerialKey: 'U-RENAMEREMOVED', CreatedAt: T2, RetiredAt: T2, LeftStock: 0 });
        for (const name of ['out', 'checkin', 'lost', 'linked', 'scanBack', 'scanCheck', 'scanNumbered']) record(name, { UnitId: U.unit[name] });
        for (const name of ['found', 'writeOff']) record(name, { UnitId: U.unit[name], ...lost });
        record('checkinPart', { Quantity: 3, JobNumber: 'J-900' });
        record('linkPart', { Quantity: 3, JobNumber: 'J-900' });
        record('link', lost);
        // Out before the piece got its number
        for (const name of ['scanAsk', 'scanChosen', 'add']) record(name, { Quantity: 2, JobNumber: 'J-900' });
        // One piece in each state, one out without a number since before they got theirs, and a loan that ended
        for (const [name, Name] of [['shelf', 'U shelf'], ['own', 'U own shelf'], ['check', 'U check'], ['scan', 'U scan check']]) add('Locations', { Id: U.place[name], Name });
        for (const name of ['check', 'scan']) add('CheckPlaces', { LocationId: U.place[name] });
        for (const name of ['readOut', 'readCheck', 'readLost', 'readRemoved'])
            add('ItemUnits', {
                Id: U.unit[name], InventoryItemId: U.item.read, SerialNumber: `U-${name}`, SerialKey: `U-${name}`.toUpperCase(), CreatedAt: T2, LeftStock: 0,
                RetiredAt: name === 'readRemoved' ? T2 : null,
            });
        const read = (name, more) => record(name, { InventoryItemId: U.item.read, ...more });
        read('read');
        read('readBack', { UnitId: U.unit.readOut, CheckedInAt: T2 });
        read('readOut', { UnitId: U.unit.readOut, CheckedOutAt: T2 });
        read('readCheck', { UnitId: U.unit.readCheck, CheckedOutBy: 'In check: U check' });
        add('CheckRecords', { CheckoutRecordId: U.record.readCheck, LocationId: U.place.check });
        read('readLost', { UnitId: U.unit.readLost, ...lost });
        // Just returned or released: with another note than before, from check, one piece, and one that is out again
        const back = { CheckedInAt: undoFrom.at.replace('T', ' ').replace('Z', '') };
        record('undo', { ...back, Quantity: 2, Notes: 'Wrong button', JobNumber: 'J-900' });
        record('undoCheck', { ...back, CheckedOutBy: 'In check: U scan check' });
        add('CheckRecords', { CheckoutRecordId: U.record.undoCheck, LocationId: U.place.scan });
        for (const name of ['undoPiece', 'undoTaken']) record(name, { ...back, UnitId: U.unit[name] });
        record('undoTakenAgain', { InventoryItemId: U.item.undoTaken, UnitId: U.unit.undoTaken, CheckedOutAt: T2 });
    });
}
