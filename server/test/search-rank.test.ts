// The order of the hits of the desk field (stock/search-rank.ts) and the search with a limit that gives them: the best first, no
// more than asked for, the same items the search without a limit finds, and a limit that is none is refused.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ranked, searchRank } from '../src/stock/search-rank.ts';
import { addItem, CONSUMABLE, REUSABLE } from './stock-read-helpers.ts';
import { answer, stepApp, stepDb } from './step7-helpers.ts';

test('SKU equal, SKU starts, name starts, a word of the name starts, the rest', () => {
    const rank = (sku: string | null, name: string, query = 'kab'): number => searchRank({ id: 1, name, sku }, query);
    assert.deepEqual([rank('KAB', 'x'), rank('kab-1', 'x'), rank(null, 'Kabel'), rank(null, 'HDMI-Kabel'), rank(null, 'Netzkabel')], [0, 1, 2, 3, 4]);
    assert.deepEqual([rank('X-KAB', 'x'), rank(null, 'x'), rank('', 'Netz (Kabel)')], [4, 4, 3]);
    assert.equal(rank(null, 'Netzkabel, Kabel'), 3, 'not only the first place counts');
    assert.equal(rank(null, 'Überkabel'), 4, 'a letter with dots is one of the word');
    assert.equal(rank('ÖL-1', 'x', 'öl'), 1);
    assert.equal(rank(null, 'C++ (neu)', '(neu'), 3);
});

test('within a rank by name as people sort, then by Id', () => {
    const items = [[1, 'Kabel z'], [2, 'kabel b'], [3, 'Kabel ä'], [4, 'Netzkabel'], [5, 'Kabel b']].map(([id, name]) => ({ id: id as number, name: name as string, sku: null }));
    assert.deepEqual(ranked([...items, { ...items[1]!, id: 1000 }], 'kabel').map((i) => i.id), [3, 2, 1000, 5, 1, 4]);
});

test('the search with a limit: the best hits, never more than without it; without a limit as ever', async (t) => {
    const file = stepDb(t, 'kits');
    for (const [id, Name, SKU] of [[1, 'A netzkabel', 'N-1'], [2, 'Kabeltester', 'T-1'], [3, 'HDMI Kabel', 'H-1'], [4, 'Zange', 'KABEL'], [5, 'Trommel', 'kabel-5'], [6, 'Hammer', 'X']] as const)
        addItem(file, id, id % 2 ? REUSABLE : CONSUMABLE, { Name, SKU, Quantity: id });
    const { call } = stepApp(file);
    const search = async (query: string): Promise<any[]> => await (await call(`/api/inventory/search?${query}`)).json() as any[];
    const ids = async (query: string): Promise<number[]> => (await search(query)).map((r) => r.id);
    assert.deepEqual(await ids('q=kabel'), [1, 3, 2, 5, 4], 'by name');
    for (const [limit, want] of [[50, [4, 5, 2, 3, 1]], [2, [4, 5]], [1, [4]]] as const) assert.deepEqual(await ids(`q=KABEL&limit=${limit}`), want, `${limit}`);
    assert.deepEqual((await search('q=kabel&limit=50')).toSorted((a, b) => a.id - b.id), (await search('q=kabel')).toSorted((a, b) => a.id - b.id), 'the same rows');
    assert.deepEqual([await ids('q=nothing&limit=7'), await ids('q=%20&limit=7'), await ids('limit=7')], [[], [], []]);
    for (const limit of ['', '0', '-1', '51', 'x', '1.5', '7&limit=7'])
        assert.deepEqual(await answer(await call(`/api/inventory/search?q=kabel&limit=${limit}`)), [400, null, ''], limit);
});
