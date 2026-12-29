// Installing, taking out, lending, returning, checking, losing, finding, writing off and undoing a return in random orders (#11): after
// each booking the counters of every item are those of its records, what was booked has changed them by what it says and nothing
// else, no piece is in two places, and no machine is inside itself. A refused booking changes nothing.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apiDate } from '../src/lib/answers.ts';
import { counterDifferences } from '../src/stock/counter-check.ts';
import { Question, Refused, type StockChange } from '../src/stock/change.ts';
import { bookList, type ScanList } from '../src/stock/move.ts';
import { checkIn, linkRecord, markFound, markLost } from '../src/stock/records.ts';
import { reopen } from '../src/stock/reopen.ts';
import { writeOff } from '../src/stock/write-off.ts';
import { openDb } from './any-db.ts';
import { machines } from './machine-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { NOW } from './signin-helpers.ts';
import { sql } from './stock-helpers.ts';

/** Always the same numbers, so that a failure comes again. */
function numbers(seed: number): (below: number) => number {
    let state = seed * 7919;
    return (below) => {
        state = (state * 1103515245 + 12345) % 2147483648;
        return Math.floor((state / 2147483648) * below);
    };
}
/** What a booking changes of one item. */
interface Effect { readonly item: number; readonly out: number; readonly lost?: number; readonly quantity?: number }
type Counts = { quantity: number; out: number; lost: number };

test('the counters are right after every order of bookings, and nothing is in two places or in itself', async (t) => {
    const s = machines(t), done = new Map<string, number>(), shelf = s.shelf('Shelf B');
    s.client(4, 'K-4', 'Ada', 'Miller');
    let now = NOW;
    // One connection for all looks at the file, as there are thousands
    const db = openDb(s.file, { readOnly: true });
    t.after(() => db.close());
    const read = (text: string) => db.prepare(text).all() as Record<string, unknown>[];
    const everything = (): string => JSON.stringify(['InventoryItems', 'CheckoutRecords', 'CheckRecords', 'ActivityLogs', 'Notifications', 'StockMovements', 'ItemUnits'].map((table) => read(`SELECT * FROM ${table}`)));
    for (let seed = 1; seed <= 20; seed++) {
        const pick = numbers(seed), one = <X>(of: readonly X[]): X => of[pick(of.length)]!;
        const pc = s.clientMachine(4, `PC ${seed}`, `PC-${seed}`);
        const boxes = ['A', 'B', 'C'].map((x) => s.machine(`Box ${x}`, `${x}${seed}`, x === 'C' ? 1 : 0)), ram = s.drill('RAM', 6), fan = s.drill('Fan', 6);
        const fans = ['F', 'G', 'H'].map((x) => ({ item: fan, unit: s.add(fan, `${x}${seed}`) })), numbered = [...boxes, ...fans], items = [...new Set([ram, ...numbered.map((n) => n.item)])];
        const records = (where: string) => read(`SELECT * FROM CheckoutRecords WHERE InventoryItemId IN (${items.join(', ')}) AND ${where} ORDER BY Id`);
        const counts = (item: number): Counts => {
            const [r] = read(`SELECT Quantity, CheckedOutCount, LostCount FROM InventoryItems WHERE Id = ${item}`);
            return { quantity: Number(r!['Quantity']), out: Number(r!['CheckedOutCount']), lost: Number(r!['LostCount']) };
        };
        s.fresh();
        for (let step = 0; step < 60; step++) {
            const before = new Map(items.map((item) => [item, counts(item)])), all = everything();
            const open = records('CheckedInAt IS NULL'), lost = records('IsLost = 1'), closed = records('CheckedInAt IS NOT NULL AND IsLost = 0');
            // null: only the rules below say whether it is right
            let effect: Effect | null = null, name = '', body: ((c: StockChange) => unknown) | null = null;
            const lists = (l: ScanList) => (c: StockChange): unknown => bookList(c, l);
            const of = (r: Record<string, unknown>): { item: number; id: number; pieces: number } => ({ item: Number(r['InventoryItemId']), id: Number(r['Id']), pieces: Number(r['Quantity']) });
            const machine = pick(4) === 0 ? { intoClientMachineId: pc.id } : { intoUnitId: one(boxes).unit };
            const target = one([{}, { locationId: shelf }, { locationId: s.returns }]);
            // Often a record without a number of an item that has numbers, as only then it is asked which piece it was
            const oneOf = (from: typeof lost): (typeof lost)[number] => { const asks = from.filter((x) => x['UnitId'] === null && x['InventoryItemId'] !== ram); return one(asks.length > 0 && pick(2) === 0 ? asks : from); };
            switch (one(['shelf in', 'shelf in', 'piece in', 'other in', 'piece out', 'out', 'out', 'button', 'any', 'lend', 'lend', 'lose', 'lose', 'find', 'write off', 'write off', 'write off', 'undo', 'undo', 'undo', 'link', 'link', 'comes back'])) {
                case 'shelf in': {
                    const item = one(items), quantity = 1 + pick(2);
                    [name, body, effect] = ['from the shelf', lists(list([row(item, quantity, { recordId: 0 })], machine)), { item, out: quantity }];
                    break;
                }
                case 'piece in': {
                    const { item, unit } = one(numbered);
                    [name, body] = ['a piece in', lists(list([row(item, 1, { unitId: unit }), row(ram, 1)], machine))];
                    break;
                }
                case 'other in':
                    if (open.length > 0) {
                        const { item, id } = of(one(open));
                        [name, body, effect] = ['from elsewhere', lists(list([row(item, 1, { recordId: id })], machine)), { item, out: 0 }];
                    }
                    break;
                case 'piece out': {
                    const { item, unit } = one(numbered);
                    [name, body] = ['a piece out', lists(list([row(item, 1, { unitId: unit })], target))];
                    break;
                }
                case 'out':
                    if (open.length > 0) {
                        const { item, id, pieces } = of(one(open)), quantity = 1 + pick(pieces);
                        [name, body, effect] = ['out', lists(list([row(item, quantity, { recordId: id })], target)), { item, out: 'locationId' in target && target.locationId === s.returns ? 0 : -quantity }];
                    }
                    break;
                case 'button':
                    if (open.length > 0) {
                        const { item, id, pieces } = of(one(open));
                        [name, body, effect] = ['button', (c) => checkIn(c, id, null), { item, out: -pieces }];
                    }
                    break;
                case 'any':
                    [name, body] = ['unnamed', lists(list([row(one(items), 1 + pick(2))], target))];
                    break;
                case 'lend': {
                    const { item, unit } = one([...numbered, { item: ram, unit: null }, { item: fan, unit: null }, { item: boxes[2]!.item, unit: null }]);
                    [name, body, effect] = ['lend', lists(list([row(item, 1, { unitId: unit })], pick(2) === 0 ? { to: 'Sam' } : { clientId: 4 })), { item, out: 1 }];
                    break;
                }
                case 'lose':
                    if (open.length > 0) {
                        const { item, id, pieces } = of(oneOf(open));
                        [name, body, effect] = ['lose', (c) => markLost(c, id, null), { item, out: -pieces, lost: pieces }];
                    }
                    break;
                case 'find':
                    if (lost.length > 0) {
                        const { item, id, pieces } = of(one(lost));
                        [name, body, effect] = ['find', (c) => markFound(c, id, null), { item, out: pieces, lost: -pieces }];
                    }
                    break;
                case 'write off':
                    if (lost.length > 0) {
                        // Without a number it is asked which piece it was, of all that are nowhere else; then that is said, or that it was none of them
                        const r = oneOf(lost), { item, id, pieces } = of(r), named = r['UnitId'] !== null;
                        if (named && pick(3) > 0) break;    // or soon none with a number is left
                        const free = named ? [] : read(`SELECT u.Id FROM ItemUnits u WHERE u.InventoryItemId = ${item} AND u.RetiredAt IS NULL AND NOT EXISTS
                            (SELECT 1 FROM CheckoutRecords r WHERE r.UnitId = u.Id AND (r.CheckedInAt IS NULL OR r.IsLost = 1))`).map((u) => Number(u['Id']));
                        const asked = await s.book((c) => { writeOff(c, id, null); throw new Refused('taken back'); }, { now }).catch((e: unknown) => (e instanceof Question ? e.which?.pieces.map((p) => p.id) : []) ?? []);
                        assert.deepEqual([[...asked].sort((x, y) => x - y), everything()], [free.sort((x, y) => x - y), all], `seed ${seed}, step ${step}: what is asked`);
                        const unit = free.length === 0 ? null : one([0, ...free]), left = unit ? 1 : pieces;
                        [name, body, effect] = [unit ? 'write off a piece' : unit === 0 ? 'write off none of these' : 'write off', (c) => writeOff(c, id, null, unit), { item, out: 0, lost: -left, quantity: -left }];
                    }
                    break;
                case 'undo':
                    if (closed.length > 0) {
                        const r = one(closed.slice(-4)), { item, id, pieces } = of(r);
                        // No two bookings have the same time, so what began when this return was made has its pieces
                        const linked = r['InstalledInUnitId'] !== null || r['InstalledInClientMachineId'] !== null;
                        const wentOn = records(`InventoryItemId = ${item} AND CheckedOutAt = '${String(r['CheckedInAt'])}'`).length > 0;
                        [name, body, effect] = ['undo', (c) => {
                            reopen(c, { recordId: id, checkedInAt: apiDate(String(r['CheckedInAt'])), notes: null });
                            assert.ok(!linked && !wentOn, 'opened again, but its pieces are elsewhere');
                        }, { item, out: pieces }];
                    }
                    break;
                case 'link': {
                    const without = open.filter((r) => r['UnitId'] === null && r['InventoryItemId'] !== ram);
                    if (without.length > 0) {
                        const { item, id } = of(one(without));
                        [name, body, effect] = ['link', (c) => linkRecord(c, id, one(numbered.filter((n) => n.item === item)).unit), { item, out: 0 }];
                    }
                    break;
                }
                default: sql(s.file, 'UPDATE CheckoutRecords SET ComesBack = ? WHERE InstalledInUnitId IS NOT NULL AND Id % 2 = ?', pick(2), pick(2));
            }
            if (body === null) continue;
            const state = `seed ${seed}, step ${step}: ${name}`;
            try {
                await s.book(body, { now: now += 1000 * (1 + pick(90)), batch: true });
            } catch (error) {
                if (!(error instanceof Refused)) throw new Error(state, { cause: error });
                assert.equal(everything(), all, state);
                done.set(`${name} refused`, (done.get(`${name} refused`) ?? 0) + 1);
                continue;
            }
            done.set(name, (done.get(name) ?? 0) + 1);
            assert.deepEqual(counterDifferences(db), [], state);
            for (const item of items) {
                const was = before.get(item)!, is = counts(item), by: Effect | null = effect === null || effect.item === item ? effect : { item, out: 0 };
                if (by !== null) assert.deepEqual(is, { quantity: was.quantity + (by.quantity ?? 0), out: was.out + by.out, lost: was.lost + (by.lost ?? 0) }, state);
                else assert.deepEqual([is.quantity, is.lost], [was.quantity, was.lost], state);
                assert.ok(is.quantity - is.out - is.lost >= 0, `${state}: more is out than there is`);
            }
            const inside = records('(CheckedInAt IS NULL OR IsLost = 1) AND UnitId IS NOT NULL'), pieces = inside.map((r) => r['UnitId']);
            assert.equal(new Set(pieces).size, pieces.length, `${state}: a piece is in two places`);
            const up = new Map(inside.map((r) => [r['UnitId'], r['InstalledInUnitId']]));
            for (const start of up.keys()) {
                const seen = new Set([start]);
                for (let at = up.get(start); at !== null && at !== undefined; at = up.get(at)) {
                    assert.ok(!seen.has(at), `${state}: a machine is inside itself`);
                    seen.add(at);
                }
            }
        }
    }
    s.sound();
    for (const name of ['from the shelf', 'a piece in', 'from elsewhere', 'a piece out', 'out', 'button', 'unnamed', 'lend', 'lose', 'find', 'write off', 'write off a piece', 'write off none of these', 'undo', 'undo refused', 'link'])
        assert.ok((done.get(name) ?? 0) >= 3, `${name}: ${JSON.stringify([...done])}`);
});
