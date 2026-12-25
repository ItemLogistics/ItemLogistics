// The rows of the write area machines (#11): machines (pieces with a serial number, and a client's machine) and parts, some of them
// out or installed already. Added when the area starts and left there, with ids far above those of the seeds and of
// lib/unit-fixtures.mjs, whose way this is.
import { SEED_TIME as T, SEED_TIME_LATER as T2 } from './fixtures.mjs';
import { dbFile } from './db-rows.mjs';
import { adder } from './item-write-fixtures.mjs';
import { inWrite } from './report-fixtures.mjs';

const CONSUMABLE = 0, REUSABLE = 1, KIT = 2, FIRST = 70001;
const counter = names => Object.fromEntries(names.map((name, i) => [name, FIRST + i]));

export const M = {
    item: counter(['laptop', 'tower', 'adapter', 'lost', 'ram', 'disk', 'lent', 'moved', 'several', 'paste', 'kit',
        // Parts that come out: one of an item each; the last two are with a client, one with others on the shelf and one without
        'button', 'part', 'out', 'shelf', 'check', 'person', 'stays', 'staysAll']),
    // The pieces of the items of these names; laptop, tower, adapter and lost are the machines
    unit: counter(['laptop', 'tower', 'adapter', 'lost', 'disk', 'lent', 'moved', 'check', 'person']),
    record: counter(['adapter', 'lost', 'lent', 'moved', 'severalAda', 'severalTower', 'button', 'part', 'out', 'shelf', 'check', 'person', 'stays', 'staysAll', 'undo']),
    // A check place of its own
    place: FIRST,
    client: FIRST,
    clientMachine: FIRST,
};

/** When the part was taken out that nobody can put back: as the area starts, as a return can be undone for some minutes only. */
export const undoFrom = { at: null };

export function setUpMachines({ dataDir }) {
    undoFrom.at = new Date().toISOString();
    inWrite(dbFile(dataDir), db => {
        const { add, item } = adder(db);
        const out = { CheckedOutCount: 1 };
        for (const [name, Quantity, counts] of [['laptop', 1], ['tower', 1], ['adapter', 1, out], ['lost', 1, { LostCount: 1 }], ['ram', 8], ['disk', 2],
            ['lent', 1, out], ['moved', 1, out], ['several', 2, { CheckedOutCount: 2 }], ['button', 2, out], ['part', 8, { CheckedOutCount: 4 }], ['out', 3, out],
            ['shelf', 3, out], ['check', 2, out], ['person', 1, out], ['stays', 8, out], ['staysAll', 1, out]]) item(M.item[name], `M ${name}`, REUSABLE, Quantity, counts);
        item(M.item.paste, 'M paste', CONSUMABLE, 5);
        item(M.item.kit, 'M kit', KIT, 1);
        for (const name of Object.keys(M.unit))
            add('ItemUnits', { Id: M.unit[name], InventoryItemId: M.item[name], SerialNumber: `M-${name}`, SerialKey: `M-${name}`.toUpperCase(), CreatedAt: T, LeftStock: 0 });
        add('Clients', { Id: M.client, FirstName: 'Mia', LastName: 'Machine', CreatedAt: T, UpdatedAt: T });
        add('ClientMachines', { Id: M.clientMachine, ClientId: M.client, Name: 'Office PC', Number: 'M-pc', NumberKey: 'M-PC', CreatedAt: T });
        add('Locations', { Id: M.place, Name: 'M check' });
        add('CheckPlaces', { LocationId: M.place });
        const record = (name, more = {}) => add('CheckoutRecords', {
            Id: M.record[name], InventoryItemId: M.item[name], UnitId: M.unit[name] ?? null, CheckedOutBy: 'Bob Builder', Quantity: 1, CheckedOutAt: T, IsLost: 0, ...more,
        });
        const inside = name => ({ CheckedOutBy: `M ${name} (S/N M-${name})`, InstalledInUnitId: M.unit[name] });
        record('adapter', inside('laptop'));
        record('moved', inside('tower'));
        record('lost', { IsLost: 1, CheckedInAt: T2 });
        record('lent', { JobNumber: 'J-900' });
        record('severalAda', { InventoryItemId: M.item.several, CheckedOutBy: 'Ada Example' });
        record('severalTower', { InventoryItemId: M.item.several, ...inside('tower') });
        for (const name of ['button', 'part', 'out', 'shelf', 'check', 'person']) record(name, { ...inside('tower'), ...(name === 'part' ? { Quantity: 4 } : {}) });
        record('undo', { InventoryItemId: M.item.button, ...inside('tower'), CheckedInAt: undoFrom.at.replace('T', ' ').replace('Z', '') });
        for (const name of ['stays', 'staysAll']) record(name, { CheckedOutBy: 'Office PC (S/N M-pc)', InstalledInClientMachineId: M.clientMachine });
    });
}
