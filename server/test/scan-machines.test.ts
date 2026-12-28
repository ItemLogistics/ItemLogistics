// "Scan several" with machines (#11): the page says before what a row will do (browser/scan-list-core.ts, scan-pieces.ts,
// scan-machines.ts), the server decides when it is booked (move.ts, move-install.ts, move-unit.ts, check.ts). Both are held against one table,
// which the test of the scripts reads as well (tests/scripts/scan-machines.test.mjs), and then against each other in many states.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import vm from 'node:vm';
import { Refused, type StockChange } from '../src/stock/change.ts';
import { bookList, type ScanList } from '../src/stock/move.ts';
import { itemStatus } from '../src/stock/status.ts';
import { machines, SINCE } from './machine-helpers.ts';
import { NOW } from './signin-helpers.ts';
import { rows, sql } from './stock-helpers.ts';
import { webText } from './web-files.ts';

interface Shown { id: number; checkedOutBy?: string; label?: string; installed?: { machine: string } | null; check?: unknown }
interface Meaning { kind: string; text: string; problem?: string | null; question?: boolean; serial?: boolean; record?: Shown | null; ask?: Shown[] | null }
interface Row { item: unknown; quantity: number; recordId: number | null }
interface Core { meaning(row: Row, target: unknown): Meaning; request(id: string, rows: Row[], target: unknown, job: null): ScanList }
type Target = 'machine' | 'place' | 'check' | 'person' | 'none';
interface Cell { says?: string; no?: string; from?: string; ask?: string }
type Entry = Record<Target, Cell> & {
    type?: number; quantity?: number; shelf: number; out?: Record<string, number>; piece?: { at: string; late?: boolean; can?: string; holds?: boolean; others?: number };
    numbers?: Record<string, number>;
};

const page: Record<string, unknown> = { navigator: { languages: ['en'] }, document: { documentElement: { lang: 'en' } } };
page['window'] = page;
vm.createContext(page);
for (const name of ['i18n.js', 'location-card.js', 'parts-card.js', 'unit-card.js', 'write-off.js', 'scan-pieces.js', 'scan-machines.js', 'scan-list-core.js'])
    vm.runInContext(webText(`js/${name}`), page);
const core = page['scanListCore'] as Core, { lower } = page['scanPieces'] as { lower(rows: Row[], target: unknown): void };
const table = JSON.parse(readFileSync(new URL('../../tests/fixtures/scan-machines.json', import.meta.url), 'utf8')) as Entry[];
const WHERE = 'Some pieces of RAM are out without a serial number. Choose where S/N R1 was.';

class Undo extends Error {}
/** The machines of the table: Tower and Laptop in the house, PC and NAS of a client; and what a list does to an item, tried or booked. */
function house(t: TestContext) {
    const s = machines(t), shelf = s.shelf('Shelf B');
    s.client(4, 'K-4', 'Ada', 'Miller');
    const refs = { Tower: s.machine('Tower', 'T1').ref, Laptop: s.machine('Laptop', 'L1').ref, PC: s.clientMachine(4, 'PC', 'P1'), NAS: s.clientMachine(4, 'NAS', 'N1') };
    const texts: Record<string, string> = { Tower: 'Tower (S/N T1)', Laptop: 'Laptop (S/N L1)', PC: 'PC (S/N P1)', NAS: 'NAS (S/N N1)', Returns: 'In check: Returns', Second: 'In check: Second' };
    const place = (id: number, name: string, check: boolean) => ({ place: { id, name, check } });
    const targets: Record<Target, unknown> = {
        machine: { machine: { unitId: refs.Tower.id, text: texts['Tower'], itemId: 1, client: null } }, place: place(shelf, 'Shelf B', false), check: place(s.returns, 'Returns', true), person: { person: 'Kim' }, none: null,
    };
    let now = NOW;
    const held = (item: number): Map<string, number> => new Map(rows(s.file, `SELECT CheckedOutBy AS "Who", sum(Quantity) AS "N" FROM CheckoutRecords
        WHERE InventoryItemId = ? AND CheckedInAt IS NULL AND IsLost = 0 GROUP BY CheckedOutBy`, item).map((r) => [String(r['Who']), Number(r['N'])]));
    /** What a list changes as "who: more or fewer", and the usual place afterwards (of the piece, or of the item); or its refusal. keep: it stays booked. */
    const send = async (item: number, unit: number | null, body: ScanList, keep = false): Promise<{ effect: Record<string, number>; location: string } | string> => {
        const before = held(item);
        let answer = { effect: {}, location: '' };
        const run = (c: StockChange): void => {
            const quantity = Number(c.db.prepare('SELECT Quantity FROM InventoryItems WHERE Id = ?').get(item)!['Quantity']);
            bookList(c, { ...body, intoUnitId: body.intoUnitId ?? null, intoClientMachineId: body.intoClientMachineId ?? null, rows: body.rows!.map((r) => ({ ...r!, unitId: r!.unitId ?? null })) });
            const after = new Map(c.db.prepare(`SELECT CheckedOutBy AS "Who", sum(Quantity) AS "N" FROM CheckoutRecords WHERE InventoryItemId = ? AND CheckedInAt IS NULL AND IsLost = 0 GROUP BY CheckedOutBy`)
                .all(item).map((r) => [String(r['Who']), Number(r['N'])]));
            const is = c.db.prepare(`SELECT i.Quantity, coalesce((SELECT l.Name FROM ItemUnits u JOIN Locations l ON l.Id = u.LocationId WHERE u.Id = ?), i.Location) AS Place FROM InventoryItems i WHERE i.Id = ?`).get(unit ?? 0, item)!;
            const effect = Object.fromEntries([...new Set([...before.keys(), ...after.keys()])].map((who) => [who, (after.get(who) ?? 0) - (before.get(who) ?? 0)] as const).filter(([, n]) => n !== 0));
            answer = { effect: Number(is['Quantity']) === quantity ? effect : { used: quantity - Number(is['Quantity']) }, location: String(is['Place']) };
            if (!keep) throw new Undo();
        };
        try {
            await s.book(run, { now: now += 60_000, batch: true });
        } catch (error) {
            if (error instanceof Refused) return error.message;
            if (!(error instanceof Undo)) throw error;
        }
        return answer;
    };
    const status = (item: number, unit: number | null) => JSON.parse(JSON.stringify(s.read((db) => itemStatus(db, item, 'number', unit))));
    return { s, refs, texts, targets, send, status, shelf, place, time: () => new Date(now += 60_000).toISOString().slice(0, 19).replace('T', ' ') };
}
type House = ReturnType<typeof house>;

/** The usual place a text names, if it does. */
const named = (text: string): string | undefined => /^Moves/.test(text) ? 'Shelf B' : text.match(/Usual place(?: stays| becomes|:) (.*)$/)?.[1];

/** The last record went out with a kit, which takes pieces by count, also numbered ones. */
function withKit(s: House['s']): void {
    const kit = s.drill('Case', 0);
    sql(s.file, 'UPDATE InventoryItems SET ItemType = 2 WHERE Id = ?', kit);
    sql(s.file, `INSERT INTO KitCheckouts (KitItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost, NeedsReconciliation)
        SELECT ?, CheckedOutBy, 1, CheckedOutAt, 0, 0 FROM CheckoutRecords WHERE Id = (SELECT max(Id) FROM CheckoutRecords)`, kit);
    sql(s.file, 'UPDATE CheckoutRecords SET KitCheckoutId = (SELECT max(Id) FROM KitCheckouts) WHERE Id = (SELECT max(Id) FROM CheckoutRecords)');
}

/** An item in the state of an entry; its Id, and that of its piece. */
function build({ s, refs, texts }: House, entry: Entry, n: number): { item: number; unit: number | null } {
    const out = Object.entries(entry.out ?? {}), { piece } = entry;
    const item = s.drill('RAM', entry.shelf + out.reduce((sum, [, q]) => sum + q, 0) + (piece !== undefined && piece.at !== 'shelf' ? 1 : 0)
        + Object.entries(entry.numbers ?? {}).reduce((sum, [who, q]) => sum + (who === 'shelf' ? 0 : q), 0));
    if (entry.type !== undefined) sql(s.file, 'UPDATE InventoryItems SET ItemType = ? WHERE Id = ?', entry.type, item);
    let unit: number | null = null;
    const has = (who: string, quantity: number, of?: number): void => {
        const ref = refs[who as keyof typeof refs];
        if (ref !== undefined) s.install(item, ref, { quantity, text: texts[who]!, ...(of === undefined ? {} : { unit: of }) });
        else {
            sql(s.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost, UnitId) VALUES (?, ?, ?, '${SINCE}', ?, ?)`, item, texts[who] ?? (who === 'lost' ? 'Sam' : who), quantity, who === 'lost' ? 1 : 0, of ?? null);
            if (who === 'Bea') withKit(s);
            if (who === 'Returns') sql(s.file, 'INSERT INTO CheckRecords (CheckoutRecordId, LocationId) SELECT max(Id), ? FROM CheckoutRecords', s.returns);
            sql(s.file, `UPDATE InventoryItems SET ${who === 'lost' ? 'LostCount = LostCount' : 'CheckedOutCount = CheckedOutCount'} + ? WHERE Id = ?`, quantity, item);
        }
    };
    if (piece !== undefined) {
        for (let i = 0; i < (piece.others ?? 0); i++) s.add(item, `O${n}-${i}`, { CreatedAt: '2026-11-01 08:00:00' });
        // One number is in the file once, so the pieces of the entries before are renamed
        sql(s.file, "UPDATE ItemUnits SET SerialNumber = 'x' || Id, SerialKey = 'X' || Id WHERE SerialNumber = 'R1'");
        unit = s.add(item, 'R1', { CreatedAt: piece.late === true ? '2026-12-02 08:00:00' : '2026-11-01 08:00:00' });
        if (piece.at !== 'shelf') has(piece.at, 1, unit);
    }
    for (const [who, quantity] of out) has(who, quantity);
    let last = 0;
    for (const [who, quantity] of Object.entries(entry.numbers ?? {})) for (let i = 0; i < quantity; i++) {
        const numbered = s.add(item, `N${n}-${++last}`, { CreatedAt: '2026-11-01 08:00:00' });
        if (who !== 'shelf') has(who, 1, numbered);
    }
    return { item, unit };
}

test('the table: the page says it for the status of the server, and the server does it', async (t) => {
    const h = house(t), { s, texts, targets, refs } = h;
    let tried = 0;
    for (const [n, entry] of table.entries()) {
        const { item, unit } = build(h, entry, n), quantity = entry.quantity ?? 1;
        // The target is in an adapter, and that in the piece
        const adapter = entry.piece?.holds === true ? s.machine('Adapter', `A${n}`) : null;
        const inside = adapter === null ? [] : [s.install(adapter.item, { kind: 'own', id: unit! }, { unit: adapter.unit }), s.install(1, adapter.ref, { unit: refs.Tower.id })];
        // Every place the piece can be, as the table has it
        const { unit: free, activeCheckouts } = h.status(item, unit) as { unit?: { canBe?: { there: boolean; records: number[]; lost: boolean } }; activeCheckouts: { id: number; checkedOutBy: string }[] };
        const at = (who: string): number[] => activeCheckouts.filter((r) => r.checkedOutBy === (texts[who] ?? who)).map((r) => r.id), can = entry.piece?.can?.split(' ');
        assert.deepEqual(free?.canBe, can && { there: can.includes('shelf'), records: can.flatMap(at).sort((a, b) => a - b), lost: can.includes('lost') }, JSON.stringify(entry));
        for (const name of Object.keys(targets) as Target[]) {
            const target = targets[name], cell = entry[name], status = h.status(item, unit), first = core.meaning({ item: status, quantity, recordId: null }, target);
            assert.equal(first.problem || first.text, cell.no ?? cell.says, `${JSON.stringify(entry)} to ${name}`);
            for (const recordId of [null, ...(first.ask ?? []).map((r) => r.id)]) {
                const row = { item: status, quantity, recordId }, m = core.meaning(row, target);
                const state = JSON.stringify({ name, m, status }), got = await h.send(item, unit, core.request(`t-${++tried}`, [row], target, null));
                if (m.problem) {
                    assert.equal(typeof got, 'string', `held back, but booked: ${state}`);
                    if (!m.question || m.serial === true || m.problem === WHERE) assert.equal(got, m.problem, state);
                    continue;
                }
                const from = m.record && m.record.id !== 0 ? Object.keys(entry.out ?? {}).concat(entry.piece?.at ?? []).map((who) => texts[who] ?? who)
                    .find((who) => [m.record!.checkedOutBy ?? '', m.record!.label ?? ''].some((text) => text.includes(who))) : undefined;
                if (recordId === null && cell.from !== undefined) assert.equal(from ?? 'shelf', texts[cell.from] ?? cell.from, state);
                const to = m.kind === 'install' ? 'Tower (S/N T1)' : m.kind === 'check' ? 'In check: Returns' : m.kind === 'out' ? 'Kim' : m.kind === 'use' ? 'used' : undefined;
                assert.notEqual(typeof got, 'string', `not booked: ${JSON.stringify(got)} ${state}`);
                const { effect, location } = got as Exclude<typeof got, string>;
                assert.deepEqual(effect, { ...(from === undefined ? {} : { [from]: -quantity }), ...(to === undefined ? {} : { [to]: quantity }) }, state);
                if (named(m.text) !== undefined) assert.equal(location, named(m.text), state);
            }
        }
        // The next entry has the Tower in the house again
        for (const id of inside) {
            sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = CheckedOutCount - 1 WHERE Id = (SELECT InventoryItemId FROM CheckoutRecords WHERE Id = ?)', id);
            sql(s.file, 'DELETE FROM CheckoutRecords WHERE Id = ?', id);
        }
    }
    s.sound();
    assert.ok(tried > 500, String(tried));
});

test('several free pieces in one list: each is asked for, and an answer to one row can say where another was', async (t) => {
    const h = house(t), { s, texts, targets } = h, T1 = texts['Tower']!;
    const FOLLOWS = 'It was on the shelf or is the one from Bea', asks = (number: string): string => `Some pieces of Fan are out without a serial number. Choose where S/N ${number} was.`;
    /** What the page says about the pieces, scanned one after the other, some with an answer, and what the server does then. */
    const scan = async (item: number, ...units: (number | [number, number])[]) => {
        const list = units.map((unit): Row => (typeof unit === 'number' ? { item: h.status(item, unit), quantity: 1, recordId: null } : { item: h.status(item, unit[0]), quantity: 1, recordId: unit[1] }));
        lower(list, targets.machine);
        return [list.map((r) => { const m = core.meaning(r, targets.machine); return m.problem || m.text; }), await h.send(item, null, core.request(`fans-${units.join('-')}`, list, targets.machine, null))];
    };
    const both = { effect: { Bea: -1, [T1]: 2 }, location: 'Shelf A' }, bea = { effect: { Bea: -1, [T1]: 1 }, location: 'Shelf A' }, shelf = { effect: { [T1]: 1 }, location: 'Shelf A' };
    // A kit takes one of two numbered fans by count
    const fan = s.drill('Fan', 2), [f1, f2] = ['F1', 'F2'].map((number) => s.add(fan, number, { CreatedAt: '2026-11-01 08:00:00' })) as [number, number];
    sql(s.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost) VALUES (?, 'Bea', 1, '${SINCE}', 0)`, fan);
    withKit(s);
    sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = 1 WHERE Id = ?', fan);
    assert.deepEqual(await scan(fan, f1, f2), [[asks('F1'), asks('F2')], asks('F1')]);
    assert.deepEqual(await scan(fan, [f1, 0], f2), [['From the shelf', FOLLOWS], both]);
    assert.deepEqual(await scan(fan, f1, [f2, 0]), [[FOLLOWS, 'From the shelf'], both]);
    // F1 is lent and comes back, so it lies on the shelf, and the one in the kit is F2
    await s.back(await s.out(fan, f1, { recordId: 0 }));
    assert.deepEqual(await scan(fan, f2), [['Comes from Bea'], bea]);
    assert.deepEqual(await scan(fan, f1), [['From the shelf'], shelf]);
    for (const order of [[f1, f2], [f2, f1]]) assert.deepEqual((await scan(fan, ...order))[1], both);

    // Bea took one before they got their numbers, and one is in maintenance: the third is anywhere, so the answer for G1 is none for G2
    const old = s.drill('Fan', 3);
    sql(s.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost) VALUES (?, 'Bea', 1, '${SINCE}', 0)`, old);
    sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = 1, OutForMaintenanceCount = 1 WHERE Id = ?', old);
    const [g1, g2] = ['G1', 'G2'].map((number) => s.add(old, number, { CreatedAt: '2026-12-02 08:00:00' })) as [number, number];
    assert.deepEqual(await scan(old, g1), [[asks('G1')], asks('G1')]);
    assert.deepEqual(await scan(old, [g1, 0], g2), [['From the shelf', FOLLOWS], asks('G2')]);
    assert.deepEqual(await scan(old, [g1, Number(s.recordsOf(old)[0]!['Id'])], g2), [['Comes from Bea', FOLLOWS], both]);
});

/** Always the same numbers, so that a failure comes again. */
function numbers(seed: number): (below: number) => number {
    let state = seed;
    return (below) => Math.floor(((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648) * below);
}

test('the page and the server mean the same by a row, in every state of an item with pieces in machines', async (t) => {
    const h = house(t), { s, texts, refs } = h, seen = new Set<string>();
    const into = (who: keyof typeof refs, itemId: number | null) => ({ machine: { ...(refs[who].kind === 'own' ? { unitId: refs[who].id } : { clientMachineId: refs[who].id }), text: texts[who]!, itemId, client: null } });
    const targets = [null, { person: 'Kim' }, h.place(h.shelf, 'Shelf B', false), h.place(s.returns, 'Returns', true), into('Tower', 1), into('PC', null)];
    let tried = 0;
    for (let seed = 1; seed <= 8; seed++) {
        const pick = numbers(seed * 7), ram = s.drill('RAM', 3 + pick(3)), units: number[] = [];
        const kit = (): void => {
            sql(s.file, "INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost) VALUES (?, 'Bea', 1, ?, 0)", ram, h.time());
            withKit(s);
            sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = CheckedOutCount + 1 WHERE Id = ?', ram);
        };
        // Two begin with every piece numbered and one of them in a kit
        if (seed > 6) {
            while (units.length < Number(s.item(ram)['Quantity'])) units.push(s.add(ram, `S${seed}-${units.length}n`, { CreatedAt: h.time() }));
            kit();
        }
        for (let step = 0; step < 9; step++) {
            if (pick(3) === 0 && units.length < Number(s.item(ram)['Quantity'])) units.push(s.add(ram, `S${seed}-${step}`, { CreatedAt: h.time() }));
            const possible: ScanList[] = [];
            for (const unit of [null, ...units]) for (const target of targets) for (const quantity of unit === null ? [1, 2] : [1]) {
                const item = h.status(ram, unit), first = core.meaning({ item, quantity, recordId: null }, target);
                for (const recordId of [null, ...(first.ask ?? []).map((r) => r.id)]) {
                    const row = { item, quantity, recordId }, m = core.meaning(row, target), body = core.request(`${seed}-${step}-${++tried}`, [row], target, null);
                    const got = await h.send(ram, unit, body), state = JSON.stringify({ target, m, sent: body.rows, got, status: item });
                    const kind = `${unit === null ? 'sku' : 'piece'} ${m.kind}${m.problem ? ' held back' : m.record?.installed ? ' out of a machine' : ''}`;
                    seen.add(kind);
                    if (m.problem) {
                        assert.equal(typeof got, 'string', `held back, but booked: ${state}`);
                        if (!m.question || m.serial === true || (unit !== null && m.kind !== 'missing')) assert.equal(got, m.problem, state);
                        continue;
                    }
                    const to = target === null || m.kind === 'move' || m.kind === 'return' ? null : 'machine' in target ? target.machine.text : 'person' in target ? 'Kim' : 'In check: Returns';
                    const who = m.record && m.record.id !== 0 ? m.record.installed?.machine ?? m.record.checkedOutBy! : null;
                    const effect = (from: string | null) => ({ ...(from === null ? {} : { [from]: -quantity }), ...(to === null ? {} : { [to]: quantity }) });
                    assert.notEqual(typeof got, 'string', `not booked: ${state}`);
                    const { effect: did, location } = got as Exclude<typeof got, string>;
                    assert.deepEqual(did, effect(who), state);
                    if (named(m.text) !== undefined) assert.equal(location, named(m.text), state);
                    possible.push(body);
                }
            }
            // Two free pieces in one list, by what the page says about each of them, also with an answer for the first
            const free2 = units.filter((unit) => h.status(ram, unit).unit.state === 'free').slice(0, 3);
            for (const pair of free2.flatMap((a) => free2.filter((b) => b !== a).map((b) => [a, b]))) for (const target of targets.slice(1)) {
                const statuses = pair.map((unit) => h.status(ram, unit)), answers = core.meaning({ item: statuses[0], quantity: 1, recordId: null }, target).ask ?? [];
                for (const recordId of [null, ...answers.map((r) => r.id)]) {
                    const list = statuses.map((item, i): Row => ({ item, quantity: 1, recordId: i === 0 ? recordId : null }));
                    lower(list, target);
                    const said = list.map((r) => core.meaning(r, target)), body = core.request(`${seed}-${step}-${++tried}`, list, target, null);
                    const got = await h.send(ram, null, body), state = JSON.stringify({ target, said, got, status: list });
                    if (said.some((m) => m.problem)) { assert.equal(typeof got, 'string', `held back, but booked: ${state}`); continue; }
                    const open = said.filter((m) => m.record === null).length;
                    seen.add(open > 0 ? typeof got === 'string' ? 'two, asked' : 'two, it follows' : 'two');
                    if (typeof got === 'string') { assert.ok(open > 0 || got.includes('nothing of RAM is available'), state); continue; }
                    const from = Object.values(got.effect).filter((n) => n < 0).reduce((sum, n) => sum - n, 0), sure = said.filter((m) => m.record && m.record.id !== 0).length;
                    if (!said.some((m) => m.record?.check)) assert.ok(from >= sure && from <= sure + open, state);
                }
            }
            // One of them is booked, or somebody or a machine gets one, and the next state follows
            const free = h.status(ram, null).serials?.withoutNumber ?? 0;
            if (pick(3) === 0 && free > 0) {
                const by = (['Anna', 'Laptop', 'NAS'] as const)[pick(3)]!;
                if (by === 'Anna') await s.out(ram, null, { by });
                else s.install(ram, refs[by], { text: texts[by]! });
            } else if (possible.length > 0) assert.notEqual(typeof await h.send(ram, null, { ...possible[pick(possible.length)]!, requestId: `kept-${seed}-${step}` }, true), 'string');
        }
    }
    s.sound();
    for (const kind of ['install', 'install out of a machine', 'install held back', 'return out of a machine', 'check out of a machine', 'out', 'move'])
        for (const row of ['sku', 'piece']) assert.ok(seen.has(`${row} ${kind}`), `${row} ${kind} was never tried: ${JSON.stringify([...seen])}`);
    for (const kind of ['two', 'two, asked', 'two, it follows']) assert.ok(seen.has(kind), `${kind} was never tried`);
    assert.ok(tried > 1000, String(tried));
});
