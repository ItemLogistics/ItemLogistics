// A prepared order itself (#454, src/stock/orders.ts): made, changed, ready, and where it is named: the client and the location that go, the
// activity log, the history. What is in one: order-add.test.ts, order-book.test.ts.
import assert from 'node:assert/strict';
import { shownDetails } from '../src/activity/text.ts';
import { deleteClient } from '../src/stock/clients.ts';
import { deleteItem } from '../src/stock/item-delete.ts';
import { deleteLocation, locationRows, renameLocation } from '../src/stock/locations.ts';
import { createOrder } from '../src/stock/orders.ts';
import { input, line, REVIEW, withOrders, type Orders } from './order-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { NOW_TEXT, rows, sql } from './stock-helpers.ts';
import { accessTo } from './any-db.ts';
import { dashboardSummary } from '../src/modules/dashboard/summary.ts';
import { repositoryTexts } from './texts-helpers.ts';

const NOTHING = { goneClient: null, handedOverAt: null, readyAt: null, readyBy: null, endedAt: null, endedBy: null, outcome: null };
const atPlaces = (s: Orders): unknown[] => s.read((db) => locationRows(db, 'en')).filter((l) => l.orders > 0).map((l) => [l.name, l.orders]);

withOrders('made with everything, or with a name and a day alone; a number scanned as the name stands for its client', async (s) => {
    s.client(5, 'C-5', 'Anna', 'Miller');
    const shelf = s.shelf('Handover');
    const full = await s.make({ clientId: 5, forName: null, wanted: '  two drills\nand a saw ', jobNumber: ' J-7 ', locationId: shelf });
    assert.deepEqual(s.order(full), { id: full, client: { id: 5, name: 'Anna Miller' }, forName: 'Anna Miller', wanted: 'two drills\nand a saw', jobNumber: 'J-7',
        location: { id: shelf, name: 'Handover' }, reviewOn: REVIEW, createdAt: NOW_TEXT, createdBy: 'alex', ...NOTHING });
    const short = await s.make({ forName: ' Workshop ', wanted: ' ', jobNumber: '' });
    assert.deepEqual(s.order(short), { id: short, client: null, forName: 'Workshop', wanted: null, jobNumber: null, location: null, reviewOn: REVIEW, createdAt: NOW_TEXT, createdBy: 'alex', ...NOTHING });
    assert.deepEqual(s.order(await s.make({ forName: 'c-5' })).client, { id: 5, name: 'Anna Miller' });
    assert.deepEqual([s.lines(full), s.messages()], [[], []], 'nothing in it, and nobody is told');
});

withOrders('what is missing or wrong is refused, when it is made and when it is changed', async (s) => {
    const id = await s.make();
    s.fresh();
    for (const [wrong, text] of [
        [{ forName: null }, 'Enter who gets the prepared order.'], [{ forName: '  ' }, 'Enter who gets the prepared order.'], [{ clientId: 99 }, 'Client not found.'],
        [{ locationId: 99 }, 'This location no longer exists.'], [{ reviewOn: null }, 'Enter the day of the review.'], [{ reviewOn: ' ' }, 'Enter the day of the review.'],
        [{ reviewOn: '2027-02-30' }, 'The day of the review is not a valid date.'], [{ reviewOn: 'soon' }, 'The day of the review is not a valid date.'],
    ] as const) {
        await s.refused(() => s.make(wrong), text);
        await s.refused(() => s.change(id, wrong), text);
    }
    for (const wrong of [null, '', ' ', 'x'.repeat(101)]) await s.refused(() => s.book((c) => createOrder(c, wrong, input())), 'The request has no valid id.');
    await s.refused(() => s.change(99, {}), 'Prepared order not found.');
    await s.refused(() => s.ready(99), 'Prepared order not found.');
    // A job number is tidied and cut, as at a checkout
    assert.equal(s.order(await s.make({ jobNumber: 'J'.repeat(60) })).jobNumber, 'J'.repeat(50));
});

withOrders('changed while it is open: every field, and what is in it stays; the same again writes nothing', async (s) => {
    s.client(5, null, 'Anna', null);
    const drill = s.drill(), shelf = s.shelf('Handover'), id = await s.make();
    await s.aside(id, drill, 3);
    await s.ready(id);
    s.fresh();
    await s.change(id, { clientId: 5, forName: 'Anna', wanted: 'more', jobNumber: 'J-1', locationId: shelf, reviewOn: '2027-03-01' });
    const { client, wanted, jobNumber, location, reviewOn, readyBy } = s.order(id);
    assert.deepEqual([client?.id, wanted, jobNumber, location?.name, reviewOn, readyBy], [5, 'more', 'J-1', 'Handover', '2027-03-01', 'alex']);
    assert.deepEqual([s.has(id), s.details()], [['3x Drill'], [`'Prepared order ${id}' changed`]]);
    await s.change(id, { clientId: 5, forName: 'Anna', wanted: 'more ', jobNumber: 'J-1', locationId: shelf, reviewOn: '2027-03-01' });
    assert.equal(s.logs().length, 1);
    await s.cancel(id);
    await s.refused(() => s.change(id, {}), 'This prepared order was already cancelled.');
    await s.refused(() => s.ready(id, false), 'This prepared order was already cancelled.');
});

withOrders('ready: since when and by whom; something put back takes it away, something set aside does not', async (s) => {
    const drill = s.drill(), id = await s.make();
    await s.ready(id);
    await s.ready(id);
    assert.deepEqual([s.order(id).readyAt, s.order(id).readyBy], [NOW_TEXT, 'alex']);
    await s.aside(id, drill, 2);
    assert.equal(s.order(id).readyAt, NOW_TEXT);
    await s.putBack(id, line(drill));
    assert.deepEqual([s.order(id).readyAt, s.order(id).readyBy], [null, null]);
    await s.ready(id);
    await s.ready(id, false);
    assert.equal(s.order(id).readyAt, null);
    assert.deepEqual(s.logs().filter((l) => l['Action'] === 'OrderReady').map((l) => l['Details']),
        [`'Prepared order ${id}' is ready to hand over`, `'Prepared order ${id}' is ready to hand over`, `'Prepared order ${id}' is in preparation again`]);
});

withOrders('the same request again: one order, one change, the same answer; the id of another booking is refused', async (s) => {
    const make = (id: string) => s.book((c) => createOrder(c, id, input())), first = await make('same');
    assert.deepEqual([await make('same'), rows(s.file, 'SELECT Id FROM PreparedOrders').length], [first, 1]);
    const drill = s.drill();
    await s.refused(() => s.aside(first.id, drill, 1, null, { requestId: 'same' }), 'The request has no valid id.');
    await s.aside(first.id, drill, 1, null, { requestId: 'other' });
    await s.refused(() => make('other'), 'The request has no valid id.');
    await s.refused(() => s.move(list([row(drill)], { requestId: 'other', locationId: s.returns })), 'The request has no valid id.');
    await s.move(list([row(drill)], { requestId: 'list', locationId: s.returns }));
    await s.refused(() => make('list'), 'The request has no valid id.');
    // Another account can use the same id
    const other = { id: 2, username: 'sam', origin: 'page' } as const;
    assert.notEqual((await s.book((c) => createOrder(c, 'same', input()), { actor: other })).id, first.id);
});

const recorded = (s: Orders): void => sql(s.file, "INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.audit.enabled', 'true', '2026-01-01 00:00:00')");
/** Everything the audit history holds, with the values of its entries. */
const history = (s: Orders): string => JSON.stringify([rows(s.file, 'SELECT * FROM AuditEntries'), rows(s.file, 'SELECT * FROM AuditValues')]).replaceAll('\\', '');

withOrders('the client is deleted: every order keeps the name; no line of the log about an order has it, and the history never, also after the hand over', async (s) => {
    s.client(5, 'C-5', 'Zacharias', 'Quill');
    recorded(s);
    const drill = s.drill(), glue = s.consumable('Glue', 10), open = await s.make({ clientId: 5, forName: null, wanted: 'For Zacharias' }), ended = await s.make({ clientId: 5, forName: null });
    await s.aside(open, drill, 2);
    await s.aside(open, glue, 3);
    await s.change(open, { clientId: 5, forName: 'Zacharias Quill', wanted: 'For Zacharias Q.' });
    await s.ready(open);
    await s.cancel(ended);
    assert.doesNotMatch(JSON.stringify(s.logs()) + history(s), /Zacharias|Quill/);
    await s.book((c) => deleteClient(c, 5));
    for (const id of [open, ended]) assert.deepEqual([s.order(id).client, s.order(id).goneClient, s.order(id).forName], [null, 5, 'Zacharias Quill']);
    assert.deepEqual(s.has(open), ['2x Drill', '3x Glue']);
    // Another field changed since: the name was not typed by that
    await s.change(open, { forName: 'Zacharias Quill', jobNumber: 'J-9' });
    assert.deepEqual([s.order(open).goneClient, s.order(open).jobNumber], [5, 'J-9']);
    await s.hand(open, [line(drill), line(glue)]);
    await s.hand(open);
    assert.deepEqual([s.holders(drill), s.recordsOf(drill).at(-1)!['ClientId']], [['Zacharias Quill: 1', 'Zacharias Quill: 1'], null], 'and goes to that name');
    assert.deepEqual(s.movements().map((m) => [m['UsedBy'], m['ClientId'], m['Quantity']]), [['Zacharias Quill', 5, 1], ['Zacharias Quill', 5, 2]], 'a movement keeps the Id, as those from before');
    assert.match(history(s), /"CheckedOutBy":"set/, 'the history says that there is one');
    assert.match(history(s), /"CheckedOutBy":"Prepared order 1","Quantity":1,"CheckedOutAt/, 'and still which part left the order');
    // What is deleted later brings nothing back
    await s.back(Number(s.recordsOf(drill).at(-1)!['Id']));
    await s.back(Number(s.recordsOf(drill).at(-2)!['Id']));
    for (const item of [drill, glue]) await s.book((c) => deleteItem(c, item));
    assert.doesNotMatch(history(s), /Zacharias|Quill/);
    assert.doesNotMatch(JSON.stringify(s.logs().filter((l) => l['EntityType'] === 'PreparedOrder' || ['SetAside', 'PutBack', 'HandedOver', 'Consume'].includes(String(l['Action'])))), /Zacharias|Quill/);
});

withOrders('a name that was typed is in the history of the hand over, as with every checkout; one typed in place of a deleted client too', async (s) => {
    s.client(5, 'C-5', 'Zacharias', 'Quill');
    recorded(s);
    const drill = s.drill(), glue = s.consumable('Glue', 10), typed = await s.make({ forName: 'Workshop' }), other = await s.make({ clientId: 5, forName: null });
    for (const id of [typed, other]) await s.aside(id, drill);
    await s.aside(typed, glue);
    await s.book((c) => deleteClient(c, 5));
    await s.hand(typed);
    assert.match(history(s), /"CheckedOutBy":"Workshop/);
    assert.match(history(s), /"UsedBy":"Workshop/);
    await s.change(other, { forName: 'Night shift' });
    assert.equal(s.order(other).goneClient, null);
    await s.hand(other);
    assert.match(history(s), /"CheckedOutBy":"Night shift/);
    assert.doesNotMatch(history(s), /Zacharias|Quill/);
});

withOrders('its location renamed: it stands there; put together: it goes along; deleted: nowhere, and the form has to know how many are open', async (s) => {
    const shelf = s.shelf('Box 1'), other = s.shelf('Box 2'), [a, b, ended] = [await s.make({ locationId: shelf }), await s.make({ locationId: shelf }), await s.make({ locationId: shelf })];
    await s.cancel(ended);
    assert.deepEqual(atPlaces(s), [['Box 1', 2]]);
    await s.book((c) => renameLocation(c, shelf, 'Box 9', null));
    assert.deepEqual([atPlaces(s), s.order(a).location], [[['Box 9', 2]], { id: shelf, name: 'Box 9' }]);
    await s.book((c) => renameLocation(c, shelf, 'Box 2', other));
    assert.deepEqual([atPlaces(s), s.order(ended).location?.name], [[['Box 2', 2]], 'Box 2']);
    const why = "Location 'Box 2' was not removed. The prepared orders there have changed in the meantime.";
    for (const known of [undefined, 1, 3]) await s.refused(() => s.book((c) => deleteLocation(c, other, 0, 0, 0, 0, known)), why);
    await s.book((c) => deleteLocation(c, other, 0, 0, 0, 0, 2));
    assert.deepEqual([a, b, ended].map((id) => rows(s.file, 'SELECT LocationId FROM PreparedOrders WHERE Id = ?', id)[0]!['LocationId']), [null, null, null]);
    assert.deepEqual([atPlaces(s), s.order(a).location], [[], null]);
});

withOrders('a client and a location that an older release deleted count as none', async (s) => {
    s.client(5, null, 'Zacharias', null);
    recorded(s);
    const shelf = s.shelf('Box 1'), drill = s.drill(), id = await s.make({ clientId: 5, forName: null, locationId: shelf });
    await s.aside(id, drill);
    sql(s.file, 'DELETE FROM Clients WHERE Id = 5');
    sql(s.file, 'DELETE FROM Locations WHERE Id = ?', shelf);
    assert.deepEqual([s.order(id).client, s.order(id).forName, s.order(id).location], [null, 'Zacharias', null]);
    await s.hand(id);
    assert.deepEqual([s.holders(drill), rows(s.file, 'SELECT ClientId FROM CheckoutRecords ORDER BY Id DESC LIMIT 1')[0]!['ClientId']], [['Zacharias: 1'], null]);
    assert.doesNotMatch(history(s), /Zacharias/);
    sql(s.file, 'UPDATE PreparedOrders SET LocationId = NULL');
});

withOrders('the lines of the activity log, in English as they are stored and in German', async (s) => {
    const drill = s.drill(), glue = s.consumable('Glue', 5), a = s.add(drill, 'A'), id = await s.make(), gone = await s.make();
    await s.aside(id, drill, 2);
    await s.aside(id, drill, 1, a);
    await s.aside(id, glue, 3);
    await s.putBack(id, line(drill));
    await s.hand(id);
    await s.cancel(gone);
    const t = repositoryTexts().translator('de'), P = `Prepared order ${id}`, B = `Bereitstellung ${id}`;
    const said = s.logs().filter((l) => ['SetAside', 'PutBack', 'HandedOver'].includes(String(l['Action'])) || String(l['Action']).startsWith('Order'));
    assert.deepEqual(said.map((l) => [l['Action'], l['EntityType'], l['Details'], shownDetails(t, String(l['Action']), String(l['Details']))]), [
        ['OrderCreated', 'PreparedOrder', `'${P}' created`, `„${B}“ angelegt`], ['OrderCreated', 'PreparedOrder', `'Prepared order ${gone}' created`, `„Bereitstellung ${gone}“ angelegt`],
        ['SetAside', 'InventoryItem', `2x 'Drill' set aside in '${P}'`, `2x „Drill“ in „${B}“ bereitgelegt`],
        ['SetAside', 'InventoryItem', `1x 'Drill (S/N A)' set aside in '${P}'`, `1x „Drill (S/N A)“ in „${B}“ bereitgelegt`],
        ['SetAside', 'InventoryItem', `3x 'Glue' set aside in '${P}'`, `3x „Glue“ in „${B}“ bereitgelegt`],
        ['PutBack', 'InventoryItem', `1x 'Drill' put back from '${P}'`, `1x „Drill“ aus „${B}“ zurückgelegt`],
        ['HandedOver', 'InventoryItem', `1x 'Drill' handed over from '${P}'`, `1x „Drill“ aus „${B}“ übergeben`],
        ['HandedOver', 'InventoryItem', `1x 'Drill (S/N A)' handed over from '${P}'`, `1x „Drill (S/N A)“ aus „${B}“ übergeben`],
        ['HandedOver', 'InventoryItem', `3x 'Glue' handed over from '${P}'`, `3x „Glue“ aus „${B}“ übergeben`],
        ['OrderEnded', 'PreparedOrder', `'${P}' handed over`, `„${B}“ übergeben`], ['OrderEnded', 'PreparedOrder', `'Prepared order ${gone}' cancelled`, `„Bereitstellung ${gone}“ storniert`],
    ]);
    assert.ok(await dashboardSummary(accessTo(s.file), { now: Date.UTC(2026, 11, 20, 12), zone: 'UTC', hosted: false, maintenance: true, unknown: '-' }), 'and the dashboard reads them');
});
