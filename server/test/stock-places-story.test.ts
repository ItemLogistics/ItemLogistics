// Where the free pieces with a serial number are, over a whole story of an item (#11, src/stock/unit-places.ts): lists book its pieces
// one after the other, with and without a number, into check, machines and back, a kit takes some by count, some are lost, and numbers
// are entered in between. The buttons on a record are used as well: it comes back, with a piece or without, is linked to one, lost, found or
// written off, and a return is undone. The test knows where every piece really is, and people say the truth when they are asked. After every booking
// each free piece must be at one of the places the server thinks it can be at, so none is ever booked from where it is not, every loan
// of somebody who still has a piece must be open, and every piece must have a place by the rules. The same story is told twice, with the
// rows of its lists in the other order and another record of the same place named: it must come out the same. RANDOM_RUNS and RANDOM_SEED make it long.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { efDate } from '../src/db/db.ts';
import { Question } from '../src/stock/change.ts';
import { itemById } from '../src/stock/item-row.ts';
import { checkIn, checkOut, linkRecord, markFound, markLost, type Booked } from '../src/stock/records.ts';
import { reopen, UNDO_MS } from '../src/stock/reopen.ts';
import { allFit } from '../src/stock/unit-places.ts';
import { addSerial, numberMachine } from '../src/stock/unit-edit.ts';
import type { ScanList, ScanRow } from '../src/stock/move.ts';
import { apiDate } from '../src/lib/answers.ts';
import { checkOutKit } from '../src/modules/kits/kit-book.ts';
import { KIT } from '../src/stock/items.ts';
import { writeOff } from '../src/stock/write-off.ts';
import { machines } from './machine-helpers.ts';
import { random } from './places-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { rows, sql } from './stock-helpers.ts';

const RUNS = Number(process.env['RANDOM_RUNS'] ?? 30), SEED = Number(process.env['RANDOM_SEED'] ?? 3), STEPS = 14;
const TARGETS = ['back', 'shelf', 'check', 'L1', 'T1', 'PC', 'Sam', 'Ben'] as const;
type Target = (typeof TARGETS)[number];

/** Where a piece really is: on the shelf, in check, in a machine, or on a loan, which has a name of its own. */
interface Real { place: string; number: string | null }

test('a story of bookings: every piece stays where the server thinks it can be, and the order of the rows does not matter', { timeout: 0 }, async (t) => {
    const s = machines(t), laptop = s.machine('Laptop', 'L1'), tower = s.machine('Tower', 'T1'), shelf = s.shelf('Shelf B');
    s.client(3, null, 'Ada', null);
    const pc = s.clientMachine(3, 'PC', 'P1'), wrong: string[] = [], count = new Map<string, number>();
    const pick = random(SEED), one = <X>(of: readonly X[]): X => of[pick(of.length)]!, note = (what: string): void => void count.set(what, (count.get(what) ?? 0) + 1);
    const into: Record<Target, Partial<ScanList>> = { back: {}, shelf: { locationId: shelf }, check: { locationId: s.returns }, L1: { intoUnitId: laptop.unit }, T1: { intoUnitId: tower.unit },
        PC: { intoClientMachineId: pc.id }, Sam: { to: 'Sam' }, Ben: { to: 'Ben' } };

    /** One of the two that go through the same story. loans: the record of each loan by its name. */
    const twin = (name: string, quantity: number) => {
        const item = s.drill(name, quantity), kit = s.reusable(`Kit ${name}`, 0), units = new Map<string, number>(), loans = new Map<string, number>();
        sql(s.file, 'UPDATE InventoryItems SET ItemType = ? WHERE Id = ?', KIT, kit);
        sql(s.file, 'INSERT INTO KitComponents (KitItemId, ComponentItemId, Quantity) VALUES (?, ?, 1)', kit, item);
        const open = () => rows(s.file, `SELECT r.*, m.LocationId FROM CheckoutRecords r LEFT JOIN CheckRecords m ON m.CheckoutRecordId = r.Id LEFT JOIN ItemUnits u ON u.Id = r.UnitId
            WHERE r.InventoryItemId = ? AND u.Id IS NULL AND (r.CheckedInAt IS NULL OR r.IsLost <> 0) ORDER BY r.Id`, item);
        const placeOf = (r: ReturnType<typeof open>[number]): string => {
            const group = r['LocationId'] !== null ? 'check' : r['InstalledInClientMachineId'] !== null ? 'PC' : r['InstalledInUnitId'] !== null ? (Number(r['InstalledInUnitId']) === laptop.unit ? 'L1' : 'T1') : null;
            return group !== null ? `${r['IsLost'] ? 'lost ' : ''}${group}` : [...loans].find(([, id]) => id === Number(r['Id']))?.[0] ?? `record ${String(r['Id'])}`;
        };
        const own = (number: string) => rows(s.file, `SELECT r.*, m.LocationId FROM CheckoutRecords r LEFT JOIN CheckRecords m ON m.CheckoutRecordId = r.Id
            WHERE r.UnitId = ? AND (r.CheckedInAt IS NULL OR r.IsLost <> 0)`, units.get(number)!)[0];
        return { name, item, kit, units, loans, last: () => Number(rows(s.file, 'SELECT max(Id) AS n FROM CheckoutRecords')[0]!['n']),
            /** The record that a person names for a place: of several the one picked. */
            named: (place: string, which: number): number => { const at = open().filter((r) => placeOf(r) === place); return place === 'there' ? 0 : Number(at[which % at.length]!['Id']); },
            recordOf: (number: string): string | null => { const r = own(number); return r === undefined ? null : placeOf(r); },
            ownRecord: (number: string): number => Number(own(number)!['Id']),
            isOpen: (record: number): boolean => open().some((r) => Number(r['Id']) === record),
            fits: (): boolean => s.read((db) => allFit(db, itemById(db, item)!)),
            /** Every place a free piece can be at, for the server. */
            can: (number: string): string[] => { const { there, records, lost } = s.canBe(units.get(number)!), at = open();
                return [...new Set([...(there ? ['there'] : []), ...[...records, ...lost].map((id) => placeOf(at.find((r) => Number(r['Id']) === id)!))])].sort(); },
        };
    };

    for (let run = 0; run < RUNS && wrong.length === 0; run++) {
        const quantity = 2 + pick(4), twins = ['A', 'B'].map((x) => twin(`${x}${run}`, quantity)), real = Array.from({ length: quantity }, (): Real => ({ place: 'there', number: null }));
        /** Those the server knows the place of: they have a record of their own. */
        const known = new Set<Real>(), story: string[] = [];
        /** Where half of the lists go, so that more than one record is there. */
        const favourite = one(['check', 'check', 'L1', 'PC'] as const);
        /** Half of the stories begin so, as it would hardly ever come by itself: one is lent without a number, gets one, is lost and written off. */
        const start = run % 2 === 0 ? [3, 1, 4, 14] : [];
        let now = Date.UTC(2026, 11, 1, 8);
        /** The last return by a button, as long as it can have been a wrong click: nobody had the piece in the hand since. */
        let last: { readonly p: Real; readonly place: string; readonly wasKnown: boolean; readonly unlink: boolean; readonly records: readonly Booked[]; readonly at: number } | null = null;
        /** A piece was written off without its number, so that one has no place in truth. */
        let nobodySaid = false;
        const touched = (p: Real): void => { if (last?.p === p) last = null; };
        const both = async (work: (w: (typeof twins)[number], swap: boolean) => Promise<unknown>): Promise<string | null> => {
            const said: (string | null)[] = [];
            for (const [i, w] of twins.entries()) said.push(await work(w, i === 1).then(() => null, (e: Error) => e.message.replaceAll(w.name, 'I')));
            // Which row is refused, and why, can differ with the order; whether the list is booked cannot
            if ((said[0] === null) !== (said[1] === null)) wrong.push(`other order, other answer: ${JSON.stringify(said)}`);
            return said[0]!;
        };
        for (let step = 0; step < STEPS && wrong.length === 0 && real.length > 0; step++) {
            now += pick(3) === 0 || (last !== null && pick(2) === 0) ? 60_000 : 86_400_000;
            const steered = start[step], what = steered ?? pick(18), there = real.filter((p) => p.place === 'there'), away = real.filter((p) => p.place !== 'there');
            if (what < 2 || what > 15) {
                const p = one(steered === undefined ? real : away), number = `N${step}`;
                // A lost one is in nobody's hands. After a number too many none is entered
                if (p.number !== null || p.place.startsWith('lost') || nobodySaid) continue;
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
                    touched(p);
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
                touched(p);
                story.push(`${p.number ?? 'one'} goes to ${loan}`);
            } else if (what === 4 && (steered === 4 || pick(3) === 0)) {
                const p = one(steered === undefined ? real : away);
                if (!/^(Sam|Ben)/.test(p.place) || known.has(p)) continue;    // a loan without a number
                for (const w of twins) await s.lose(w.loans.get(p.place)!);
                story.push(`${p.place} lost his`);
                p.place = `lost ${p.place}`;
                for (const w of twins) w.loans.set(p.place, w.loans.get(p.place.slice(5))!);
                for (const w of twins) w.loans.delete(p.place.slice(5));
            } else if (what >= 10) {
                // A button on a record. Without a number it is one without a number, or the only one there
                const p = away.length === 0 ? undefined : one(away), isLost = p?.place.startsWith('lost') === true;
                if (last !== null && now - last.at > UNDO_MS) last = null;
                if (what === 10 && last !== null && last.p.place === 'there' && !known.has(last.p)) {
                    const { p: back, place, wasKnown, unlink, records, at } = last;
                    last = null;
                    const refused = await both((w, swap) => s.book((c) => reopen(c, { recordId: records[Number(swap)]!.record.id, checkedInAt: apiDate(efDate(new Date(at))), notes: null, unlink }), { now }));
                    note(refused === null ? 'button undo' : 'button undo refused');
                    if (refused === null) {
                        back.place = place;
                        if (wasKnown) known.add(back);
                        story.push(`undone: ${back.number ?? 'one'} is at ${place} again`);
                    }
                } else if (p !== undefined) {
                    const isKnown = known.has(p), which = pick(5), alone = real.filter((x) => x.place === p.place && !known.has(x)).length === 1, bySku = isKnown || p.number === null || alone;
                    const record = (w: (typeof twins)[number], swap: boolean): number => (isKnown ? w.ownRecord(p.number!) : w.named(p.place, which + Number(swap)));
                    const press = async (name: string, book: (w: (typeof twins)[number], swap: boolean) => Promise<unknown>): Promise<boolean> => {
                        const refused = await both(book);
                        note(`button ${name}${refused === null ? '' : ' refused'}`);
                        if (refused === null) story.push(`button ${name}: ${p.number ?? 'one'}${isKnown ? ' (known)' : ''} at ${p.place}`);
                        // The person says the truth, so it is never refused; only that a piece is written off without its number can be
                        else if (name !== 'write off' || isKnown || p.number === null) wrong.push(`${name} of ${p.number ?? 'one'} at ${p.place} refused: ${refused}`);
                        return refused === null;
                    };
                    const link = async (): Promise<void> => void (await press('link', (w, swap) => s.book((c) => linkRecord(c, record(w, swap), w.units.get(p.number!)!), { now })) && known.add(p));
                    if (what === 11 && p.number !== null && !isKnown) await link();
                    else if (isLost) {
                        const loan = p.place.slice(5);
                        if (what < 14 && bySku) {
                            if (!await press('found', (w) => s.book((c) => markFound(c, record(w, false), null), { now }))) continue;
                            for (const w of twins) if (w.loans.has(p.place)) w.loans.set(loan, w.loans.get(p.place)!);
                            for (const w of twins) w.loans.delete(p.place);
                            p.place = loan;
                        } else if (what >= 14) {
                            // Which piece is gone is said when it has a number, or only when it is asked; if it never is, the number stays
                            if (p.number !== null && !isKnown && steered === undefined && pick(2) === 0) await link();
                            const id = (w: (typeof twins)[number], swap: boolean): number => (known.has(p) ? w.ownRecord(p.number!) : record(w, swap));
                            const book = (w: (typeof twins)[number], swap: boolean, says: number | null): Promise<unknown> => s.book((c) => writeOff(c, id(w, swap), null, says), { now });
                            const own = (w: (typeof twins)[number]): number => w.units.get(p.number!)!;
                            let isGone = false, asked = 0;
                            if (known.has(p)) isGone = await press('write off', (w, swap) => book(w, swap, null));
                            else {
                                // Asked, the piece that was really lost is always one of those to choose from
                                const refused = await both((w, swap) => book(w, swap, null).catch((e: unknown) => {
                                    if (!(e instanceof Question) || e.which === undefined) throw e;
                                    asked++;
                                    if (p.number !== null && !e.which.pieces.some((piece) => piece.id === own(w))) wrong.push(`${p.number} was lost at ${p.place}, but is not offered`);
                                    throw e;
                                }));
                                note(refused === null ? 'write off: nothing to ask' : p.number === null ? 'write off: asked' : 'write off: asked about a number');
                                if (refused === null ? p.number !== null : asked !== 2) wrong.push(`write off of ${p.number ?? 'one'} at ${p.place}: asked ${asked} times, ${refused}`);
                                // Half of those who lost one with a number do not know which; when that is no answer they look
                                isGone = refused === null || ((p.number === null || (steered === undefined ? pick(2) === 0 : run % 4 === 0)) && await press('write off', (w, swap) => book(w, swap, 0)));
                                if (isGone && p.number !== null) {
                                    nobodySaid = true;
                                    note('written off without its number');
                                } else if (!isGone && p.number !== null) isGone = await press('write off as a piece', (w, swap) => book(w, swap, own(w)));
                            }
                            if (isGone) real.splice(real.indexOf(p), 1);
                            known.delete(p);
                        }
                    } else if (what === 12 && bySku) {
                        // The same record for both: a number from between two of them can be the lost one only if the older record is
                        if (!await press('lost', (w) => s.book((c) => markLost(c, record(w, false), null), { now }))) continue;
                        for (const w of twins) if (w.loans.has(p.place)) w.loans.set(`lost ${p.place}`, w.loans.get(p.place)!);
                        for (const w of twins) w.loans.delete(p.place);
                        p.place = `lost ${p.place}`;
                    } else if (what > 12) {
                        const says = p.number !== null && !isKnown && (!bySku || pick(2) === 0), records: Booked[] = [];
                        if (!says && !bySku) continue;
                        if (!await press(says ? 'back as a piece' : 'back', (w, swap) => s.book((c) => checkIn(c, record(w, swap), null, { unitId: says ? w.units.get(p.number!)! : null }), { now }).then((booked) => records.push(booked)))) continue;
                        last = { p, place: p.place, wasKnown: isKnown, unlink: says, records, at: now };
                        p.place = 'there';
                        known.delete(p);
                    }
                }
            } else {
                // A list: pieces with a number, and others that have none, or have one that nobody scanned where only one can be meant
                const target = pick(2) === 0 ? favourite : one(TARGETS), scanned = [...new Set(Array.from({ length: 1 + pick(3) }, () => one(real)))].filter((p) => !p.place.startsWith('lost'));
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
                    touched(p);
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
                if (at === null || (/^(lost )?(check|L1|T1|PC)$/.test(at) && at !== p.place)) wrong.push(`${p.number} is ${p.place}, its record says ${at}`);
            }
            for (const w of twins) {
                for (const p of real) if (!known.has(p) && w.loans.has(p.place) && !w.isOpen(w.loans.get(p.place)!)) wrong.push(`${p.place} has one still, and the loan is ended`);
                if (!nobodySaid && !w.fits()) wrong.push('a piece has no place by the rules');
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
    else if (wrong.length === 0) for (const [what, least] of [['write off: asked about a number', 10], ['button write off as a piece', 3], ['written off without its number', 3]] as const)
        assert.ok((count.get(what) ?? 0) >= least, `${what}: ${JSON.stringify([...count])}`);
    assert.deepEqual([wrong, count.get('stories that went wrong') ?? 0], [[], 0]);
    s.sound();
});
