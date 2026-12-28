// The module of the additional number (#457, src/modules/asset-number): what the number is called, in one place for every page, and the
// route that writes it. The number itself: stock-asset-number.test.ts; who finds it: search-asset-number.test.ts; that nothing shows while
// the module is off: module-matrix.test.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { assetNumberName, hasAssetNumbers } from '../src/modules/asset-number/name.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { accessTo, openDb, type At } from './any-db.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { addUnit } from './stock-read-helpers.ts';
import { answer, JSON_TYPE, justSent, NOW, rows, setting, stepApp, stepDb } from './step7-helpers.ts';
import { stock } from './stock-helpers.ts';

const NAME = 'module.asset-number.name', KEY = 'asset-number-'.padEnd(43, 'k');
const USER = { [USER_HEADER]: Buffer.from(JSON.stringify({ id: 1, username: 'alex', account: '1:1' })).toString('base64url') };

const nameIn = (file: At): [boolean, string | null] => {
    const db = openDb(file, { readOnly: true });
    try { return [hasAssetNumbers(db), assetNumberName(db)]; } finally { db.close(); }
};

test('the name on every page: in the language of the page until an admin chose one, then that one, and none while the module is off', async (t) => {
    const file = stepDb(t, 'asset-number'), app = createApp(KEY, texts, () => {}, { assets, db: accessTo(file), now: () => NOW });
    const config = async (path: string, lang: string): Promise<{ assetNumber?: unknown; page: string }> => {
        const headers = { [KEY_HEADER]: KEY, [CULTURE_HEADER]: lang, [ROLES_HEADER]: 'Admin', ...justSent(), ...USER, [SHELL_HEADER]: encodeShell(shell({ user: {}, path, returnUrl: encodeURIComponent(path) })) };
        const page = await (await app.request(new Request(`http://node${path}`, { headers }))).text();
        return { ...JSON.parse(/<script type="application\/json" id="app-config">([^<]*)<\/script>/.exec(page)![1]!) as object, page };
    };
    const names = async (): Promise<unknown[]> => Promise.all(['/', '/Inventory', '/Terminal'].flatMap((path) => ['en', 'de'].map(async (lang) => (await config(path, lang)).assetNumber)));
    const each = (en: unknown, de: unknown): unknown[] => [en, de, en, de, en, de];
    assert.deepEqual([nameIn(file), await names()], [[true, ''], each('Inventory number', 'Inventarnummer')]);
    const chosen = '</script><b title="x">Büro & Co.\'s';
    for (const [stored, name, shown] of [[chosen, chosen, each(chosen, chosen)], ['  ', '', each('Inventory number', 'Inventarnummer')], ['Inventory number', 'Inventory number', each('Inventory number', 'Inventory number')]] as const) {
        rows(file, 'DELETE FROM AppSettings WHERE Key = ? RETURNING Id', NAME);
        setting(file, NAME, stored);
        assert.deepEqual([nameIn(file), await names()], [[true, name], shown]);
    }
    rows(file, 'DELETE FROM AppSettings WHERE Key = ? RETURNING Id', NAME);
    setting(file, NAME, chosen);
    assert.ok(!(await config('/Settings?tab=modules&section=asset-number', 'de')).page.includes('<b title="x">'), 'it is no markup, in its field neither');
    setting(file, 'module.asset-number.enabled', 'false');
    assert.deepEqual([nameIn(file), await names()], [[false, null], each(undefined, undefined)]);
    assert.ok(!('assetNumber' in await config('/', 'en')));
});

test('the route: Admin and Manager alone, both languages, a number that must be named, and refused while the module is off', async (t) => {
    const s = stock(t), drill = s.reusable('Drill', 3), a = addUnit(s.file, drill, 'SN-A'), b = addUnit(s.file, drill, 'SN-B'), { call } = stepApp(s.file);
    const post = async (body: unknown, roles = 'Manager', culture = 'en') => answer(await call('/api/inventory/units/asset', { method: 'POST', body, roles, culture, headers: USER }));
    const there = (): unknown[] => rows(s.file, 'SELECT AssetNumber FROM ItemUnits ORDER BY Id').map((r) => r['AssetNumber']);
    const switched = (on: boolean): void => { rows(s.file, "DELETE FROM AppSettings WHERE Key = 'module.asset-number.enabled' RETURNING Id"); setting(s.file, 'module.asset-number.enabled', String(on)); };
    for (const [culture, text] of [['en', 'The Additional Number module is disabled.'], ['de', 'Das Modul „Zusatznummer“ ist deaktiviert.']] as const)
        assert.deepEqual(await post({ id: a, number: 'INV-1' }, 'Admin', culture), [400, 'text/plain', text], 'off is how an installation begins');
    switched(true);
    for (const roles of ['Staff', 'Viewer']) assert.deepEqual(await post({ id: a, number: 'INV-1' }, roles), [403, null, '']);
    // A request that says nothing about the number clears none
    assert.deepEqual(await post({ id: a, number: 'INV-1' }), [200, JSON_TYPE, `{"id":${a},"assetNumber":"INV-1"}`]);
    for (const bad of [{ id: a }, { number: 'x' }, { id: a, number: 5 }, { id: 'x', number: 'x' }]) assert.equal((await post(bad))[0], 400, JSON.stringify(bad));
    assert.deepEqual(there(), ['INV-1', null]);
    for (const [culture, texts] of [['en', ['INV-1 is already the number of Drill (S/N SN-A).', 'The number cannot contain a semicolon.']], ['de', ['INV-1 ist schon die Nummer von Drill (S/N SN-A).', 'Die Nummer darf kein Semikolon enthalten.']]] as const)
        for (const [i, number] of ['inv-1', 'a;b'].entries()) assert.deepEqual(await post({ id: b, number }, 'Admin', culture), [400, 'text/plain', texts[i]]);
    // Two requests at once
    const both = await Promise.all([a, b].map((id) => post({ id, number: 'INV-2' })));
    assert.deepEqual([both.map(([status]) => status).sort(), there().filter((n) => n === 'INV-2')], [[200, 400], ['INV-2']]);
    assert.deepEqual((await post({ id: b, number: '' }, 'Admin'))[2], `{"id":${b},"assetNumber":null}`);
});
