// The check place (src/stock/check.ts, #9): what a returned item goes through until somebody says it is fine. Put into check from a
// person, from the shelf and from another check place, whose pieces are meant, released by the button and by a list, lost and
// found in check, and which messages and log rows each step makes.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Refused } from '../src/stock/change.ts';
import { RowRefused, type ScanRow } from '../src/stock/move.ts';
import { checkIn, checkOut, markFound, markLost } from '../src/stock/records.ts';
import { writeOff } from '../src/stock/write-off.ts';
import { brokenLinks } from './any-db.ts';
import { list, row, scans } from './scan-helpers.ts';
import { rows, sql } from './stock-helpers.ts';

const RETURNS = 'In check: Returns';

function checking(t: TestContext) {
    const s = scans(t);
    const checkPlace = (name: string): number => {
        const id = s.shelf(name);
        sql(s.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (?)', id);
        return id;
    };
    const returns = checkPlace('Returns');
    return {
        ...s, checkPlace, returns,
        lend: (itemId: number, checkedOutBy: string, quantity: number): Promise<unknown> => s.book((c) => checkOut(c, { itemId, checkedOutBy, quantity, notes: 'fragile' })),
        onto: (locationId: number | null, itemId: number, quantity = 1, more: Partial<ScanRow> = {}) => s.move(list([row(itemId, quantity, more)], { locationId })),
        button: (recordId: number): Promise<unknown> => s.book((c) => checkIn(c, recordId, null)),
        /** What is out: who has it, how many, and at which check place. */
        out: (item: number): string[] => rows(s.file, `SELECT r.*, m.CheckoutRecordId AS Marked, m.LocationId AS Place FROM CheckoutRecords r
            LEFT JOIN CheckRecords m ON m.CheckoutRecordId = r.Id WHERE r.InventoryItemId = ? AND r.CheckedInAt IS NULL ORDER BY r.Id`, item)
            .map((r) => `${String(r['CheckedOutBy'])} ${String(r['Quantity'])}${r['Marked'] === null ? '' : ` @${String(r['Place'])}`}`),
        open: (item: number): number[] => rows(s.file, 'SELECT Id FROM CheckoutRecords WHERE InventoryItemId = ? AND CheckedInAt IS NULL ORDER BY Id', item).map((r) => Number(r['Id'])),
        available: (item: number): number => s.counters(item).quantity - s.counters(item).checkedOut - s.counters(item).lost,
        log: (): string[] => s.logs().map((l) => `${String(l['Action'])}: ${String(l['Details'])}`),
        notices: (): string[] => s.messages().map(([kind, name]) => `${kind} ${name}`),
        fresh: (): void => ['Notifications', 'ActivityLogs'].forEach((table) => sql(s.file, `DELETE FROM ${table}`)),
        sound: (): void => {
            assert.deepEqual(s.differences(), []);
            assert.deepEqual(brokenLinks(s.file), []);
        },
    };
}
type Checking = ReturnType<typeof checking>;

/** The list is refused with this text and writes nothing. */
async function refuses(s: Checking, booking: () => Promise<unknown>, text: string): Promise<void> {
    const before = s.everything() + JSON.stringify(rows(s.file, 'SELECT * FROM CheckRecords'));
    const error = await booking().then(() => assert.fail(`booked, not refused: ${text}`), (e: unknown) => e);
    assert.ok(error instanceof Refused, String(error));
    assert.equal(error.message, text);
    assert.equal(s.everything() + JSON.stringify(rows(s.file, 'SELECT * FROM CheckRecords')), before);
}

test('from a person into check: the loan ends, the pieces are not available, one return is reported; then the release', async (t) => {
    const s = checking(t);
    const drill = s.drill('Drill', 10);
    await s.lend(drill, 'Anna', 4);
    s.fresh();
    assert.deepEqual(await s.onto(s.returns, drill, 1), { rows: 1, kitsBack: [] });
    assert.deepEqual(s.out(drill), ['Anna 3', `${RETURNS} 1 @${s.returns}`]);
    assert.deepEqual([s.available(drill), s.place(drill)], [6, 'Shelf A']);
    const [closed] = s.recordsOf(drill).filter((r) => r['CheckedInAt'] !== null);
    assert.deepEqual([closed!['CheckedOutBy'], closed!['Quantity'], closed!['Notes']], ['Anna', 1, 'fragile']);
    const [held] = s.recordsOf(drill).slice(-1);
    assert.deepEqual([held!['Notes'], held!['ClientId'], held!['JobNumber'], held!['KitCheckoutId']], [null, null, null, null]);
    assert.deepEqual(s.log(), ["CheckIn: 'Anna' checked in 1x 'Drill'", "CheckStart: 1x 'Drill' put into check at 'Returns'"]);
    const messages = s.messages();
    assert.deepEqual(messages.map(([kind, name]) => `${kind} ${name}`).sort(), ['event item.checkin', 'notice batch']);
    assert.deepEqual(messages.find(([, name]) => name === 'batch')![2], { pushes: [{ out: false, item: 'Drill', who: 'Anna', quantity: 1, check: 'Returns' }] });
    assert.equal((messages.find(([, name]) => name === 'item.checkin')![2] as { inCheck?: string }).inCheck, 'Returns');

    s.fresh();
    await s.button(s.open(drill)[1]!);
    assert.deepEqual([s.out(drill), s.available(drill), s.place(drill)], [['Anna 3'], 7, 'Shelf A']);
    assert.deepEqual([s.log(), s.notices()], [["CheckDone: 1x 'Drill' checked and back in stock"], []]);
    assert.equal(rows(s.file, 'SELECT * FROM CheckRecords').length, 1, 'the mark stays as history');
    await refuses(s, () => s.button(Number(held!['Id'])), 'This item is already checked in.');
    s.sound();
});

test('from the shelf into check, and from one check place to another: no message at all', async (t) => {
    const s = checking(t);
    const drill = s.drill('Drill', 5), second = s.checkPlace('Second look');
    await s.onto(s.returns, drill, 3);
    assert.deepEqual([s.out(drill), s.available(drill), s.notices()], [[`${RETURNS} 3 @${s.returns}`], 2, []]);
    // Two of the three go on; the part keeps everything else
    await s.onto(second, drill, 2, { recordId: s.open(drill)[0]! });
    assert.deepEqual(s.out(drill), [`${RETURNS} 1 @${s.returns}`, `In check: Second look 2 @${second}`]);
    assert.deepEqual([s.available(drill), s.notices(), s.place(drill)], [2, [], 'Shelf A']);
    assert.deepEqual(s.log(), ["CheckStart: 3x 'Drill' put into check at 'Returns'", "CheckStart: 2x 'Drill' put into check at 'Second look'"]);
    s.sound();
});

test('kits, consumables, too many and what is in check there already are refused', async (t) => {
    const s = checking(t);
    const drill = s.drill('Drill', 2), screws = s.consumable('Screws', 20), kit = s.kit('Set', [[drill, 1]]);
    await refuses(s, () => s.onto(s.returns, screws), 'Screws is a consumable. Only reusable items can go into check.');
    await assert.rejects(s.onto(s.returns, kit), RowRefused);
    await refuses(s, () => s.onto(s.returns, drill, 3), 'Only 2 available. Cannot check out 3.');
    await s.lend(drill, 'Anna', 1);
    await refuses(s, () => s.onto(s.returns, drill, 2), 'Anna has only 1 of them.');
    await s.onto(s.returns, drill, 1);
    await s.onto(s.returns, drill, 1);
    await refuses(s, () => s.onto(s.returns, drill), 'Drill is already in check at Returns.');
    await refuses(s, () => s.onto(s.returns, drill, 1, { recordId: s.open(drill)[0]! }), 'Drill is already in check at Returns.');
    await refuses(s, () => s.onto(s.returns, drill, 1, { recordId: 999 }), 'This checkout of Drill is no longer open.');
    await refuses(s, () => s.onto(s.returns, drill, 1, { recordId: 0 }), 'Only 0 available. Cannot check out 1.');
    await refuses(s, () => s.onto(null, drill, 3), 'Only 2 in check at Returns.');
});

test('whose pieces: one person comes first, 0 takes them from the shelf, several people are asked about', async (t) => {
    const s = checking(t);
    const drill = s.drill('Drill', 10), shelfB = s.shelf('Shelf B');
    await s.lend(drill, 'Anna', 2);
    await s.onto(s.returns, drill, 1);
    assert.deepEqual(s.out(drill), ['Anna 1', `${RETURNS} 1 @${s.returns}`]);
    await s.onto(s.returns, drill, 1, { recordId: 0 });
    assert.deepEqual([s.out(drill), s.available(drill)], [['Anna 1', `${RETURNS} 1 @${s.returns}`, `${RETURNS} 1 @${s.returns}`], 7]);
    // 0 means nothing anywhere else
    await refuses(s, () => s.onto(shelfB, drill, 1, { recordId: 0 }), 'This checkout of Drill is no longer open.');
    await s.lend(drill, 'Ben', 1);
    await refuses(s, () => s.onto(s.returns, drill), 'Several people have Drill. Choose whose it is.');
    const ben = s.open(drill).at(-1)!;
    await s.onto(s.returns, drill, 1, { recordId: ben });
    assert.deepEqual(s.out(drill).filter((r) => !r.startsWith('In check')), ['Anna 1']);
    s.sound();
});

test('a piece in check at another place: with a person or the shelf beside it nothing is guessed', async (t) => {
    const s = checking(t);
    const drill = s.drill('Drill', 2), saw = s.drill('Saw', 3), only = s.drill('Lamp', 1), second = s.checkPlace('Second look');
    const which = (name: string): string => `Some pieces of ${name} are in check. Choose which ones are meant.`;
    await s.lend(drill, 'Anna', 2);
    await s.onto(s.returns, drill);
    s.fresh();
    await refuses(s, () => s.onto(second, drill), which('Drill'));
    assert.deepEqual(s.notices(), []);
    await refuses(s, () => s.onto(null, drill), which('Drill'));
    await s.onto(s.returns, saw);
    await refuses(s, () => s.onto(second, saw), which('Saw'));
    await s.onto(second, saw, 1, { recordId: s.open(saw)[0]! });
    assert.deepEqual(s.out(saw), [`In check: Second look 1 @${second}`]);
    await s.onto(second, saw, 1, { recordId: 0 });
    assert.equal(s.available(saw), 1);
    // The only piece there is: no question
    await s.onto(s.returns, only);
    await s.onto(second, only);
    assert.deepEqual(s.out(only), [`In check: Second look 1 @${second}`]);
    s.sound();
});

test('three hand-ins at one place are one: released together without a question, a part leaves the rest, the button releases one', async (t) => {
    const s = checking(t);
    const drill = s.drill('Drill', 3), shelfA = s.shelf('Shelf A');
    const three = async (): Promise<void> => {
        for (let i = 0; i < 3; i++) await s.onto(s.returns, drill);
    };
    await three();
    s.fresh();
    await s.onto(shelfA, drill, 3);
    assert.deepEqual([s.out(drill), s.available(drill), s.log(), s.notices()], [[], 3, ["CheckDone: 3x 'Drill' checked and back in stock"], []]);
    await three();
    await s.onto(null, drill, 2);
    assert.deepEqual([s.out(drill), s.available(drill)], [[`${RETURNS} 1 @${s.returns}`], 2]);
    await s.onto(null, drill);
    await three();
    const [, middle] = s.open(drill);
    await s.button(middle!);
    assert.equal(s.open(drill).length, 2);
    // Three on one record: a part is split off and the rest is still marked
    await s.onto(null, drill, 2);
    await s.onto(s.returns, drill, 3);
    await s.onto(shelfA, drill, 1);
    assert.deepEqual(s.out(drill), [`${RETURNS} 2 @${s.returns}`]);
    s.sound();
});

test('which record of a place is closed: the named one, then the oldest, and the last one is split', async (t) => {
    const s = checking(t), drill = s.drill('Drill', 6);
    /** Three hand-ins of two pieces each; by date the second is the oldest, then the third. */
    const three = async (dates = ['22', '01', '21']): Promise<number[]> => {
        for (const date of dates) {
            await s.onto(s.returns, drill, 2, { recordId: 0 });
            sql(s.file, 'UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE Id = ?', `2026-12-${date} 10:00:00`, s.open(drill).at(-1)!);
        }
        return s.open(drill);
    };
    /** What is still in check, as [record, pieces]; then everything is released. */
    const left = async (): Promise<number[][]> => {
        const open = s.recordsOf(drill).filter((r) => r['CheckedInAt'] === null).map((r) => [Number(r['Id']), Number(r['Quantity'])]);
        for (const [id] of open) await s.button(id!);
        return open;
    };
    let [newest, oldest, middle] = await three() as [number, number, number];
    await s.onto(null, drill, 3);
    assert.deepEqual(await left(), [[newest, 2], [middle, 1]], 'the oldest first, by its date and not its number');
    [newest, oldest, middle] = await three() as [number, number, number];
    await s.onto(null, drill, 1, { recordId: newest });
    assert.deepEqual(await left(), [[newest, 1], [oldest, 2], [middle, 2]], 'the named one, although it is the newest');
    [newest, oldest, middle] = await three() as [number, number, number];
    await s.onto(null, drill, 4, { recordId: newest });
    assert.deepEqual(await left(), [[middle, 2]], 'the named one and then the oldest');
    const [first, ...others] = await three(['05', '05', '05']) as [number, number, number];
    await s.onto(null, drill, 2);
    assert.deepEqual(await left(), others.map((id) => [id, 2]), `of the same moment the lowest number, ${first}`);
    s.sound();
});

test('released onto another shelf: the usual place stays, unless there is none or all pieces move', async (t) => {
    const s = checking(t);
    const drill = s.drill('Drill', 1), homeless = s.drill('Saw', 1, null), shelfB = s.shelf('Shelf B');
    await s.onto(s.returns, drill);
    await s.onto(shelfB, drill);
    assert.equal(s.place(drill), 'Shelf A');
    await s.onto(s.returns, drill);
    await s.onto(shelfB, drill, 1, { moveAll: true });
    assert.equal(s.place(drill), 'Shelf B');
    await s.onto(s.returns, homeless);
    assert.equal(s.place(homeless), null, 'a check place is no usual place');
    await s.onto(shelfB, homeless);
    assert.equal(s.place(homeless), 'Shelf B');
});

test('lost, found and written off in check: the mark stays, so a found piece is in check again', async (t) => {
    const s = checking(t);
    const drill = s.drill('Drill', 4);
    await s.onto(s.returns, drill, 2);
    const [id] = s.open(drill) as [number];
    s.fresh();
    await s.book((c) => markLost(c, id, null));
    assert.deepEqual([s.out(drill), s.counters(drill)], [[], { quantity: 4, checkedOut: 0, lost: 2 }]);
    assert.deepEqual(s.messages().find(([, name]) => name === 'lost')![2], { item: 'Drill', by: RETURNS, quantity: 2, check: 'Returns' });
    await s.book((c) => markFound(c, id, null));
    assert.deepEqual([s.out(drill), s.available(drill)], [[`${RETURNS} 2 @${s.returns}`], 2]);
    await s.book((c) => markLost(c, id, null));
    await s.book((c) => writeOff(c, id, null));
    assert.deepEqual([s.out(drill), s.counters(drill)], [[], { quantity: 2, checkedOut: 0, lost: 0 }]);
    s.sound();
});

test('a part of a kit put into check counts as back for the kit', async (t) => {
    const s = checking(t);
    const drill = s.drill('Drill', 1), saw = s.drill('Saw', 1);
    s.kitOut('Set', [drill, saw]);
    assert.deepEqual((await s.onto(s.returns, drill)).kitsBack, []);
    assert.deepEqual((await s.onto(s.returns, saw)).kitsBack.map((k) => k.name), ['Set']);
    s.sound();
});

test('a place that is gone: its marks count as one place, and are released as usual', async (t) => {
    const s = checking(t);
    const drill = s.drill('Drill', 4), second = s.checkPlace('Second look');
    await s.onto(s.returns, drill);
    await s.onto(second, drill, 1, { recordId: 0 });
    sql(s.file, 'UPDATE CheckRecords SET LocationId = NULL');
    await refuses(s, () => s.onto(null, drill, 3), 'Only 2 in check at -.');
    await s.onto(null, drill, 2);
    assert.deepEqual([s.out(drill), s.available(drill)], [[], 4]);
});

test('switched since the label was scanned: the list is refused as a whole, also with an ordinary shelf that is a check place now', async (t) => {
    const s = checking(t), shelf = s.shelf('Shelf B'), drill = s.drill('Drill', 1);
    await s.lend(drill, 'Anna', 1);
    const move = (locationId: number, check: boolean | null) => s.move(list([row(drill)], { locationId, check }));
    await refuses(s, () => move(shelf, true), "'Shelf B' is no longer a check place. Scan its label again.");
    await refuses(s, () => move(s.returns, false), "'Returns' is now a check place. Scan its label again.");
    assert.ok(!(await move(s.returns, false).catch((e: unknown) => e) instanceof RowRefused), 'no row is to blame');
    assert.deepEqual(s.out(drill), ['Anna 1']);
    const sent = list([row(drill)], { locationId: s.returns, check: true });
    const booked = await s.move(sent);
    assert.deepEqual(s.out(drill), [`${RETURNS} 1 @${s.returns}`]);
    // Booked before the switch and sent again: its answer, not the refusal
    await s.button(s.open(drill)[0]!);
    sql(s.file, 'DELETE FROM CheckPlaces');
    assert.deepEqual(await s.move(sent), booked);
    await s.lend(drill, 'Anna', 1);
    await move(shelf, false);
    await s.lend(drill, 'Anna', 1);
    await move(shelf, null);
    assert.deepEqual([s.out(drill), s.place(drill)], [[], 'Shelf B'], 'a script that does not say is booked by what the place is now');
    s.sound();
});

test('the same list sent twice is booked once, and a refused row saves nothing of the list', async (t) => {
    const s = checking(t);
    const drill = s.drill('Drill', 5), screws = s.consumable('Screws', 5), once = list([row(drill, 2)], { locationId: s.returns });
    assert.deepEqual(await s.move(once), await s.move(once));
    assert.equal(s.available(drill), 3);
    await refuses(s, () => s.move(list([row(drill), row(screws)], { locationId: s.returns })), 'Screws is a consumable. Only reusable items can go into check.');
});
