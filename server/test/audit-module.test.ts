// The module "Audit History" (src/modules/audit, #236) as an admin uses it on the Settings page: on by default, for an installation
// from before it too, unless somebody switched it off; the entry the history begins with, and the gap while it is off, which has a user
// on both ends. The check by hand is in test/audit-check-now.test.ts. What the recorder does with
// one write is in test/audit-record.test.ts, the module among the others in the tests module-*.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { checkHistory } from '../src/audit/check.ts';
import { lookForUpdate } from '../src/audit/updated.ts';
import type { Who } from '../src/audit/who.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { setSwitch } from '../src/lib/settings.ts';
import { bookStock } from '../src/stock/change.ts';
import { checkOut } from '../src/stock/records.ts';
import { rows, setting, sql } from './notify-helpers.ts';
import { settingsApp, type Ask } from './settings-helpers.ts';
import { ALEX as FIRST, NOW, SAM } from './signin-helpers.ts';
import { addItem } from './step7-helpers.ts';

const SWITCH = 'module.audit.enabled';
const ALEX: Who = { id: FIRST.id, username: FIRST.username, origin: 'page' };
const sam = { id: SAM.id, username: SAM.username, account: '2:1' };

interface Data { readonly name: string | null; readonly values?: object; readonly rows: readonly { readonly id: unknown; readonly old?: object; readonly new?: object }[] }

/** An installation, every other module on. stored: the switch of this one; undefined for none, null as it was switched off while it was off by default. */
function fixture(t: TestContext, stored?: string | null) {
    const s = settingsApp(t, { version: '1.0' }), access = dbAccess(s.file, '1.0');
    sql(s.file, 'DELETE FROM AppSettings WHERE Key = ?', SWITCH);
    if (stored !== undefined) setting(s.file, SWITCH, stored);
    const drill = addItem(s.file, 'Drill', { quantity: 9, type: 1 });
    return {
        ...s, access,
        toggle: async (enabled: boolean, ask: Ask = {}, key = 'audit'): Promise<string> =>
            decodeURIComponent((await s.ask('?handler=ToggleModule', { form: { key, enabled: String(enabled) }, ...ask })).headers.get('location')!),
        book: (): Promise<unknown> => bookStock(access, ALEX, (text) => text, () => NOW, (change) => checkOut(change, { itemId: drill, checkedOutBy: 'Sam', quantity: 1, notes: null }), { request: null, batch: false }),
        entries: () => rows(s.file, 'SELECT * FROM AuditEntries ORDER BY Id').map((e) => [e['Id'], e['Batch'], e['Username'], e['Origin'], e['Action'], e['EntityType'], e['EntityId']]),
        data: (id: number): Data => JSON.parse(String(rows(s.file, 'SELECT Data FROM AuditValues WHERE EntryId = ?', id)[0]!['Data'])) as Data,
        migrations: (): number => rows(s.file, 'SELECT Id FROM SchemaMigrations').length,
        /** The history has no fault, and this many entries. */
        sound: async (count: number): Promise<void> => {
            const { entries, fault } = await access.readPaged((db) => checkHistory(db, null));
            assert.deepEqual([entries, fault], [count, null]);
        },
    };
}

test('on by default: the first start begins the history, and a change before it does too', async (t) => {
    const s = fixture(t), start = (): Promise<void> => lookForUpdate(s.access, '1.0', () => assert.fail('a warning'));
    assert.match((await (await s.ask('?tab=modules')).text()).split('data-module="audit"')[1]!, /name="enabled" value="false"/);
    await start();
    await start();
    await s.book();
    assert.deepEqual(s.entries().map(([id, , user, origin, action]) => [id, user, origin, action]), [[1, null, 'server', 'HistoryStarted'], [2, 'alex', 'page', 'CheckOut']]);
    assert.deepEqual(s.data(1).values, { version: '1.0', migrations: s.migrations() });
    await s.sound(2);
    const quick = fixture(t);
    await quick.book();
    assert.deepEqual(quick.entries().map(([, batch, user, , action]) => [batch, user, action]), [[1, 'alex', 'HistoryStarted'], [1, 'alex', 'CheckOut']]);
    // Switched off, it stores "false"
    await quick.toggle(false);
    assert.equal(rows(quick.file, 'SELECT Value FROM AppSettings WHERE Key = ?', SWITCH)[0]!['Value'], 'false');
    await quick.book();
    assert.deepEqual(quick.entries().slice(2).map(([, , , , action, type]) => [action, type]), [['Created', 'AppSetting']]);
});

test('one that an admin switched off while the module was off by default stays off', async (t) => {
    for (const stored of [null, 'false']) {
        const s = fixture(t, stored);
        await lookForUpdate(s.access, '1.0', () => assert.fail('a warning'));
        await s.book();
        assert.deepEqual(s.entries(), [], String(stored));
        assert.match((await (await s.ask('?tab=modules')).text()).split('data-module="audit"')[1]!, /name="enabled" value="true"/);
    }
});

test('switched on by an admin, off by a second one, a booking while off, and on again', async (t) => {
    const s = fixture(t, null);
    const list = async (): Promise<string> => (await (await s.ask('?tab=modules')).text()).split('data-module="audit"')[1]!;
    assert.match(await list(), /name="enabled" value="true"/);
    await s.book();
    await lookForUpdate(s.access, '1.0', () => assert.fail('a warning'));
    assert.deepEqual(s.entries(), []);

    assert.equal(await s.toggle(true), '/Settings?tab=modules&success=Audit History module enabled.');
    assert.match(await list(), /name="enabled" value="false"/);
    const id = Number(rows(s.file, 'SELECT Id FROM AppSettings WHERE Key = ?', SWITCH)[0]!['Id']);
    const begun = [[1, 1, 'alex', 'page', 'HistoryStarted', 'Server', null], [2, 1, 'alex', 'page', 'Updated', 'AppSetting', id]];
    assert.deepEqual(s.entries(), begun);
    assert.deepEqual([s.data(1).name, s.data(1).rows, s.data(1).values], [null, [], { version: '1.0', migrations: s.migrations() }]);
    assert.deepEqual([s.data(2).name, s.data(2).rows[0]!.new], [SWITCH, { Value: 'true' }]);

    await s.book();
    assert.equal(await s.toggle(false, { user: sam, lang: 'de' }), '/Settings?tab=modules&success=Modul „Änderungsnachweis“ deaktiviert.');
    assert.equal(rows(s.file, 'SELECT Value FROM AppSettings WHERE Key = ?', SWITCH)[0]!['Value'], 'false');
    // The time between: nothing, whatever changes
    await s.book();
    await s.toggle(false, {}, 'jobs');
    await s.toggle(false);
    assert.equal(await s.toggle(true, { user: sam }), '/Settings?tab=modules&success=Audit History module enabled.');
    await s.book();
    const later = s.entries().slice(2);
    assert.deepEqual(later.map(([, , user, , action, type]) => [user, action, type]), [
        ['alex', 'CheckOut', 'InventoryItem'], ['sam', 'Updated', 'AppSetting'], ['sam', 'Updated', 'AppSetting'], ['alex', 'CheckOut', 'InventoryItem'],
    ], 'the entries stay, and on again is no new start');
    const [off, on] = [s.data(4).rows[0]!, s.data(5).rows[0]!];
    assert.deepEqual([off.old, on.new], [{ Value: 'true' }, { Value: 'true' }]);
    assert.deepEqual([off.new, on.old], [{ Value: 'false' }, { Value: 'false' }]);
    await s.sound(6);
});

test('only an admin can switch it, and one that is refused begins no history', async (t) => {
    const s = fixture(t, null);
    for (const roles of ['Manager', 'Staff', 'Viewer', null]) await s.ask('?handler=ToggleModule', { form: { key: 'audit', enabled: 'true' }, roles, user: sam });
    assert.deepEqual([s.entries(), rows(s.file, 'SELECT Value FROM AppSettings WHERE Key = ?', SWITCH)], [[], [{ Value: null }]]);
    await assert.rejects(s.access.write(ALEX, (db) => { setSwitch(db, SWITCH, true); throw new Error('no'); }), /^Error: no$/);
    assert.deepEqual(s.entries(), []);
    // On and off in one change is no history either
    await s.access.write(ALEX, (db) => { setSwitch(db, SWITCH, true); setSwitch(db, SWITCH, false); });
    assert.deepEqual(s.entries(), []);
});

test('two admins at the same time: one beginning', async (t) => {
    const s = fixture(t, null);
    await Promise.all([s.toggle(true), s.toggle(true, { user: sam })]);
    assert.deepEqual(s.entries().map(([, , , , action]) => action), ['HistoryStarted', 'Updated']);
    await s.sound(2);
});

test('the version that began the history is no update at the next start; the first real one names it and the new migrations', async (t) => {
    const s = fixture(t, null), start = (version: string): Promise<void> => lookForUpdate(s.access, version, () => assert.fail('a warning'));
    await s.toggle(true);
    await start('1.0');
    assert.equal(s.entries().length, 2, 'the same version, such as a restart for a setting');
    const count = s.migrations();
    sql(s.file, "INSERT INTO SchemaMigrations (Id, AppliedAt) VALUES ('v9999_next', '2026-01-01 00:00:00')");
    await start('1.1');
    await start('1.1');
    assert.deepEqual(s.entries().slice(2).map(([, , user, origin, action]) => [user, origin, action]), [[null, 'server', 'ServerUpdated']]);
    assert.deepEqual(s.data(3).values, { version: '1.1', before: '1.0', migrations: count + 1, added: ['v9999_next'] });
    // An update while the module is off is told at the first start after it is on again
    await s.toggle(false);
    await start('1.2');
    await s.toggle(true);
    await start('1.2');
    assert.deepEqual(s.data(6).values, { version: '1.2', before: '1.1', migrations: count + 1, added: [] });
    await s.sound(6);
});
