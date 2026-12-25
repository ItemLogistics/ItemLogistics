// The machines of clients (#11, src/stock/client-machines.ts) and their routes (src/modules/machines/routes.ts), with the one that
// gives an own machine its missing number: the rules, the roles, the answers and questions, and that no row points at a machine
// that is gone.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addClientMachine, changeClientMachine, deleteClientMachine, type MachineInput } from '../src/stock/client-machines.ts';
import { clientMachinesByNumber, partsIn, whereIs, type ClientMachine } from '../src/stock/machines.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { machines, type Machines } from './machine-helpers.ts';
import { answer, JSON_TYPE, stepApp, type Call } from './step7-helpers.ts';
import { rows, sql } from './stock-helpers.ts';

const NO_NAME = 'Enter a name for the machine.', NO_NUMBER = 'Enter or scan the number of the machine.', GONE = 'This machine no longer exists.';
const setUp = (s: Machines) => {
    s.client(4, 'K-4', 'Ada', 'Miller');
    s.client(5, null, 'Bea', null);
    return {
        ...s,
        add: (clientId: number, name: string | null, number: string | null) => s.book((c) => addClientMachine(c, { clientId, name, number })),
        change: (id: number, input: MachineInput) => s.book((c) => changeClientMachine(c, id, input)),
        remove: (id: number) => s.book((c) => deleteClientMachine(c, id)),
        stored: () => rows(s.file, 'SELECT ClientId, Name, Number, NumberKey FROM ClientMachines ORDER BY Id').map((r) => Object.values(r)),
        lines: () => s.logs().map((l) => [l['Action'], l['EntityType'], l['EntityId'], l['Details']]),
    };
};
const entry = (name: string, body: (s: ReturnType<typeof setUp>) => Promise<void>): Promise<void> => test(name, async (t) => {
    const s = setUp(machines(t));
    await body(s);
    s.sound();
});
const short = ({ ref, name, number, client }: ClientMachine): unknown[] => [ref, name, number, client?.name];

entry('a client\'s machine: trimmed, one number once for each client, and no message', async (s) => {
    assert.deepEqual(short(await s.add(4, ' Office PC ', '\tpc-ä1 ')), [{ kind: 'client', id: 1 }, 'Office PC', 'pc-ä1', 'Ada Miller']);
    for (const name of [null, '', ' \t']) await s.refuses(() => s.add(4, name, 'X'), NO_NAME);
    for (const number of [null, '', ' \t']) await s.refuses(() => s.add(4, 'PC', number), NO_NUMBER);
    for (const [number, text] of [['x'.repeat(101), 'A serial number can have at most 100 characters.'], ['A;B', 'A serial number cannot contain a semicolon.'],
        ['A\nB', 'The serial number contains characters that cannot be printed.'], ['A\u200b', 'The serial number contains characters that cannot be printed.']] as const)
        await s.refuses(() => s.add(4, 'PC', number), text);
    await s.refuses(() => s.add(9, 'PC', 'X'), 'Client not found.');
    await s.refuses(() => s.add(4, 'Other', 'PC-Ä1'), 'Ada Miller already has a machine with the number pc-ä1.');
    // Another client may have the same number, and an own piece too
    await s.add(5, 'PC', 'PC-Ä1');
    s.machine('Laptop', 'pc-ä1');
    assert.deepEqual(s.read((db) => clientMachinesByNumber(db, 'Pc-ä1')).map((m) => m.client?.name), ['Ada Miller', 'Bea']);
    // A UPC-A and its EAN-13 are one number for a scan
    await s.add(4, 'Printer', '036000291452');
    await s.refuses(() => s.add(4, 'Printer', '0036000291452'), 'Ada Miller already has a machine with the number 036000291452.');
    assert.deepEqual(s.stored(), [[4, 'Office PC', 'pc-ä1', 'PC-Ä1'], [5, 'PC', 'PC-Ä1', 'PC-Ä1'], [4, 'Printer', '036000291452', '036000291452']]);
    assert.deepEqual([s.lines()[0], s.messages()], [['MachineAdded', 'ClientMachine', 1, "Added machine 'Office PC (S/N pc-ä1)' of 'Ada Miller'"], []]);
});

entry('changed: name, number and client; its parts are with the new client', async (s) => {
    const pc = await s.add(4, 'PC', 'P1'), ram = s.drill('RAM', 4), part = s.install(ram, pc.ref, { text: pc.text });
    await s.add(4, 'Old PC', 'P0');
    await s.add(5, 'PC', 'P2');
    s.fresh();
    await s.refuses(() => s.change(pc.ref.id, { clientId: 4, name: 'PC', number: 'p0' }), 'Ada Miller already has a machine with the number P0.');
    await s.refuses(() => s.change(pc.ref.id, { clientId: 5, name: 'PC', number: 'P2' }), 'Bea already has a machine with the number P2.');
    await s.refuses(() => s.change(pc.ref.id, { clientId: 9, name: 'PC', number: 'P1' }), 'Client not found.');
    await s.refuses(() => s.change(pc.ref.id, { clientId: 4, name: ' ', number: 'P1' }), NO_NAME);
    await s.refuses(() => s.change(pc.ref.id, { clientId: 4, name: 'PC', number: null }), NO_NUMBER);
    await s.refuses(() => s.change(99, { clientId: 4, name: 'PC', number: 'P9' }), GONE);
    // The same again changes nothing; only the case of its own number does
    await s.change(pc.ref.id, { clientId: 4, name: 'PC', number: 'P1' });
    assert.deepEqual(s.lines(), []);
    await s.change(pc.ref.id, { clientId: 4, name: 'PC', number: 'p1' });
    assert.deepEqual(short(await s.change(pc.ref.id, { clientId: 4, name: 'My PC', number: 'p1' })), [pc.ref, 'My PC', 'p1', 'Ada Miller']);
    const before = JSON.stringify(s.recordsOf(ram));
    assert.deepEqual(short(await s.change(pc.ref.id, { clientId: 5, name: 'Desk PC', number: 'P3' })), [pc.ref, 'Desk PC', 'P3', 'Bea']);
    assert.deepEqual(s.read((db) => [whereIs(db, pc.ref).client, partsIn(db, pc.ref).map((p) => p.name)]), [{ id: 5, name: 'Bea' }, ['RAM']]);
    assert.equal(JSON.stringify(s.recordsOf(ram)), before);
    assert.deepEqual([s.lines().at(-1), s.messages()], [['MachineChanged', 'ClientMachine', 1, "Changed machine 'My PC (S/N p1)' of 'Ada Miller' to 'Desk PC (S/N P3)' of 'Bea'"], []]);
    await s.back(part);
});

entry('one whose client an older release deleted: it gets a client again, or goes', async (s) => {
    const [pc, old] = [s.clientMachine(4, 'PC', 'P1'), s.clientMachine(4, 'Old', 'P0')];
    await s.raw('DELETE FROM Clients WHERE Id = ?', 4);
    await s.change(pc.id, { clientId: 5, name: 'PC', number: 'P1' });
    await s.remove(old.id);
    assert.deepEqual(s.lines().map((l) => l[3]), ["Changed machine 'PC (S/N P1)' of 'none' to 'PC (S/N P1)' of 'Bea'", "Deleted machine 'Old (S/N P0)' of 'none'"]);
});

entry('deleted only while nothing is in it, a lost part too; the history keeps the text', async (s) => {
    const pc = await s.add(4, 'PC', 'P1'), other = await s.add(5, 'PC', 'P1'), ram = s.drill('RAM', 8), del = () => s.remove(pc.ref.id);
    const first = s.install(ram, pc.ref, { text: pc.text }), elsewhere = s.install(ram, other.ref, { text: other.text });
    await s.refuses(del, '1 part is still installed in PC (S/N P1). Take it out first.');
    const second = s.install(ram, pc.ref, { text: pc.text, quantity: 2 });
    await s.refuses(del, '3 parts are still installed in PC (S/N P1). Take them out first.');
    await s.back(second);
    await s.lose(first);
    await s.refuses(del, '1 lost part is still listed in PC (S/N P1). Mark it as found and take it out, or write it off.');
    await s.writeOff(first);
    s.fresh();
    await del();
    assert.deepEqual(s.recordsOf(ram).map((r) => [r['Id'], r['CheckedOutBy'], r['InstalledInClientMachineId']]),
        [[first, pc.text, null], [elsewhere, pc.text, other.ref.id], [second, pc.text, null]]);
    assert.deepEqual([s.stored(), s.lines(), s.messages()], [[[5, 'PC', 'P1', 'P1']], [['MachineDeleted', 'ClientMachine', 1, "Deleted machine 'PC (S/N P1)' of 'Ada Miller'"]], []]);
    await s.refuses(del, GONE);
    // Its number is free again
    await s.add(4, 'PC', 'P1');
});

const KIM = Buffer.from(JSON.stringify({ id: 7, username: 'kim', account: '7:2026' })).toString('base64url');
entry('over HTTP: the roles, the answers, a refusal as text and the questions as 409', async (s) => {
    const { call } = stepApp(s.file);
    const post = (action: string, body: unknown, more: Call = {}) => call(`/api/machines/${action}`, { method: 'POST', body, ...more, headers: { [USER_HEADER]: KIM } }).then(answer);
    const before = s.everything();
    for (const [action, staff] of [['client/add', true], ['client/change', false], ['client/delete', false], ['number', true]] as const) {
        for (const [roles, allowed] of [[null, false], ['Viewer', false], ['Staff', staff], ['Manager', true], ['Admin', true]] as const) {
            const [status, , text] = await post(action, {}, { roles });
            assert.deepEqual([status, text !== ''], allowed ? [400, true] : [403, false], `${action} ${roles}`);
        }
        assert.deepEqual(await post(action, 'null'), [400, null, '']);
        for (const body of ['{', '[]', '{"id":"x","clientId":"x","itemId":"x"}']) assert.deepEqual(await post(action, body), [400, JSON_TYPE, '{"error":"The request is not valid."}'], `${action} ${body}`);
        assert.equal((await stepApp(null).call(`/api/machines/${action}`, { method: 'POST', body: {} })).status, 503, 'no database');
        assert.equal((await call(`/api/machines/${action}`, { method: 'POST', body: {} })).status, 503, 'nobody books');
    }
    assert.deepEqual([s.everything(), s.stored()], [before, []]);

    const staff = { roles: 'Staff' }, manager = { roles: 'Manager' }, german = { culture: 'de' };
    assert.deepEqual(await post('client/add', { clientId: 4, name: 'PC', number: 'P1' }, staff), [200, JSON_TYPE, '{"id":1,"name":"PC","number":"P1","client":{"id":4,"name":"Ada Miller"}}']);
    assert.deepEqual(await post('client/add', { clientId: 4, name: 'PC', number: 'p1' }, { ...staff, ...german }), [400, 'text/plain', 'Ada Miller hat schon ein Gerät mit der Nummer P1.']);
    assert.deepEqual(await post('client/change', { id: 1, clientId: 5, name: 'Desk', number: 'P2' }, manager), [200, JSON_TYPE, '{"id":1,"name":"Desk","number":"P2","client":{"id":5,"name":"Bea"}}']);
    assert.deepEqual(await post('client/delete', { id: 1 }, manager), [200, null, '']);
    assert.deepEqual(await post('client/delete', { id: 1 }, { ...manager, ...german }), [400, 'text/plain', 'Dieses Gerät gibt es nicht mehr.']);

    const laptop = s.drill('Laptop', 2), anna = await s.out(laptop, null, { by: 'Anna' });
    const number = async (body: object, more: Call = staff): Promise<unknown[]> => {
        const [status, type, text] = await post('number', { itemId: laptop, ...body }, more);
        return [status, type === JSON_TYPE ? JSON.parse(text) : text];
    };
    const ean = '4006381333931', choices = [{ recordId: 0, holder: 'Shelf A', quantity: 1 }, { recordId: anna, holder: 'Anna', quantity: 1 }];
    assert.deepEqual(await number({ number: ean }, { ...staff, ...german }), [409, { error: 'Diese Nummer ist vermutlich auf jedem Stück gleich. Trotzdem hinzufügen?', ask: 'product' }]);
    assert.deepEqual(await number({ number: ean, sameOnEvery: true }, { ...staff, ...german }), [409, { error: 'Wo ist dieses Gerät gerade?', ask: 'where', choices }]);
    assert.deepEqual(await number({ number: ean, sameOnEvery: true, recordId: anna }), [200, { id: 1, serialNumber: ean }]);
    // In check the holder is the place
    await s.check(laptop);
    sql(s.file, 'UPDATE InventoryItems SET Quantity = 3, Location = NULL WHERE Id = ?', laptop);
    assert.deepEqual(await number({ number: 'B' }), [409, { error: 'Where is this machine right now?', ask: 'where',
        choices: [{ recordId: 0, holder: null, quantity: 1 }, { recordId: anna + 1, holder: 'Returns', quantity: 1, check: true }] }]);
    for (const [serial, recordId] of [['B', 0], ['C', null]] as const) assert.equal((await number({ number: serial, recordId }))[0], 200);
    assert.deepEqual(await number({ number: 'D' }, { ...staff, ...german }), [400, 'Alle Stücke von Laptop haben schon eine Nummer. Eines davon auswählen.']);
});

entry('a client is deleted over HTTP: refused with the reason while a machine there has parts inside, in both languages', async (s) => {
    const { call } = stepApp(s.file), remove = (culture: string) => call('/api/clients/4', { method: 'DELETE', roles: 'Manager', culture, headers: { [USER_HEADER]: KIM } }).then(answer);
    const pc = await s.add(4, 'PC', 'P1'), ram = s.drill('RAM', 4), part = s.install(ram, pc.ref, { text: pc.text });
    assert.deepEqual(await remove('en'), [400, JSON_TYPE, '{"error":"1 part is still installed in PC (S/N P1). Take it out first."}']);
    assert.deepEqual(await remove('de'), [400, JSON_TYPE, '{"error":"In PC (S/N P1) ist noch 1 Teil eingebaut. Dieses zuerst ausbauen."}']);
    await s.back(part);
    const laptop = s.machine('Laptop', 'L1'), loan = s.lend(laptop.item, laptop.unit, 'Ada Miller', 4), inside = s.install(ram, laptop.ref);
    assert.deepEqual(await remove('en'), [400, JSON_TYPE, '{"error":"This client cannot be deleted: Laptop (S/N L1) is on loan to the client and has parts inside. Check it in first."}']);
    await s.back(loan);
    assert.deepEqual(await remove('en'), [200, null, '']);
    assert.deepEqual([s.stored(), s.recordsOf(ram).find((r) => r['Id'] === inside)!['CheckedInAt']], [[], null]);
});
