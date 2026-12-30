// The rows of the write area software (#459): software and licences in each state, and an item with four pieces that have some of them, one of the pieces
// removed, in a category whose devices can have software, beside one in a category whose devices cannot. Added when the area starts and removed when it is over, as those of service-fixtures.mjs.
// The keys of the licences are encrypted with a licence.key made for the area, as the app does it; the records show the keys themselves (db-rows.mjs).
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { keyFileToEncrypt, LICENCE_KEY_FILE } from '../../../server/src/db/licence-key-file.ts';
import { encrypted } from '../../../server/src/stock/licence-key.ts';
import { SEED_TIME as T, SEED_TIME_LATER as T2 } from './fixtures.mjs';
import { dbFile, inWrite } from './app-db.mjs';
import { adder } from './item-write-fixtures.mjs';

// The ids are those of service-fixtures.mjs, whose rows are gone by then
const REUSABLE = 1, FIRST = 66001, ITEM = FIRST;

// licence, plain, system, ended: only the reads are about them. Every day is long over or far off, so that no state changes with the day of a run.
// used: a device has it. full: all its seats are in use
const ENTRIES = {
    licence: { Name: 'S <b>office</b>', Version: '"2026"; x', Seats: 10, LicenceKey: 'S-KEY-1', EndsOn: '2099-12-31', RemindDays: 60, CheckEvery: 1, CheckUnit: 1, NextCheckOn: '2099-01-31', CheckedOn: '2026-01-01', CheckedBy: 'S Ada', Notes: 'S by phone\nonly' },
    plain: { Name: '=S+1', Seats: 1 }, system: { Name: 'S system', Version: '13' }, ended: { Name: 'S system', Version: '9', EndsOn: '2025-12-31' }, late: { Name: 'S late', Version: '9', EndsOn: '2025-12-31' },
    // Two that are told apart by their end
    twice: { Name: 'S twice', Seats: 2, EndsOn: '2099-06-30' }, twiceToo: { Name: 'S twice', Seats: 2 },
    change: { Name: 'S change', Seats: 3, LicenceKey: 'S-KEY-2' }, unkey: { Name: 'S unkey', Seats: 3, LicenceKey: 'S-KEY-3' }, rename: { Name: 'S rename', Version: '1' }, remove: { Name: 'S remove', Seats: 1, LicenceKey: 'S-KEY-4', Notes: 'S gone' },
    full: { Name: 'S full', Seats: 2 },
};
const UNITS = ['one', 'two', 'three', 'removed'];
const ids = names => Object.fromEntries(names.map((name, i) => [name, FIRST + i]));
export const S = { ...ids(Object.keys(ENTRIES)), item: ITEM, unit: { ...ids(UNITS), cable: FIRST + UNITS.length }, category: FIRST };

export function setUpSoftware({ dataDir }) {
    const file = dbFile(dataDir), [fileKey] = keyFileToEncrypt(dataDir).keys;
    const stored = ({ LicenceKey, ...more }) => (LicenceKey === undefined ? more : { ...more, LicenceKey: encrypted(LicenceKey, fileKey) });
    inWrite(file, db => {
        const { add, item } = adder(db);
        for (const [name, more] of Object.entries(ENTRIES)) add('SoftwareEntries', { Id: S[name], CreatedAt: T, UpdatedAt: T, ...stored(more) });
        add('Categories', { Id: S.category, Name: 'S devices', LocationRequired: 0, HasSoftware: 1 });
        item(ITEM, 'S laptop', REUSABLE, 3, { CategoryId: S.category });
        item(ITEM + 1, 'S cable', REUSABLE, 1);
        add('ItemUnits', { Id: S.unit.cable, InventoryItemId: ITEM + 1, SerialNumber: 'S-cable', SerialKey: 'S-CABLE', CreatedAt: T, LeftStock: 0 });
        for (const name of UNITS) add('ItemUnits', { Id: S.unit[name], InventoryItemId: ITEM, SerialNumber: `S-${name}`, SerialKey: `S-${name}`.toUpperCase(), CreatedAt: T, LeftStock: 0, ...(name === 'removed' ? { RetiredAt: T2 } : {}) });
        [['system', 'one'], ['system', 'two'], ['late', 'three'], ['licence', 'one'], ['full', 'one'], ['full', 'two'], ['remove', 'removed']]
            .forEach(([entry, unit], i) => add('DeviceSoftware', { Id: FIRST + i, SoftwareId: S[entry], UnitId: S.unit[unit], CreatedAt: T }));
    });
    return () => {
        inWrite(file, db => {
            for (const table of ['DeviceSoftware', 'SoftwareEntries']) db.prepare(`DELETE FROM ${table} WHERE Id >= ?`).run(FIRST);
            db.prepare('DELETE FROM ItemUnits WHERE InventoryItemId IN (?, ?)').run(ITEM, ITEM + 1);
            db.prepare('DELETE FROM InventoryItems WHERE Id IN (?, ?)').run(ITEM, ITEM + 1);
            db.prepare('DELETE FROM Categories WHERE Id = ?').run(S.category);
            db.prepare("DELETE FROM ScanRequests WHERE substr(RequestId, 1, 9) = 'software-'").run();
        });
        rmSync(join(dataDir, LICENCE_KEY_FILE));
    };
}
