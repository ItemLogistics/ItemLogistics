// What is refused because of parts in a machine (#11, src/stock/install.ts and its callers): a machine with something inside is not
// deleted, not written off and keeps its number, an item with an installed piece is not deleted, converted or counted down, and a
// client is not deleted while one of its machines, or one of ours that it has, is filled. A refusal writes nothing, and what is
// allowed leaves no row that points at one that is gone.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { itemForm } from '../src/stock/item-form.ts';
import { deleteClient } from '../src/stock/clients.ts';
import { deleteItem } from '../src/stock/item-delete.ts';
import { convertItem } from '../src/stock/item-convert.ts';
import { newQuantity } from '../src/stock/item-write.ts';
import { itemById } from '../src/stock/item-row.ts';
import type { MachineRef } from '../src/stock/machines.ts';
import { removeSerial } from '../src/stock/unit-edit.ts';
import { machines, type Machines } from './machine-helpers.ts';
import { rows, sql } from './stock-helpers.ts';

const one = (name: string): string => `1 part is still installed in ${name}. Take it out first.`;
const many = (n: number, name: string): string => `${n} parts are still installed in ${name}. Take them out first.`;
const oneLost = (name: string): string => `1 lost part is still listed in ${name}. Mark it as found and take it out, or write it off.`;
const manyLost = (n: number, name: string): string => `${n} lost parts are still listed in ${name}. Mark them as found and take them out, or write them off.`;

const links = (s: Machines): unknown[][] => rows(s.file, 'SELECT CheckedOutBy, InstalledInUnitId, InstalledInClientMachineId FROM CheckoutRecords ORDER BY Id').map((r) => Object.values(r));

/** Refused with one and two parts, with one that is lost among them and with two lost ones, then allowed when both are written off. */
async function guarded(s: Machines, ref: MachineRef, name: string, action: () => Promise<unknown>): Promise<void> {
    const ram = s.drill('RAM', 8), first = s.install(ram, ref, { text: name });
    await s.refuses(action, one(name));
    const second = s.install(ram, ref, { text: name });
    await s.refuses(action, many(2, name));
    await s.lose(first);
    await s.refuses(action, one(name));
    await s.lose(second);
    await s.refuses(action, manyLost(2, name));
    await s.writeOff(first);
    await s.refuses(action, oneLost(name));
    await s.writeOff(second);
    await action();
}
const guard = (name: string, body: (s: Machines, t: TestContext) => Promise<void>): Promise<void> => test(name, async (t) => {
    const s = machines(t);
    await body(s, t);
    s.sound();
});

guard('an item is not deleted while something is in a piece of it; then the history keeps the text', async (s) => {
    const laptop = s.machine('Laptop', 'L1'), L = 'Laptop (S/N L1)';
    const cable = s.drill('Cable', 3), back = s.install(cable, laptop.ref, { text: L });
    await s.back(back);
    await guarded(s, laptop.ref, L, () => s.book((c) => deleteItem(c, laptop.item)));
    assert.deepEqual(links(s), [[L, null, null], [L, null, null], [L, null, null]]);
    assert.deepEqual(rows(s.file, 'SELECT Id FROM ItemUnits'), []);
});

guard('a number is not removed and a lost machine is not written off while something is in it', async (s) => {
    const laptop = s.machine('Laptop', 'L1'), dock = s.machine('Dock', 'D1');
    await guarded(s, dock.ref, 'Dock (S/N D1)', () => s.book((c) => removeSerial(c, dock.unit, false)));
    const out = await s.out(laptop.item, laptop.unit);
    await s.lose(out);
    await guarded(s, laptop.ref, 'Laptop (S/N L1)', () => s.writeOff(out));
    // The rows keep the link: the pieces are only removed
    assert.deepEqual(links(s).filter(([, own]) => own !== null).length, 4);
    // Something without a number is written off as ever
    const ram = s.drill('Mouse', 2), mouse = await s.out(ram);
    await s.lose(mouse);
    await s.writeOff(mouse);
});

guard('a filled machine whose number an older release removed: its item is not deleted, and the text is that of the record', async (s) => {
    const laptop = s.machine('Laptop', 'L1'), ram = s.drill('RAM', 8), part = s.install(ram, laptop.ref, { text: 'Laptop as it was' });
    sql(s.file, "UPDATE ItemUnits SET RetiredAt = 'x' WHERE Id = ?", laptop.unit);
    await s.refuses(() => s.book((c) => deleteItem(c, laptop.item)), one('Laptop as it was'));
    await s.back(part);
    await s.book((c) => deleteItem(c, laptop.item));
});

guard('an item with installed pieces is not deleted, not converted and not counted below them', async (s) => {
    const laptop = s.machine('Laptop', 'L1'), ram = s.drill('RAM', 8);
    const quantity = (n: number) => () => s.book((c) => newQuantity(c, itemById(c.db, ram)!, n, null));
    const del = () => s.book((c) => deleteItem(c, ram)), convert = () => s.book((c) => convertItem(c, ram));
    const first = s.install(ram, laptop.ref);
    await s.refuses(del, 'This item cannot be deleted: 1 piece is installed in a machine. Take it out first.');
    await s.refuses(convert, 'Cannot convert: 1 piece is installed in a machine.');
    const second = s.install(ram, laptop.ref, { quantity: 2 });
    await s.refuses(del, 'This item cannot be deleted: 3 pieces are installed in machines. Take them out first.');
    await s.refuses(convert, 'Cannot convert: 3 pieces are installed in machines.');
    await s.refuses(quantity(2), 'Cannot set Quantity to 2: 0 checked out, 0 in check, 3 installed, 0 lost, 0 in maintenance.');
    assert.equal(await quantity(3)(), 3);
    assert.equal((s.read((db) => itemForm(db, 'en', ram)) as { item: { installed: number } }).item.installed, 3);

    // What people have and what is in check comes first, as before
    const sam = await s.out(ram);
    await s.check(ram, 1, 0);
    await s.refuses(quantity(2), 'Cannot set Quantity to 2: 1 checked out, 1 in check, 3 installed, 0 lost, 0 in maintenance.');
    await s.refuses(del, 'This item cannot be deleted: 1 piece is checked out. Check it in first.');
    await s.refuses(convert, 'Cannot convert: 1 unit is currently checked out.');
    await s.back(sam);
    await s.refuses(del, 'This item cannot be deleted: 1 piece is in check. Release it first.');
    await s.refuses(convert, 'Cannot convert: 1 unit is in check.');
    await s.back(Number(rows(s.file, 'SELECT CheckoutRecordId AS Id FROM CheckRecords')[0]!['Id']));
    await s.back(first);

    // A lost one in a machine is a lost piece like any other
    await s.lose(second);
    assert.ok(!('installed' in (s.read((db) => itemForm(db, 'en', ram)) as { item: object }).item));
    await s.refuses(convert, 'Cannot convert: 2 units are marked as lost.');
    await s.refuses(quantity(1), 'Cannot set Quantity to 1: 0 checked out, 2 lost, 0 in maintenance.');
    await del();
});

guard("a client is not deleted while something is in one of its machines; its empty machines go with it, and the history keeps their text", async (s) => {
    s.client(4, 'K-4', 'Ada', 'Miller');
    s.client(5, null, 'Bea', null);
    const pc = s.clientMachine(4, 'PC', 'P1'), old = s.clientMachine(4, 'Old PC', 'P0'), other = s.clientMachine(5, 'PC', 'P1');
    const cable = s.drill('Cable', 3), text = 'Old PC (S/N P0)';
    await s.back(s.install(cable, old, { text }));
    s.install(cable, other, { text: 'PC (S/N P1)' });
    await guarded(s, pc, 'PC (S/N P1)', () => s.book((c) => deleteClient(c, 4)));
    assert.deepEqual([rows(s.file, 'SELECT Id FROM Clients').map((r) => r['Id']), rows(s.file, 'SELECT Id FROM ClientMachines').map((r) => r['Id'])], [[5], [other.id]]);
    assert.deepEqual(links(s), [[text, null, null], ['PC (S/N P1)', null, other.id], ['PC (S/N P1)', null, null], ['PC (S/N P1)', null, null]]);
    // One that is not there is left alone, as before
    await s.book((c) => deleteClient(c, 4));
});

guard('a client is not deleted while it has a machine of ours with parts inside; without parts it is, as before', async (s) => {
    s.client(4, 'K-4', 'Ada', 'Miller');
    const laptop = s.machine('Laptop', 'L1'), empty = s.machine('Dock', 'D1'), ram = s.drill('RAM', 4), del = () => s.book((c) => deleteClient(c, 4));
    const refusedFor = 'This client cannot be deleted: Laptop (S/N L1) is on loan to the client and has parts inside. Check it in first.';
    s.lend(empty.item, empty.unit, 'Ada Miller', 4);
    const lent = s.lend(laptop.item, laptop.unit, 'Ada Miller', 4), part = s.install(ram, laptop.ref);
    await s.refuses(del, refusedFor);
    await s.lose(part);
    await s.refuses(del, refusedFor);
    await s.found(part);
    // A lost laptop is with nobody, so it does not hold the client
    await s.lose(lent);
    const spare = s.machine('Spare', 'S1'), second = s.lend(spare.item, spare.unit, 'Ada Miller', 4), inSpare = s.install(ram, spare.ref);
    await s.refuses(del, refusedFor.replace('Laptop (S/N L1)', 'Spare (S/N S1)'));
    await s.back(inSpare);
    await s.back(second);
    await del();
    await s.found(lent);
    assert.deepEqual(rows(s.file, 'SELECT CheckedOutBy, ClientId FROM CheckoutRecords WHERE UnitId IS NOT NULL AND CheckedInAt IS NULL').map((r) => ({ ...r })), [
        { CheckedOutBy: 'Ada Miller', ClientId: null }, { CheckedOutBy: 'Ada Miller', ClientId: null }]);
    assert.deepEqual(links(s).filter(([, own]) => own === laptop.unit).length, 1);
});
