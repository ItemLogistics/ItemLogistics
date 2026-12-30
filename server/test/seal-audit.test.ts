// The seals (#460) in the audit history and in the activity log: what was done to the seal of a piece, on its item, in both languages, and that a seal
// whose item is gone does not break the history.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { checkHistory } from '../src/audit/check.ts';
import { inOthers, searchLogIn } from '../src/activity/text.ts';
import { historyReport } from '../src/modules/audit/report.ts';
import { deleteItem } from '../src/stock/item-delete.ts';
import { NO_QUERY } from './audit-report-helpers.ts';
import { allOn } from './pages-helpers.ts';
import { textsOf } from './report-helpers.ts';
import { seals } from './seal-helpers.ts';
import { rows, setting } from './step7-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

function fixture(t: TestContext) {
    const s = seals(t);
    setting(s.file, 'module.audit.enabled', 'true');
    s.clock.step = 60_000;
    /** The entries under "stock" that are about a seal, the newest first: what was done, the item, its lines. */
    const told = async (lang = 'en', hosted = false): Promise<[string, string | null | undefined, readonly string[]][]> => {
        const shown = await s.access.readPaged((db) => historyReport(db, { ...NO_QUERY, kind: 'stock' }, { texts: textsOf(lang), modules: allOn(), zone: 'UTC', ownZone: true, hosted, viewer: null }));
        return shown.rows.map(({ action, thing, changes }) => [action, thing?.name, changes]);
    };
    const sound = async (): Promise<void> => assert.equal((await s.access.readPaged((db) => checkHistory(db, null))).fault, null);
    return { ...s, told, sound };
}

test('put on, a wrong number, broken, after all and opened: each under the item, with the lines of its seal', async (t) => {
    const s = fixture(t);
    await s.wrong(await s.put(s.box, 'A-1'));
    const seal = await s.put(s.box, 'A-2');
    await s.look(seal, false);
    await s.afterAll(seal);
    await s.open(seal);
    const said = (await s.told()).filter(([, , lines]) => lines.some((line) => /seal|looked|outcome/i.test(line))), [opened, afterAll, broken, put, wrong, first] = said;
    assert.deepEqual(said.map(([, name]) => name), said.map(() => 'Case'));
    assert.deepEqual([said.length, first![2].slice(0, 3)], [6, ['Serial number: C1', 'Seal number: A-1', 'Sealed on: Dec 15, 2026 12:01']]);
    assert.ok(wrong![2].some((line) => line.includes('A-1')), JSON.stringify(wrong));
    assert.ok(put![2].includes('Seal number: A-2') && put![2].includes('Sealed by: alex') && put![2].includes('Looked at by: alex'), JSON.stringify(put));
    assert.ok(broken![2].some((line) => line.includes('Outcome') && line.endsWith('Seal broken')), JSON.stringify(broken));
    assert.ok(afterAll![2].some((line) => line.includes('Outcome') && line.includes('Seal broken')), JSON.stringify(afterAll));
    assert.ok(opened![2].some((line) => line.includes('Outcome') && line.endsWith('Seal opened')), JSON.stringify(opened));
    await s.sound();
});

test('in German no line has an English word, and a hosted site does not name the account of its provider', async (t) => {
    const s = fixture(t), seal = await s.put(s.box, 'A-1');
    await s.look(seal, true);
    await s.look(seal, false);
    await s.back(Number(rows(s.file, 'SELECT max(Id) AS n FROM CheckoutRecords')[0]!['n']));
    await s.open(await s.put(s.box, 'A-2'));
    const german = JSON.stringify(await s.told('de', true)), english = JSON.stringify(await s.told('en', true));
    for (const word of ['Siegelnummer: A-1', 'Versiegelt am', 'Versiegelt von', 'Zuletzt angesehen', 'Angesehen von', 'Siegel gebrochen', 'Siegel geöffnet', 'Ergebnis']) assert.ok(german.includes(word), word);
    for (const word of ['Seal', 'seal', 'Broken', 'Opened', 'Looked', 'Outcome', 'Ended']) assert.ok(!german.includes(word), word);
    assert.deepEqual([german.includes('alex'), english.includes('alex')], [false, false]);
    assert.ok((await s.told('en'))[0]![2].length > 0 && JSON.stringify(await s.told('en')).includes('alex'), 'elsewhere it does');
});

test('a seal whose item is gone: its entries stay readable, and one more about it does too', async (t) => {
    const s = fixture(t), seal = await s.put(s.box, 'A-1');
    await s.book((c) => deleteItem(c, s.box.item));
    // As a hand, or a later release, may change a row that leads nowhere
    await s.access.write({ id: 1, username: 'alex', origin: 'page' }, (db) => db.prepare(`UPDATE "Seals" SET "EndedAt" = '2026-12-15 13:00:00', "Outcome" = 'Opened' WHERE "Id" = ?`).run(BigInt(seal)));
    const shown = JSON.stringify(await s.told()) + JSON.stringify(await s.told('de'));
    assert.ok(shown.includes('A-1'));
    await s.sound();
});

test('the activity log says it in both languages', async (t) => {
    const s = fixture(t), seal = await s.put(s.box, 'A-1');
    await s.look(seal, false);
    await s.afterAll(seal);
    await s.open(seal);
    await s.wrong(await s.put(s.box, 'A-2'));
    searchLogIn(repositoryTexts());
    const all = s.logs().filter((l) => String(l['Action']).startsWith('Seal'));
    assert.deepEqual(all.map((l) => [l['Action'], l['Details'], ...inOthers(String(l['Action']), String(l['Details']))]), [
        ['SealPut', "'Case (S/N C1)' sealed with 'A-1'", '„Case (S/N C1)“ versiegelt mit „A-1“'],
        ['SealBroken', "Seal 'A-1' of 'Case (S/N C1)' is broken", 'Siegel „A-1“ von „Case (S/N C1)“ gebrochen'],
        ['SealIntactAgain', "Seal 'A-1' of 'Case (S/N C1)' is intact after all", 'Siegel „A-1“ von „Case (S/N C1)“ ist doch heil'],
        ['SealOpened', "Seal 'A-1' of 'Case (S/N C1)' opened", 'Siegel „A-1“ von „Case (S/N C1)“ geöffnet'],
        ['SealPut', "'Case (S/N C1)' sealed with 'A-2'", '„Case (S/N C1)“ versiegelt mit „A-2“'],
        ['SealWrongNumber', "Seal number 'A-2' of 'Case (S/N C1)' was wrong and is free again", 'Siegelnummer „A-2“ von „Case (S/N C1)“ war falsch und ist wieder frei'],
    ]);
});
