// The scan views (#462): what a scan means in Check Out, Check In and the two sides of Parts, as tests/fixtures/scan-views.json has it. The server is
// held against the whole table here, with what the page sends and with what it never would (src/stock/scan-view.ts, move.ts, move-install.ts).
//
// Each entry is a thing that is scanned, and the state it is in:
//   piece     one piece with a serial number: at: where it is ("Gone": in check at a place that was deleted), can: every place it can be at, when that is
//             not certain, holds: parts are in it
//   shelf, held   how many lie on the shelf, that piece too, and who has how many without a number. Sam and Ben are people, Returns is a check place,
//             Order a prepared order, Tower a machine, Laptop the machine a list into one goes to, PC and NAS are machines of a client
//   numbers, type, quantity   how many of the item have a number; its type, if it is not reusable; how many the row is for, if not one
//   target    it is no item, but something a list goes to
// and for each view (out, in, install, takeout):
//   is        what the page makes of the scan: row, line (not in the list), device (the machine that is filled), parts (the parts in it, to choose from),
//             chosen (where the list goes), note (not used here), choice (first which of several is meant)
//   says      the text of a line, a note or a row, where it is settled; opens: the view or order its button opens; offers: another button
//   asks      a row with a question: the answers it offers, or "serial" for a serial number; fits: the answers that fit the view
//   sent      what the server does with a row that names this place ("unsaid": none, "shelf": 0): booked, used (up), or the refusal
//   target    the same for a list that goes to this thing. "old page" is the refusal of what no page of this release sends
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Refused, type StockChange } from '../src/stock/change.ts';
import type { MachineRef } from '../src/stock/machines.ts';
import { bookList, RowRefused, type ScanList } from '../src/stock/move.ts';
import type { ScanView } from '../src/stock/scan-view.ts';
import { machines, SINCE } from './machine-helpers.ts';
import { withOrdersOf } from './order-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { rows, sql } from './stock-helpers.ts';

const VIEWS: readonly ScanView[] = ['out', 'in', 'install', 'takeout'];
interface Cell { is: string; says?: string; opens?: string; asks?: string; fits?: string; sent?: Record<string, string>; target?: string }
type Entry = Record<ScanView, Cell> & {
    scanned: string; piece?: { at: string; can?: string; holds?: boolean }; shelf?: number; held?: Record<string, number>; numbers?: number; type?: number; quantity?: number; target?: string;
};
const table = JSON.parse(readFileSync(new URL('../../tests/fixtures/scan-views.json', import.meta.url), 'utf8')) as Entry[];
const OLD = 'This page is out of date. Reload it and try again.', textOf = (cell: string): string => (cell === 'old page' ? OLD : cell);
const HOLDER: Record<string, string> = { Returns: 'In check: Returns', Gone: 'In check: Gone', Order: 'Prepared order 1', Tower: 'Tower (S/N T1)', Laptop: 'Laptop (S/N L1)', PC: 'PC (S/N P1)', NAS: 'NAS (S/N N1)', lost: 'Sam' };

class Undo extends Error {}

test('every cell of the table: the server books what fits the view, and nothing else', async (t) => {
    const s = withOrdersOf(machines(t)), shelfB = s.shelf('Shelf B');
    s.client(4, 'K-4', 'Ada', 'Miller');
    assert.equal(await s.make(), 1);
    const refs: Record<string, MachineRef> = { Tower: s.machine('Tower', 'T1').ref, Laptop: s.machine('Laptop', 'L1').ref, PC: s.clientMachine(4, 'PC', 'P1'), NAS: s.clientMachine(4, 'NAS', 'N1') };
    const into = (ref: MachineRef): Partial<ScanList> => (ref.kind === 'own' ? { intoUnitId: ref.id } : { intoClientMachineId: ref.id });
    const lastRecord = (): number => Number(rows(s.file, 'SELECT max(Id) AS n FROM CheckoutRecords')[0]!['n']);

    /** Somebody or something has pieces of an item; the Id of the record. */
    const give = (item: number, who: string, quantity: number, unit: number | null = null): number => {
        const ref = refs[who];
        if (ref !== undefined) return s.install(item, ref, { quantity, text: HOLDER[who]!, ...(unit === null ? {} : { unit }) });
        const lost = who === 'lost';
        sql(s.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost, UnitId) VALUES (?, ?, ?, '${SINCE}', ?, ?, ?)`,
            item, HOLDER[who] ?? who, quantity, lost ? SINCE : null, lost ? 1 : 0, unit);
        const id = lastRecord();
        sql(s.file, `UPDATE InventoryItems SET ${lost ? 'LostCount = LostCount' : 'CheckedOutCount = CheckedOutCount'} + ? WHERE Id = ?`, quantity, item);
        if (who === 'Returns' || who === 'Gone' || who === 'Order') sql(s.file, 'INSERT INTO CheckRecords (CheckoutRecordId, LocationId) VALUES (?, ?)', id, who === 'Returns' ? s.returns : null);
        if (who === 'Order') sql(s.file, 'INSERT INTO PreparedRecords (CheckoutRecordId, OrderId) VALUES (?, 1)', id);
        return id;
    };
    /** The item of an entry, its piece, and the record of everybody who has some of it. */
    const build = ({ scanned, piece, shelf = 0, held = {}, numbers = 0, type }: Entry) => {
        const away = piece !== undefined && !['shelf', 'removed'].includes(piece.at) ? 1 : 0, records: Record<string, number> = { unsaid: 0, shelf: 0 };
        const item = s.drill('RAM', shelf + away + Object.values(held).reduce((sum, n) => sum + n, 0));
        if (type !== undefined) sql(s.file, 'UPDATE InventoryItems SET ItemType = ? WHERE Id = ?', type, item);
        for (const [who, quantity] of Object.entries(held)) records[who] = give(item, who, quantity);
        for (let i = 0; i < numbers; i++) s.add(item, `${scanned} ${i}`);
        let unit: number | null = null;
        if (piece !== undefined) {
            // One number is in the file once, so the piece of the entry before gets another
            sql(s.file, "UPDATE ItemUnits SET SerialNumber = 'x' || Id, SerialKey = 'X' || Id WHERE SerialNumber = 'R1'");
            // Entered after the others went out, so that it can be one of them
            unit = s.add(item, 'R1', { CreatedAt: '2026-12-02 08:00:00' });
            if (piece.at === 'removed') sql(s.file, "UPDATE ItemUnits SET RetiredAt = '2026-12-03 08:00:00' WHERE Id = ?", unit);
            else if (away > 0) records[piece.at] = give(item, piece.at, 1, unit);
            if (piece.holds === true) s.install(s.drill('Fan', 1), { kind: 'own', id: unit }, { text: 'RAM (S/N R1)' });
            const can = piece.can?.split(' ');
            if (can !== undefined) assert.deepEqual(s.canBe(unit), { there: can.includes('shelf'), records: can.filter((who) => who !== 'shelf').map((who) => records[who]), lost: [] }, scanned);
        }
        return { item, unit, records };
    };
    /** Who has how many more or fewer of an item after a list, or its refusal and the row that is about; nothing stays booked. */
    const send = async (item: number, body: ScanList): Promise<Record<string, number> | [number | null, string]> => {
        let effect: Record<string, number> = {};
        try {
            await s.book((c: StockChange) => {
                const holders = (): Map<string, number> => new Map([['quantity', Number(c.db.prepare('SELECT Quantity FROM InventoryItems WHERE Id = ?').get(item)!['Quantity'])] as [string, number],
                    ...c.db.prepare('SELECT CheckedOutBy AS "Who", sum(Quantity) AS "N" FROM CheckoutRecords WHERE InventoryItemId = ? AND CheckedInAt IS NULL AND IsLost = 0 GROUP BY CheckedOutBy')
                        .all(item).map((r): [string, number] => [String(r['Who']), Number(r['N'])])]);
                const before = holders();
                bookList(c, body);
                const after = holders();
                effect = Object.fromEntries([...new Set([...before.keys(), ...after.keys()])].map((who) => [who, (after.get(who) ?? 0) - (before.get(who) ?? 0)] as const).filter(([, n]) => n !== 0));
                throw new Undo();
            }, { batch: true });
        } catch (error) {
            if (error instanceof Refused) return [error instanceof RowRefused ? error.row : null, error.message];
            if (!(error instanceof Undo)) throw error;
        }
        return effect;
    };

    const check = { locationId: s.returns, check: true }, person = { to: 'Kim' };
    // Where the pieces of a view go to: the target of the list, what its row says besides, and who has them then
    const ways: Record<ScanView, readonly (readonly [target: Partial<ScanList>, toStock: boolean, to: string | null])[]> = {
        out: [[person, false, 'Kim'], [{ clientId: 4 }, false, 'Ada Miller']],
        in: [[{}, false, null], [check, false, HOLDER['Returns']!], [check, true, null]],
        install: [[into(refs['Laptop']!), false, HOLDER['Laptop']!]],
        takeout: [[{}, false, null], [check, false, HOLDER['Returns']!], [check, true, null]],
    };
    // What a list to one of the targets of the table has in it
    const good = s.drill('Cable', 9), loan = give(good, 'Sam', 1), part = give(good, 'Tower', 1), fits: Record<ScanView, number | null> = { out: null, in: loan, install: null, takeout: part };
    const targets: Record<string, Partial<ScanList>> = { PC: into(refs['PC']!), NAS: into(refs['NAS']!), client: { clientId: 4 }, Returns: check, 'Shelf B': { locationId: shelfB, check: false } };

    let tried = 0;
    for (const entry of table) {
        const { scanned, piece, shelf = 0, held = {}, quantity = 1 } = entry, { item, unit, records } = entry.shelf === undefined ? { item: 0, unit: null, records: {} } : build(entry);
        for (const view of VIEWS) {
            const cell = entry[view], name = `${scanned}, ${view}`;
            for (const [who, result] of Object.entries(cell.sent ?? {})) for (const [target, toStock, to] of ways[view]) {
                assert.ok(who in records, `${name}: nobody is ${who}`);
                const recordId = who === 'unsaid' ? null : records[who]!;
                const got = await send(item, list([row(item, quantity, { recordId, unitId: unit, ...(toStock ? { toStock } : {}) })], { ...target, view })), state = `${name}, ${who}: ${JSON.stringify([target, toStock, got])}`;
                tried++;
                if (result === 'used') assert.deepEqual(got, { quantity: -quantity }, state);
                else if (result !== 'booked') assert.deepEqual(got, [0, textOf(result)], state);
                else {
                    const from = who !== 'unsaid' ? who : piece !== undefined ? piece.at : shelf >= quantity ? 'shelf' : Object.keys(held)[0]!;
                    assert.deepEqual(got, { ...(from === 'shelf' ? {} : { [HOLDER[from] ?? from]: -quantity }), ...(to === null ? {} : { [to]: quantity }) }, state);
                }
            }
            if (cell.target !== undefined) {
                const target = entry.target !== undefined ? targets[entry.target]! : { intoUnitId: unit }, got = await send(good, list([row(good, 1, { recordId: fits[view] })], { ...target, view }));
                tried++;
                if (cell.target === 'booked') assert.ok(!Array.isArray(got) && Object.keys(got).length > 0, `${name}: ${JSON.stringify(got)}`);
                else assert.deepEqual(got, [null, textOf(cell.target)], name);
            }
        }
    }
    s.sound();
    assert.ok(tried > 300, String(tried));
});

test('the table is whole: every entry says something for each view, an answer that fits is booked and no other one is', () => {
    for (const entry of table) for (const view of VIEWS) {
        const { is, asks, fits, sent = {} } = entry[view], name = `${entry.scanned}, ${view}`, booked = Object.keys(sent).filter((who) => sent[who] === 'booked' || sent[who] === 'used');
        assert.ok(['row', 'line', 'device', 'parts', 'chosen', 'note', 'choice'].includes(is), name);
        // What the page does not take is refused by the server as well
        if (is === 'line' || is === 'parts') assert.deepEqual(booked, [], name);
        if (fits !== undefined) assert.deepEqual([booked.filter((who) => who !== 'unsaid').sort(), fits.split(' ').filter((who) => !asks!.includes(who))], [fits.split(' ').sort(), []], name);
        if (is === 'row' && entry.quantity === undefined && asks !== 'serial') assert.ok(booked.length > 0, name);
    }
});
