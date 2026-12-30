// What is inside a sealed case (#460, guardInside in src/stock/seal-rules.ts): nothing goes in or comes out, and nothing in it is reported lost, until
// its seal is opened, and that of every machine around it.
import assert from 'node:assert/strict';
import { list, row } from './scan-helpers.ts';
import { C1, sealed, type Case, type Seals } from './seal-helpers.ts';
import { rows } from './stock-helpers.ts';

const text = (what: string, number: string): string => `${what} is sealed (${number}). Open the seal first.`;

/** Everything that changes what is in a machine, by its name. */
const ways = (s: Seals, machine: Case, inside: number, box: number): Record<string, () => Promise<unknown>> => {
    const lamp = s.machine('Lamp', `P${s.box.item + rows(s.file, 'SELECT Id FROM CheckoutRecords').length}`), ram = s.drill('RAM', 4);
    return {
        'a part in': () => s.into(lamp, machine), 'a consumable in': () => s.move(list([row(box, 2)], { intoUnitId: machine.unit })),
        'pieces without a number in': () => s.move(list([row(ram, 2)], { intoUnitId: machine.unit })),
        'a part out': () => s.back(inside), 'a part out, by a list': () => s.pieces([s.part]), 'a part lost': () => s.lose(inside),
    };
};

sealed('each change inside is refused with the seal, and works after it was opened', async (s) => {
    const screws = s.consumable('Screws', 20), names = Object.keys(ways(s, s.box, 0, screws));
    for (const name of names) {
        const box = s.machine('Case', `C-${name}`), part = s.machine('Part', `P-${name}`), inside = await s.into(part, box), seal = await s.put(box), what = `Case (S/N C-${name})`;
        const way = { ...ways(s, box, inside, screws), 'a part out, by a list': () => s.pieces([part]) }[name]!, said = await s.asks(way).catch(() => assert.fail(name));
        const number = String(s.row(seal)!['Number']);
        assert.equal(said.text, text(what, number), name);
        assert.deepEqual(said.opens ?? said.seal, { id: seal, number, unitId: box.unit }, name);
        assert.equal(said.ask ?? 'openSeal', 'openSeal', name);
        await s.open(seal);
        await way();
        assert.equal(s.state(box), 'Opened', name);
    }
});

sealed('two deep: the innermost sealed one is named first, and a sealed server goes into a sealed case when only the case is open', async (s) => {
    const server = s.machine('Server', 'S1'), inner = await s.into(s.part, server), mine = await s.put(server, 'IN-1');
    const outer = await s.put(s.box, 'OUT-1');
    assert.equal((await s.asks(() => s.into(server, s.box))).text, text(C1, 'OUT-1'));
    await s.open(outer);
    await s.into(server, s.box);
    assert.equal(s.state(server), 'intact', 'the server itself was not opened');
    const again = await s.put(s.box, 'OUT-2');
    assert.equal((await s.asks(() => s.back(inner))).text, text('Server (S/N S1)', 'IN-1'));
    await s.open(mine);
    assert.equal((await s.asks(() => s.back(inner))).text, text(C1, 'OUT-2'));
    await s.open(again);
    await s.back(inner);
    assert.equal(s.where(s.part), 'stock');
});

sealed('a broken seal that is changed inside stays broken, and says when that was first', async (s) => {
    const inside = await s.into(s.part, s.box), seal = await s.put(s.box);
    await s.look(seal, false);
    assert.equal(s.row(seal)!['TouchedAt'], null);
    await s.back(inside);
    const at = s.row(seal)!['TouchedAt'];
    assert.equal(at, rows(s.file, 'SELECT CheckedInAt FROM CheckoutRecords WHERE Id = ?', inside)[0]!['CheckedInAt']);
    await s.into(s.part, s.box);
    assert.deepEqual([s.row(seal)!['TouchedAt'], s.state(s.box)], [at, 'Broken']);
    // One that was opened needs no such time
    const other = s.machine('Tower', 'T1'), opened = await s.put(other);
    await s.open(opened);
    await s.move(list([row(s.consumable('Screws', 5), 1)], { intoUnitId: other.unit }));
    assert.equal(s.row(opened)!['TouchedAt'], null);
});

sealed('with the module off, and in a machine of a client, everything goes in and out as always', async (s) => {
    const inside = await s.into(s.part, s.box);
    await s.put(s.box);
    s.turn(false);
    await s.back(inside);
    assert.equal(s.state(s.box), 'unchecked');
    s.turn(true);
    s.client(5, 'K-5', 'Ada', null);
    const theirs = s.clientMachine(5, 'PC', 'PC-1');
    await s.move(list([row(s.part.item, 1, { unitId: s.part.unit })], { intoClientMachineId: theirs.id }));
    assert.match(s.where(s.part), /PC/);
});
