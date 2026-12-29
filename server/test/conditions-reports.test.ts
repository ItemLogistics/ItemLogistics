// The condition of a piece (#455) in the reports: Reports > Serial numbers has the tab, a column and a filter for it while there is a condition,
// whether or not the module of the additional number (#457) is on, and the page, its print and its file have the same rows; the lists of what is
// lost and written off say it with their piece and last in the file. And the audit history, which says who changed one from what to what. That
// nothing of it is there while the list is empty: conditions.test.ts.
import assert from 'node:assert/strict';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { addCondition, conditions, deleteCondition, editCondition } from '../src/stock/conditions.ts';
import { setCondition } from '../src/stock/unit-condition.ts';
import { accessTo } from './any-db.ts';
import { installs, type Fixture } from './machine-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { sql } from './stock-helpers.ts';
import { justSent, NOW, rows, setting } from './step7-helpers.ts';

const KEY = 'conditions-reports-'.padEnd(43, 'k'), TOKENS = /(?<=")[\w-]{60,}(?=")/g;
const BASE = 'Item,SKU,SerialNumber,Location,Status,Person,Client,Machine,CheckPlace', LOST = 'Item,SKU,Location,Quantity,LastWith,Client,Job,Lost (UTC),WrittenOff (UTC),WrittenOffBy,Notes,SerialNumber,Machine';

const switched = (s: Fixture, key: string, on: boolean): void => {
    rows(s.file, 'DELETE FROM AppSettings WHERE "Key" = ? RETURNING Id', `module.${key}.enabled`);
    setting(s.file, `module.${key}.enabled`, String(on));
};
const visit = (s: Fixture) => {
    const app = createApp(KEY, texts, () => undefined, { assets, db: accessTo(s.file), now: () => NOW });
    return async (query: string, { lang = 'en', roles = 'Viewer' } = {}): Promise<{ status: number; text: string }> => {
        const headers = { [KEY_HEADER]: KEY, [CULTURE_HEADER]: lang, [ROLES_HEADER]: roles, ...justSent(), [SHELL_HEADER]: encodeShell(shell({ user: {}, path: '/Reports', returnUrl: '%2FReports' })) };
        const res = await app.request(new Request(`http://node/Reports${query}`, { headers }));
        return { status: res.status, text: Buffer.from(await res.arrayBuffer()).toString('utf8').replace(/^\ufeff/, '').replace(TOKENS, '') };
    };
};
type Get = ReturnType<typeof visit>;
const textIn = (markup: string): string => markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const cells = (page: string, body: string): string[][] => [...(page.split(`<tbody id="${body}">`)[1] ?? '').split('</tbody>')[0]!.matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)]
    .map((tr) => [...tr[1]!.matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map((td) => textIn(td[1]!)));
const heads = (page: string): string[] => [...page.split('id="pieces-table"')[1]!.split('</thead>')[0]!.matchAll(/<th[^>]*>(.*?)<\/th>/gs)].map((th) => textIn(th[1]!));
const file = async (get: Get, query: string, lang = 'en'): Promise<string[]> => {
    const { status, text } = await get(query, { lang });
    assert.equal(status, 200, query);
    return text.trimEnd().split('\n');
};
const linkOf = (page: string): string => page.match(/<a href="\/Reports(\?handler=[^"]*)" class="btn il-btn">/)![1]!.replaceAll('&amp;', '&');

/** Five drills: D1 and D2 (out) are broken, D3 (lost) is a test device, D4 has none and D5 has one that is gone. */
async function setUp(s: Fixture): Promise<{ drill: number; units: number[]; broken: number; device: number; get: Get }> {
    const drill = s.drill('Drill', 5), units = ['D1', 'D2', 'D3', 'D4', 'D5'].map((serial) => s.add(drill, serial, { AssetNumber: `INV-${serial}`, AssetKey: `INV-${serial}` }));
    for (const key of ['reports', 'audit']) switched(s, key, true);
    for (const name of ['Broken', 'Test device']) await s.book((c) => addCondition(c, name));
    const [broken, device] = s.read(conditions).map((c) => c.id) as [number, number];
    for (const [i, conditionId] of [broken, broken, device].entries()) await s.book((c) => setCondition(c, { id: units[i]!, conditionId }));
    await s.out(drill, units[1]!, { by: 'Bob' });
    await s.lose(await s.out(drill, units[2]!, { by: 'Kim' }));
    await s.raw('UPDATE ItemUnits SET ConditionId = 999 WHERE Id = ?', units[4]!);
    return { drill, units, broken, device, get: visit(s) };
}
/** installs, and no piece is left with the condition that is gone. */
const reports = (name: string, body: (s: Fixture) => Promise<void>): Promise<void> => installs(name, async (s) => {
    await body(s);
    sql(s.file, 'UPDATE ItemUnits SET ConditionId = NULL WHERE ConditionId = 999');
});
const serials = (page: string): string => cells(page, 'rpc-tbody').map((r) => r[2]).filter((serial) => serial!.startsWith('D')).join(' ');

reports('the list of the pieces is there while there is a condition, without the module of the additional number, and says nothing of that number', async (s) => {
    const { get } = await setUp(s), { text: page } = await get('?tab=pieces');
    assert.deepEqual(heads(page), ['Item', 'SKU', 'Serial number', 'Location', 'Status', 'Condition', 'With']);
    assert.deepEqual(cells(page, 'rpc-tbody').slice(0, 5).map((r) => r.slice(2)), [
        ['D1', 'Shelf A', 'On the shelf', 'Broken', '-'], ['D2', 'Shelf A', 'Checked out', 'Broken', 'Bob'], ['D3', 'Shelf A', 'Lost', 'Test device', 'Last With: Kim'],
        ['D4', 'Shelf A', 'On the shelf', '-', '-'], ['D5', 'Shelf A', 'On the shelf', '-', '-'],
    ]);
    assert.ok(!page.includes('INV-') && !page.includes('pc-numbered'));
    assert.equal(serials((await get('?tab=pieces&q=inv-d1')).text), '', 'nor is it found');
    assert.equal(serials((await get('?tab=pieces&numbered=true')).text), 'D1 D2 D3 D4 D5');
    assert.deepEqual((await file(get, linkOf(page))).slice(0, 4), [`${BASE},Condition`, 'Drill,,D1,Shelf A,On the shelf,,,,,Broken', 'Drill,,D2,Shelf A,Checked out,Bob,,,,Broken', 'Drill,,D3,Shelf A,Lost,Kim,,,,Test device']);
    assert.match((await get('?tab=stock')).text, /href="\/Reports\?tab=pieces"/);
    switched(s, 'asset-number', true);
    const { text: both } = await get('?tab=pieces');
    assert.deepEqual(heads(both), ['Item', 'SKU', 'Serial number', 'Inventory number', 'Location', 'Status', 'Condition', 'With']);
    assert.deepEqual((await file(get, linkOf(both))).slice(0, 2), [`${BASE.replace('SerialNumber', 'SerialNumber,InventoryNumber')},Condition`, 'Drill,,D1,INV-D1,Shelf A,On the shelf,,,,,Broken']);
    // Without the last condition the column and the filter go, and without the module the tab as well
    for (const { id } of s.read(conditions)) await s.book((c) => deleteCondition(c, id));
    const { text: without } = await get('?tab=pieces');
    assert.deepEqual([heads(without).includes('Condition'), without.includes('pc-condition'), (await file(get, '?handler=ExportPiecesCsv'))[0]!.includes('Condition')], [false, false, false]);
    switched(s, 'asset-number', false);
    assert.deepEqual([(await get('?handler=ExportPiecesCsv')).status, (await get('?tab=stock')).text.includes('tab=pieces')], [404, false]);
});

reports('the filter: any, none, one of them, one that is not there; the page, the print and the file have the same rows', async (s) => {
    const { get, broken, device } = await setUp(s);
    for (const module of [false, true]) {
        switched(s, 'asset-number', module);
        for (const [query, wanted, words] of [
            ['', 'D1 D2 D3 D4 D5', null], ['&condition=', 'D1 D2 D3 D4 D5', null], ['&condition=any', 'D1 D2 D3', 'Condition: With a condition'], ['&condition=none', 'D4 D5', 'Condition: Without a condition'],
            [`&condition=${broken}`, 'D1 D2', 'Condition: Broken'], [`&condition=${device}`, 'D3', 'Condition: Test device'], [`&condition=${broken}&q=bob`, 'D2', 'Condition: Broken, Search: bob'],
            ['&condition=999', 'D1 D2 D3 D4 D5', null], ['&condition=x', 'D1 D2 D3 D4 D5', null], ['&condition=-1', 'D1 D2 D3 D4 D5', null],
        ] as const) {
            const { text: page } = await get(`?tab=pieces${query}`);
            assert.equal(serials(page), wanted, query);
            assert.deepEqual((await file(get, linkOf(page))).slice(1).map((line) => line.split(',')[2]), cells(page, 'rpc-tbody').map((r) => r[2]), `${query}: the file`);
            assert.equal(page.match(/Filter: ([^<]*)</)?.[1] ?? null, words, query);
            assert.equal(page.match(/<option value="([^"/]*)" selected="selected">/)?.[1] ?? '', words === null ? '' : query.match(/condition=(\w+)/)![1], query);
        }
    }
    const { text } = await get('?tab=pieces&condition=none', { lang: 'de' });
    assert.ok(text.includes('Filter: Zustand: Ohne Zustand') && ['Alle', 'Mit Zustand', 'Ohne Zustand'].every((words) => text.includes(`>${words}</option>`)));
});

reports('what is lost and what was written off has the condition of its piece below the serial number and last in the file', async (s) => {
    const { get, drill, units } = await setUp(s);
    await s.lose(await s.out(drill, units[3]!, { by: 'Lee' }));
    const page = textIn((await get('?tab=lost')).text);
    assert.equal(page.match(/Condition: Test device/g)?.length, 1);
    assert.equal(page.match(/Condition/g)?.length, 1, 'a piece without one has no line');
    const lines = await file(get, '?handler=ExportLostCsv');
    assert.deepEqual([lines[0], lines.slice(1).map((line) => line.split(',').slice(11).join()).sort()], [`${LOST},Condition`, ['D3,,Test device', 'D4,,']]);
    switched(s, 'asset-number', true);
    assert.deepEqual((await file(get, '?handler=ExportLostCsv'))[0], `${LOST},InventoryNumber,Condition`);
    switched(s, 'asset-number', false);
    await s.writeOff(Number(s.recordsOf(drill).find((r) => r['UnitId'] === units[2])!['Id']));
    const off = '&show=writtenoff&from=&to=';
    assert.match(textIn((await get(`?tab=lost${off}`, { lang: 'de' })).text), /Zustand: Test device/);
    assert.ok((await file(get, `?handler=ExportLostCsv${off}`))[1]!.endsWith(',D3,,Test device'));
});

reports('a condition that is a formula, has a separator or is markup is text on the page and guarded in the file', async (s) => {
    const { get, broken } = await setUp(s);
    for (const [name, en, de, shown] of [['=1+1', "'=1+1", "'=1+1", '=1+1'], ['Nr; "x"', '"Nr; ""x"""', '"Nr; ""x"""', 'Nr; &quot;x&quot;'], ['a,b', '"a,b"', '"a,b"', 'a,b'], ['<b>', '<b>', '<b>', '&lt;b&gt;']] as const) {
        await s.book((c) => editCondition(c, broken, name));
        for (const [lang, separator, guarded] of [['en', ',', en], ['de', ';', de]] as const) {
            const { text: page } = await get(`?tab=pieces&condition=${broken}`, { lang });
            assert.deepEqual(cells(page, 'rpc-tbody').map((r) => r[5]), [shown, shown], name);
            assert.ok(!page.includes('<b>'));
            const lines = await file(get, `?handler=ExportPiecesCsv&condition=${broken}`, lang);
            assert.ok(lines.length === 3 && lines.slice(1).every((line) => line.endsWith(`${separator}${separator}${guarded}`)), lines.join('\n'));
        }
    }
});

reports('the audit history: who set, changed and cleared one from what to what, what was renamed and deleted, and what a file was asked for', async (s) => {
    const { get, units, broken, device } = await setUp(s);
    await s.book((c) => setCondition(c, { id: units[0]!, conditionId: device }));
    await s.book((c) => setCondition(c, { id: units[0]!, conditionId: null }));
    await s.book((c) => editCondition(c, broken, 'Defective'));
    await s.book((c) => deleteCondition(c, broken));
    for (const condition of ['any', 'none', String(device)]) await get(`?handler=ExportPiecesCsv&condition=${condition}`, { roles: 'Admin' });
    const said = async (lang: string): Promise<string> => textIn((await get('?tab=audit', { lang, roles: 'Admin' })).text);
    const en = await said('en'), de = await said('de');
    for (const words of [
        'ConditionChanged Item Drill S/N D1, Condition: set to Broken', 'ConditionChanged Item Drill S/N D1, Condition: Broken \u2192 Test device', 'ConditionChanged Item Drill S/N D1, Condition: Test device removed',
        'Created Condition Broken Name: Broken', 'Updated Condition Defective Name: Broken \u2192 Defective', 'Deleted Condition Defective Name: was Defective', 'Updated Item Drill S/N D2, Condition: Defective removed',
        'List: Serial numbers Condition: With a condition', 'List: Serial numbers Condition: Without a condition', 'List: Serial numbers Condition: Test device',
    ]) assert.ok(en.includes(words), words);
    for (const words of ['Zustand geändert Artikel Drill S/N D1, Zustand: Broken \u2192 Test device', 'Zustand: Mit Zustand', 'Zustand: Ohne Zustand']) assert.ok(de.includes(words), words);
    // The activity log, in the words of whoever reads it
    const log = textIn((await get('?tab=activity', { lang: 'de', roles: 'Admin' })).text);
    for (const words of ['Zustand „Broken“ bei „Drill (S/N D1)“ gesetzt', 'Zustand „Broken“ von „Drill (S/N D1)“ geändert in „Test device“', 'Zustand „Test device“ von „Drill (S/N D1)“ entfernt']) assert.ok(log.includes(words), words);
});
