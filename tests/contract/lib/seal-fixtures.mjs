// The rows of the write area seals (#460): an item with one case for each write, sealed, opened, broken, lent and in check, and a part that is inside a
// sealed one. Added when the area starts and removed when it is over, as those of service-fixtures.mjs. What can be taken back is that only for some
// minutes, so those seals are as old as the run.
import { SEED_TIME as T, SEED_TIME_LATER as T2 } from './fixtures.mjs';
import { dbFile, inWrite } from './app-db.mjs';
import { adder } from './item-write-fixtures.mjs';

// The ids are those of service-fixtures.mjs, whose rows are gone by then
const REUSABLE = 1, FIRST = 66001, ITEM = FIRST;
const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

// Only the reads are about the first four
const UNITS = ['whole', 'broken', 'away', 'removed', 'bare', 'put', 'taken', 'look', 'lookNo', 'lookAsk', 'open', 'afterAll', 'late', 'wrong', 'lent', 'lentNo', 'lentScan', 'full'];
/** Each with its seal, by the name of its piece; those with ended have none now */
const SEALS = {
    whole: {}, broken: { Outcome: 'Broken', EndedAt: T2, EndedBy: 'C Ada' }, away: { Outcome: 'Opened', EndedAt: T2, EndedBy: 'C Ada' }, removed: { Outcome: 'Opened', EndedAt: T, EndedBy: 'C Ada' },
    look: {}, lookNo: {}, lookAsk: {}, open: {}, afterAll: { Outcome: 'Broken', EndedBy: 'C Ada' }, late: { Outcome: 'Broken', EndedAt: T2, EndedBy: 'C Ada' }, wrong: {}, lent: {}, lentNo: {}, lentScan: {}, full: {},
};
const OUT = ['away', 'lent', 'lentNo', 'lentScan'], CHECKED = ['broken', 'afterAll', 'late'];
const ids = names => Object.fromEntries(names.map((name, i) => [name, FIRST + i]));
export const L = { item: ITEM, unit: { ...ids(UNITS), part: FIRST + UNITS.length }, seal: ids(Object.keys(SEALS)), record: ids([...OUT, ...CHECKED, 'part']), check: FIRST };

export function setUpSeals({ dataDir }) {
    const file = dbFile(dataDir);
    inWrite(file, db => {
        const { add, item } = adder(db);
        add('Locations', { Id: L.check, Name: 'L bench' });
        add('CheckPlaces', { LocationId: L.check });
        item(ITEM, 'L case', REUSABLE, UNITS.length - 1, { CheckedOutCount: OUT.length + CHECKED.length });
        item(ITEM + 1, 'L cable', REUSABLE, 1, { CheckedOutCount: 1 });
        const piece = (Id, InventoryItemId, name, more = {}) => add('ItemUnits', { Id, InventoryItemId, SerialNumber: `L-${name}`, SerialKey: `L-${name}`.toUpperCase(), CreatedAt: T, LeftStock: 0, ...more });
        for (const name of UNITS) piece(L.unit[name], ITEM, name, name === 'removed' ? { RetiredAt: T2 } : {});
        piece(L.unit.part, ITEM + 1, 'part');
        const at = now(), record = (name, unit, more) => add('CheckoutRecords', { Id: L.record[name], InventoryItemId: ITEM, UnitId: unit, Quantity: 1, CheckedOutAt: T, IsLost: 0, CheckedOutBy: 'L Bob', ...more });
        for (const name of OUT) record(name, L.unit[name], {});
        for (const name of CHECKED) { record(name, L.unit[name], { CheckedOutBy: 'In check: L bench', CheckedOutAt: name === 'afterAll' ? at : T2 }); add('CheckRecords', { CheckoutRecordId: L.record[name], LocationId: L.check }); }
        record('part', L.unit.part, { InventoryItemId: ITEM + 1, CheckedOutBy: 'L case (S/N L-full)', InstalledInUnitId: L.unit.full });
        for (const [name, more] of Object.entries(SEALS)) {
            const since = name === 'wrong' ? at : T, Number = `L-seal-${name}`;
            add('Seals', { Id: L.seal[name], UnitId: L.unit[name], Number, NumberKey: Number.toUpperCase(), SealedAt: since, SealedBy: 'C Ada', LookedAt: since, LookedBy: 'C Ada', ...(name === 'afterAll' ? { EndedAt: at } : {}), ...more });
        }
    });
    return () => inWrite(file, db => {
        const items = 'IN (?, ?)';
        db.prepare('DELETE FROM Seals WHERE Id >= ?').run(FIRST);
        db.prepare(`DELETE FROM CheckRecords WHERE CheckoutRecordId IN (SELECT Id FROM CheckoutRecords WHERE InventoryItemId ${items})`).run(ITEM, ITEM + 1);
        for (const table of ['StockMovements', 'CheckoutRecords', 'ItemUnits']) db.prepare(`DELETE FROM ${table} WHERE InventoryItemId ${items}`).run(ITEM, ITEM + 1);
        db.prepare(`DELETE FROM InventoryItems WHERE Id ${items}`).run(ITEM, ITEM + 1);
        db.prepare('DELETE FROM CheckPlaces WHERE LocationId = ?').run(L.check);
        db.prepare('DELETE FROM Locations WHERE Id = ?').run(L.check);
        db.prepare("DELETE FROM ScanRequests WHERE substr(RequestId, 1, 6) = 'seals-'").run();
    });
}
