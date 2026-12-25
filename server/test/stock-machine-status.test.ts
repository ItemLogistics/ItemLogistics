// What the answers say about parts in machines (#11, src/stock/machine-status.ts and where-text.ts): the machine of a record and
// where it is, what is in a machine, the scan of a client's machine, the two reads of clients' machines, and the one text for
// where a part is. Without a part in a machine nothing of it is there.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import type { Db } from '../src/db/sqlite.ts';
import { toJson, type Json } from '../src/lib/dotnet-json.ts';
import { sendOut } from '../src/modules/maintenance/maintenance.ts';
import { scanned } from '../src/stock/list.ts';
import { itemStatus } from '../src/stock/status.ts';
import { itemUnits } from '../src/stock/unit-status.ts';
import { whereText, withText, type Installed } from '../src/stock/where-text.ts';
import { machines } from './machine-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { answer, JSON_TYPE, stepApp } from './step7-helpers.ts';
import { sql, watched } from './stock-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

const CASES = JSON.parse(readFileSync(new URL('../../tests/fixtures/installed-texts.json', import.meta.url), 'utf8')) as
    { at: Omit<Installed, 'stays'>; lost?: boolean; en: string; de: string }[];
const plain = (value: Json): any => JSON.parse(toJson(value, 'relaxed'));
const L = 'Laptop (S/N L1)', A = 'Adapter (S/N A1)';

/** An SSD (S1) in an adapter (A1) in a laptop (L1), 4 RAM in the laptop by two records, and a client. */
function fixture(t: TestContext) {
    const s = machines(t);
    s.client(4, 'K-4', 'Ada', 'Miller');
    const laptop = s.machine('Laptop', 'L1'), adapter = s.machine('Adapter', 'A1'), ssd = s.machine('SSD', 'S1'), ram = s.drill('RAM', 8);
    const read = {
        status: (item: number, unit?: number) => plain(s.read((db) => itemStatus(db, item, 'number', unit))),
        units: (item: number) => plain(s.read((db) => itemUnits(db, item))),
        scan: (code: string) => plain(s.read((db) => scanned(db, code, true))),
    };
    return { ...s, ...read, laptop, adapter, ssd, ram };
}
/** The same with the parts in. */
function filled(t: TestContext) {
    const s = fixture(t), { laptop, adapter, ssd, ram } = s;
    return {
        ...s, inAdapter: s.install(ssd.item, adapter.ref, { unit: ssd.unit }), inLaptop: s.install(adapter.item, laptop.ref, { unit: adapter.unit }),
        some: [2, 2].map((quantity) => s.install(ram, laptop.ref, { quantity })),
    };
}
type Filled = ReturnType<typeof filled>;
const laptopOf = ({ laptop }: Filled, more: object): object => ({ unitId: laptop.unit, itemId: laptop.item, machine: L, in: [], ...more });

test('where a part is, in one text: every state in both languages, as the pages say it', () => {
    const texts = repositoryTexts();
    for (const { at, lost, en, de } of CASES) assert.deepEqual([whereText(texts.translator('en'), at, lost), whereText(texts.translator('de'), at, lost)], [en, de]);
    assert.deepEqual([...new Set(CASES.map((c) => c.at.state))].sort(), ['check', 'free', 'lost', 'maintenance', 'out']);
});

test('who has the machine or where it stands, for a list with the machine in its own column', () => {
    const texts = repositoryTexts();
    const says = (at: object): string[] => ['en', 'de'].map((lang) => withText(texts.translator(lang), { machine: L, in: [], ...at } as unknown as Installed));
    for (const [at, en, de] of [[{ state: 'free', location: 'Box 7', locationIn: ['Shelf A'] }, 'Box 7, on Shelf A', 'Box 7, in Shelf A'], [{ state: 'free' }, '', ''],
        [{ state: 'out', holder: 'Ann' }, 'Ann', 'Ann'], [{ state: 'out', holder: 'old name', client: { id: 1, name: 'Acme' } }, 'Acme', 'Acme'], [{ state: 'out' }, '', ''],
        [{ state: 'check', location: 'Bench' }, 'In check: Bench', 'In Prüfung: Bench'], [{ state: 'check' }, 'In check', 'In Prüfung'],
        [{ state: 'maintenance' }, 'In maintenance', 'In Wartung'], [{ state: 'lost' }, 'Lost', 'Verloren']] as const) assert.deepEqual(says(at), [en, de]);
});

test('the status of a part: how many are installed, and the machine in each record; what is with people has none', async (t) => {
    const s = filled(t);
    await s.out(s.ram);
    const status = s.status(s.ram), free = laptopOf(s, { state: 'free', location: 'Shelf A', stays: false });
    assert.deepEqual([Object.keys(status).at(-1), status.installed, status.checkedOutCount, status.availableQuantity], ['installed', 4, 5, 3]);
    assert.deepEqual(status.activeCheckouts.map((r: any) => [r.quantity, r.installed]), [[1, undefined], [2, free], [2, free]]);
    assert.equal(Object.keys(status.activeCheckouts[1]).at(-1), 'installed');
    // A lost one says where it was last, and is not counted
    await s.lose(s.some[0]!);
    const after = s.status(s.ram);
    assert.deepEqual([after.installed, after.lostCheckouts.map((r: any) => r.installed)], [2, [free]]);
    // Written off or taken out it is history
    await s.writeOff(s.some[0]!);
    await s.back(s.some[1]!);
    assert.ok(!('installed' in s.status(s.ram)));
    assert.ok(!JSON.stringify(s.status(s.ram)).includes('installed'));
});

test('every state of the machine, and the machines around it; the text of the answer is that of the pages', async (t) => {
    const s = filled(t), texts = repositoryTexts();
    const at = (item: number): any => { const found = s.status(item); return (found.activeCheckouts[0] ?? found.lostCheckouts[0]).installed; };
    const says = (part: any, rest: object, text: string): void => {
        const { stays, ...known } = part;
        assert.deepEqual([known, stays], [rest, 'client' in rest]);
        assert.equal(whereText(texts.translator('en'), part), text);
    };
    const inAdapter = (more: object): object => ({ unitId: s.adapter.unit, itemId: s.adapter.item, machine: A, in: [L], ...more });
    says(at(s.ssd.item), inAdapter({ state: 'free', location: 'Shelf A' }), `Installed in ${A}, in ${L}, Shelf A`);
    const box = s.shelf('Box 7');
    sql(s.file, 'UPDATE Locations SET ParentId = ? WHERE Id IN (?, ?)', s.shelf('Room 1'), box, s.returns);
    await s.place(s.laptop.item, s.laptop.unit, box);
    says(at(s.ssd.item), inAdapter({ state: 'free', location: 'Box 7', locationIn: ['Room 1'] }), `Installed in ${A}, in ${L}, Box 7, on Room 1`);
    const sam = await s.out(s.laptop.item, s.laptop.unit);
    says(at(s.ram), laptopOf(s, { state: 'out', holder: 'Sam' }), `Installed in ${L}, with Sam`);
    await s.lose(sam);
    says(at(s.ssd.item), inAdapter({ state: 'lost' }), `Installed in ${A}, in ${L} (lost)`);
    await s.found(sam);
    await s.back(sam);
    const lent = s.lend(s.laptop.item, s.laptop.unit, 'A. Miller', 4), client = { id: 4, name: 'Ada Miller' };
    says(at(s.ssd.item), inAdapter({ state: 'out', holder: 'A. Miller', client }), `Installed in ${A}, in ${L}, with client Ada Miller`);
    await s.back(lent);
    await s.move(list([row(s.laptop.item, 1, { unitId: s.laptop.unit })], { locationId: s.returns }));
    says(at(s.ram), laptopOf(s, { state: 'check', location: 'Returns', locationIn: ['Room 1'] }), `Installed in ${L}, in check at Returns, on Room 1`);
    await s.back(s.status(s.laptop.item).activeCheckouts[0].id);
    await s.book((c) => sendOut(c, { itemId: s.laptop.item, quantity: 1, vendorId: null, notes: null }));
    says(at(s.ram), laptopOf(s, { state: 'maintenance' }), `Installed in ${L}, in maintenance`);
    // The adapter is lost on the way: the SSD is in it, wherever that is
    await s.lose(s.inLaptop);
    says(at(s.ssd.item), { ...inAdapter({ state: 'lost' }), in: [] }, `Installed in ${A} (lost)`);
    assert.equal(at(s.adapter.item).machine, L);
});

test('a part marked as coming back does not stay with the client: in a loan its machine is in now, and in a client\'s machine', async (t) => {
    const s = filled(t), usb = s.drill('USB', 2), pc = s.clientMachine(4, 'Office PC', 'P1');
    s.install(usb, pc);
    const stays = (item: number) => s.status(item).activeCheckouts.map((r: any) => r.installed.stays);
    await s.raw('UPDATE CheckoutRecords SET ComesBack = 1 WHERE InstalledInClientMachineId = ? OR Id = ?', pc.id, s.some[0]!);
    assert.deepEqual([stays(usb), stays(s.ram)], [[false], [false, false]]);
    const lent = s.lend(s.laptop.item, s.laptop.unit, 'Ada Miller', 4);
    const byId = () => Object.fromEntries(s.status(s.ram).activeCheckouts.map((r: any) => [r.id, r.installed.stays]));
    assert.deepEqual(byId(), { [s.some[0]!]: false, [s.some[1]!]: true });
    // Put in before this loan, it belongs to the machine
    await s.raw("UPDATE CheckoutRecords SET CheckedOutAt = '2026-12-02 08:00:00' WHERE Id = ?", lent);
    assert.deepEqual(byId(), { [s.some[0]!]: true, [s.some[1]!]: true });
});

test('a machine that is gone: the text of the record, and no item to open', async (t) => {
    const s = filled(t), pc = s.clientMachine(4, 'Office PC', 'P1'), usb = s.drill('USB', 1);
    s.install(usb, pc, { text: 'Office PC (S/N P1)' });
    const at = (item: number) => s.status(item).activeCheckouts[0].installed;
    assert.deepEqual(at(usb), { clientMachineId: pc.id, machine: 'Office PC (S/N P1)', in: [], state: 'out', holder: 'Ada Miller', client: { id: 4, name: 'Ada Miller' }, stays: true });
    await s.raw('DELETE FROM Clients');
    assert.deepEqual(at(usb), { clientMachineId: pc.id, machine: 'Office PC (S/N P1)', in: [], state: 'out', stays: true });
    await s.raw('DELETE FROM ClientMachines');
    await s.raw("UPDATE ItemUnits SET RetiredAt = 'x' WHERE Id = ?", s.laptop.unit);
    assert.deepEqual([at(usb), at(s.ram)], [
        { clientMachineId: pc.id, machine: 'Office PC (S/N P1)', in: [], state: 'free', stays: false },
        { unitId: s.laptop.unit, machine: 'the machine', in: [], state: 'free', stays: false }]);
});

test('a piece: installed itself, what is in it at any depth, and how many parts in the list of its item', async (t) => {
    const s = filled(t), piece = (m: { item: number; unit: number }) => s.status(m.item, m.unit).unit;
    const adapter = piece(s.adapter), disk = { itemId: s.ssd.item, name: 'SSD', serialNumber: 'S1', unitId: s.ssd.unit, quantity: 1 };
    assert.deepEqual([adapter.state, adapter.location, adapter.record.installed, adapter.inside], ['installed', 'Shelf A', laptopOf(s, { state: 'free', location: 'Shelf A', stays: false }), [disk]]);
    assert.equal(Object.keys(adapter).at(-1), 'inside');
    assert.ok(!('inside' in piece(s.ssd)));
    await s.lose(s.some[1]!);
    const inside = [{ itemId: s.adapter.item, name: 'Adapter', serialNumber: 'A1', unitId: s.adapter.unit, quantity: 1, inside: [disk] },
        { itemId: s.ram, name: 'RAM', quantity: 2 }, { itemId: s.ram, name: 'RAM', quantity: 2, lost: true }];
    assert.equal(JSON.stringify(piece(s.laptop).inside), JSON.stringify(inside));
    assert.deepEqual([piece(s.laptop).state, s.units(s.laptop.item).pieces.map((p: any) => [p.state, p.parts])], ['free', [['free', 5]]]);
    const [listed] = s.units(s.adapter.item).pieces;
    assert.deepEqual([Object.keys(listed).at(-1), listed.state, listed.parts, listed.record.installed.machine], ['parts', 'installed', 1, L]);
    assert.ok(!('parts' in s.units(s.ssd.item).pieces[0]));
    // Lost it is lost, and still names its machine; back on the shelf its history is only the text
    await s.lose(s.inLaptop);
    assert.deepEqual([piece(s.adapter).state, piece(s.adapter).record.installed.machine], ['lost', L]);
    await s.found(s.inLaptop);
    await s.back(s.inLaptop);
    const back = piece(s.adapter);
    assert.deepEqual([back.state, back.record, back.history.map((r: any) => [r.checkedOutBy, 'installed' in r])], ['free', null, [['the machine', false]]]);
});

test("a scan: a client's machine after the own pieces, only when one has this number; a removed piece only when nothing else has it", async (t) => {
    const s = fixture(t);
    s.client(5, null, 'Bea', null);
    assert.ok(!('machines' in s.scan('l1')));
    const pc = s.clientMachine(4, 'Office PC', 'l1'), other = s.clientMachine(5, 'PC', 'L1');
    s.install(s.ram, pc, { quantity: 3 });
    const found = s.scan(' L1 ');
    assert.deepEqual(Object.keys(found), ['location', 'client', 'locationGone', 'items', 'machines']);
    assert.deepEqual(found.items.map((r: any) => r.unit), [{ id: s.laptop.unit, serialNumber: 'L1' }]);
    assert.deepEqual(found.machines, [{ id: pc.id, name: 'Office PC', number: 'l1', client: { id: 4, name: 'Ada Miller' }, parts: 3 },
        { id: other.id, name: 'PC', number: 'L1', client: { id: 5, name: 'Bea' }, parts: 0 }]);
    await s.raw("UPDATE ItemUnits SET RetiredAt = 'x'");
    assert.deepEqual([s.scan('L1').items, s.scan('L1').machines.length, s.scan('S1').items.length], [[], 2, 1]);
});

test("a UPC-A and its EAN-13 are one number for a client's machine too, and neither the own item nor the machine hides the other", async (t) => {
    const s = fixture(t), upc = '036000291452', ean = `0${upc}`, upc2 = '012345678905', ean2 = `0${upc2}`;
    const own = s.add(s.ram, ean), saw = s.drill('Saw', 1);
    s.add(s.ram, upc2);
    await s.raw(`UPDATE InventoryItems SET SKU = '${ean}' WHERE Id = ?`, saw);
    const items = () => [upc, ean, upc2, ean2].map((code) => s.scan(code).items), before = items();
    assert.deepEqual(before.map((found) => found.map((r: any) => [r.id, r.unit?.serialNumber])), [[[saw, undefined], [s.ram, ean]], [[saw, undefined], [s.ram, ean]], [[s.ram, upc2]], [[s.ram, upc2]]]);
    const ids = (code: string) => s.scan(code).machines?.map((m: any) => m.id), pc = s.clientMachine(4, 'Office PC', upc), printer = s.clientMachine(4, 'Printer', ean2);
    assert.deepEqual([items(), [upc, ean, upc2, ean2].map(ids)], [before, [[pc.id], [pc.id], [printer.id], [printer.id]]]);
    // A removed piece only when nothing else has the number, in either form
    await s.raw('UPDATE InventoryItems SET SKU = NULL');
    await s.raw("UPDATE ItemUnits SET RetiredAt = 'x' WHERE Id = ?", own);
    assert.deepEqual([s.scan(upc).items, s.scan(ean).items], [[], []]);
    await s.raw('DELETE FROM ClientMachines');
    assert.deepEqual([s.scan(upc).items.length, s.scan(ean).items.length, ids(upc)], [1, 1, undefined]);
});

test("a scan: a client's machine is offered beside the client and the location that have its number", (t) => {
    const s = fixture(t), shelf = s.shelf('Shelf B'), label = `LOC${String(shelf).padStart(5, '0')}`;
    const pc = s.clientMachine(4, 'Office PC', 'K-4'), rack = s.clientMachine(4, 'Rack', label);
    const byClient = s.scan('k-4'), byLabel = s.scan(label);
    assert.deepEqual([byClient.client.id, byClient.machines.map((m: any) => m.id)], [4, [pc.id]]);
    assert.deepEqual([byLabel.location.id, byLabel.machines.map((m: any) => m.id)], [shelf, [rack.id]]);
});

test('the label of a shelf: an installed piece keeps its number there and says where it is', async (t) => {
    const s = filled(t), shelf = s.shelf('Shelf B'), label = `LOC${String(shelf).padStart(5, '0')}`;
    for (const m of [s.adapter, s.ssd, s.laptop]) await s.place(m.item, m.unit, shelf);
    const pieces = () => Object.fromEntries(s.scan(label).location.contents.map((r: any) => [r.name, r.pieces[0]]));
    assert.deepEqual(pieces(), {
        Adapter: { id: s.adapter.unit, serialNumber: 'A1', installed: laptopOf(s, { state: 'free', location: 'Shelf B', stays: false }) },
        Laptop: { id: s.laptop.unit, serialNumber: 'L1' },
        SSD: { id: s.ssd.unit, serialNumber: 'S1', installed: { unitId: s.adapter.unit, itemId: s.adapter.item, machine: A, in: [L], state: 'free', location: 'Shelf B', stays: false } },
    });
    // The laptop in a box on a shelf
    const box = s.shelf('Box 7');
    sql(s.file, 'UPDATE Locations SET ParentId = ? WHERE Id = ?', s.shelf('Room 1'), box);
    await s.place(s.laptop.item, s.laptop.unit, box);
    assert.deepEqual(pieces()['Adapter'].installed, laptopOf(s, { state: 'free', location: 'Box 7', locationIn: ['Room 1'], stays: false }));
    await s.back(s.inLaptop);
    assert.deepEqual(pieces()['Adapter'], { id: s.adapter.unit, serialNumber: 'A1' });
});

test("the reads of clients' machines: the machine and what is in it, and own ones only while they are out to the client with parts", async (t) => {
    const s = filled(t), { call } = stepApp(s.file), pc = s.clientMachine(4, 'Office PC', 'P1'), empty = s.clientMachine(4, 'Old PC', 'P0');
    s.client(5, null, 'Bea', null);
    s.install(s.ram, pc);
    const read = async (path: string) => (await call(path, { roles: 'Viewer' })).json() as Promise<any>;
    const client = { id: 4, name: 'Ada Miller' }, office = { id: pc.id, name: 'Office PC', number: 'P1', client, inside: [{ itemId: s.ram, name: 'RAM', quantity: 1 }] };
    assert.equal(JSON.stringify(await read(`/api/machines/client/${pc.id}`)), JSON.stringify(office));
    assert.deepEqual((await read(`/api/machines/client/${empty.id}`)).inside, []);
    const all = [office, { id: empty.id, name: 'Old PC', number: 'P0', client, inside: [] }];
    assert.deepEqual(await read('/api/clients/4/machines'), { client: all, lent: [] });
    // The tower has no parts
    const tower = s.machine('Tower', 'T1'), out = s.lend(s.laptop.item, s.laptop.unit, 'Ada Miller', 4);
    s.lend(tower.item, tower.unit, 'Ada Miller', 4);
    const { lent } = await read('/api/clients/4/machines');
    assert.deepEqual(lent.map((m: any) => [m.unitId, m.itemId, m.name, m.serialNumber, m.inside.map((p: any) => p.name)]), [[s.laptop.unit, s.laptop.item, 'Laptop', 'L1', ['Adapter', 'RAM']]]);
    await s.back(out);
    assert.deepEqual([await read('/api/clients/4/machines'), await read('/api/clients/5/machines')], [{ client: all, lent: [] }, { client: [], lent: [] }]);

    const paths = [`/api/machines/client/${pc.id}`, '/api/clients/4/machines'];
    for (const path of paths) {
        assert.equal((await call(path, { key: null })).status, 401);
        assert.deepEqual(await answer(await call(path, { roles: null })), [403, null, '']);
        assert.equal((await stepApp(null).call(path)).status, 503);
        for (const roles of ['Admin', 'Manager', 'Staff', 'Viewer']) assert.deepEqual((await answer(await call(path, { roles }))).slice(0, 2), [200, JSON_TYPE], roles);
    }
    for (const id of ['99', '0', 'x', '2147483648']) for (const path of [`/api/machines/client/${id}`, `/api/clients/${id}/machines`])
        assert.deepEqual(await answer(await call(path)), [404, null, ''], path);
});

test('nothing installed: the answers have no new member, and a machine that was filled once leaves none', async (t) => {
    const s = fixture(t);
    await s.out(s.ram, null, { quantity: 2 });
    const answers = () => JSON.stringify([s.ram, s.laptop.item].flatMap((item) => [s.status(item), s.units(item)]).concat([s.status(s.laptop.item, s.laptop.unit), s.scan('L1'), s.scan('LOC00001'), s.scan('K-4')]));
    const before = answers();
    assert.doesNotMatch(before, /"(installed|inside|parts|machines)"/);
    const part = s.install(s.ssd.item, s.laptop.ref, { unit: s.ssd.unit });
    assert.notEqual(answers(), before);
    await s.back(part);
    assert.equal(answers(), before);
});

test('the machines are read once for all records, pieces and rows of an answer, and not at all without a part', async (t) => {
    const s = filled(t), shelf = s.shelf('Shelf B'), disk = s.machine('Disk', 'D1', 1), units = [disk.unit, s.add(disk.item, 'D2')];
    for (const unit of units) {
        await s.place(disk.item, unit, shelf);
        s.install(disk.item, s.laptop.ref, { unit });
    }
    const asked = (answer: (db: Db) => Json): number => s.read((db) => {
        const look = watched(db);
        answer(look.db);
        return look.statements.filter((text) => text.includes('"Unknown"')).length;
    });
    assert.deepEqual([asked((db) => itemStatus(db, s.ram)), asked((db) => itemStatus(db, s.laptop.item))], [1, 0]);
    assert.deepEqual([asked((db) => itemUnits(db, disk.item)), asked((db) => itemUnits(db, s.laptop.item))], [1, 0]);
    const label = (id: number) => (db: Db) => scanned(db, `LOC${String(id).padStart(5, '0')}`, true);
    assert.deepEqual([asked(label(shelf)), asked(label(s.returns)), s.units(disk.item).pieces.map((p: any) => p.state)], [1, 0, ['installed', 'installed']]);
});
