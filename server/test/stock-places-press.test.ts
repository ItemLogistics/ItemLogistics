// The buttons on one record of a random item (#11, src/stock/groups.ts): back, back as a numbered piece, linked to one, lost, found,
// written off and written off as a piece, each compared with every way the item can be put together (places-helpers.ts). What a button ends is at the place of its
// record, a person's loan is only ever ended by its own, afterwards the item can still be put together, and its counters are the sums of its
// records. It is refused only when
// nothing at that place would leave it so. RANDOM_RUNS and RANDOM_SEED make it a long run.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Question } from '../src/stock/change.ts';
import { machines } from './machine-helpers.ts';
import { builder, everyWay, random, randomItem, type Item, type Loan } from './places-helpers.ts';
import { rows } from './stock-helpers.ts';

const RUNS = Number(process.env['RANDOM_RUNS'] ?? 150), SEED = Number(process.env['RANDOM_SEED'] ?? 1);
const BUTTONS = ['back', 'back as a piece', 'link', 'lost', 'found', 'write off', 'write off as a piece'] as const;

test('a button ends what no numbered piece needs, and is refused only when each does', { timeout: 0 }, async (t) => {
    const s = machines(t), pick = random(SEED), laptop = s.machine('Laptop', 'L1'), own = s.shelf('Shelf C'), count = new Map<string, number>(), wrong: string[] = [], asked: boolean[] = [];
    s.client(3, null, 'Ada', null);
    const build = builder(s, laptop.ref, s.clientMachine(3, 'PC', 'P1'), own);

    /** Most of its loans in one place, some of them lost there. */
    const crowded = (item: Item): Item => {
        const kind = (['check', 'machine', 'client'] as const)[pick(3)]!, lost = pick(3) === 0;
        return { ...item, loans: item.loans.map((l) => (l.kind === 'kit' || pick(5) === 0 ? l : { ...l, kind, lost })) };
    };

    for (let run = 0; run < RUNS;) {
        const item = pick(3) === 0 ? randomItem(pick) : crowded(randomItem(pick)), { loans, pieces } = item, ways = everyWay(item), button = BUTTONS[pick(BUTTONS.length)]!, j = pick(Math.max(1, loans.length)), pressed = loans[j], k = pick(pieces.length);
        const says = button === 'back as a piece' || button === 'link' || button === 'write off as a piece', takesLost = button === 'found' || button.startsWith('write off');
        if (pressed === undefined || ways.length === 0 || pressed.kind === 'kit' || (button !== 'link' && pressed.lost !== takesLost)) continue;
        run++;
        const { item: id, ids, units } = build(`P${run}`, item), record = ids[j]!, unit = units[k]!;
        /** The records at the place of this one: nobody can tell them apart. A person's is alone. */
        const group = loans.flatMap((l, i) => (i === j || (l.kind === pressed.kind && l.lost === pressed.lost && !['Sam', 'Ben'].includes(l.kind)) ? [i] : []));
        const press = (): Promise<unknown> => (says ? button === 'link' ? s.link(record, unit) : button === 'back as a piece' ? s.back(record, unit) : s.writeOff(record, unit)
            : button === 'back' ? s.back(record) : button === 'lost' ? s.lose(record) : button === 'found' ? s.found(record) : s.writeOff(record, 0));
        if (button === 'write off') {
            // It asks first while a piece is free, offers every free one, those first that can be there, and says when 0 is no answer
            const which = units.length === 0 ? undefined : await s.writeOff(record).then(() => null, (e: unknown) => (e instanceof Question ? e.which : null));
            if (which !== undefined) {
                const likely = units.filter((_, i) => ways.some((way) => group.includes(way[i]!))), offered = which?.pieces.map((piece) => piece.id) ?? [];
                asked.push(which?.must === true);
                if (offered.length !== units.length || units.some((u) => !offered.includes(u)) || offered.slice(0, likely.length).some((u) => !likely.includes(u))) wrong.push(JSON.stringify({ what: 'asked wrong', item, j, offered, likely, units }));
            }
        }
        const refused = await press().then(() => null, (e: Error) => e.message);
        if (button === 'write off' && units.length > 0 && asked.at(-1) !== (refused !== null)) wrong.push(JSON.stringify({ what: '0 is no answer, or is one', item, j, refused }));

        // The item as it is now: a loan is known by its minute, also when it was split
        const now = rows(s.file, `SELECT * FROM CheckoutRecords WHERE InventoryItemId = ? AND CheckedOutBy <> 'Kim'`, id).map((r) => ({ of: Number(String(r['CheckedOutAt']).slice(14, 16)), quantity: Number(r['Quantity']),
            unit: r['UnitId'] === null ? null : Number(r['UnitId']), isLost: Number(r['IsLost']) === 1, isOut: r['CheckedInAt'] === null }));
        const left = now.filter((r) => (r.isOut || r.isLost) && r.unit === null), size = pressed.quantity;
        const after: Item = { quantity: Number(rows(s.file, 'SELECT Quantity FROM InventoryItems WHERE Id = ?', id)[0]!['Quantity']) - now.filter((r) => (r.isOut || r.isLost) && r.unit !== null).length, maintenance: item.maintenance,
            loans: left.map((r): Loan => ({ ...loans[r.of]!, quantity: r.quantity, lost: r.isLost })), pieces: says && refused === null ? pieces.filter((_, i) => i !== k || button === 'back as a piece').map((p, i) => (button === 'back as a piece' && i === k ? { ...p, back: 99 } : p)) : pieces };
        const still = (i: number): number => left.filter((r) => r.of === i && r.isLost === loans[i]!.lost).reduce((sum, r) => sum + r.quantity, 0);
        const taken = loans.flatMap((l, i) => (still(i) === l.quantity ? [] : [[i, l.quantity - still(i)] as const])), sum = taken.reduce((all, [, n]) => all + n, 0);
        const fits = everyWay(after).length > 0, sumOf = (of: readonly { readonly quantity: number }[]): number => of.reduce((all, r) => all + r.quantity, 0), { checkedOut, lost } = s.counters(id);
        const counted = checkedOut === sumOf(now.filter((r) => r.isOut)) && lost === sumOf(now.filter((r) => r.isLost));

        // Whether something at this place can go: as a piece it is there in some way; written off, as many as the record has are not needed
        const spare = ways.some((way) => group.reduce((all, i) => all + loans[i]!.quantity - way.filter((at) => at === i).length, 0) >= size);
        const can = says ? ways.some((way) => group.includes(way[k]!)) : button === 'write off' ? spare : true;
        const what = refused !== null ? (can ? 'refused for nothing' : 'refused') : !fits ? 'a piece is nowhere' : taken.some(([i]) => !group.includes(i)) ? 'another place' : sum !== (says ? 1 : size) ? 'another quantity' : !counted ? 'the counters are wrong' : 'right';
        count.set(`${button}: ${what}`, (count.get(`${button}: ${what}`) ?? 0) + 1);
        if (what !== 'right' && what !== 'refused') wrong.push(JSON.stringify({ what, button, item, j, k: says ? k : undefined, refused, taken }));
        else if (refused === null && taken.some(([i]) => i !== j)) count.set(`${button}: another record of the place`, (count.get(`${button}: another record of the place`) ?? 0) + 1);
    }
    if (process.env['RANDOM_RUNS'] !== undefined) console.log([...count].sort().map(([k, n]) => `${k}: ${n}`).join('\n'), `\n${wrong.length} wrong of ${RUNS}`);
    assert.deepEqual(wrong.slice(0, 5), [], `${wrong.length} wrong`);
});
