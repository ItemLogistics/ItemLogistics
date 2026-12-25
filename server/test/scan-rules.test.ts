// "Scan several" says before what a row will do (wwwroot/js/scan-list-core.js, scan-pieces.js); the server decides when it is
// booked (move.ts, move-unit.ts). Here both answer for the same item with numbered pieces (#10) in many states: what the page
// lets through is booked with the effect it named, and what it holds back would be refused.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { sendOut } from '../src/modules/maintenance/maintenance.ts';
import { Refused, type StockChange } from '../src/stock/change.ts';
import { bookList, type ScanList } from '../src/stock/move.ts';
import { itemStatus } from '../src/stock/status.ts';
import { rows, sql } from './stock-helpers.ts';
import { pieces } from './unit-helpers.ts';

interface Shown { id: number; checkedOutBy?: string; label?: string }
interface Meaning { kind: string; text?: string; problem?: string | null; question?: boolean; record?: Shown | null; ask?: Shown[] | null }
interface Row { item: unknown; quantity: number; recordId: number | null }
interface Core { meaning(row: Row, target: unknown): Meaning; request(id: string, rows: Row[], target: unknown, job: null): ScanList }

const page: Record<string, unknown> = { navigator: { languages: ['en'] }, document: { documentElement: { lang: 'en' } } };
page['window'] = page;
vm.createContext(page);
for (const name of ['i18n.js', 'location-card.js', 'scan-pieces.js', 'scan-list-core.js'])
    vm.runInContext(readFileSync(new URL(`../wwwroot/js/${name}`, import.meta.url), 'utf8'), page);
const core = page['scanListCore'] as Core;

class Undo extends Error {}
/** Always the same numbers, so that a failure comes again. */
function numbers(seed: number): (below: number) => number {
    let state = seed;
    return (below) => {
        state = (state * 1103515245 + 12345) % 2147483648;
        return Math.floor((state / 2147483648) * below);
    };
}

test('the page and the server mean the same by a row, in every state of an item with numbered pieces', async (t) => {
    const s = pieces(t), second = s.shelf('Second'), shelf = s.shelf('Shelf B');
    sql(s.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (?)', second);
    const place = (id: number, name: string, check: boolean) => ({ place: { id, name, check } });
    const targets = [null, { person: 'Kim' }, place(shelf, 'Shelf B', false), place(s.returns, 'Returns', true), place(second, 'Second', true)];
    const seen = new Set<string>();
    let now = Date.UTC(2026, 11, 1), tried = 0, removed = 0;
    for (let seed = 1; seed <= 12; seed++) {
        const pick = numbers(seed), drill = s.drill('Drill', 2 + pick(3)), units: number[] = [];
        const open = (): Map<string, number> => new Map(rows(s.file, `SELECT CheckedOutBy AS Who, sum(Quantity) AS N FROM CheckoutRecords
            WHERE InventoryItemId = ? AND CheckedInAt IS NULL AND NOT IsLost GROUP BY CheckedOutBy`, drill).map((r) => [String(r['Who']), Number(r['N'])]));
        const status = (unit: number | null) => JSON.parse(JSON.stringify(s.read((db) => itemStatus(db, drill, 'number', unit))));
        /** The effect of a request as "who: more or fewer", or its refusal; keep: it stays booked. */
        const send = async (body: ScanList, keep = false): Promise<Record<string, number> | string> => {
            let after = new Map<string, number>();
            const before = open(), sent = { ...body, intoUnitId: null, intoClientMachineId: null, rows: body.rows!.map((r) => ({ ...r!, unitId: r!.unitId ?? null })) };
            const effect = (): Record<string, number> => Object.fromEntries([...new Set([...before.keys(), ...after.keys()])]
                .map((who) => [who, (after.get(who) ?? 0) - (before.get(who) ?? 0)] as const).filter(([, n]) => n !== 0));
            const run = (c: StockChange): void => {
                bookList(c, sent);
                after = new Map(c.db.prepare(`SELECT CheckedOutBy AS Who, sum(Quantity) AS N FROM CheckoutRecords
                    WHERE InventoryItemId = ? AND CheckedInAt IS NULL AND NOT IsLost GROUP BY CheckedOutBy`).all(drill).map((r) => [String(r['Who']), Number(r['N'])]));
                if (!keep) throw new Undo();
            };
            try {
                await s.book(run, { now: now += 60_000, batch: true });
            } catch (error) {
                if (error instanceof Refused) return error.message;
                if (!(error instanceof Undo)) throw error;
            }
            return effect();
        };
        for (let step = 0; step < 14; step++) {
            if (pick(3) === 0 && units.length < Number(s.item(drill)['Quantity']))
                units.push(s.add(drill, `S${seed}-${step}`, { CreatedAt: new Date(now += 60_000).toISOString().slice(0, 19).replace('T', ' ') }));
            if (step === 9 && seed % 3 === 0 && status(null).availableQuantity > 0) await s.book((c) => sendOut(c, { itemId: drill, quantity: 1, vendorId: null, notes: null }));
            // The number of a piece is removed while it is out (made here only: the app refuses it)
            if (step === 6 && seed % 2 === 0) sql(s.file, `UPDATE ItemUnits SET RetiredAt = '2026-12-01 08:00:00' WHERE Id =
                (SELECT min(UnitId) FROM CheckoutRecords WHERE InventoryItemId = ? AND CheckedInAt IS NULL AND NOT IsLost)`, drill);
            const possible: ScanList[] = [];
            for (const unit of [null, ...units]) for (const target of targets) for (const quantity of unit === null ? [1, 2] : [1]) {
                const item = status(unit);
                if (item.activeCheckouts.some((r: { unit?: { removed?: boolean } }) => r.unit?.removed)) removed++;
                const first = core.meaning({ item, quantity, recordId: null }, target);
                for (const recordId of [null, ...(first.ask ?? []).map((r) => r.id)]) {
                    const row = { item, quantity, recordId }, m = core.meaning(row, target), body = core.request(`${seed}-${step}-${++tried}`, [row], target, null);
                    const got = await send(body), state = `${JSON.stringify({ target, m, sent: body.rows, status: item })}`;
                    seen.add(`${unit === null ? 'sku' : 'piece'} ${m.kind}${m.problem ? ' held back' : ''}`);
                    if (m.problem) {
                        assert.equal(typeof got, 'string', `held back, but booked: ${state}`);
                        if (!m.question || (m as { serial?: boolean }).serial) assert.equal(got, m.problem, state);
                        continue;
                    }
                    const from = m.record && m.record.id !== 0 ? { [m.record.checkedOutBy!]: -quantity } : {};
                    const to = target === null || m.kind === 'move' || m.kind === 'return' ? {} : { [target && 'person' in target ? 'Kim' : `In check: ${target.place.name}`]: quantity };
                    assert.deepEqual(got, { ...from, ...to }, state);
                    possible.push(body);
                }
            }
            // One of them is booked, sometimes a loan of its own, and the next state follows
            if (pick(4) === 0 && status(null).serials?.withoutNumber > 0) await s.out(drill, null, { by: ['Anna', 'Ben'][pick(2)]! });
            else if (possible.length > 0) await send({ ...possible[pick(possible.length)]!, requestId: `kept-${seed}-${step}` }, true);
        }
    }
    s.sound();
    for (const kind of ['out', 'check', 'return', 'move', 'missing held back', 'out held back', 'check held back', 'return held back'])
        for (const row of ['sku', 'piece']) assert.ok(seen.has(`${row} ${kind}`), `${row} ${kind} was never tried: ${[...seen].join(', ')}`);
    assert.ok(tried > 2000 && removed > 100, `${tried} rows, ${removed} beside a record of a removed number`);
});
