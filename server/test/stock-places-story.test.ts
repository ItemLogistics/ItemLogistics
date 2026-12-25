// Where the free pieces with a serial number are, over a whole story of an item (#11, src/stock/unit-places.ts): lists book its pieces
// one after the other, with and without a number, into check, machines and back, a kit takes some by count, some are lost, and numbers
// are entered in between. The test knows where every piece really is, and people say the truth when they are asked. After every booking
// each free piece must be at one of the places the server thinks it can be at, so none is ever booked from where it is not. The same
// story is told twice, with the rows of its lists in the other order: it must come out the same. RANDOM_RUNS and RANDOM_SEED make it long.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkOut } from '../src/stock/records.ts';
import { addSerial, numberMachine } from '../src/stock/unit-edit.ts';
import type { ScanList, ScanRow } from '../src/stock/move.ts';
import { checkOutKit } from '../src/modules/kits/kit-book.ts';
import { KIT } from '../src/stock/items.ts';
import { machines } from './machine-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { rows, sql } from './stock-helpers.ts';

const RUNS = Number(process.env['RANDOM_RUNS'] ?? 12), SEED = Number(process.env['RANDOM_SEED'] ?? 3), STEPS = 14;
const TARGETS = ['back', 'shelf', 'check', 'L1', 'T1', 'PC', 'Sam', 'Ben'] as const;
type Target = (typeof TARGETS)[number];

/** Where a piece really is: on the shelf, in check, in a machine, or on a loan, which has a name of its own. */
interface Real { place: string; number: string | null }

test('a story of bookings: every piece stays where the server thinks it can be, and the order of the rows does not matter', { timeout: 0 }, async (t) => {
    const s = machines(t), laptop = s.machine('Laptop', 'L1'), tower = s.machine('Tower', 'T1'), shelf = s.shelf('Shelf B');
    s.client(3, null, 'Ada', null);
    const pc = s.clientMachine(3, 'PC', 'P1'), wrong: string[] = [], count = new Map<string, number>();
    let state = SEED * 104729 + 77;
    const pick = (below: number): number => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return (state >>> 8) % below; };
    const one = <X>(of: readonly X[]): X => of[pick(of.length)]!, note = (what: string): void => void count.set(what, (count.get(what) ?? 0) + 1);
    const into: Record<Target, Partial<ScanList>> = { back: {}, shelf: { locationId: shelf }, check: { locationId: s.returns }, L1: { intoUnitId: laptop.unit }, T1: { intoUnitId: tower.unit },
        PC: { intoClientMachineId: pc.id }, Sam: { to: 'Sam' }, Ben: { to: 'Ben' } };

    /** One of the two that go through the same story. loans: the record of each loan by its name. */
    const twin = (name: string, quantity: number) => {
        const item = s.drill(name, quantity), kit = s.reusable(`Kit ${name}`, 0), units = new Map<string, number>(), loans = new Map<string, number>();
        sql(s.file, 'UPDATE InventoryItems SET ItemType = ? WHERE Id = ?', KIT, kit);
        sql(s.file, 'INSERT INTO KitComponents (KitItemId, ComponentItemId, Quantity) VALUES (?, ?, 1)', kit, item);
        const open = () => rows(s.file, `SELECT r.*, m.LocationId FROM CheckoutRecords r LEFT JOIN CheckRecords m ON m.CheckoutRecordId = r.Id LEFT JOIN ItemUnits u ON u.Id = r.UnitId
            WHERE r.InventoryItemId = ? AND u.Id IS NULL AND (r.CheckedInAt IS NULL OR r.IsLost) ORDER BY r.Id`, item);
        const placeOf = (r: ReturnType<typeof open>[number]): string => (r['LocationId'] !== null ? 'check' : r['InstalledInClientMachineId'] !== null ? 'PC'
            : r['InstalledInUnitId'] !== null ? (Number(r['InstalledInUnitId']) === laptop.unit ? 'L1' : 'T1') : [...loans].find(([, id]) => id === Number(r['Id']))?.[0] ?? `record ${String(r['Id'])}`);
        return { name, item, kit, units, loans, last: () => Number(rows(s.file, 'SELECT max(Id) AS n FROM CheckoutRecords')[0]!['n']),
            /** The record that a person names for a place: of several the one picked. */
            named: (place: string, which: number): number => { const at = open().filter((r) => placeOf(r) === place); return place === 'there' ? 0 : Number(at[which % at.length]!['Id']); },
            recordOf: (number: string): string | null => {
                const [r] = rows(s.file, `SELECT r.*, m.LocationId FROM CheckoutRecords r LEFT JOIN CheckRecords m ON m.CheckoutRecordId = r.Id WHERE r.UnitId = ? AND r.CheckedInAt IS NULL`, units.get(number)!);
                return r === undefined ? null : placeOf(r);
            },
            /** Every place a free piece can be at, for the server. */
            can: (number: string): string[] => { const { there, records, lost } = s.canBe(units.get(number)!), at = open();
                return [...new Set([...(there ? ['there'] : []), ...[...records, ...lost].map((id) => placeOf(at.find((r) => Number(r['Id']) === id)!))])].sort(); },
        };
    };

    for (let run = 0; run < RUNS && wrong.length === 0; run++) {
        const quantity = 2 + pick(4), twins = ['A', 'B'].map((x) => twin(`${x}${run}`, quantity)), real = Array.from({ length: quantity }, (): Real => ({ place: 'there', number: null }));
        /** Those the server knows the place of: they have a record of their own. */
        const known = new Set<Real>(), story: string[] = [];
        const both = async (work: (w: (typeof twins)[number], swap: boolean) => Promise<unknown>): Promise<string | null> => {
            const said: (string | null)[] = [];
            for (const [i, w] of twins.entries()) said.push(await work(w, i === 1).then(() => null, (e: Error) => e.message.replaceAll(w.name, 'I')));
            // Which row is refused, and why, can differ with the order; whether the list is booked cannot
            if ((said[0] === null) !== (said[1] === null)) wrong.push(`other order, other answer: ${JSON.stringify(said)}`);
            return said[0]!;
        };
        for (let step = 0; step < STEPS && wrong.length === 0; step++) {
            const now = Date.UTC(2026, 11, 1 + step, 8), what = pick(10), there = real.filter((p) => p.place === 'there');
            if (what < 2) {
                const p = one(real), number = `N${step}`;
                // A lost one is in nobody's hands
                if (p.number !== null || p.place.startsWith('lost')) continue;
                if (what === 0) {
                    // Whoever gives a machine its number is asked where it is
                    let answer = false;
                    const enter = () => both((w) => s.book((c) => numberMachine(c, { itemId: w.item, number: `${w.name}-${number}`, recordId: answer ? w.named(p.place, step) : null }), { now }).then(({ id }) => w.units.set(number, id)));
                    let refused = await enter();
                    if (refused === 'Where is this machine right now?') {
                        answer = true;
                        refused = await enter();
                    }
                    if (refused !== null) continue;
                    p.number = number;
                    if (p.place !== 'there') known.add(p);
                    story.push(`machine ${number} is numbered${answer ? ' (said)' : ''}, ${p.place}`);
                } else for (const w of twins) w.units.set(number, (await s.book((c) => addSerial(c, { itemId: w.item, serialNumber: `${w.name}-${number}` }), { now })).id);
                if (p.number === null) story.push(`${number} is entered, ${p.place}`);
                p.number = number;
            } else if (what < 4 && there.length > 0) {
                const p = one(what === 2 ? there : there.filter((x) => x.number === null)), loan = `${what === 2 ? 'kit' : one(['Sam', 'Ben'])} ${step}`;
                if (p === undefined) continue;
                const refused = await both((w) => s.book((c) => (what === 2 ? checkOutKit(c, { kitId: w.kit, quantity: 1, checkedOutBy: 'Kit', clientId: null, notes: null, allowPartialFallback: false, jobNumber: null })
                    : checkOut(c, { itemId: w.item, checkedOutBy: loan, quantity: 1, notes: null })), { now }).then(() => w.loans.set(loan, w.last())));
                if (refused !== null) continue;
                p.place = loan;
                story.push(`${p.number ?? 'one'} goes to ${loan}`);
            } else if (what === 4 && pick(3) === 0) {
                const p = one(real);
                if (!/^(Sam|Ben)/.test(p.place) || known.has(p)) continue;    // a loan without a number
                for (const w of twins) await s.lose(w.loans.get(p.place)!);
                story.push(`${p.place} lost his`);
                p.place = `lost ${p.place}`;
                for (const w of twins) w.loans.set(p.place, w.loans.get(p.place.slice(5))!);
                for (const w of twins) w.loans.delete(p.place.slice(5));
            } else {
                // A list: pieces with a number, and others that have none, or have one that nobody scanned where only one can be meant
                const target = one(TARGETS), scanned = [...new Set(Array.from({ length: 1 + pick(3) }, () => one(real)))].filter((p) => !p.place.startsWith('lost'));
                const alone = (p: Real): boolean => real.filter((x) => x.place === p.place).length === 1;
                const bySku = new Set(scanned.filter((p) => p.number === null || (!known.has(p) && p.place !== 'there' && alone(p) && twins[0]!.can(p.number).length > 1 && pick(2) === 0)));
                // To a person by SKU is always from the shelf, and back or onto a shelf never
                const lends = ['Sam', 'Ben'].includes(target), returns = ['back', 'shelf'].includes(target);
                if (scanned.length === 0 || [...bySku].some((p) => (p.place === 'there' ? returns : lends))) continue;
                const which = scanned.map(() => pick(5)), tell = new Set(scanned.filter(() => pick(4) === 0));
                const send = (answers: ReadonlySet<Real>) => both((w, swap) => {
                    const listed = scanned.map((p, i): ScanRow => (bySku.has(p) ? row(w.item, 1, { recordId: lends ? null : w.named(p.place, which[i]!) })
                        : row(w.item, 1, { unitId: w.units.get(p.number!)!, recordId: answers.has(p) && !known.has(p) ? w.named(p.place, which[i]!) : null })));
                    return s.move(list(swap ? listed.reverse() : listed, into[target]), { now });
                });
                let refused = await send(tell);
                if (refused?.startsWith('Some pieces of I are out without') === true) {
                    note('asked');
                    refused = await send(new Set(scanned));
                }
                note(refused === null ? 'booked' : 'refused');
                if (refused !== null) continue;
                story.push(`${scanned.map((p) => `${bySku.has(p) ? 'one' : p.number!}${tell.has(p) ? ' (said)' : ''} from ${p.place}`).join(' + ')} to ${target}`);
                for (const [i, p] of scanned.entries()) {
                    p.place = returns ? 'there' : lends ? `${target} ${step}.${i}` : target;
                    if (bySku.has(p) || returns) known.delete(p);
                    else known.add(p);
                }
                if (lends) for (const w of twins) {
                    const made = rows(s.file, 'SELECT Id FROM CheckoutRecords WHERE InventoryItemId = ? AND UnitId IS NULL AND CheckedInAt IS NULL ORDER BY Id DESC LIMIT ?', w.item, bySku.size);
                    [...bySku].forEach((p, i) => w.loans.set(p.place, Number(made[i]!['Id'])));
                }
            }
            // One with a record of its own is there, one without may be
            for (const p of known) for (const w of twins) {
                const at = w.recordOf(p.number!);
                if (at === null || (!/ /.test(at) && at !== p.place)) wrong.push(`${p.number} is ${p.place}, its record says ${at}`);
            }
            for (const p of real) if (p.number !== null && !known.has(p)) {
                const [can, other] = twins.map((w) => w.can(p.number!)) as [string[], string[]];
                note(can.length > 1 ? 'open places' : 'one place');
                if (!can.includes(p.place)) wrong.push(`${p.number} is ${p.place}, the server says ${can.join(', ')}`);
                if (can.join() !== other.join()) wrong.push(`${p.number}: ${can.join(', ')} or ${other.join(', ')} by the order of the rows`);
            }
            if (wrong.length > 0) note(wrong[0]!.includes('order') ? 'WRONG order' : 'WRONG place');
        }
        if (wrong.length > 0) {
            if (process.env['RANDOM_RUNS'] === undefined || count.size === 0) break;
            console.log(`run ${run} of ${quantity}: ${story.join('; ')}\n   ${wrong.join('\n   ')}`);
            wrong.length = 0;
            note('stories that went wrong');
        }
    }
    if (process.env['RANDOM_RUNS'] !== undefined) console.log([...count].sort().map(([k, n]) => `${k}: ${n}`).join('\n'));
    assert.deepEqual([wrong, count.get('stories that went wrong') ?? 0], [[], 0]);
    s.sound();
});
