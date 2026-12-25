// Where a piece with a serial number comes from when nobody said it (#11): random items, each with a few free pieces and a few loans,
// parts, checks, kits and losses without a number, booked in every direction and compared with a slow and simple program that tries
// every way the item can be put together. Not one booking takes a piece from a place it is not at in every way, not one asks while
// there is only one place, and the order of the rows changes nothing. RANDOM_RUNS and RANDOM_SEED make it a long run.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ScanList, ScanRow } from '../src/stock/move.ts';
import { machines } from './machine-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { rows, sql } from './stock-helpers.ts';

const RUNS = Number(process.env['RANDOM_RUNS'] ?? 60), SEED = Number(process.env['RANDOM_SEED'] ?? 1);

/** Always the same numbers, so that a failure comes again. */
function numbers(seed: number): (below: number) => number {
    let state = seed * 104729 + 77;
    return (below) => {
        state = (Math.imul(state, 1103515245) + 12345) >>> 0;
        return (state >>> 8) % below;
    };
}

type Kind = 'Sam' | 'Ben' | 'kit' | 'check' | 'machine' | 'client';
interface Loan { readonly kind: Kind; readonly quantity: number; readonly day: number; readonly lost: boolean }
interface Piece { readonly day: number; readonly back: number | null; readonly own: boolean }
interface Item { readonly quantity: number; readonly maintenance: number; readonly loans: readonly Loan[]; readonly pieces: readonly Piece[] }
/** Where each piece is: the index of a loan, or null for the shelf and maintenance. */
type Way = readonly (number | null)[];
const TARGETS = ['machine', 'client', 'back', 'shelf', 'check', 'person', 'one'] as const;
type Target = (typeof TARGETS)[number];

/** Every way an item can be put together: the slow and simple program. */
function everyWay({ quantity, loans, pieces }: Item): Way[] {
    const found: Way[] = [], way: (number | null)[] = [], left = loans.map((l) => l.quantity);
    let there = quantity - left.reduce((a, b) => a + b, 0);
    const can = (p: Piece, l: Loan): boolean => (p.back === null || p.back < l.day) && ((l.kind === 'kit' && l.day > p.day) || (l.day < p.day && !p.own));
    const next = (k: number): void => {
        if (k === pieces.length) return void found.push([...way]);
        if (there > 0) {
            there--;
            way[k] = null;
            next(k + 1);
            there++;
        }
        loans.forEach((l, j) => {
            if (left[j]! < 1 || !can(pieces[k]!, l)) return;
            left[j]!--;
            way[k] = j;
            next(k + 1);
            left[j]!++;
        });
    };
    next(0);
    return found;
}

function randomItem(pick: (below: number) => number): Item {
    const one = <X>(of: readonly X[]): X => of[pick(of.length)]!;
    const pieces = Array.from({ length: 1 + pick(5) }, (): Piece => {
        const day = one([4, 4, 7, 9]);
        return { day, back: pick(3) === 0 ? day + one([1, 4]) : null, own: pick(8) === 0 };
    });
    const quantity = pieces.length + pick(3), loans: Loan[] = [];
    for (let k = pick(5), left = quantity; k > 0 && left > 0; k--) {
        const kind = one<Kind>(['Sam', 'Ben', 'kit', 'check', 'machine', 'client']), size = Math.min(left, pick(4) === 0 ? 2 : 1);
        loans.push({ kind, quantity: size, day: kind === 'kit' ? one([2, 6, 10, 12]) : one([2, 3, 3, 6, 10]), lost: pick(7) === 0 });
        left -= size;
    }
    const left = quantity - loans.reduce((sum, l) => sum + l.quantity, 0);
    return { quantity, maintenance: left > 0 && pick(6) === 0 ? 1 : 0, loans, pieces };
}

test('no booking takes a piece from a place it may not be at, and none asks when there is only one', { timeout: 0 }, async (t) => {
    const s = machines(t), pick = numbers(SEED), laptop = s.machine('Laptop', 'L1'), shelf = s.shelf('Shelf B'), own = s.shelf('Shelf C');
    s.client(3, null, 'Ada', null);
    const pc = s.clientMachine(3, 'PC', 'P1'), count = new Map<string, number>(), wrong: string[] = [];
    const at = (day: number, minute = 0): string => `2026-12-${String(day).padStart(2, '0')} 08:${String(minute).padStart(2, '0')}:00`;

    /** The item in the file; the Ids of its loans and pieces. */
    const build = (name: string, { quantity, maintenance, loans, pieces }: Item) => {
        const item = s.drill(name, quantity), ids = loans.map(({ kind, quantity: size, day }, k) => {
            const id = kind === 'client' ? s.install(item, pc, { quantity: size }) : s.install(item, laptop.ref, { quantity: size, text: kind });
            if (kind !== 'client' && kind !== 'machine') sql(s.file, 'UPDATE CheckoutRecords SET InstalledInUnitId = NULL WHERE Id = ?', id);
            if (kind === 'check') sql(s.file, 'INSERT INTO CheckRecords (CheckoutRecordId, LocationId) VALUES (?, ?)', id, s.returns);
            if (kind === 'kit') {
                sql(s.file, `INSERT INTO KitCheckouts (KitItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost, NeedsReconciliation) VALUES (?, 'kit', 1, ?, 0, 0)`, item, at(day, k));
                sql(s.file, 'UPDATE CheckoutRecords SET KitCheckoutId = (SELECT max(Id) FROM KitCheckouts) WHERE Id = ?', id);
            }
            sql(s.file, 'UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE Id = ?', at(day, k), id);
            return id;
        });
        for (const [k, loan] of loans.entries()) if (loan.lost) {
            sql(s.file, 'UPDATE CheckoutRecords SET IsLost = 1, CheckedInAt = ? WHERE Id = ?', at(13), ids[k]!);
            sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = CheckedOutCount - ?, LostCount = LostCount + ? WHERE Id = ?', loan.quantity, loan.quantity, item);
        }
        sql(s.file, 'UPDATE InventoryItems SET OutForMaintenanceCount = ? WHERE Id = ?', maintenance, item);
        const units = pieces.map((p, k) => {
            const id = s.add(item, `${name}-${k}`, { CreatedAt: at(p.day, 30), ...(p.own ? { LocationId: own } : {}) });
            if (p.back !== null) sql(s.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost, UnitId)
                VALUES (?, 'Kim', 1, ?, ?, 0, ?)`, item, at(p.day, 31), at(p.back, 32), id);
            return id;
        });
        return { item, ids, units };
    };

    /** Books pieces of an item, some named; the refusal, or where each came from: the index of a loan, null for the shelf. */
    const book = async (name: string, item: Item, order: readonly number[], named: ReadonlyMap<number, number | null>, target: Target) => {
        const { item: id, ids, units } = build(name, item), idOf = (k: number): number | null => (!named.has(k) ? null : named.get(k) === null ? 0 : ids[named.get(k)!]!);
        const listed = order.map((k): ScanRow => row(id, 1, { unitId: units[k]!, recordId: idOf(k) }));
        const into: Record<Target, Partial<ScanList>> = {
            machine: { intoUnitId: laptop.unit }, client: { intoClientMachineId: pc.id }, back: {}, shelf: { locationId: shelf }, check: { locationId: s.returns }, person: { to: 'Eva' }, one: {},
        };
        try {
            if (target === 'one') await s.out(id, units[order[0]!]!, { by: 'Eva' });
            else await s.move(list(listed, into[target]));
        } catch (error) {
            return { refused: (error as Error).message.replaceAll(name, 'I').replace(/^I-\d+/, 'S/N'), from: [] };
        }
        const records = rows(s.file, `SELECT UnitId, CheckedOutAt FROM CheckoutRecords WHERE InventoryItemId = ? AND CheckedOutBy <> 'Kim' AND CheckedOutAt < '2026-12-14'`, id);
        return { refused: null, from: order.map((k) => {
            const loan = records.find((r) => Number(r['UnitId']) === units[k]);
            return loan === undefined ? null : Number(String(loan['CheckedOutAt']).slice(14, 16));
        }) };
    };

    for (let run = 0, name = 0; run < RUNS;) {
        const item = randomItem(pick), ways = everyWay(item), target = TARGETS[pick(TARGETS.length)]!, truth = ways[pick(1000) % Math.max(1, ways.length)];
        if (truth === undefined || item.loans.length === 0) continue;
        const { loans } = item, order = item.pieces.map((_, k) => k).filter(() => pick(3) > 0).slice(0, target === 'one' ? 1 : 5);
        // What people say is true; nobody can say that a piece is lost, nor hand out one that is somewhere else
        const named = new Map(order.filter(() => pick(3) === 0).map((k) => [k, truth[k]!] as const)
            .filter(([, j]) => target !== 'one' && (j === null || (!loans[j]!.lost && target !== 'person'))));
        if (order.length === 0) continue;
        run++;
        /** Two loans at the same place are one place to a person. */
        const place = (j: number | null): string => (j === null ? 'there' : loans[j]!.lost ? 'lost' : ['check', 'machine', 'client'].includes(loans[j]!.kind) ? loans[j]!.kind : String(j));
        const right = ways.filter((way) => [...named].every(([k, j]) => place(way[k]!) === place(j)));
        const places = new Map(order.map((k) => [k, [...new Set(right.map((way) => place(way[k]!)))]]));
        const unsaid = order.filter((k) => !named.has(k)), mustAsk = unsaid.filter((k) => places.get(k)!.length > 1);
        const stays = unsaid.filter((k) => places.get(k)!.join() === 'client' && target !== 'client');

        const first = await book(`R${name++}`, item, order, named, target), second = await book(`R${name++}`, item, [...order].reverse(), named, target);
        const question = first.refused?.startsWith('Some pieces of I are out') === true;
        const said = first.refused === null && !right.some((way) => order.every((k, a) => way[k] === first.from[a]));
        // A hand-out leaves the loan alone, so what it shows is only that the piece was on the shelf
        const guess = first.refused === null && (mustAsk.length > 0 || stays.length > 0);
        const what = said ? 'impossible' : guess ? 'guessed' : question && mustAsk.length + stays.length === 0 ? 'needless question' : first.refused === null ? 'right' : question ? 'asked' : 'refused';
        const same = (first.refused === null) === (second.refused === null) && JSON.stringify(first.from) === JSON.stringify([...second.from].reverse());
        count.set(`${target}: ${what}`, (count.get(`${target}: ${what}`) ?? 0) + 1);
        if (!same) count.set('other order, other answer', (count.get('other order, other answer') ?? 0) + 1);
        // Every row has one place it can be taken from, and there is enough: then the list is booked
        const sources = order.map((k) => places.get(k)![0]!), free = item.quantity - item.maintenance - loans.reduce((sum, l) => sum + l.quantity, 0);
        const already = target === 'machine' ? 'machine' : target === 'client' ? 'client' : target === 'check' ? 'check' : '';
        const books = mustAsk.length + stays.length === 0 && !sources.includes('lost') && !sources.includes(already) && (target !== 'back' || !sources.includes('there'))
            && (target === 'shelf' ? free > 0 || [...named.values()].every((j) => j !== null) : sources.filter((p) => p === 'there').length <= free) && (!['person', 'one'].includes(target) || sources.every((p) => p === 'there'));
        if (books && first.refused !== null) count.set(`${target}: refused for nothing`, (count.get(`${target}: refused for nothing`) ?? 0) + 1);
        if (said || guess || what === 'needless question' || !same || (books && first.refused !== null))
            wrong.push(JSON.stringify({ what, same, target, item, order, named: [...named], places: [...places], first, second }));
    }
    if (process.env['RANDOM_RUNS'] !== undefined) console.log([...count].sort().map(([k, n]) => `${k}: ${n}`).join('\n'), `\n${wrong.length} wrong of ${RUNS}`);
    assert.deepEqual(wrong.slice(0, 5), [], `${wrong.length} wrong`);
});
