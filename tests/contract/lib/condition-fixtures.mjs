// The rows of the write area conditions (#455): conditions, and an item whose pieces have one or none, in each state. Added when the area starts and
// removed when it is over: as long as there is one condition, the answers about every piece name it, and the areas after this one show
// the app without any, as a new installation has it.
import { SEED_TIME as T, SEED_TIME_LATER as T2 } from './fixtures.mjs';
import { dbFile, inWrite } from './app-db.mjs';
import { adder } from './item-write-fixtures.mjs';

// The ids are below those of machine-fixtures.mjs, whose area counts on from the last ones
const REUSABLE = 1, FIRST = 68001;

// Which pieces have which: the first five are of the item the reads are about, and no write touches them
const CONDITIONS = ['broken', 'demo', 'edit', 'editDe', 'remove', 'removeDe', 'kept', 'moved'];
// Those with a colour of their own (null: that of the name), the last one with a text that is none
const COLOR = { broken: '#dc3545', edit: '#ffc107', kept: 'red' };
// Their standard locations, by what is added to the Id of the first location: the check place, and two shelves that a write deletes and puts into the first one
const AT = { broken: 1, kept: 2, moved: 3 }, PLACES = { 0: 'C shelf', 1: 'C check', 2: 'C kept', 3: 'C moved' };
const PIECES = {
    shelf: {}, out: { is: 'demo' }, check: { is: 'broken' }, lost: { is: 'broken' }, off: { is: 'demo', RetiredAt: T2, LeftStock: 1 },
    set: {}, change: { is: 'broken' }, clear: { is: 'demo' }, same: { is: 'broken' }, away: {}, removed: { is: 'broken', RetiredAt: T2 },
    // Its condition is deleted, that of the second one in German
    loses: { is: 'remove' }, losesDe: { is: 'removeDe' },
};
const WITH = ['out', 'check', 'lost', 'off', 'away'], READ = 5;

const ids = names => Object.fromEntries(names.map((name, i) => [name, FIRST + i]));
export const C = {
    read: FIRST, write: FIRST + 1, shelf: FIRST,
    /** When the piece "off" was written off */
    day: '2025-02-04',
    condition: ids(CONDITIONS), unit: ids(Object.keys(PIECES)),
    /** The record of the piece in check */
    inCheck: FIRST + WITH.indexOf('check'),
};

export function setUpConditions({ dataDir }) {
    const file = dbFile(dataDir);
    inWrite(file, db => {
        const { add, item } = adder(db);
        for (const name of CONDITIONS) add('Conditions', { Id: C.condition[name], Name: { broken: 'C Broken', demo: '=C <b>demo</b>; "x"' }[name] ?? `C ${name}`, Color: COLOR[name] ?? null, LocationId: name in AT ? C.shelf + AT[name] : null });
        for (const [i, Name] of Object.entries(PLACES)) add('Locations', { Id: C.shelf + Number(i), Name });
        add('CheckPlaces', { LocationId: C.shelf + 1 });
        item(C.read, 'C read', REUSABLE, 4, { SKU: 'C-READ', Location: 'C shelf', CheckedOutCount: 2, LostCount: 1 });
        item(C.write, 'C write', REUSABLE, 8, { SKU: 'C-WRITE', Location: 'C shelf', CheckedOutCount: 1 });
        for (const [i, [name, { is, ...more }]] of Object.entries(PIECES).entries()) {
            const SerialNumber = `C-${name}`, InventoryItemId = i < READ ? C.read : C.write;
            add('ItemUnits', { Id: C.unit[name], InventoryItemId, SerialNumber, SerialKey: SerialNumber.toUpperCase(), CreatedAt: T2, LeftStock: 0, ConditionId: is === undefined ? null : C.condition[is], ...more });
        }
        for (const [i, name] of WITH.entries()) {
            const Id = FIRST + i, back = ['lost', 'off'].includes(name);
            add('CheckoutRecords', {
                Id, InventoryItemId: name === 'away' ? C.write : C.read, UnitId: C.unit[name], CheckedOutBy: 'Cora Client', Quantity: 1, CheckedOutAt: T, IsLost: Number(name === 'lost'), CheckedInAt: back ? T2 : null,
                ...(name === 'off' ? { WrittenOffAt: `${C.day} 12:00:00`, WrittenOffBy: 'admin' } : {}),
            });
            if (name === 'check') add('CheckRecords', { CheckoutRecordId: Id, LocationId: C.shelf + 1 });
        }
    });
    return () => inWrite(file, db => {
        db.prepare('DELETE FROM CheckRecords WHERE LocationId = ?').run(C.shelf + 1);
        for (const table of ['CheckoutRecords', 'ItemUnits']) db.prepare(`DELETE FROM ${table} WHERE InventoryItemId IN (?, ?)`).run(C.read, C.write);
        db.prepare('DELETE FROM InventoryItems WHERE Id IN (?, ?)').run(C.read, C.write);
        db.prepare('DELETE FROM CheckPlaces WHERE LocationId = ?').run(C.shelf + 1);
        db.prepare('DELETE FROM Locations WHERE Id BETWEEN ? AND ?').run(C.shelf, C.shelf + 3);
        db.prepare('DELETE FROM Conditions').run();
    });
}
