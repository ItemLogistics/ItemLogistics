// The conditions of pieces (#455) as a visitor sees them: the tab of the settings with its forms, the route that sets one, for each role, and
// where a condition is shown. While the list is empty every page and every answer is what it was without it, the tab and the guide apart.
// The rules: stock-conditions.test.ts. The reports: conditions-reports.test.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { accessTo, type At } from './any-db.ts';
import { machines } from './machine-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { settingsApp } from './settings-helpers.ts';
import { answer, JSON_TYPE, justSent, NOW, rows, setting, sql, stepApp } from './step7-helpers.ts';

const KEY = 'conditions-'.padEnd(43, 'k'), HOSTILE = `<img src=x onerror=alert(1)>"'&`, ESCAPED = '&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;';
const USER = { [USER_HEADER]: Buffer.from(JSON.stringify({ id: 1, username: 'alex', account: '1:1' })).toString('base64url') };
/** Each answer has tokens of its own. */
const TOKENS = /(?<=")[\w-]{60,}(?=")/g;
const ROLES = ['Admin', 'Manager', 'Staff', 'Viewer'] as const;

const label = (location: number): string => `LOC${String(location).padStart(5, '0')}`;

/** What a visitor gets of any page or route. */
const visit = (file: At) => {
    const app = createApp(KEY, texts, () => undefined, { assets, db: accessTo(file), now: () => NOW });
    return async (path: string, { lang = 'en', roles = 'Admin' } = {}): Promise<string> => {
        const headers = { [KEY_HEADER]: KEY, [CULTURE_HEADER]: lang, [ROLES_HEADER]: roles, ...justSent(), ...USER, [SHELL_HEADER]: encodeShell(shell({ user: {}, path: path.split('?')[0]!, returnUrl: encodeURIComponent(path) })) };
        const res = await app.request(new Request(`http://node${path}`, { headers }));
        return `${res.status} ${(await res.text()).replace(TOKENS, '')}`;
    };
};

test('the settings: empty with examples, each condition with its pieces, no markup from a name, and the forms with what they say', async (t) => {
    const s = settingsApp(t), page = async (lang = 'en'): Promise<string> => (await s.ask('?tab=conditions', { lang })).text();
    const post = async (handler: string, form: Record<string, string>, roles = 'Manager', lang = 'en'): Promise<unknown[]> => {
        const to = new URL((await s.ask(`?handler=${handler}`, { form, roles, lang })).headers.get('location') ?? '/none', 'http://node');
        return [to.pathname, ...to.searchParams.entries().map(([key, value]) => `${key}=${value}`)];
    };
    assert.match(await page(), /No conditions yet\. Add one, such as &quot;Broken&quot; or &quot;Test device&quot;/);
    assert.match(await page('de'), /„Defekt“ oder „Testgerät“/);
    assert.equal(rows(s.file, 'SELECT count(*) AS n FROM Conditions')[0]!['n'], 0, 'nothing is there by itself');

    assert.deepEqual(await post('AddCondition', { name: ' Broken ' }), ['/Settings', 'tab=conditions', "success=Condition 'Broken' created."]);
    assert.deepEqual(await post('AddCondition', { name: 'broken' }, 'Admin', 'de'), ['/Settings', 'tab=conditions', 'error=Den Zustand „broken“ gibt es bereits.']);
    assert.deepEqual(await post('AddCondition', { name: '' }), ['/Settings', 'tab=conditions', 'error=Condition name is required.']);
    assert.deepEqual(await post('AddCondition', { name: 'x'.repeat(601) }), ['/Settings', 'tab=conditions', 'error=A condition name can have at most 600 characters.']);
    await post('AddCondition', { name: HOSTILE });
    const [broken, hostile] = rows(s.file, 'SELECT Id FROM Conditions ORDER BY Id').map((r) => String(r['Id'])) as [string, string];
    // Two pieces, one of them removed
    sql(s.file, 'DELETE FROM InventoryItems');
    sql(s.file, `INSERT INTO InventoryItems (Id, Name, Quantity, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, CreatedAt, UpdatedAt, CreatedByUserId, ItemType)
        VALUES (1, 'Drill', 3, 0, 0, 0, 0, '2026-01-01 00:00:00', '2026-01-01 00:00:00', 1, 1)`);
    for (const [serial, retired] of [['A', null], ['B', '2026-01-01 00:00:00']]) sql(s.file, `INSERT INTO ItemUnits (InventoryItemId, SerialNumber, SerialKey, CreatedAt, RetiredAt, ConditionId)
        VALUES (1, ?, ?, '2026-01-01 00:00:00', ?, ?)`, serial!, serial!, retired!, Number(broken));
    const text = await page();
    assert.ok(!text.includes('<img src=x') && text.includes(`data-name="${ESCAPED}"`));
    assert.match(text, /data-name="Broken" data-pieces="1" data-retired="1"/, 'the question before deleting knows how many, and how many are gone');
    assert.match(text, /data-condition>[^]*?Broken[^]*?<td class="text-end">1<\/td>/, 'the list counts those that are there');
    assert.deepEqual(await post('EditCondition', { conditionId: broken, name: 'Defective' }), ['/Settings', 'tab=conditions', 'success=Condition updated.']);
    assert.deepEqual(await post('EditCondition', { conditionId: '99', name: 'New' }), ['/Settings', 'tab=conditions', 'error=This condition no longer exists.']);
    assert.deepEqual(await post('EditCondition', { name: 'New' }), ['/Settings', 'tab=conditions', 'error=This condition no longer exists.']);
    assert.deepEqual(await post('DeleteCondition', {}), ['/Settings', 'tab=conditions', 'error=This condition no longer exists.']);
    assert.deepEqual(await post('DeleteCondition', { conditionId: broken }, 'Admin', 'de'), ['/Settings', 'tab=conditions', 'success=Zustand gelöscht.']);
    assert.deepEqual(rows(s.file, 'SELECT ConditionId FROM ItemUnits').map((r) => r['ConditionId']), [null, null]);
    // Nobody else keeps the list
    for (const [handler, form] of [['AddCondition', { name: 'Mine' }], ['EditCondition', { conditionId: hostile, name: 'Mine' }], ['DeleteCondition', { conditionId: hostile }]] as const)
        for (const roles of ['Staff', 'Viewer']) assert.deepEqual(await post(handler, form, roles), [roles === 'Viewer' ? '/Auth/Login' : '/none'], `${handler} ${roles}`);
    assert.deepEqual(rows(s.file, 'SELECT Name FROM Conditions').map((r) => r['Name']), [HOSTILE]);
    assert.ok(!(await (await s.ask('?tab=conditions', { roles: 'Viewer' })).text()).includes('addConditionModal'));
});

test('the route: Admin, Manager and Staff set, change and clear; a request that does not say what is refused, and a Viewer', async (t) => {
    const s = machines(t), drill = s.drill('Drill', 3), a = s.add(drill, 'A'), gone = s.add(drill, 'OLD', { RetiredAt: '2026-12-01 08:00:00' }), { call } = stepApp(s.file);
    const post = async (body: unknown, roles: string | null = 'Staff', culture = 'en') => answer(await call('/api/inventory/units/condition', { method: 'POST', body, roles, culture, headers: USER }));
    const now = (): unknown => rows(s.file, 'SELECT ConditionId FROM ItemUnits WHERE Id = ?', a)[0]!['ConditionId'];
    for (const [culture, text] of [['en', 'This condition no longer exists.'], ['de', 'Diesen Zustand gibt es nicht mehr.']] as const)
        assert.deepEqual(await post({ id: a, conditionId: 1 }, 'Admin', culture), [400, 'text/plain', text], 'there is none yet');
    assert.deepEqual(await post({ id: a, conditionId: null }), [200, JSON_TYPE, `{"id":${a},"condition":null}`]);
    sql(s.file, 'INSERT INTO Conditions (Id, Name) VALUES (1, ?), (2, ?)', 'Broken', 'Nr; "x"');
    for (const roles of ['Admin', 'Manager', 'Staff']) {
        assert.deepEqual(await post({ id: a, conditionId: 1 }, roles), [200, JSON_TYPE, `{"id":${a},"condition":{"id":1,"name":"Broken","color":null}}`], roles);
        assert.deepEqual(JSON.parse((await post({ id: a, conditionId: 2 }, roles))[2]), { id: a, condition: { id: 2, name: 'Nr; "x"', color: null } }, roles);
        assert.deepEqual(await post({ id: a, conditionId: null }, roles), [200, JSON_TYPE, `{"id":${a},"condition":null}`], roles);
    }
    await post({ id: a, conditionId: 1 });
    assert.deepEqual(await post({ id: a, conditionId: null }, 'Viewer'), [403, null, '']);
    assert.equal((await post({ id: a, conditionId: null }, null))[0], 403, 'nobody is signed in');
    for (const bad of [{ id: a }, { conditionId: 1 }, { id: a, conditionId: 'x' }, { id: a, conditionId: 1.5 }, { id: a, conditionId: 99 }, { id: gone, conditionId: 1 }, { id: 999, conditionId: 1 }]) assert.equal((await post(bad))[0], 400, JSON.stringify(bad));
    assert.equal(now(), 1);
});

test('shown to everybody who sees the serial number: a scan, the card, the pieces of an item, those at a location; not to the public', async (t) => {
    const s = machines(t), drill = s.drill('Drill', 4), shelf = s.shelf('Shelf B'), [a, b, c] = ['A', 'B', 'C'].map((serial) => s.add(drill, serial)) as [number, number, number], get = visit(s.file);
    s.shelf('Shelf A');
    setting(s.file, 'public_view_enabled', 'true');
    sql(s.file, 'UPDATE InventoryItems SET IsPublic = 1 WHERE Id = ?', drill);
    await s.place(drill, b, shelf);
    await s.move(list([row(drill, 1, { unitId: c })], { locationId: s.returns }));
    sql(s.file, 'INSERT INTO Conditions (Id, Name, Color) VALUES (1, ?, ?), (2, ?, NULL)', 'Broken', '#dc3545', HOSTILE);
    sql(s.file, 'UPDATE ItemUnits SET ConditionId = 1 WHERE Id <> ?', a);
    const json = async (path: string, roles: string): Promise<any> => JSON.parse((await get(path, { roles })).slice(4)); // eslint-disable-line
    const BROKEN = { id: 1, name: 'Broken', color: '#dc3545' }, CHOICES = [{ id: 2, name: HOSTILE, color: null }, BROKEN];
    for (const roles of ROLES) {
        const units = await json(`/api/inventory/units/${drill}`, roles);
        assert.deepEqual([units.pieces.map((u: { condition: unknown }) => u.condition), units.conditions], [[null, BROKEN, BROKEN], CHOICES], roles);
        const { unit } = await json(`/api/inventory/status/${drill}?unit=${b}`, roles);
        assert.deepEqual([unit.condition, unit.conditions], [BROKEN, CHOICES], roles);
        const scanned = await json('/api/scan?code=B', roles);
        assert.deepEqual(scanned.items[0].unit.condition, BROKEN, `${roles} scan`);
        const at = await json(`/api/scan?code=${label(shelf)}`, roles), check = await json(`/api/scan?code=${label(s.returns)}`, roles);
        assert.match(JSON.stringify(at.location), /"serialNumber":"B","condition":\{"id":1,"name":"Broken","color":"#dc3545"\}/, `${roles} shelf`);
        assert.match(JSON.stringify(check.location), /"serialNumber":"C","condition":\{"id":1,"name":"Broken","color":"#dc3545"\}/, `${roles} check place`);
    }
    // The page of the public, the search by its name, and the answers of what does not say it
    assert.doesNotMatch(await get('/Public'), /Broken/);
    assert.deepEqual((await json('/api/inventory/search?q=Broken', 'Admin')).length ?? 0, 0, 'a piece is not found by its condition');
    for (const path of ['/api/inventory/available', '/api/local/status', `/api/inventory/item/${drill}`]) assert.doesNotMatch(await get(path), /Broken/, path);
    assert.match(await get('/Inventory'), /href="\/Inventory\?state=cond"[^>]*>(<i[^>]*><\/i>)?With a condition 1</);
});

test('with an empty list every page, answer and file is as before, but for the tab of the settings and the guide; and again once the last one is deleted', async (t) => {
    const s = machines(t), drill = s.drill('Drill', 4), a = s.add(drill, 'A'), b = s.add(drill, 'B'), get = visit(s.file);
    await s.out(drill, a, { by: 'Bob' });
    await s.lose(await s.out(drill, b, { by: 'Kim' }));
    const paths = ['/', '/Inventory', '/Terminal', '/Clients', '/Account', '/Public', '/Reports', ...['stock', 'inventory', 'lost', 'checkout', 'barcodes', 'pieces', 'activity'].map((tab) => `/Reports?tab=${tab}`), '/Reports?tab=lost&show=writtenoff',
        ...['ExportLostCsv', 'ExportCheckoutsCsv', 'ExportPiecesCsv', 'ExportCsv&tab=stock'].map((handler) => `/Reports?handler=${handler}`), `/api/inventory/units/${drill}`, `/api/inventory/status/${drill}`,
        `/api/inventory/status/${drill}?unit=${a}`, `/api/inventory/item/${drill}`, '/api/inventory/available', '/api/inventory/search?q=Drill', '/api/scan?code=A', '/api/scan?code=B', `/api/scan?code=${label(s.returns)}`, '/api/inventory/form-data',
        '/Settings?tab=tags', '/Settings?tab=locations'];
    for (const modules of ['false', 'true']) {
        for (const key of ['reports', 'asset-number', 'labels']) {
            rows(s.file, 'DELETE FROM AppSettings WHERE "Key" = ? RETURNING Id', `module.${key}.enabled`);
            setting(s.file, `module.${key}.enabled`, key === 'reports' ? 'true' : modules);
        }
        const all = async (): Promise<string[]> => Promise.all(paths.flatMap((path) => ROLES.map((roles) => get(path, { roles }))));
        const before = await all();
        for (const [i, text] of before.entries()) {
            const path = paths[Math.floor(i / ROLES.length)]!;
            // The link to the new tab is all there is of it. The names of the scripts' versions and the texts for the scripts are no content
            const said = text.replace(/<(a|option) [^>]*"\/Settings\?tab=conditions"[^]*?<\/\1>/g, '').replace(/<script[^]*?<\/script>/g, '');
            assert.deepEqual(said.match(/.{0,80}condition.{0,80}/gi), null, `${path} ${ROLES[i % ROLES.length]}`);
        }
        assert.equal((await get('/Reports?handler=ExportPiecesCsv')).slice(0, 3), modules === 'true' ? '200' : '404');
        sql(s.file, 'INSERT INTO Conditions (Id, Name) VALUES (7, ?)', 'Broken');
        sql(s.file, 'UPDATE ItemUnits SET ConditionId = 7 WHERE Id = ?', a);
        assert.notDeepEqual(await all(), before);
        // As 1.0.0 can leave it: the piece still names a condition that is gone
        sql(s.file, 'DELETE FROM Conditions');
        assert.deepEqual(await all(), before);
        sql(s.file, 'UPDATE ItemUnits SET ConditionId = NULL');
    }
});
