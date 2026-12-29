// What is agreed with the clients (#461, src/stock/services.ts and service-read.ts): added, changed and deleted with every refusal, where an entry
// stands on each day, what happens to it when its client is deleted, here or by an older release, and what a checkout that names one shows.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { SERVER } from '../src/audit/who.ts';
import { headedService, servicesName, shownServices } from '../src/modules/services/name.ts';
import { deleteClient } from '../src/stock/clients.ts';
import { anyService, listServices, serviceById, serviceJson, serviceNames, serviceState, usedNames } from '../src/stock/service-read.ts';
import { withServices, type Services } from './service-helpers.ts';
import { NOW_TEXT, rows, sql } from './stock-helpers.ts';
import { setting } from './step7-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

const GONE = 'This entry no longer exists.', NAMED = 'Checkouts belong to this entry, so it cannot be deleted. Give it an end date instead.';
const entries = (name: string, body: (s: Services, t: TestContext) => Promise<void>): Promise<void> => test(name, async (t) => {
    const s = withServices(t);
    await body(s, t);
    s.sound();
});

entries('added: trimmed, a blank field is none, the same name twice is allowed, and nobody is told', async (s) => {
    assert.deepEqual(await s.entry({ name: ' Managed updates ', number: '\tV-1 ', startsOn: '2026-01-01', endsOn: ' 2026-12-31', notes: ' by phone\nonly ' }),
        { id: 1, client: { id: 4, name: 'Ada Miller' }, name: 'Managed updates', number: 'V-1', startsOn: '2026-01-01', endsOn: '2026-12-31', notes: 'by phone\nonly' });
    await s.entry({ name: 'Managed updates', number: ' ', startsOn: '', endsOn: ' ', notes: '\t' });
    // One day is long enough, and the limits themselves are allowed
    await s.entry({ name: 'x'.repeat(100), number: 'y'.repeat(50), startsOn: '2028-02-29', endsOn: '2028-02-29' }, 5);
    assert.deepEqual(s.stored(), [[1, 4, 'Managed updates', 'V-1', '2026-01-01', '2026-12-31', 'by phone\nonly'], [2, 4, 'Managed updates', null, null, null, null],
        [3, 5, 'x'.repeat(100), 'y'.repeat(50), '2028-02-29', '2028-02-29', null]]);
    assert.deepEqual(rows(s.file, 'SELECT DISTINCT CreatedAt, UpdatedAt FROM ClientServices').map((r) => Object.values(r)), [[NOW_TEXT, NOW_TEXT]]);
    assert.deepEqual([s.logs(), s.messages()], [[], []]);
});

entries('what is missing or wrong is refused, when it is added and when it is changed', async (s) => {
    const { id } = await s.entry();
    for (const [wrong, text] of [
        [{ name: null }, 'Name is required.'], [{ name: ' \t' }, 'Name is required.'], [{ name: 'x'.repeat(101) }, 'The name can have at most 100 characters.'],
        [{ number: 'x'.repeat(51) }, 'The number can have at most 50 characters.'],
        [{ startsOn: '2026-02-30' }, 'This is not a valid date.'], [{ endsOn: 'soon' }, 'This is not a valid date.'], [{ endsOn: '2026-1-1' }, 'This is not a valid date.'], [{ startsOn: '2026-01-01T00:00' }, 'This is not a valid date.'],
        [{ startsOn: '2026-05-02', endsOn: '2026-05-01' }, 'The end is before the start.'],
    ] as const) {
        await s.refused(() => s.entry(wrong), text);
        await s.refused(() => s.change(id, wrong), text);
    }
    await s.refused(() => s.entry({}, null), 'Choose a client.');
    await s.refused(() => s.entry({}, 99), 'Client not found.');
    await s.refused(() => s.change(99), GONE);
    await s.refused(() => s.remove(99), GONE);
});

entries('the same request again adds nothing; without a request each one adds', async (s) => {
    const first = await s.entry({}, 4, 'one');
    assert.deepEqual(await s.entry({}, 4, 'one'), first);
    assert.equal((await s.entry({}, 4, 'two')).id, 2);
    await s.entry();
    await s.entry();
    assert.equal(s.stored().length, 4);
    await s.refused(() => s.entry({}, 4, ' '), 'The request has no valid id.');
});

entries('changed: every field but the client; the same again writes nothing; a name with markup, quotes or a formula stays as it is', async (s) => {
    const { id } = await s.entry({ number: 'V-1' });
    assert.deepEqual(await s.change(id, { name: '=1+1', number: 'Nr; "x"', startsOn: '2026-01-01', endsOn: '2027-01-01', notes: '<b>' }),
        { id, client: { id: 4, name: 'Ada Miller' }, name: '=1+1', number: 'Nr; "x"', startsOn: '2026-01-01', endsOn: '2027-01-01', notes: '<b>' });
    const updated = (): unknown => rows(s.file, 'SELECT UpdatedAt FROM ClientServices')[0]!['UpdatedAt'];
    sql(s.file, "UPDATE ClientServices SET UpdatedAt = 'before'");
    await s.change(id, { name: ' =1+1', number: 'Nr; "x" ', startsOn: '2026-01-01', endsOn: '2027-01-01', notes: '<b>' });
    assert.equal(updated(), 'before');
    await s.change(id);
    assert.deepEqual([s.stored(), updated()], [[[1, 4, 'Maintenance', null, null, null, null]], NOW_TEXT]);
});

entries('deleted only while no checkout names it, open or ended, of an item or of a kit', async (s) => {
    const drill = s.drill('Drill', 3), kit = s.kit('Kit', [[drill, 1]]), record = await s.out(drill);
    sql(s.file, "INSERT INTO KitCheckouts (KitItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost, NeedsReconciliation) VALUES (?, 'Ada Miller', 1, '2026-12-01 08:00:00', 0, 0)", kit);
    const byItem = (await s.entry()).id, byKit = (await s.entry()).id, free = (await s.entry()).id;
    s.link('CheckoutRecords', record, byItem);
    s.link('KitCheckouts', 1, byKit);
    for (const id of [byItem, byKit]) await s.refused(() => s.remove(id), NAMED);
    await s.back(record);
    sql(s.file, "UPDATE KitCheckouts SET CheckedInAt = '2026-12-02 08:00:00'");
    for (const id of [byItem, byKit]) await s.refused(() => s.remove(id), NAMED);
    await s.remove(free);
    await s.refused(() => s.remove(free), GONE);
    // It gets an end instead
    assert.equal((await s.change(byItem, { endsOn: '2026-12-14' })).endsOn, '2026-12-14');
    assert.deepEqual(s.stored().map(([id]) => id), [byItem, byKit]);
});

test('where an entry stands: the end is its last day, and it ends soon from 30 days before', () => {
    const on = (startsOn: string | null, endsOn: string | null, day: string): string => serviceState({ startsOn, endsOn }, day);
    assert.deepEqual(['2026-05-31', '2026-06-01', '2026-06-02'].map((day) => on('2026-06-01', null, day)), ['planned', 'active', 'active']);
    assert.deepEqual(['2026-11-30', '2026-12-01', '2026-12-30', '2026-12-31', '2027-01-01'].map((day) => on(null, '2026-12-31', day)), ['active', 'soon', 'soon', 'soon', 'ended']);
    // Over February of a leap year, and one that is short enough to end soon before it has begun
    assert.deepEqual([on(null, '2028-03-01', '2028-01-30'), on(null, '2028-03-01', '2028-01-31')], ['active', 'soon']);
    assert.deepEqual(['2026-06-01', '2026-06-02', '2026-06-05', '2026-06-06'].map((day) => on('2026-06-02', '2026-06-05', day)), ['planned', 'soon', 'soon', 'ended']);
    assert.equal(on(null, null, '2099-01-01'), 'active');
});

entries('read: the earliest end first and none last, then by client and name; the names used before once each', async (s) => {
    for (const [client, name, endsOn] of [[4, 'SLA', null], [5, 'Maintenance', null], [4, 'Maintenance', null], [4, 'Updates', '2027-01-01'], [5, 'Updates', '2026-01-01']] as const) await s.entry({ name, endsOn }, client);
    assert.deepEqual(s.read((db) => listServices(db)).map((e) => [e.client.name, e.name, e.endsOn]), [['Bea', 'Updates', '2026-01-01'], ['Ada Miller', 'Updates', '2027-01-01'],
        ['Bea', 'Maintenance', null], ['Ada Miller', 'Maintenance', null], ['Ada Miller', 'SLA', null]]);
    assert.deepEqual(s.read((db) => [listServices(db, 5).map((e) => e.id), listServices(db, 99), usedNames(db)]), [[5, 2], [], ['Maintenance', 'SLA', 'Updates']]);
});

for (const on of ['true', 'false']) entries(`a client is deleted with its entries, the module ${on === 'true' ? 'on' : 'off'}; its checkout keeps an Id that shows nowhere`, async (s) => {
    const drill = s.drill('Drill', 2), record = await s.out(drill), mine = (await s.entry()).id, other = (await s.entry({}, 5)).id;
    s.link('CheckoutRecords', record, mine);
    setting(s.file, 'module.services.enabled', on);
    await s.book((c) => deleteClient(c, 4));
    setting(s.file, 'module.services.enabled', 'true');
    assert.deepEqual([s.stored().map(([id]) => id), Number(s.recordsOf(drill)[0]!['ServiceId'])], [[other], mine]);
    s.read((db) => assert.deepEqual([serviceById(db, mine), serviceJson(db)({ serviceId: mine })], [null, {}]));
    // No later entry gets its Id
    assert.equal((await s.entry({}, 5)).id, other + 1);
});

entries('an entry whose client an older release deleted is never shown, and the next write deletes it', async (s) => {
    const left = async (): Promise<number> => {
        const { id } = await s.entry({ name: 'Left' }, 5);
        // As that release does it on PostgreSQL, where the table names no client
        sql(s.file, 'UPDATE ClientServices SET ClientId = 77 WHERE Id = ?', id);
        return id;
    };
    const kept = (await s.entry()).id;
    for (const write of [() => s.entry(), () => s.change(kept, { number: String(s.stored().length) }), async () => s.remove((await s.entry()).id), () => s.book((c) => deleteClient(c, 5))]) {
        const id = await left();
        s.read((db) => assert.deepEqual([serviceById(db, id), listServices(db).some((e) => e.id === id), serviceNames(db).has(id), usedNames(db)], [null, false, false, ['Maintenance']]));
        await s.refused(() => s.change(id), GONE);
        await write();
        assert.equal(s.stored().some(([one]) => one === id), false);
    }
    await s.access.write(SERVER, (db) => db.prepare('DELETE FROM ClientServices').run());
    assert.equal(s.read(anyService), false);
});

entries('what a checkout shows of its entry: nothing without one, for an Id that leads nowhere, and while the module is off', async (s) => {
    const { id } = await s.entry({ name: 'SLA' }), shown = (): unknown[] => s.read((db) => [null, id, 99].map((serviceId) => serviceJson(db)({ serviceId })));
    assert.deepEqual(shown(), [{}, { service: { id, name: 'SLA' } }, {}]);
    setting(s.file, 'module.services.enabled', 'false');
    assert.deepEqual([shown(), s.read(serviceNames).size], [[{}, {}, {}], 0]);
});

entries('what the module is called: a chosen name in every language and for one too, else that of the app', async (s) => {
    const shown = (lang: string): unknown => shownServices(repositoryTexts().translator(lang), s.read(servicesName));
    assert.deepEqual([shown('en'), shown('de')], [{ all: 'Contracts', one: 'Contract' }, { all: 'Verträge', one: 'Vertrag' }]);
    setting(s.file, 'module.services.name', ' Sub Services ');
    for (const lang of ['en', 'de']) assert.deepEqual(shown(lang), { all: 'Sub Services', one: 'Sub Services' });
    assert.deepEqual([headedService(''), headedService('=1+1')], ['Contract', '=1+1']);
    setting(s.file, 'module.services.enabled', 'false');
    assert.equal(shown('en'), null);
});
