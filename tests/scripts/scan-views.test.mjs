// What a scan means in a scan view (#462, modules/scan-views/js/scan-views.ts): the column Check Out of tests/fixtures/scan-views.json, whose words are
// explained in server/test/scan-views.test.ts, which holds the server to the same table. And what the list does in that view
// (scan-list-core.js, scan-pieces.js). Run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load, plain } from './scan-page.mjs';
import { noQuantity } from './script-page.mjs';

const table = JSON.parse(readFileSync(new URL('../fixtures/scan-views.json', import.meta.url), 'utf8'));
const page = load(['location-card.js', 'parts-card.js', 'scan-pieces.js', 'scan-machines.js', 'scan-list-core.js', 'scan-views.js'], { noQuantity, escHtml: text => text });
const { judge, unfit } = page.scanViews, { meaning, buttonText, count, request } = page.scanListCore;

// Who or what has it, as the status says it
const machine = (unitId, text) => ({ installed: { unitId, machine: text, stays: false, client: null } }), clientMachine = (clientMachineId, text) => ({ installed: { clientMachineId, machine: text, stays: false, client: null } });
const HOLDERS = {
    Sam: { checkedOutBy: 'Sam' }, Ben: { checkedOutBy: 'Ben' }, Returns: { check: { id: 9, name: 'Returns' } }, Gone: { check: { id: null, name: null } },
    Order: { check: { id: null, name: null, order: { id: 1, name: 'Miller', location: null } } }, Tower: machine(50, 'Tower (S/N T1)'), Laptop: machine(51, 'Laptop (S/N L1)'), PC: clientMachine(60, 'PC (S/N P1)')
};
const IDS = Object.fromEntries(Object.keys(HOLDERS).map((name, i) => [name, 11 + i]));
const record = (who, quantity) => ({ id: IDS[who], checkedOutBy: who, quantity, checkedOutAt: '2026-12-03T08:00:00Z', jobNumber: null, ...HOLDERS[who] });
/** What itemStatus gives for an entry of the table */
function itemOf({ piece, shelf = 0, held = {}, numbers = 0, type = 1 }) {
    const others = Object.entries(held).map(([who, n]) => record(who, n)), item = { id: 7, name: 'RAM', sku: 'RAM-1', itemType: type, quantity: shelf + others.reduce((sum, r) => sum + r.quantity, 0), availableQuantity: shelf, location: 'Shelf A', activeCheckouts: others };
    if (numbers) item.serials = { active: numbers, withoutNumber: shelf - numbers, outWithout: 0 };
    if (!piece) return item;
    const can = piece.can?.split(' '), state = { shelf: 'free', lost: 'lost', removed: 'removed', Sam: 'out', Tower: 'installed', Laptop: 'installed' }[piece.at] ?? 'check';
    const own = ['shelf', 'removed'].includes(piece.at) ? null : piece.at === 'lost' ? { ...record('Sam', 1), isLost: true } : record(piece.at, 1);
    return { ...item, serials: { active: 1, withoutNumber: Math.max(0, shelf - 1), outWithout: others.reduce((sum, r) => sum + r.quantity, 0) },
        unit: { id: 3, serialNumber: 'R1', state, location: 'Shelf A', record: own, history: [], ...can && { canBe: { there: can.includes('shelf'), records: can.filter(who => who !== 'shelf').map(who => IDS[who]), lost: false } } } };
}
const TARGETS = {
    PC: { machine: { id: 60, name: 'PC', number: 'P1' } }, NAS: { machine: { id: 61, name: 'NAS', number: 'N1' } }, client: { id: 4, displayName: 'Ada Miller', number: 'K-4' },
    Returns: { id: 9, name: 'Returns', contents: [], check: true }, 'Shelf B': { id: 2, name: 'Shelf B', contents: [] }
};
const foundOf = entry => entry.target ? TARGETS[entry.target] : entry.shelf !== undefined ? itemOf(entry) : entry.scanned === 'an unknown code' ? null : [itemOf({ shelf: 1 }), itemOf({ shelf: 2 })];

test('Check Out: every line of the table', () => {
    for (const entry of table) {
        const { is, says, opens, asks, fits } = entry.out, found = foundOf(entry), got = judge('out', found), name = entry.scanned;
        assert.equal(got.is, is, name);
        if (says) assert.equal(got.says, says, name);
        else if (is === 'line') assert.ok(got.says, name);
        assert.equal(got.opens, opens, name);
        assert.equal(got.order?.id, opens === 'order' ? 1 : undefined, name);
        if (is !== 'row') continue;
        const row = { item: found, quantity: entry.quantity ?? 1, recordId: null };
        // Before anybody was chosen the row is judged as if somebody were, and never comes back
        for (const target of [null, { person: 'Kim', clientId: null }]) {
            const m = meaning(row, target, 'out');
            assert.match(m.kind, /^(out|use)$/, name);
            assert.equal(!!m.serial, asks === 'serial', name);
            assert.equal(!!m.question, !!asks, name);
            if (!asks || asks === 'serial') { assert.equal(unfit('out', row), null, name); continue; }
            assert.deepEqual(plain(m.ask.map(group => group.id)).sort(), asks.split(' ').map(who => who === 'shelf' ? 0 : IDS[who]).sort(), name);
            // An answer that does not fit makes a line of the row, never another booking
            for (const who of asks.split(' ')) {
                const chosen = unfit('out', { ...row, recordId: who === 'shelf' ? 0 : IDS[who] });
                assert.equal(chosen === null, fits.split(' ').includes(who), `${name}: ${who}`);
                if (chosen) assert.match(chosen.says, /R1/, name);
            }
        }
    }
});

test('Check Out: what the button says and what is sent', () => {
    const shelf = { item: itemOf({ shelf: 5 }), quantity: 2, recordId: null }, used = { item: itemOf({ shelf: 5, type: 0 }), quantity: 1, recordId: null }, kim = { person: 'Kim', clientId: 5 };
    assert.equal(buttonText([], null, 'out'), 'Scan or enter who gets it');
    assert.equal(buttonText([shelf, used], null, 'out'), 'Scan or enter who gets it');
    assert.equal(buttonText([], kim, 'out'), 'Scan the first item');
    assert.equal(buttonText([shelf, used], kim, 'out'), 'Check out 3 to Kim');
    assert.equal(count([shelf, used], null, 'out'), 3);
    assert.equal(meaning(shelf, null, 'out').text, 'Check Out');
    const sent = plain(request('x', [shelf], kim, 'J1', null, 'out'));
    assert.deepEqual([sent.view, sent.to, sent.clientId, sent.locationId, sent.check, sent.jobNumber], ['out', 'Kim', 5, null, null, 'J1']);
    // Without a view as ever: nobody means a return, and the server is told of none
    assert.equal(meaning({ ...shelf, item: itemOf({ shelf: 0, held: { Sam: 2 } }) }, null).kind, 'return');
    assert.ok(!('view' in plain(request('x', [shelf], kim, null))));
});

test('Check Out: a piece asks for itself, also beside a row that says where its pieces come from', () => {
    const piece = itemOf({ piece: { at: 'shelf', can: 'shelf Sam' }, shelf: 2, held: { Sam: 1 } }), rows = [{ item: { ...piece, unit: { ...piece.unit, id: 4, serialNumber: 'R2' } }, quantity: 1, recordId: 0 }, { item: piece, quantity: 1, recordId: null }];
    page.scanPieces.lower(rows, { person: 'Kim' }, 'out');
    assert.equal(meaning(rows[1], { person: 'Kim' }, 'out').question, true);
    page.scanPieces.lower(rows, { person: 'Kim' });
    assert.ok(!meaning(rows[1], { person: 'Kim' }).question);
});
