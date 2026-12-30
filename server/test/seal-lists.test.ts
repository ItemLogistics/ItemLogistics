// Sealed pieces in a scanned list (#460, src/stock/seal-return.ts answerRows): each target, with an answer in the row and without one, with a view and
// without, and nothing of the list is booked when one row lacks its answer.
import assert from 'node:assert/strict';
import { ALONE, C1, CHANGED_SEAL, OPEN, sealed, type Case, type Seals } from './seal-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { rows } from './stock-helpers.ts';

const OUT_OF_DATE = 'This page is out of date. Reload it and try again.';
/** Three sealed cases and one that is not, all lent, and what a row says of each: intact, broken, nothing and nothing. */
async function four(s: Seals): Promise<{ all: Case[]; seals: number[]; plain: Case }> {
    const all = [s.box, s.machine('Tower', 'T1'), s.machine('Tower 2', 'T2')], seals: number[] = [];
    for (const one of all) seals.push(await s.put(one));
    const plain = s.machine('Bag', 'B1');
    for (const one of [...all, plain]) await s.lent(one);
    return { all, seals, plain };
}
const places = (s: Seals, ...cases: readonly Case[]): string[] => cases.map(s.where);

sealed('intact, broken, not sealed and one without a number in one list, back to their usual places', async (s) => {
    const { all: [one, two], seals, plain } = await four(s), drill = s.drill('Drill', 4), loan = await s.out(drill, null, { quantity: 2 });
    await s.move(list([row(one!.item, 1, { unitId: one!.unit, sealId: seals[0], sealIntact: true }), row(two!.item, 1, { unitId: two!.unit, sealId: seals[1], sealIntact: false }),
        row(plain.item, 1, { unitId: plain.unit }), row(drill, 2, { recordId: loan })]));
    assert.deepEqual([places(s, one!, two!, plain), s.counters(drill).checkedOut, s.state(one!), s.state(two!), s.state(plain)], [['stock', 'In check: Returns', 'stock'], 0, 'intact', 'Broken', null]);
});

sealed('to a shelf: the intact one goes there, a broken one into check and its usual place stays', async (s) => {
    const { all: [one, two], seals } = await four(s), shelf = s.shelf('Shelf B'), bench = s.checkPlace('Bench');
    const answers = [{ ...one!, sealId: seals[0]!, sealIntact: true }, { ...two!, sealId: seals[1]!, sealIntact: false }], was = s.unit(two!.unit);
    const said = await s.asks(() => s.pieces(answers, { locationId: shelf }));
    assert.deepEqual([said.text, said.row, said.seal?.id, said.seal?.places?.map(({ name }) => name)], ['Choose a check place for Tower (S/N T1).', 1, seals[1], ['Bench', 'Returns']]);
    await s.pieces(answers, { locationId: shelf, sealPlaceId: bench });
    assert.deepEqual([places(s, one!, two!), s.unit(one!.unit)['LocationId'], s.unit(two!.unit)], [['stock', 'In check: Bench'], shelf, was]);
});

sealed('to a check place: intact with "needs no check" to its usual place, also without a view; without it into check with its seal; a broken one stays there', async (s) => {
    const { all: [one, two, three], seals } = await four(s), at = { locationId: s.returns };
    await s.pieces([{ ...one!, sealId: seals[0]!, sealIntact: true, toStock: true }, { ...two!, sealId: seals[1]!, sealIntact: true }, { ...three!, sealId: seals[2]!, sealIntact: false, toStock: true }], at);
    assert.deepEqual([places(s, one!, two!, three!), s.state(one!), s.state(two!), s.state(three!)], [['stock', 'In check: Returns', 'In check: Returns'], 'intact', 'intact', 'Broken']);
});

sealed('to one of two check places: a broken one, and one that was opened on its loan, go to the place of the list, and nobody has to choose', async (s) => {
    const { all: [one, two, three], seals } = await four(s), bench = s.checkPlace('Bench');
    await s.open(seals[1]!);
    await s.pieces([{ ...one!, sealId: seals[0]!, sealIntact: false }, two!, { ...three!, sealId: seals[2]!, sealIntact: true }], { locationId: bench });
    assert.deepEqual([places(s, one!, two!, three!), s.state(one!), s.state(two!), s.state(three!)], [['In check: Bench', 'In check: Bench', 'In check: Bench'], 'Broken', 'Opened', 'intact']);
});

sealed('opened on its loan: the answer names it with its check place, unless the list goes there and says so', async (s) => {
    const { all: [one, two, three], seals, plain } = await four(s), named = (item: string) => [{ item, place: 'Returns' }], loan = (what: Case): number => Number(s.recordsOf(what.item).at(-1)!['Id']);
    for (const seal of seals) await s.open(seal);
    assert.deepEqual((await s.pieces([one!, plain])).inCheck, named(C1), 'to the usual places');
    // The page says of a row without a need for a check that it is back in stock
    const at = { locationId: s.returns, check: true, view: 'in' };
    assert.deepEqual((await s.pieces([{ ...two!, recordId: loan(two!), toStock: true }], at)).inCheck, named('Tower (S/N T1)'));
    assert.equal('inCheck' in await s.pieces([{ ...three!, recordId: loan(three!) }], at), false);
    // Without a view "needs no check" says nothing, also of what has no number
    assert.equal('inCheck' in await s.move(list([row(s.drill('Drill', 4), 1, { toStock: true })], { locationId: s.returns })), false);
    assert.deepEqual(places(s, one!, two!, three!, plain), ['In check: Returns', 'In check: Returns', 'In check: Returns', 'stock']);
});

sealed('to a shelf that is no check place "needs no check" says nothing: an intact one goes there', async (s) => {
    const { all: [one], seals } = await four(s), shelf = s.shelf('Shelf B');
    await s.pieces([{ ...one!, sealId: seals[0]!, sealIntact: true, toStock: true }], { locationId: shelf });
    assert.deepEqual([s.where(one!), s.unit(one!.unit)['LocationId']], ['stock', shelf]);
});

sealed('the same with the view of a return, and of a part taken out', async (s) => {
    const { all: [one, two, three], seals, plain } = await four(s), loan = (what: Case): number => Number(s.recordsOf(what.item).at(-1)!['Id']);
    const at = { locationId: s.returns, check: true, view: 'in' };
    await s.pieces([{ ...one!, recordId: loan(one!), sealId: seals[0]!, sealIntact: true, toStock: true }, { ...two!, recordId: loan(two!), sealId: seals[1]!, sealIntact: false, toStock: true },
        { ...plain, recordId: loan(plain), toStock: true }], at);
    assert.deepEqual([places(s, one!, two!, plain), s.state(one!), s.state(two!)], [['stock', 'In check: Returns', 'stock'], 'intact', 'Broken']);
    // To the usual places: a broken one goes to the check place all the same
    await s.pieces([{ ...three!, recordId: loan(three!), sealId: seals[2]!, sealIntact: false }], { view: 'in' });
    const trolley = s.machine('Trolley', 'W1'), inside = await s.into(one!, trolley);
    assert.equal((await s.asks(() => s.pieces([{ ...one!, recordId: inside }], { view: 'takeout' }))).row, 0);
    await s.pieces([{ ...one!, recordId: inside, sealId: seals[0]!, sealIntact: false }], { view: 'takeout' });
    assert.deepEqual(places(s, three!, one!), ['In check: Returns', 'In check: Returns']);
});

sealed('to a check place without a view, "needs no check" says nothing of a piece without a seal, nor of one that comes from the shelf', async (s) => {
    const { plain } = await four(s), other = s.machine('Tower 3', 'T3'), seal = await s.put(other);
    await s.pieces([{ ...plain, toStock: true }, { ...other, sealId: seal, sealIntact: true, toStock: true }], { locationId: s.returns });
    assert.deepEqual(places(s, plain, other), ['In check: Returns', 'In check: Returns']);
});

sealed('into a machine: intact goes in, a broken one and one that was opened need a check place first', async (s) => {
    const seal = await s.put(s.box, 'A-1'), trolley = s.machine('Trolley', 'W1'), into = { intoUnitId: trolley.unit };
    await s.lent(s.box);
    assert.deepEqual(await s.asks(() => s.pieces([{ ...s.box, sealId: seal, sealIntact: false }], into)), { text: OPEN, row: 0 });
    await s.pieces([{ ...s.box, sealId: seal, sealIntact: true }], into);
    assert.match(s.where(s.box), /^Trolley/);
    const second = s.machine('Rack', 'W2');
    assert.deepEqual((await s.asks(() => s.pieces([s.box], { intoUnitId: second.unit }))).text, ALONE);
    await s.open(seal);
    assert.deepEqual(await s.asks(() => s.pieces([s.box], { intoUnitId: second.unit })), { text: OPEN, row: 0 });
    await s.pieces([s.box]);
    assert.equal(s.where(s.box), 'In check: Returns', 'and a list to the usual places brings it to one');
});

sealed('into the machine it is in, or one that is inside it: nothing comes back, so the booking says why, whatever is known of the seal', async (s) => {
    const trolley = s.machine('Trolley', 'W1'), into = { intoUnitId: trolley.unit }, seal = await s.put(s.box), already = { text: `${C1} is already installed in Trolley (S/N W1).`, row: 0 };
    await s.into(s.box, trolley);
    for (const more of [{}, { sealId: seal, sealIntact: true }, { sealId: seal, sealIntact: false }]) assert.deepEqual(await s.asks(() => s.pieces([{ ...s.box, ...more }], into)), already);
    await s.open(seal);
    assert.deepEqual(await s.asks(() => s.pieces([s.box], into)), already);
    // A machine inside a sealed case that is on loan
    const tower = s.machine('Tower', 'T1');
    await s.into(s.part, tower);
    const theirs = await s.put(tower), inside = { text: 'Tower (S/N T1) cannot be installed in Radio (S/N R1), because Radio (S/N R1) is inside Tower (S/N T1).', row: 0 };
    await s.lent(tower);
    for (const more of [{}, { sealId: theirs, sealIntact: false }]) assert.deepEqual(await s.asks(() => s.pieces([{ ...tower, ...more }], { intoUnitId: s.part.unit })), inside);
    assert.deepEqual(await s.asks(() => s.pieces([tower], { intoUnitId: tower.unit })), { text: 'Tower (S/N T1) cannot be installed in itself.', row: 0 });
    // Nor does it say that the seal of the machine has to be opened first, when that would not help
    await s.put(trolley);
    assert.deepEqual(await s.asks(() => s.pieces([s.box], into)), already);
    await s.open(Number(rows(s.file, 'SELECT max(Id) AS n FROM Seals')[0]!['n']));
    // One that was put in by count, and whose row says that it is the one in there
    const item = s.drill('Kit case', 1), unit = s.add(item, 'K1');
    await s.put({ unit });
    const recordId = s.install(item, trolley.ref);
    assert.deepEqual(await s.asks(() => s.pieces([{ item, unit, recordId }], into)), { text: 'Kit case (S/N K1) is already installed in Trolley (S/N W1).', row: 0 });
});

sealed('one row without its answer: nothing at all is booked, to whatever target, and the row carries the seal', async (s) => {
    const { all: [one, two, three], seals } = await four(s), trolley = s.machine('Trolley', 'W1'), shelf = s.shelf('Shelf B');
    const rowsOf = [{ ...two!, sealId: seals[1]!, sealIntact: true }, one!, { ...three!, sealId: seals[2]!, sealIntact: true }];
    const seal = { id: seals[0], number: s.row(seals[0]!)!['Number'], unitId: one!.unit, places: [{ id: s.returns, name: 'Returns', inCheck: 0 }] };
    for (const target of [{}, { locationId: shelf }, { locationId: s.returns }, { intoUnitId: trolley.unit }]) assert.deepEqual(await s.asks(() => s.pieces(rowsOf, target)), { text: ALONE, row: 1, seal });
    // A list kept from an old page: a number on a record it names, without the piece
    const loan = Number(s.recordsOf(one!.item).at(-1)!['Id']);
    assert.deepEqual(await s.asks(() => s.move(list([row(one!.item, 1, { recordId: loan })]))), { text: ALONE, row: 0, seal });
    // An answer for another seal, half of one, one without a piece, and one in a list that somebody takes
    for (const [more, text] of [[{ sealId: seals[1], sealIntact: true }, CHANGED_SEAL], [{ sealId: seals[0] }, OUT_OF_DATE], [{ sealIntact: false }, OUT_OF_DATE]] as const)
        assert.deepEqual(await s.asks(() => s.pieces([{ ...one!, ...more }])), { text, row: 0 });
    const drill = s.drill('Drill', 4);
    assert.deepEqual(await s.asks(() => s.move(list([row(drill, 1, { sealId: seals[0], sealIntact: true })]))), { text: OUT_OF_DATE, row: 0 });
    const free = s.machine('Free', 'F1'), sealId = await s.put(free);
    assert.deepEqual(await s.asks(() => s.pieces([{ ...free, sealId, sealIntact: true }], { to: 'Kim' })), { text: OUT_OF_DATE, row: 0 });
    await s.pieces([free], { to: 'Kim' });
    assert.equal(s.where(free), 'Kim');
});

sealed('sent twice it is booked once, also with a broken seal in it', async (s) => {
    const { all: [one], seals } = await four(s), sent = list([row(one!.item, 1, { unitId: one!.unit, sealId: seals[0], sealIntact: false })]);
    await s.move(sent);
    const before = s.all();
    await s.move(sent);
    assert.equal(s.all(), before);
});

sealed('from the shelf or in check a sealed piece moves as always; answered as broken it stays in check, or goes there', async (s) => {
    const seal = await s.put(s.box), shelf = s.shelf('Shelf B'), bench = s.checkPlace('Bench');
    await s.pieces([s.box], { locationId: shelf });
    await s.pieces([s.box], { locationId: s.returns });
    await s.pieces([s.box], { locationId: bench });
    assert.deepEqual([s.where(s.box), s.state(s.box)], ['In check: Bench', 'intact']);
    await s.pieces([s.box]);
    assert.deepEqual([s.where(s.box), s.state(s.box)], ['stock', 'unchecked']);
    await s.pieces([{ ...s.box, sealId: seal, sealIntact: false }], { locationId: shelf, sealPlaceId: bench });
    assert.deepEqual([s.where(s.box), s.state(s.box)], ['In check: Bench', 'Broken']);
});

sealed('a case a kit took by count while nobody asked, scanned with its number: the row asks, with and without the record, and out of a machine list too', async (s) => {
    for (const named of [true, false]) for (const target of ['stock', 'machine'] as const) {
        const item = s.drill(`Case ${target} ${named}`, 1), unit = s.add(item, `K-${target}-${named}`), seal = await s.put({ unit });
        s.turn(false);
        const { checkout } = s.kitOut(`Kit ${target} ${named}`, [item]);
        s.turn(true);
        const record = Number(rows(s.file, 'SELECT Id FROM CheckoutRecords WHERE KitCheckoutId = ?', checkout)[0]!['Id']), trolley = s.machine(`Trolley ${target} ${named}`, `W-${target}-${named}`);
        const to = target === 'machine' ? { intoUnitId: trolley.unit } : {}, scanned = { item, unit, ...(named ? { recordId: record } : {}) }, said = await s.asks(() => s.pieces([scanned], to));
        assert.deepEqual([said.row, said.seal?.id], [0, seal]);
        await s.pieces([{ ...scanned, sealId: seal, sealIntact: true }], to);
        assert.deepEqual([rows(s.file, 'SELECT UnitId FROM CheckoutRecords WHERE Id = ?', record)[0]!['UnitId'], s.state({ unit })], [unit, 'intact']);
    }
});

sealed('a part out of a sealed case, or into one, in the middle of a list: the row says which seal has to be opened', async (s) => {
    const inner = await s.into(s.part, s.box), seal = await s.put(s.box, 'A-1'), other = s.machine('Lamp', 'P1'), opens = { id: seal, number: 'A-1', unitId: s.box.unit }, text = `${C1} is sealed (A-1). Open the seal first.`;
    await s.lent(other);
    assert.deepEqual(await s.asks(() => s.pieces([other, s.part])), { text, row: 1, opens });
    assert.deepEqual(await s.asks(() => s.pieces([other, { ...s.part, recordId: inner }], { locationId: s.returns })), { text, row: 1, opens });
    assert.deepEqual(await s.asks(() => s.pieces([other], { intoUnitId: s.box.unit })), { text, row: 0, opens });
});

sealed('with the module off a list asks nothing; an answer in it counts, also for where a broken one goes', async (s) => {
    const { all: [one, two, three], seals } = await four(s);
    await s.open(seals[2]!);
    s.turn(false);
    await s.pieces([{ ...one!, sealId: seals[0]!, sealIntact: false }, two!]);
    assert.deepEqual([places(s, one!, two!), s.state(one!), s.state(two!)], [['In check: Returns', 'stock'], 'Broken', 'unchecked']);
    await s.pieces([three!], { sealPlaceId: s.returns });
    assert.equal(s.where(three!), 'In check: Returns', 'a page that chose a place knows what it is for');
});
