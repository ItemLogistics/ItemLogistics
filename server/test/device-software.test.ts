// What software and licences are on which device (#459, src/stock/device-software.ts): put on, taken off and moved to another version, with every
// refusal; the last seat of a licence; and what is left of a version no device has any more.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { editCategory } from '../src/stock/categories.ts';
import { deleteItem } from '../src/stock/item-delete.ts';
import { usedSeats } from '../src/stock/software-read.ts';
import { rows, setting, sql } from './step7-helpers.ts';
import { licence, software, withSoftware, type Software } from './software-helpers.ts';

const GONE = 'This entry no longer exists.', INVALID = 'The request is not valid.', MEANWHILE = 'This entry was changed in the meantime. Open it again.', NO_ID = 'The request has no valid id.';
const NO_PIECE = 'This serial number no longer exists.', NO_TICK = 'Software is not switched on for the category Cables (Settings > Categories).', SAME = 'It is this version already.';
const devices = (name: string, body: (s: Software, t: TestContext) => Promise<void>): Promise<void> => test(name, async (t) => {
    const s = withSoftware(t);
    await body(s, t);
    s.sound();
});
const retire = (s: Software, unit: number, at: string | null = '2026-12-10 08:00:00'): void => sql(s.file, 'UPDATE ItemUnits SET RetiredAt = ? WHERE Id = ?', at, unit);
const used = (s: Software, id: number): number => s.read((db) => usedSeats(db, id));

devices('put on by its Id or by name and version, which is made when there is none; no stock, nobody is told, and the same again is a success', async (s) => {
    const item = s.computer('Laptop', 3), [a, b, c] = ['A', 'B', 'C'].map((serial) => s.unitOf(item, serial)) as [number, number, number], adobe = await s.add('licence', licence());
    s.fresh();
    const before = JSON.stringify(rows(s.file, 'SELECT * FROM InventoryItems'));
    assert.equal(await s.putOn(a, adobe), adobe);
    const debian = await s.putOn(a, [' Debian ', '13']);
    assert.deepEqual(s.stored()[1], [debian, 'Debian', '13', null, null, null, null, null, null, null], 'nothing but the two');
    for (const written of [['debian', '13'], ['DEBIAN  13'], ['Debian 13', ' ']] as const) assert.equal(await s.putOn(b, written, `written ${written[0]}`), debian);
    assert.equal(await s.putOn(c, ['Adobe CC']), 3, 'the licence of that name is another thing');
    assert.deepEqual(s.links(), [[adobe, a], [debian, a], [debian, b], [3, c]]);
    const all = JSON.stringify([s.stored(), s.links()]);
    assert.deepEqual([await s.putOn(a, adobe), await s.putOn(a, ['Debian', '13'])], [adobe, debian]);
    // Sent again after it was taken off since: it was booked once
    await s.putOn(b, adobe, 'lost');
    await s.takeOff(b, adobe);
    assert.equal(await s.putOn(b, adobe, 'lost'), adobe);
    assert.equal(JSON.stringify([s.stored(), s.links()]), all);
    assert.deepEqual([s.logs(), s.messages(), JSON.stringify(rows(s.file, 'SELECT * FROM InventoryItems'))], [[], [], before]);
});

devices('what cannot have any: no tick, no category, no such piece, a removed one, one that is no tool any more; and a request that is none', async (s) => {
    const item = s.computer('Laptop', 2), unit = s.unitOf(item, 'A'), removed = s.unitOf(item, 'B', { RetiredAt: '2026-12-01 08:00:00' }), cable = s.drill('Cable', 1), end = s.unitOf(cable, 'K1');
    const id = await s.add('software', software());
    await s.refused(() => s.putOn(end, id), 'Cable has no category, so it cannot have software.');
    sql(s.file, "INSERT INTO Categories (Id, Name, LocationRequired) VALUES (77, 'Cables', 0)");
    sql(s.file, 'UPDATE InventoryItems SET CategoryId = 77 WHERE Id = ?', cable);
    for (const what of [id, ['Nginx']] as const) await s.refused(() => s.putOn(end, what), NO_TICK);
    for (const none of [removed, 999]) await s.refused(() => s.putOn(none, id), NO_PIECE);
    // The release before can make it a consumable once its last piece is removed
    sql(s.file, 'UPDATE Categories SET HasSoftware = 1 WHERE Id = 77');
    sql(s.file, 'UPDATE InventoryItems SET ItemType = 0 WHERE Id = ?', cable);
    await s.refused(() => s.putOn(end, id), 'Only a piece with a serial number can have software.');
    sql(s.file, 'UPDATE InventoryItems SET ItemType = 1 WHERE Id = ?', cable);
    await s.refused(() => s.putOn(unit, 99), GONE);
    await s.refused(() => s.putOn(unit, ['  ', '13']), 'Name is required.');
    await s.refused(() => s.putOn(unit, ['x'.repeat(101)]), 'The name can have at most 100 characters.');
    await s.refused(() => s.putOn(unit, ['a', '1\n2']), 'The version contains characters that cannot be printed.');
    await s.refused(() => s.putOn(unit, id, null), NO_ID);
    assert.deepEqual(s.links(), []);
});

devices('the tick goes: what is there stays and counts, and can be taken off, but nothing new comes on', async (s) => {
    const item = s.computer('Laptop', 2), [a, b] = [s.unitOf(item, 'A'), s.unitOf(item, 'B')], id = await s.add('licence', licence({ seats: 5 }));
    await s.putOn(a, id);
    sql(s.file, "UPDATE Categories SET HasSoftware = NULL, Name = 'Cables'");
    assert.equal(await s.putOn(a, id), id, 'it is on it already');
    await s.refused(() => s.putOn(b, id), NO_TICK);
    assert.equal(used(s, id), 1);
    await s.takeOff(a, id);
    assert.deepEqual([s.links(), used(s, id)], [[], 0]);
});

devices('the last seat: of two at once one gets it; a removed device frees its seat, and one that comes back over the number blocks only the next one', async (s) => {
    const item = s.computer('Laptop', 6), units = ['A', 'B', 'C', 'D'].map((serial) => s.unitOf(item, serial)), [a, b, c, d] = units as [number, number, number, number], id = await s.add('licence', licence({ seats: 2 }));
    await s.putOn(a, id);
    const both = await Promise.allSettled([s.putOn(b, id), s.putOn(c, id)]);
    assert.deepEqual(both.map(({ status }) => status).sort(), ['fulfilled', 'rejected']);
    assert.equal((both.find(({ status }) => status === 'rejected') as PromiseRejectedResult).reason.message, 'No seat of Adobe CC is free.');
    assert.equal(used(s, id), 2);
    retire(s, a);
    assert.equal(used(s, id), 1);
    await s.putOn(d, id);
    retire(s, a, null);
    assert.equal(used(s, id), 3);
    const last = [b, c].find((unit) => !s.links().some(([, on]) => on === unit))!;
    await s.refused(() => s.putOn(last, id), 'No seat of Adobe CC is free.');
    // With 3 of 2 in use it can still be edited, raised and taken off; fewer than now and than in use is refused
    await s.change(id, licence({ seats: 2, notes: 'renewed', endsOn: '2027-12-31', key: 'NEW' }));
    await s.refused(() => s.change(id, licence({ seats: 1 })), 'Adobe CC has 3 seats in use. Fewer are not possible.');
    await s.change(id, licence({ seats: 4 }));
    await s.putOn(last, id);
    await s.change(id, licence({ seats: 4 }));
    await s.takeOff(a, id);
    assert.equal(used(s, id), 3);
});

devices('an expired licence can still be put on, and one is taken off whatever became of the piece', async (s) => {
    const item = s.computer('Laptop', 2), unit = s.unitOf(item, 'A'), id = await s.add('licence', licence({ endsOn: '2020-01-31' }));
    await s.putOn(unit, id);
    retire(s, unit);
    await s.takeOff(unit, id);
    for (const [piece, entry] of [[unit, id], [unit, 99], [999, id]] as const) await s.takeOff(piece, entry);
    assert.deepEqual([s.links(), s.stored().length], [[], 1]);
});

devices('another version: the devices go to the entry of that version, which is made or was there; a device with both keeps one', async (s) => {
    const item = s.computer('Server', 4), [a, b, c, d] = ['A', 'B', 'C', 'D'].map((serial) => s.unitOf(item, serial)) as [number, number, number, number];
    const old = await s.add('software', software({ version: '12', notes: 'stays' }));
    for (const unit of [a, b, c, d]) await s.putOn(unit, old);
    const made = await s.move(old, 'Debian 12', ' 13 ', [a, b]);
    assert.deepEqual([made, s.stored()[1]], [{ id: 2, tookCheck: false }, [2, 'Debian', '13', null, null, null, null, null, null, null]]);
    await s.putOn(c, 2);
    assert.deepEqual(await s.move(old, 'Debian 12', '13', [c, c, d]), { id: 2, tookCheck: false }, 'the same piece twice is one');
    assert.deepEqual(s.links().map((link) => link.join()).sort(), [a, b, c, d].map((unit) => `2,${unit}`).sort());
    assert.equal(s.stored().length, 2, 'the notes keep the old one');
});

devices('another version, refused: no link moves, and nothing is made', async (s) => {
    const item = s.computer('Server', 3), [a, b, c] = ['A', 'B', 'C'].map((serial) => s.unitOf(item, serial)) as [number, number, number], id = await s.add('software', software({ version: '12b' })), adobe = await s.add('licence', licence());
    for (const unit of [a, b]) await s.putOn(unit, id);
    await s.putOn(a, adobe);
    for (const same of ['12b', ' 12B ', '12b\t']) await s.refused(() => s.move(id, 'Debian 12b', same, [a]), SAME);
    for (const none of [null, '', ' ']) await s.refused(() => s.move(id, 'Debian 12b', none, [a]), 'Enter the new version.');
    for (const from of [null, '', 'debian 12b', 'Debian']) await s.refused(() => s.move(id, from, '13', [a]), MEANWHILE);
    for (const units of [[a, c], [c], [a, 999]]) await s.refused(() => s.move(id, 'Debian 12b', '13', units), MEANWHILE);
    for (const units of [null, []]) await s.refused(() => s.move(id, 'Debian 12b', '13', units), INVALID);
    await s.refused(() => s.move(adobe, 'Adobe CC', '13', [a]), INVALID);
    await s.refused(() => s.move(99, 'Debian 12b', '13', [a]), GONE);
    await s.refused(() => s.move(id, 'Debian 12b', 'x'.repeat(51), [a]), 'The version can have at most 50 characters.');
    await s.refused(() => s.move(id, 'Debian 12b', '13', [a], null), NO_ID);
    await s.refused(() => s.move(id, 'Debian 12b', '13', Array.from({ length: 501 }, (_, i) => i + 1)), 'At most 500 devices can get another version at once.');
    // Renamed in another window
    await s.change(id, software({ name: 'Debian GNU', version: '12b' }));
    await s.refused(() => s.move(id, 'Debian 12b', '13', [a]), MEANWHILE);
    // Removed meanwhile
    retire(s, b);
    await s.refused(() => s.move(id, 'Debian GNU 12b', '13', [a, b]), MEANWHILE);
    assert.deepEqual(s.links(), [[id, a], [id, b], [adobe, a]]);
});

devices('an answer lost in between: the same request again moves nothing twice, also after the old version is gone', async (s) => {
    const item = s.computer('Server', 600), units = Array.from({ length: 501 }, (_, i) => s.unitOf(item, `S${i}`)), id = await s.add('software', software({ version: '12', checkEvery: 30, checkUnit: 0, nextCheckOn: '2026-12-01' }));
    s.put(id, ...units);
    const first = await s.move(id, 'Debian 12', '13', units.slice(0, 500), 'one'), links = JSON.stringify(s.links());
    assert.deepEqual(first, { id: 2, tookCheck: true });
    assert.deepEqual([await s.move(id, 'Debian 12', '13', units.slice(0, 500), 'one'), JSON.stringify(s.links())], [first, links]);
    const last = await s.move(id, 'Debian 12', '13', units.slice(500), 'two');
    assert.deepEqual([last, s.stored().map(([entry]) => entry)], [{ id: 2, tookCheck: false }, [2]], 'the check is there already');
    assert.deepEqual(await s.move(id, 'Debian 12', '13', units.slice(500), 'two'), last);
    assert.equal(used(s, 2), 501);
});

devices('the repeated check goes along where the new version has none, as late as it is, and the days of the reminder; the end and the notes never', async (s) => {
    const item = s.computer('Server', 9), unit = (): number => s.unitOf(item, `U${s.links().length}${rows(s.file, 'SELECT Id FROM ItemUnits').length}`);
    const check = { checkEvery: 30, checkUnit: 0, nextCheckOn: '2026-11-01' } as const;
    const old = await s.add('software', software({ version: '12', ...check, remindDays: 90, endsOn: '2028-06-30', notes: 'mine' }));
    await s.book(({ db }) => { db.prepare(`UPDATE "SoftwareEntries" SET "CheckedOn" = '2026-10-02', "CheckedBy" = 'kim'`).run(); });
    const move = async (to: string): Promise<unknown[]> => {
        const device = unit();
        s.put(old, device);
        const { id, tookCheck } = await s.move(old, 'Debian 12', to, [device]);
        return [tookCheck, ...s.stored().find(([entry]) => entry === id)!.slice(4)];
    };
    assert.deepEqual(await move('13'), [true, null, 90, 30, 0, '2026-11-01', null], 'a new one');
    assert.deepEqual(rows(s.file, 'SELECT CheckedOn, CheckedBy FROM SoftwareEntries WHERE Id = 2').map((r) => Object.values(r)), [[null, null]]);
    const has = await s.add('software', software({ version: '14', endsOn: '2030-01-01', remindDays: 10, notes: 'own' })), was = s.updatedAt(has);
    sql(s.file, "UPDATE SoftwareEntries SET UpdatedAt = '2026-01-01 00:00:00' WHERE Id = ?", has);
    assert.deepEqual(await move('14'), [true, '2030-01-01', 10, 30, 0, '2026-11-01', 'own'], 'one that was there');
    assert.equal(s.updatedAt(has), was, 'it was changed');
    const own = await s.add('software', software({ version: '15', checkEvery: 1, checkUnit: 2, nextCheckOn: '2027-05-05' }));
    assert.deepEqual(await move('15'), [false, null, 90, 1, 2, '2027-05-05', null], 'its own check stays, and it gets the days');
    sql(s.file, "UPDATE SoftwareEntries SET UpdatedAt = '2026-01-01 00:00:00' WHERE Id = ?", own);
    await move('15');
    assert.equal(s.updatedAt(own), '2026-01-01T00:00:00.000Z', 'nothing of it changes');
});

devices('a version no device has any more goes when nobody entered more of it; what somebody entered, or a removed piece, keeps it', async (s) => {
    const item = s.computer('Server', 40);
    let serial = 0;
    /** What is left of an entry with these fields after its only device, or the living one of two, left it: by taking it off, and by another version. */
    const left = async (more: Parameters<typeof software>[0], isOnRemoved = false): Promise<boolean[]> => {
        const stays: boolean[] = [];
        for (const way of ['take', 'move']) {
            const name = `S${++serial}`, id = await s.add('software', software({ name, version: '1', ...more })), device = s.unitOf(item, `${name}a`);
            await s.putOn(device, id);
            if (isOnRemoved) s.put(id, s.unitOf(item, `${name}b`, { RetiredAt: '2026-12-01 08:00:00' }));
            if (way === 'take') await s.takeOff(device, id); else await s.move(id, `${name} 1`, '2', [device]);
            stays.push(s.stored().some(([entry]) => entry === id));
        }
        return stays;
    };
    assert.deepEqual(await left({}), [false, false]);
    assert.deepEqual(await left({ remindDays: 5 }), [false, false]);
    assert.deepEqual(await left({ checkEvery: 30, checkUnit: 0 }), [true, false], 'the new version has the check');
    for (const more of [{ endsOn: '2028-01-01' }, { notes: 'x' }]) assert.deepEqual(await left(more), [true, true]);
    assert.deepEqual(await left({}, true), [true, true]);
    // Not before the last one, and a licence never
    const [a, b] = [s.unitOf(item, 'A'), s.unitOf(item, 'B')], id = await s.putOn(a, ['Nginx', '1']), adobe = await s.add('licence', licence());
    await s.putOn(b, id);
    await s.putOn(b, adobe);
    await s.takeOff(a, id);
    await s.takeOff(b, adobe);
    assert.deepEqual([id, adobe].map((entry) => s.stored().some(([is]) => is === entry)), [true, true]);
});

devices('an item is deleted with what is on its pieces, and the entries stay', async (s) => {
    const item = s.computer('Laptop', 1), unit = s.unitOf(item, 'A'), id = await s.add('licence', licence({ seats: 1 }));
    await s.putOn(unit, id);
    await s.book((c) => deleteItem(c, item));
    assert.deepEqual([s.links(), s.stored().length, used(s, id)], [[], 1, 0]);
});

devices('a piece that comes back has what it had, and what leads nowhere goes with the next write', async (s) => {
    const item = s.computer('Laptop', 2), [a, b] = [s.unitOf(item, 'A'), s.unitOf(item, 'B')], id = await s.putOn(a, ['Nginx']);
    retire(s, a);
    await s.putOn(b, ['Debian']);
    assert.deepEqual([used(s, id), s.links().length], [0, 2]);
    retire(s, a, null);
    assert.equal(used(s, id), 1);
    // Each of the writes, also one that changes nothing else
    const debian = s.stored()[1]![0] as number, was = s.links();
    for (const [what, write] of Object.entries({
        take: () => s.takeOff(b, 99), 'put, there already': () => s.putOn(b, debian), put: () => s.putOn(a, debian), version: () => s.move(debian, 'Debian', '13', [a, b])
    })) {
        s.put(id, 999);
        s.put(99, b);
        await write();
        assert.deepEqual(s.links().filter(([entry, unit]) => entry === 99 || unit === 999), [], what);
    }
    assert.deepEqual([was, s.links()], [[[id, a], [debian, b]], [[id, a], [3, b], [3, a]]]);
});

devices('while the module is off the tick of a category cannot be changed, and stays', async (s) => {
    s.computer('Laptop');
    const tick = (): unknown => rows(s.file, 'SELECT HasSoftware FROM Categories')[0]!['HasSoftware'], id = Number(rows(s.file, 'SELECT Id FROM Categories')[0]!['Id']);
    const save = (hasSoftware?: boolean | null): Promise<unknown> => s.book((c) => editCategory(c, id, { name: 'Computers', color: null, locationRequired: false, template: null, ...(hasSoftware === undefined ? {} : { hasSoftware }) }));
    const after: unknown[] = [];
    for (const value of [undefined, null, false, true, true, false]) { await save(value); after.push(tick() === null ? null : Number(tick())); }
    assert.deepEqual(after, [1, 1, null, 1, 1, null], 'left out: as it was; no is never 0');
    setting(s.file, 'module.software.enabled', 'false');
    await save(true);
    assert.equal(tick(), null);
});
