// Reports > Serial numbers (#457): a row for each piece with a serial number, where it belongs, how it stands and who has it, as the
// bookings leave them and as the list of its item says it; the filter; the page with it, and its file. With them the additional number
// in the lists of what is lost and written off. That nothing of it is there while the module is off: module-matrix.test.ts too.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { pieceList, type PieceFilter, type PieceRow } from '../src/modules/reports/data/pieces.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { itemUnits } from '../src/stock/unit-status.ts';
import { NOT_OUT, UNIT_LOG } from '../src/stock/units.ts';
import { accessTo, onPrepare, type At } from './any-db.ts';
import { installs, type Fixture } from './machine-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { builder, everyWay, random, randomItem } from './places-helpers.ts';
import { reportDb, reusable, rounds, type Seed } from './report-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { rows as rowsOf, sql } from './stock-helpers.ts';

const KEY = 'reports-pieces-'.padEnd(43, 'k'), NOW = Date.UTC(2026, 11, 28, 12), ALL: PieceFilter = { text: null, onlyNumbered: false, condition: null };
const NAME = 'module.asset-number.name';
/** Each answer has tokens of its own. */
const TOKENS = /(?<=")[\w-]{60,}(?=")/g;

const set = (file: At, key: string, value: string): void => {
    rowsOf(file, 'DELETE FROM AppSettings WHERE "Key" = ? RETURNING Id', key);
    sql(file, `INSERT INTO AppSettings ("Key", "Value", UpdatedAt) VALUES (?, ?, '2026-01-01 00:00:00')`, key, value);
};
const on = (file: At, name = ''): void => {
    set(file, 'module.asset-number.enabled', 'true');
    set(file, NAME, name);
};
/** What a visitor gets of the Reports page. */
const visit = (file: At) => async (query: string, { lang = 'en', roles = 'Viewer' } = {}): Promise<{ status: number; text: string }> => {
    const app = createApp(KEY, texts, () => undefined, { assets, db: accessTo(file), now: () => NOW });
    const frame = encodeShell(shell({ user: {}, path: '/Reports', returnUrl: '%2FReports' }));
    const res = await app.request(new Request(`http://node/Reports${query}`, { headers: { [KEY_HEADER]: KEY, [CULTURE_HEADER]: lang, [ROLES_HEADER]: roles, [SHELL_HEADER]: frame } }));
    return { status: res.status, text: Buffer.from(await res.arrayBuffer()).toString('utf8').replace(/^\ufeff/, '').replace(TOKENS, '') };
};
const textIn = (markup: string): string => markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const cells = (page: string, body: string): string[][] => [...(page.split(`<tbody id="${body}">`)[1] ?? '').split('</tbody>')[0]!.matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)]
    .map((tr) => [...tr[1]!.matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map((td) => textIn(td[1]!)));
const file = async (get: ReturnType<typeof visit>, query: string, lang = 'en'): Promise<string[]> => {
    const { status, text } = await get(query, { lang });
    assert.equal(status, 200, query);
    return text.trimEnd().split('\n');
};
const linkOf = (page: string): string => page.match(/<a href="(\/Reports\?handler=[^"]*)" class="btn il-btn">/)![1]!.replaceAll('&amp;', '&');

/** Every state a piece can have, by bookings; the drills belong on Shelf A, D3 on a shelf of its own. */
async function everyState(s: Fixture): Promise<void> {
    s.client(4, null, 'Ada', 'Miller');
    const drill = s.drill('Drill', 7), shelf = s.shelf('Shelf B'), pc = s.clientMachine(4, 'PC', 'P1');
    sql(s.file, 'UPDATE InventoryItems SET SKU = ? WHERE Id = ?', 'DR-1', drill);
    const [d1, d2, d3, d4, d5, d6] = ['D1', 'D2', 'D3', 'D4', 'D5', 'D6'].map((serial) => s.add(drill, serial, { AssetNumber: `INV-${serial}`, AssetKey: `INV-${serial}` }));
    sql(s.file, 'UPDATE ItemUnits SET AssetNumber = NULL, AssetKey = NULL WHERE Id = ?', d1!);
    await s.place(drill, d3!, shelf);
    await s.out(drill, d2!, { by: 'Bob' });
    await s.move(list([row(drill, 1, { unitId: d4! })], { locationId: s.returns }));
    // At another time than the rest: what went into a machine is known by its time once its record ended
    await s.move(list([row(drill, 1, { unitId: d5! })], { intoClientMachineId: pc.id }), { now: Date.UTC(2026, 11, 20, 10) });
    await s.lose(await s.out(drill, d6!, { by: 'Kim' }));
    await s.move(list([row(s.laptop.item, 1, { unitId: s.laptop.unit })], { clientId: 4 }));
}
const listOf = (s: Fixture, filter: Partial<PieceFilter> = {}): Promise<PieceRow[]> => s.access.readPaged((db) => pieceList(db, { ...ALL, ...filter }, 'en'));
const brief = ({ serial, state, person, clientName, machine, check }: PieceRow): unknown[] => [serial, state, person, clientName, machine, check?.place ?? null];

installs('each piece once, where it belongs, how it stands and who has it: one in check has a place, one in a machine that machine, and nobody has them', async (s) => {
    on(s.file);
    await everyState(s);
    const rows = await listOf(s);
    assert.deepEqual(rows.map(brief), [
        ['D1', 'On the shelf', null, null, null, null], ['D2', 'Checked out', 'Bob', null, null, null], ['D3', 'On the shelf', null, null, null, null],
        ['D4', 'In check', null, null, null, 'Returns'], ['D5', 'Installed', null, 'Ada Miller', 'PC (S/N P1)', null], ['D6', 'Lost', 'Kim', null, null, null],
        ['L1', 'Checked out', 'Ada Miller', 'Ada Miller', null, null], ['T1', 'On the shelf', null, null, null, null],
    ]);
    assert.deepEqual(rows.map((r) => [r.itemName, r.sku, r.asset, r.location]).slice(0, 3), [['Drill', 'DR-1', null, 'Shelf A'], ['Drill', 'DR-1', 'INV-D2', 'Shelf A'], ['Drill', 'DR-1', 'INV-D3', 'Shelf B']]);
    // A removed piece, one that is written off and one an older release left on a consumable are none
    await s.writeOff(Number(s.recordsOf(Number(rowsOf(s.file, "SELECT InventoryItemId AS i FROM ItemUnits WHERE SerialNumber = 'D6'")[0]!['i'])).at(-1)!['Id']));
    s.add(s.consumable('Screws', 5), 'OLD');
    sql(s.file, "UPDATE ItemUnits SET RetiredAt = '2026-12-01 08:00:00' WHERE SerialNumber = 'T1'");
    assert.deepEqual((await listOf(s)).map((r) => r.serial), ['D1', 'D2', 'D3', 'D4', 'D5', 'L1']);
    sql(s.file, "UPDATE ItemUnits SET RetiredAt = NULL WHERE SerialNumber = 'T1'");
});

installs('a part in a machine that is with a client, one expected back, and one that was lost in there', async (s) => {
    s.client(4, null, 'Ada', 'Miller');
    const ram = s.add(s.ram, 'R1'), other = s.add(s.ram, 'R2'), pc = s.clientMachine(4, 'PC', 'P1');
    await s.into(s.laptop.ref, [s.piece({ item: s.ram, unit: ram })]);
    await s.move(list([row(s.ram, 1, { unitId: other })], { intoClientMachineId: pc.id }));
    sql(s.file, 'UPDATE CheckoutRecords SET ComesBack = 1 WHERE UnitId = ?', other);
    const said = async (): Promise<unknown[]> => (await listOf(s, { text: 'ram' })).map((r) => [...brief(r), r.expectedBack]);
    assert.deepEqual(await said(), [['R1', 'Installed', null, null, 'Laptop (S/N L1)', null, false], ['R2', 'Installed', null, 'Ada Miller', 'PC (S/N P1)', null, true]]);
    await s.move(list([row(s.laptop.item, 1, { unitId: s.laptop.unit })], { clientId: 4 }));
    assert.deepEqual((await said())[0], ['R1', 'Installed', null, 'Ada Miller', 'Laptop (S/N L1)', null, false]);
    await s.lose(Number(s.recordsOf(s.ram).find((r) => r['UnitId'] === other)!['Id']));
    assert.deepEqual((await said())[1], ['R2', 'Lost', null, 'Ada Miller', 'PC (S/N P1)', null, false]);
});

installs('a piece without a record of its own says what the list of its item says: on the shelf, maybe, or not; in maintenance when that is certain', async (s) => {
    const drill = s.drill('Drill', 3), saw = s.drill('Saw', 2), lamp = s.drill('Lamp', 2);
    // One of three is out without a number, before two of them got theirs: each can be the one
    await s.out(drill, null, { by: 'Bob' });
    for (const serial of ['A', 'B']) s.add(drill, serial, { CreatedAt: '2030-01-01 00:00:00' });
    // Both saws are out, and one got its number since: it is one of them
    await s.out(saw, null, { by: 'Bob', quantity: 2 });
    s.add(saw, 'S', { CreatedAt: '2030-01-01 00:00:00' });
    for (const serial of ['L-1', 'L-2']) s.add(lamp, serial);
    const states = async (): Promise<Record<string, string>> => Object.fromEntries((await listOf(s)).map((r) => [r.serial, r.state]));
    const now = await states();
    assert.deepEqual([now['A'], now['B'], now['S'], now['L-1']], ['Maybe on the shelf', 'Maybe on the shelf', 'Not on the shelf', 'On the shelf']);
    // The same rule as in the window of the item
    const listed = (item: number): unknown[] => (s.read((db) => itemUnits(db, item)) as { pieces: { canBe?: { there: boolean } }[] }).pieces.map((u) => u.canBe?.there);
    assert.deepEqual([listed(drill), listed(saw), listed(lamp)], [[true, true], [false], [undefined, undefined]]);
    sql(s.file, 'UPDATE InventoryItems SET OutForMaintenanceCount = 1 WHERE Id = ?', lamp);
    assert.equal((await states())['L-1'], 'On the shelf', 'one of two is in maintenance, and nobody knows which');
    sql(s.file, 'UPDATE InventoryItems SET OutForMaintenanceCount = 2 WHERE Id = ?', lamp);
    const both = await states();
    assert.deepEqual([both['L-1'], both['L-2']], ['In maintenance', 'In maintenance']);
    sql(s.file, 'UPDATE InventoryItems SET OutForMaintenanceCount = 0 WHERE Id = ?', lamp);
});

installs('a piece is not said to be on the shelf while another one is lost without a number, or was removed while it was out', async (s) => {
    const drill = s.drill('Drill', 3), saw = s.drill('Saw', 2), LATER = { CreatedAt: '2030-01-01 00:00:00' };
    await s.lose(await s.out(drill, null, { by: 'Bob' }));
    for (const serial of ['A', 'B']) s.add(drill, serial, LATER);
    // As a hand or an older release leaves it: the record is open, and its piece has no number any more
    const removed = s.add(saw, 'OLD');
    await s.out(saw, removed, { by: 'Bob' });
    sql(s.file, "UPDATE ItemUnits SET RetiredAt = '2026-12-01 08:00:00' WHERE Id = ?", removed);
    s.add(saw, 'S', LATER);
    const rows = await listOf(s);
    assert.deepEqual(rows.filter((r) => ['Drill', 'Saw'].includes(r.itemName)).map((r) => [r.serial, r.state]), [['A', 'Maybe on the shelf'], ['B', 'Maybe on the shelf'], ['S', 'Maybe on the shelf']]);
});

installs('nothing of the item is on the shelf: what is certainly there is in maintenance, also with a loan without a number, and the rest is not on the shelf', async (s) => {
    const drill = s.drill('Drill', 3), saw = s.drill('Saw', 3);
    // The drills had their numbers before Bob took the third one, so neither is with him; each of the saws can be
    for (const serial of ['A', 'B']) s.add(drill, serial, { CreatedAt: '2020-01-01 00:00:00' });
    for (const serial of ['C', 'D']) s.add(saw, serial, { CreatedAt: '2030-01-01 00:00:00' });
    for (const item of [drill, saw]) await s.out(item, null, { by: 'Bob' });
    const states = async (count: number): Promise<string[]> => {
        for (const item of [drill, saw]) sql(s.file, 'UPDATE InventoryItems SET OutForMaintenanceCount = ? WHERE Id = ?', count, item);
        return (await listOf(s)).filter((r) => ['Drill', 'Saw'].includes(r.itemName)).map((r) => r.state);
    };
    assert.deepEqual(await states(1), ['On the shelf', 'On the shelf', 'Maybe on the shelf', 'Maybe on the shelf']);
    assert.deepEqual(await states(2), ['In maintenance', 'In maintenance', 'Not on the shelf', 'Not on the shelf']);
    await states(0);
});

installs('items read together say what each says alone, and what a slow and simple program finds: random items with loans, kits, parts and losses without a number', async (s) => {
    s.client(3, null, 'Ada', null);
    const pick = random(457), build = builder(s, s.laptop.ref, s.clientMachine(3, 'PC', 'P1'), s.shelf('Shelf C'));
    const wanted = new Map<string, string>(), seen = new Set<string>();
    // More than are read at once
    for (let i = 0; i < 130; i++) {
        const item = randomItem(pick), ways = everyWay(item), { units } = build(`R${i}`, item);
        const isNone = item.maintenance > 0 && item.quantity - item.maintenance === item.loans.reduce((sum, l) => sum + l.quantity, 0);
        for (const [k, unit] of units.entries()) {
            const alone = s.canBe(unit), sure = alone.records.length + alone.lost.length === 0;
            if (ways.length > 0) assert.deepEqual([alone.there, sure], [ways.some((way) => way[k] === null), ways.every((way) => way[k] === null)], `R${i}-${k}`);
            const state = sure ? (isNone ? 'In maintenance' : 'On the shelf') : alone.there && !isNone ? 'Maybe on the shelf' : 'Not on the shelf';
            wanted.set(`R${i}-${k}`, state);
            seen.add(state);
        }
    }
    assert.deepEqual([...seen].sort(), ['In maintenance', 'Maybe on the shelf', 'Not on the shelf', 'On the shelf']);
    const rows = (await listOf(s)).filter((r) => wanted.has(r.serial));
    assert.equal(rows.length, wanted.size);
    for (const { serial, state } of rows) assert.equal(state, wanted.get(serial), serial);
    sql(s.file, 'UPDATE InventoryItems SET OutForMaintenanceCount = 0');
});

installs('items read together do not take what was said or booked at the same time for another one', async (s) => {
    const at = (day: number): string => `2026-12-0${day} 08:00:00`, first = (serial: string): number => {
        const item = s.drill('Drill', 2);
        s.add(item, serial, { CreatedAt: at(5) });
        return item;
    };
    const record = (item: number, from: number, until: number | null): void => {
        sql(s.file, "INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost) VALUES (?, 'Bob', 1, ?, ?, 0)", item, at(from), until === null ? null : at(until));
        if (until === null) sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = 1 WHERE Id = ?', item);
    };
    // Both have a loan since the 8th. That of the first went on from one of before its piece had a number
    const moved = first('MOVED'), later = first('LATER');
    record(moved, 3, 8);
    for (const item of [moved, later]) record(item, 8, null);
    // Of one it was said that it is on no checkout, of the other one with the same number nothing
    const said = first('N'), unsaid = first('N');
    for (const item of [said, unsaid]) record(item, 3, null);
    sql(s.file, "INSERT INTO ActivityLogs (Username, Action, EntityType, EntityId, Details, Timestamp) VALUES ('sam', ?, 'InventoryItem', ?, ?, ?)", UNIT_LOG.added, said, `Added serial number 'N' to 'Drill'${NOT_OUT}`, at(5));
    const states = (await listOf(s, { text: 'drill' })).map((r) => [r.serial, r.state]);
    assert.deepEqual(states, [['MOVED', 'Maybe on the shelf'], ['LATER', 'On the shelf'], ['N', 'On the shelf'], ['N', 'Maybe on the shelf']]);
});

installs('the page and the file say every state in words: maybe, not, in maintenance, expected back, and lost in a machine', async (s) => {
    s.client(4, null, 'Ada', 'Miller');
    const drill = s.drill('Drill', 3), saw = s.drill('Saw', 2), lamp = s.drill('Lamp', 1), pc = s.clientMachine(4, 'PC', 'P1'), LATER = { CreatedAt: '2030-01-01 00:00:00' };
    await s.out(drill, null, { by: 'Bob' });
    s.add(drill, 'D', LATER);
    await s.out(saw, null, { by: 'Bob', quantity: 2 });
    s.add(saw, 'S', LATER);
    s.add(lamp, 'L');
    sql(s.file, 'UPDATE InventoryItems SET OutForMaintenanceCount = 1 WHERE Id = ?', lamp);
    const parts = ['R1', 'R2', 'R3'].map((serial) => s.add(s.ram, serial));
    for (const unit of parts) await s.move(list([row(s.ram, 1, { unitId: unit })], { intoClientMachineId: pc.id }));
    sql(s.file, 'UPDATE CheckoutRecords SET ComesBack = 1 WHERE UnitId = ?', parts[1]!);
    await s.lose(Number(s.recordsOf(s.ram).find((r) => r['UnitId'] === parts[2])!['Id']));
    on(s.file);
    const get = visit(s.file), shown = async (lang: string): Promise<string[][]> => cells((await get('?tab=pieces', { lang })).text, 'rpc-tbody').map((r) => [r[2]!, r[5]!, r[6]!]);
    assert.deepEqual(await shown('en'), [
        ['D', 'Maybe on the shelf', '-'], ['L', 'In maintenance', '-'], ['L1', 'On the shelf', '-'], ['R1', 'Installed', 'PC (S/N P1) Ada Miller'],
        ['R2', 'Installed Expected back', 'PC (S/N P1) Ada Miller'], ['R3', 'Lost', 'Last installed in PC (S/N P1)'], ['S', 'Not on the shelf', '-'], ['T1', 'On the shelf', '-'],
    ]);
    assert.deepEqual((await shown('de')).map((r) => r[1]), ['Vielleicht auf Lager', 'In Wartung', 'Auf Lager', 'Eingebaut', 'Eingebaut Wird zurückerwartet', 'Verloren', 'Nicht auf Lager', 'Auf Lager']);
    assert.deepEqual((await file(get, '?handler=ExportPiecesCsv')).slice(1).map((line) => line.split(',').slice(2)), [
        ['D', '', 'Shelf A', 'Maybe on the shelf', '', '', '', ''], ['L', '', 'Shelf A', 'In maintenance', '', '', '', ''], ['L1', '', 'Shelf A', 'On the shelf', '', '', '', ''],
        ['R1', '', 'Shelf A', 'Installed', '', 'Ada Miller', 'PC (S/N P1)', ''], ['R2', '', 'Shelf A', 'Expected back', '', 'Ada Miller', 'PC (S/N P1)', ''],
        ['R3', '', 'Shelf A', 'Lost', '', 'Ada Miller', 'PC (S/N P1)', ''], ['S', '', 'Shelf A', 'Not on the shelf', '', '', '', ''], ['T1', '', 'Shelf A', 'On the shelf', '', '', '', ''],
    ]);
    sql(s.file, 'UPDATE InventoryItems SET OutForMaintenanceCount = 0 WHERE Id = ?', lamp);
});

installs('the filter finds the item, both numbers, the places with those around them, the person, the client and the machine; and only what has the number', async (s) => {
    on(s.file);
    await everyState(s);
    const house = s.shelf('House 2');
    for (const place of ['Shelf B', 'Returns']) sql(s.file, 'UPDATE Locations SET ParentId = ? WHERE Name = ?', house, place);
    for (const [text, wanted] of [['dr-1', 'D1 D2 D3 D4 D5 D6'], ['DRILL', 'D1 D2 D3 D4 D5 D6'], ['d3', 'D3'], ['inv-d4', 'D4'], ['shelf b', 'D3'], ['house', 'D3 D4'], ['returns', 'D4'], ['bob', 'D2'],
        ['miller', 'D5 L1'], ['p1', 'D5'], ['nobody', ''], ['%', ''], ['installed', '']] as const)
        assert.equal((await listOf(s, { text })).map((r) => r.serial).join(' '), wanted, text);
    assert.equal((await listOf(s, { onlyNumbered: true })).map((r) => r.serial).join(' '), 'D2 D3 D4 D5 D6');
    assert.equal((await listOf(s, { onlyNumbered: true, text: 'shelf b' })).map((r) => r.serial).join(' '), 'D3');
});

installs('the page: the columns with the chosen name, the filter for the address, the print and the file, in both languages', async (s) => {
    await everyState(s);
    on(s.file, 'Büro <b>');
    const get = visit(s.file), { text: page } = await get('?tab=pieces');
    const heads = [...page.split('id="pieces-table"')[1]!.split('</thead>')[0]!.matchAll(/<th[^>]*>(.*?)<\/th>/gs)].map((th) => textIn(th[1]!));
    assert.deepEqual(heads, ['Item', 'SKU', 'Serial number', 'Büro &lt;b&gt;', 'Location', 'Status', 'With']);
    assert.ok(!page.includes('Büro <b>'), 'the name is no markup');
    const shown = cells(page, 'rpc-tbody');
    assert.deepEqual(shown.map((r) => r.slice(2)), [
        ['D1', '-', 'Shelf A', 'On the shelf', '-'], ['D2', 'INV-D2', 'Shelf A', 'Checked out', 'Bob'], ['D3', 'INV-D3', 'Shelf B', 'On the shelf', '-'],
        ['D4', 'INV-D4', 'Shelf A', 'In check', shown[3]![6]], ['D5', 'INV-D5', 'Shelf A', 'Installed', 'PC (S/N P1) Ada Miller'],
        ['D6', 'INV-D6', 'Shelf A', 'Lost', 'Last With: Kim'], ['L1', '-', 'Shelf A', 'Checked out', 'Ada Miller'], ['T1', '-', 'Shelf A', 'On the shelf', '-'],
    ]);
    assert.match(shown[3]![6]!, /Returns/);
    assert.ok(page.includes('8 pieces') && !page.includes('Filter: '));
    assert.equal(linkOf(page), '/Reports?handler=ExportPiecesCsv&q=&numbered=');
    const { text: some } = await get('?tab=pieces&q=shelf%20b&numbered=true', { lang: 'de' });
    assert.deepEqual([cells(some, 'rpc-tbody').map((r) => r.slice(2)), linkOf(some)], [[['D3', 'INV-D3', 'Shelf B', 'Auf Lager', '-']], '/Reports?handler=ExportPiecesCsv&q=shelf%20b&numbered=true']);
    assert.ok(some.includes('Filter: Nur mit Büro &lt;b&gt;, Suche: shelf b') && some.includes('<title>Seriennummern - '), 'the print names the filter');
    assert.match(some, /id="pc-numbered" name="numbered" value="true" checked="checked"/);
    const { text: none } = await get('?tab=pieces&q=nothing');
    assert.ok(none.includes('Nothing matches the filter.') && none.includes('id="pc-text"') && !none.includes('rpc-tbody'));
    on(s.file);
    assert.deepEqual([(await get('?tab=pieces')).text.includes('Only with Inventory number'), (await get('?tab=pieces', { lang: 'de' })).text.includes('Nur mit Inventarnummer')], [true, true]);
    // The page of a department that has none yet
    sql(s.file, "UPDATE ItemUnits SET RetiredAt = '2026-12-01 08:00:00'");
    const { text: empty } = await get('?tab=pieces');
    assert.ok(empty.includes('There are no serial numbers yet.') && !empty.includes('id="pc-text"'));
    sql(s.file, 'UPDATE ItemUnits SET RetiredAt = NULL');
});

installs('its file has exactly the rows of the filter, with English headings and states and the chosen name; a name that is a formula or has a separator is guarded', async (s) => {
    await everyState(s);
    on(s.file);
    const get = visit(s.file), address = '?handler=ExportPiecesCsv';
    assert.deepEqual(await file(get, address), [
        'Item,SKU,SerialNumber,InventoryNumber,Location,Status,Person,Client,Machine,CheckPlace',
        'Drill,DR-1,D1,,Shelf A,On the shelf,,,,', 'Drill,DR-1,D2,INV-D2,Shelf A,Checked out,Bob,,,', 'Drill,DR-1,D3,INV-D3,Shelf B,On the shelf,,,,',
        'Drill,DR-1,D4,INV-D4,Shelf A,In check,,,,Returns', 'Drill,DR-1,D5,INV-D5,Shelf A,Installed,,Ada Miller,PC (S/N P1),', 'Drill,DR-1,D6,INV-D6,Shelf A,Lost,Kim,,,',
        'Laptop,,L1,,Shelf A,Checked out,Ada Miller,Ada Miller,,', 'Tower,,T1,,Shelf A,On the shelf,,,,',
    ]);
    assert.deepEqual((await file(get, `${address}&numbered=true&q=shelf%20b`, 'de')).slice(0, 2), ['Item;SKU;SerialNumber;InventoryNumber;Location;Status;Person;Client;Machine;CheckPlace', 'Drill;DR-1;D3;INV-D3;Shelf B;On the shelf;;;;']);
    // What the page shows and what its link gives are the same pieces
    for (const query of ['', '&q=miller', '&numbered=true', '&numbered=true&q=drill', '&numbered=TRUE&q=%20', '&numbered=1']) {
        const { text: page } = await get(`?tab=pieces${query}`);
        assert.deepEqual((await file(get, linkOf(page).replace('/Reports', ''))).slice(1).map((line) => line.split(',')[2]), cells(page, 'rpc-tbody').map((r) => r[2]), query);
    }
    sql(s.file, "UPDATE ItemUnits SET AssetNumber = '=2+2', AssetKey = '=2+2' WHERE SerialNumber = 'D1'");
    for (const [name, en, de] of [['=1+1', "'=1+1", "'=1+1"], ['Nr; "x"', '"Nr; ""x"""', '"Nr; ""x"""'], ['a,b', '"a,b"', '"a,b"'], ['Büro', 'Büro', 'Büro']] as const) {
        on(s.file, name);
        for (const [lang, separator, heading] of [['en', ',', en], ['de', ';', de]] as const) {
            const [head, first] = await file(get, address, lang), [lost] = await file(get, '?handler=ExportLostCsv', lang);
            assert.ok(head!.startsWith(['Item', 'SKU', 'SerialNumber', heading, 'Location'].join(separator)), head);
            assert.ok(first!.startsWith(['Drill', 'DR-1', 'D1', "'=2+2"].join(separator)), first);
            assert.ok(lost!.endsWith(`${separator}Machine${separator}${heading}`), lost);
        }
    }
});

installs('what is lost and what was written off has the number of its piece on the page and last in the file, and while the module is off both are as before', async (s) => {
    await everyState(s);
    const drill = Number(rowsOf(s.file, "SELECT InventoryItemId AS i FROM ItemUnits WHERE SerialNumber = 'D6'")[0]!['i']);
    await s.lose(await s.out(drill, null, { by: 'Lee' }));
    const get = visit(s.file), LISTS = [['?tab=lost', '?handler=ExportLostCsv'], ['?tab=lost&show=writtenoff&from=&to=', '?handler=ExportLostCsv&show=writtenoff&from=&to=']] as const;
    const line = 'Item,SKU,Location,Quantity,LastWith,Client,Job,Lost (UTC),WrittenOff (UTC),WrittenOffBy,Notes,SerialNumber,Machine';
    for (const [page, csv] of LISTS) {
        const before = [(await get(page)).text, await file(get, csv)] as const;
        assert.deepEqual([before[1][0], before[0].includes('INV-D6')], [line, false], 'the module is off');
        on(s.file, 'Asset');
        const { text } = await get(page), rows = await file(get, csv), numbered = rows.filter((r) => r.includes('D6'));
        assert.equal(rows[0], `${line},Asset`);
        assert.deepEqual(rows.map((r) => r.slice(0, r.lastIndexOf(','))), before[1], 'nothing else is different');
        assert.ok(numbered.length === 1 && numbered[0]!.endsWith(',D6,,INV-D6'), numbered.join());
        assert.ok(textIn(text).includes('S/N D6 Asset: INV-D6') || textIn(text).includes('D6 Asset: INV-D6'), 'below the serial number');
        assert.equal(text.match(/data-search="[^"]*INV-D6"/g)?.length, 1, 'the search of the page finds it');
        set(s.file, 'module.asset-number.enabled', 'false');
        assert.deepEqual([(await get(page)).text, await file(get, csv)], before);
        if (page === '?tab=lost') await s.writeOff(Number(s.recordsOf(drill).find((r) => r['IsLost'] && r['UnitId'] !== null)!['Id']));
    }
});

test('without the module there is no such tab and no such file, for nobody', async (t) => {
    const seed = reportDb(t), get = visit(seed.file);
    for (const roles of ['Admin', 'Manager', 'Viewer']) {
        const { text } = await get('?tab=pieces', { roles }), csv = await get('?handler=ExportPiecesCsv', { roles });
        assert.deepEqual([text.includes('id="stock-tbody"'), text.includes('tab=pieces'), text.includes('ExportPiecesCsv'), csv.status, csv.text], [true, false, false, 404, ''], roles);
    }
    on(seed.file);
    for (const [roles, status] of [['Admin', 200], ['Manager', 200], ['Viewer', 200], ['Staff', 403]] as const)
        assert.deepEqual([(await get('?tab=pieces', { roles })).status, (await get('?handler=ExportPiecesCsv', { roles })).status], [status, status], roles);
});

/** Items with ten pieces each, a third of them out; every item of these has something out without a number too. */
function many(seed: Seed, items: number, without: (item: number) => boolean): void {
    const count = 10 * items, ids = Array.from({ length: items }, (_, i) => i + 1);
    seed.addAll('InventoryItems', ids.map((Id) => reusable(`Item ${Id}`, { Id, Quantity: 12, Location: 'Shelf', CheckedOutCount: 3 + Number(without(Id)) })));
    seed.addAll('ItemUnits', Array.from({ length: count }, (_, i) => ({ Id: i + 1, InventoryItemId: 1 + Math.floor(i / 10), SerialNumber: `S${i}`, SerialKey: `S${i}` })));
    seed.addAll('CheckoutRecords', [
        ...Array.from({ length: count }, (_, i) => ({ InventoryItemId: 1 + Math.floor(i / 10), UnitId: i + 1 })).filter((_, i) => i % 10 < 3),
        ...ids.filter(without).map((InventoryItemId) => ({ InventoryItemId })),
    ]);
}

test('no statement for a piece or an item: as many for 900 pieces as for 100, also when every item has something out without a number', async (t) => {
    const statements = async (items: number, without: boolean): Promise<number> => {
        const seed = reportDb(t);
        many(seed, items, () => without);
        let seen = 0;
        const stop = onPrepare(() => void seen++);
        try {
            const rows = await seed.read((db) => pieceList(db, ALL, 'en'));
            assert.deepEqual([rows.length, rows.filter((r) => r.state === 'Checked out').length], [10 * items, 3 * items]);
        } finally {
            stop();
        }
        return seen;
    };
    const plain = await statements(10, false), gone = await statements(10, true);
    assert.deepEqual([await statements(90, false), await statements(90, true)], [plain, gone]);
    assert.ok(plain < 20 && gone <= plain + 4, `${plain} statements, ${gone} with something out without a number`);
});

test('the event loop is free after each item with something out without a number, and after every 1,000 pieces of one', async (t) => {
    const all = (seed: Seed): Promise<number> => rounds(() => seed.read((db) => pieceList(db, ALL, 'en')));
    const some = reportDb(t), every = reportDb(t);
    many(some, 300, () => false);
    many(every, 300, () => true);
    const [few, more] = [await all(some), await all(every)];
    assert.ok(more >= few + 300, `${few} rounds, ${more} with 300 such items`);
    const one = reportDb(t);
    one.add('InventoryItems', reusable('Cable', { Id: 1, Quantity: 9_001, CheckedOutCount: 1 }));
    one.addAll('ItemUnits', Array.from({ length: 9_000 }, (_, i) => ({ InventoryItemId: 1, SerialNumber: `S${i}`, SerialKey: `S${i}` })));
    const before = await all(one);
    one.add('CheckoutRecords', { InventoryItemId: 1 });
    const after = await all(one);
    assert.ok(after >= before + 9, `${before} rounds, ${after} when one of the item is out without a number`);
});
