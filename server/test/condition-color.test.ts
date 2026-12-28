// The colour of a condition (#455): one of the palette that an admin or a manager chooses, or that of its name. Here the rules, the windows of the
// settings, how the pill looks on the server and in the browser, where it is shown and what does not change with it. The column on the
// tables of 1.0.0: condition-cases.ts. The windows in a browser: tests/e2e/t-condition.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { PALETTE } from '../src/lib/color.ts';
import { conditionPill, tagPill } from '../src/modules/settings/tags.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { addCondition, choicesJson, conditions, editCondition } from '../src/stock/conditions.ts';
import { setCondition } from '../src/stock/unit-condition.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { accessTo, type At } from './any-db.ts';
import { installs } from './machine-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { settingsApp } from './settings-helpers.ts';
import { justSent, NOW, rows, setting, sql } from './step7-helpers.ts';
import { books } from './unit-helpers.ts';
import { webText } from './web-files.ts';

const RED = '#dc3545', YELLOW = '#ffc107', NOT_LISTED = 'Choose a color from the list.';
/** No colour of the palette, though the first two are colours. */
const OTHERS = ['#123456', '#DC3545', 'red', '#dc354', '#dc3545;x', `#dc3545"><img src=x>`, 'url(https://example.org/x)'];
const KEY = 'condition-color-'.padEnd(43, 'k'), TOKENS = /(?<=")[\w-]{60,}(?=")/g;
const USER = Buffer.from(JSON.stringify({ id: 1, username: 'alex', account: '1:1' })).toString('base64url');

const stored = (file: At): unknown[] => rows(file, 'SELECT Name, Color FROM Conditions ORDER BY Id').map((r) => [r['Name'], r['Color']]);
const visit = (file: At) => {
    const app = createApp(KEY, texts, () => undefined, { assets, db: accessTo(file), now: () => NOW });
    return async (path: string, roles = 'Admin'): Promise<string> => {
        const headers = { [KEY_HEADER]: KEY, [CULTURE_HEADER]: 'en', [ROLES_HEADER]: roles, ...justSent(), [USER_HEADER]: USER, [SHELL_HEADER]: encodeShell(shell({ user: {}, path: path.split('?')[0]!, returnUrl: encodeURIComponent(path) })) };
        return (await (await app.request(new Request(`http://node${path}`, { headers }))).text()).replace(TOKENS, '');
    };
};
const textIn = (markup: string): string => markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

/** The contrast of two colours as WCAG 2 counts it. */
function contrast(one: string, other: string): number {
    const light = (color: string): number => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255)
        .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0);
    const [low, high] = [light(one), light(other)].sort((a, b) => a - b) as [number, number];
    return (high + 0.05) / (low + 0.05);
}

const page = vm.createContext({ document: { addEventListener() {}, querySelectorAll: () => [] }, addEventListener() {}, t: (text: string) => text }) as unknown as
    { window: unknown; tagPillHtml(name: string): string; conditionPillHtml(condition: { name: string; color?: string | null }): string };
page.window = page;
for (const name of ['js/site.js', 'js/tag-input.js']) vm.runInContext(webText(name), page as object);
const same = (markup: string): string => markup.replace(/ (?=")/g, '');

test('the pill: the text that is read best on the colour, at least 4.5:1, the same on the server and in the browser', () => {
    assert.equal(PALETTE.length, 11);
    for (const [color] of PALETTE) {
        const pill = String(conditionPill({ name: 'Broken', color })), isDark = /\btext-dark\b/.test(pill), [dark, white] = [contrast(color, '#212529'), contrast(color, '#ffffff')];
        assert.ok(pill.includes(`style="background:${color}"`) && isDark === dark > white && Math.max(dark, white) >= 4.5, `${color}: ${dark} ${white}`);
        assert.equal(page.conditionPillHtml({ name: 'Broken', color }), same(pill), color);
    }
});

test('the pill without a colour is that of a tag with this name, also for what is none and in an answer from before there were any; the name is text', () => {
    for (const name of ['Broken', 'Test device', '<b>"x"</b>']) {
        for (const color of [null, '', ...OTHERS]) {
            assert.equal(String(conditionPill({ name, color })), String(tagPill(name)), `${name} ${color}`);
            assert.equal(page.conditionPillHtml({ name, color }), page.tagPillHtml(name), `${name} ${color}: in the browser`);
        }
        assert.equal(page.conditionPillHtml({ name }), page.tagPillHtml(name));
    }
    for (const pill of [String(conditionPill({ name: '<b>&', color: RED })), page.conditionPillHtml({ name: '<b>&', color: RED })]) assert.ok(pill.endsWith('>&lt;b&gt;&amp;</span>'), pill);
});

books('the list: stored, changed, left as it is and taken back to that of the name; what is no colour of the palette is refused, and nothing is stored', async (s) => {
    await s.book((c) => addCondition(c, 'Broken', null, RED));
    for (const none of [null, '', ' ']) await s.book((c) => addCondition(c, `None ${JSON.stringify(none)}`, null, none));
    await s.book((c) => addCondition(c, 'Test device'));
    const before = stored(s.file), id = s.read(conditions).find((c) => c.name === 'Broken')!.id, now = (): unknown => stored(s.file)[0];
    assert.deepEqual([before[0], before.slice(1).map((r) => (r as unknown[])[1])], [['Broken', RED], [null, null, null, null]]);
    for (const color of OTHERS) {
        await s.refuses(() => s.book((c) => addCondition(c, 'New', null, color)), NOT_LISTED);
        await s.refuses(() => s.book((c) => editCondition(c, id, 'Other', s.returns, color)), NOT_LISTED);
    }
    assert.deepEqual([stored(s.file), rows(s.file, 'SELECT count(*) AS n FROM Conditions WHERE LocationId IS NOT NULL')[0]!['n']], [before, 0], 'neither the name nor the location of that request');
    await s.book((c) => editCondition(c, id, 'Defective'));
    assert.deepEqual(now(), ['Defective', RED], 'a form from before the update says nothing of it');
    await s.book((c) => editCondition(c, id, 'Defective', undefined, ` ${YELLOW} `));
    assert.deepEqual(now(), ['Defective', YELLOW]);
    await s.book((c) => editCondition(c, id, 'Defective', undefined, ''));
    assert.deepEqual(now(), ['Defective', null]);
    // Whatever stands in the database, only a colour of the palette is one
    for (const color of OTHERS) {
        sql(s.file, 'UPDATE Conditions SET Color = ? WHERE Id = ?', color, id);
        assert.equal(s.read(conditions).find((c) => c.id === id)!.color, null, color);
        assert.ok(!JSON.stringify(s.read(choicesJson)).includes('#'), color);
    }
});

test('the settings: both windows have the choice, each colour with a name; stored for Admin and Manager alone, and the edit window knows it', async (t) => {
    const s = settingsApp(t), text = async (lang = 'en'): Promise<string> => (await s.ask('?tab=conditions', { lang })).text();
    const post = async (handler: string, form: Record<string, string>, roles = 'Manager', lang = 'en'): Promise<string> => {
        const to = new URL((await s.ask(`?handler=${handler}`, { form, roles, lang })).headers.get('location') ?? '/none', 'http://node');
        return to.searchParams.get('success') ?? to.searchParams.get('error') ?? to.pathname;
    };
    const swatches = (markup: string, form: string): string[] => [...markup.split(`id="${form}Swatches"`)[1]!.split('</div>')[0]!.matchAll(/data-color="([^"]*)" title="([^"]*)" aria-pressed="(\w+)"/g)].map((m) => m.slice(1).join(' '));
    const [en, de] = [await text(), await text('de')], NAMES = ['Blau', 'Grün', 'Rot', 'Gelb', 'Orange', 'Violett', 'Pink', 'Hellblau', 'Türkis', 'Grau', 'Schwarz'];
    for (const form of ['addCondition', 'editCondition']) {
        assert.deepEqual(swatches(en, form), [' Automatic, from the name true', ...PALETTE.map(([color, name]) => `${color} ${name} false`)]);
        assert.deepEqual(swatches(de, form), [' Automatisch, nach dem Namen true', ...PALETTE.map(([color], i) => `${color} ${NAMES[i]} false`)]);
    }
    const categories = await (await s.ask('?tab=categories', { lang: 'de' })).text();
    for (const form of ['addCat', 'editCat']) assert.deepEqual(swatches(categories, form), [' Keine true', ...PALETTE.map(([color], i) => `${color} ${NAMES[i]} false`)], 'a category says the same');

    assert.equal(await post('AddCondition', { name: 'Broken', color: RED }), "Condition 'Broken' created.");
    assert.equal(await post('AddCondition', { name: 'Test device', color: '' }, 'Admin'), "Condition 'Test device' created.");
    for (const color of OTHERS) assert.equal(await post('AddCondition', { name: 'New', color }, 'Manager', 'de'), 'Eine Farbe aus der Liste auswählen.', color);
    const id = String(rows(s.file, "SELECT Id FROM Conditions WHERE Name = 'Broken'")[0]!['Id']);
    assert.equal(await post('EditCondition', { conditionId: id, name: 'Other', color: '#123456' }), NOT_LISTED);
    assert.deepEqual(stored(s.file), [['Broken', RED], ['Test device', null]]);
    const page = await text();
    assert.match(page, /data-name="Broken" data-color="#dc3545" data-place=""/);
    assert.match(page, /data-name="Test device" data-color="" data-place=""/);
    assert.ok(page.includes(String(conditionPill({ name: 'Broken', color: RED }))) && page.includes(String(tagPill('Test device'))));
    // Nobody else
    for (const roles of ['Staff', 'Viewer']) for (const [handler, form] of [['AddCondition', { name: 'Mine', color: RED }], ['EditCondition', { conditionId: id, name: 'Broken', color: YELLOW }]] as const) await post(handler, form, roles);
    assert.deepEqual(stored(s.file), [['Broken', RED], ['Test device', null]]);
    assert.equal(await post('EditCondition', { conditionId: id, name: 'Broken' }), 'Condition updated.');
    assert.deepEqual(stored(s.file)[0], ['Broken', RED], 'a page from before the update leaves it');
    assert.equal(await post('EditCondition', { conditionId: id, name: 'Broken', color: '' }), 'Condition updated.');
    assert.deepEqual(stored(s.file)[0], ['Broken', null]);
    // A stored text that is none is on no page, and the edit window has the first choice
    sql(s.file, 'UPDATE Conditions SET Color = ? WHERE Id = ?', `red;}"><img src=x>`, Number(id));
    const odd = await text();
    assert.ok(odd.includes('data-name="Broken" data-color="" data-place=""') && !odd.includes('red;}') && odd.includes(String(tagPill('Broken'))));
});

installs('the reports show the colour; the files, the texts of the lists and the activity log are the same with it, and the audit history says the change', async (s) => {
    const drill = s.drill('Drill', 4), [a, b, c] = ['A', 'B', 'C'].map((serial) => s.add(drill, serial)) as [number, number, number], get = visit(s.file);
    for (const key of ['reports', 'audit']) {
        rows(s.file, 'DELETE FROM AppSettings WHERE "Key" = ? RETURNING Id', `module.${key}.enabled`);
        setting(s.file, `module.${key}.enabled`, 'true');
    }
    await s.book((change) => addCondition(change, 'Broken'));
    const id = s.read(conditions)[0]!.id;
    for (const unit of [a, b, c]) await s.book((change) => setCondition(change, { id: unit, conditionId: id }));
    await s.lose(await s.out(drill, b, { by: 'Kim' }));
    await s.lose(await s.out(drill, c, { by: 'Lee' }));
    await s.writeOff(Number(s.recordsOf(drill).find((r) => r['UnitId'] === c)!['Id']));
    const lists = ['?tab=pieces', '?tab=pieces&condition=any', '?tab=lost', '?tab=lost&show=writtenoff'];
    const words = async (): Promise<string[]> => Promise.all([...lists.map(async (list) => textIn(await get(`/Reports${list}`))), get('/Reports?handler=ExportPiecesCsv'), get('/Reports?handler=ExportLostCsv'),
        get('/Reports?handler=ExportLostCsv&show=writtenoff&from=&to='), get('/Reports?tab=activity').then(textIn)]);
    const before = await words(), pill = String(conditionPill({ name: 'Broken', color: RED })), automatic = String(tagPill('Broken'));
    for (const list of lists) assert.ok((await get(`/Reports${list}`)).includes(automatic), list);
    await s.book((change) => editCondition(change, id, 'Broken', undefined, RED));
    for (const list of lists) {
        const report = await get(`/Reports${list}`, 'Viewer');
        assert.ok(report.includes(pill) && !report.includes(automatic), list);
    }
    assert.deepEqual(await words(), before, 'nothing but the colour');
    await s.book((change) => editCondition(change, id, 'Broken', undefined, YELLOW));
    await s.book((change) => editCondition(change, id, 'Broken', undefined, null));
    const history = textIn(await get('/Reports?tab=audit'));
    for (const said of [`Updated Condition Broken Color: set to ${RED}`, `Updated Condition Broken Color: ${RED} \u2192 ${YELLOW}`, `Updated Condition Broken Color: ${YELLOW} removed`]) assert.ok(history.includes(said), said);
    // What is no colour is in no report
    sql(s.file, 'UPDATE Conditions SET Color = ? WHERE Id = ?', 'red;x', id);
    for (const list of lists) assert.ok((await get(`/Reports${list}`)).includes(automatic), list);
});
