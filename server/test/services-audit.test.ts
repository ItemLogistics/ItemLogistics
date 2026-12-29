// The contracts of the clients (#461) in the audit history: that one was added, changed or deleted and which of its fields, never its name, number or
// notes, also after its client is gone; the report, its print and its file show what it is called today, and its number once it is not there any more.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { checkHistory } from '../src/audit/check.ts';
import { historyReport } from '../src/modules/audit/report.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { deleteClient } from '../src/stock/clients.ts';
import { NO_QUERY, take } from './audit-report-helpers.ts';
import { allOn, assets, shell, texts } from './pages-helpers.ts';
import { textsOf } from './report-helpers.ts';
import { withServices } from './service-helpers.ts';
import { justSent, NOW, rows, setting, sql } from './step7-helpers.ts';

const KEY = 'services-audit-'.padEnd(43, 'k'), WORDS = /Zauber|Quill|V-4711|geheim/;

function fixture(t: TestContext) {
    const s = withServices(t);
    setting(s.file, 'module.audit.enabled', 'true');
    const app = createApp(KEY, texts, () => undefined, { assets, db: s.access, now: () => NOW });
    const page = async (path: string, lang = 'en'): Promise<string> => {
        const res = await app.request(path, { headers: { [KEY_HEADER]: KEY, [CULTURE_HEADER]: lang, [ROLES_HEADER]: 'Admin', ...justSent(), [SHELL_HEADER]: encodeShell(shell({ user: {}, path: '/Reports', returnUrl: '%2FReports' })) } });
        assert.equal(res.status, 200, path);
        return await res.text();
    };
    /** The report, its print and its file. */
    const report = (lang = 'en'): Promise<string[]> => Promise.all(['/Reports?tab=audit&from=', '/Reports?tab=audit&from=&print=true', '/Reports?handler=ExportAuditCsv&from='].map((path) => page(path, lang)));
    const history = (): string => JSON.stringify([rows(s.file, 'SELECT * FROM AuditEntries'), rows(s.file, 'SELECT * FROM AuditValues')]).replaceAll('\\', '');
    const entries = (): string[] => rows(s.file, "SELECT Action, EntityId FROM AuditEntries WHERE EntityType = 'ClientService' ORDER BY Id").map((r) => `${String(r['Action'])} ${Number(r['EntityId'])}`);
    /** What the report says of the things of this type, the newest entry first: what was done, what the thing is called, its page and its lines. */
    const told = async (type: string, lang = 'en'): Promise<unknown[]> => {
        const of = new Map(rows(s.file, 'SELECT Id, EntityType FROM AuditEntries').map((r) => [Number(r['Id']), r['EntityType']]));
        const shown = await s.access.readPaged((db) => historyReport(db, NO_QUERY, { texts: textsOf(lang), modules: allOn(), zone: 'UTC', ownZone: true, hosted: false, viewer: null }));
        return shown.rows.filter(({ id }) => of.get(id) === type).map(({ action, thing, changes }) => [action, thing?.name, thing?.href, changes]);
    };
    return { ...s, report, history, entries, told };
}

test('added, renamed and deleted with its client: no name, number or note of it is anywhere in the history', async (t) => {
    const s = fixture(t), secret = { number: 'V-4711', notes: 'streng geheim' };
    s.client(6, 'C-6', 'Quill', null);
    const drill = s.drill('Drill', 2), record = await s.out(drill), { id } = await s.entry({ name: 'Zauber 1', startsOn: '2026-01-01', ...secret }, 6), { id: other } = await s.entry({ name: 'Zauber 9' }, 6);
    await s.change(id, { name: 'Zauber 2', startsOn: '2026-01-01', ...secret });
    await s.remove(other);
    s.link('CheckoutRecords', record, id);
    await s.back(record);
    assert.deepEqual(s.entries(), [`Created ${id}`, `Created ${other}`, `Updated ${id}`, `Deleted ${other}`]);
    assert.doesNotMatch(s.history(), WORDS);
    // While it is there: what it is called today, with a link, and only that its values are there
    for (const [i, text] of (await s.report()).entries()) {
        assert.ok(text.includes('Zauber 2') && text.includes('Contract') && text.includes(`#${other}`), `${i}`);
        assert.doesNotMatch(text, /Zauber [19]|V-4711|geheim/);
    }
    const [shown] = await s.report('de');
    assert.ok(shown!.includes(`href="/Services?open=${id}"`) && shown!.includes('Vertrag') && shown!.includes('Beginn'));
    setting(s.file, 'module.services.enabled', 'false');
    assert.ok(!(await s.report())[0]!.includes('/Services?open='), 'no link while the module is off');
    setting(s.file, 'module.services.enabled', 'true');

    await s.book((c) => deleteClient(c, 6));
    assert.equal(s.entries().at(-1), `Deleted ${id}`);
    assert.doesNotMatch(s.history(), WORDS);
    for (const text of await s.report()) {
        assert.ok(text.includes(`#${id}`));
        assert.doesNotMatch(text, WORDS);
    }
    assert.equal((await s.access.readPaged((db) => checkHistory(db, null))).fault, null);
});

test('a checkout and a kit that get an entry: their own line shows its name of today, and its number once it is gone', async (t) => {
    const s = fixture(t), drill = s.drill('Drill', 2), record = await s.out(drill), { id } = await s.entry({ name: 'Managed' });
    /** What the newest entry about an item says. */
    const newest = async (lang = 'en'): Promise<unknown> => ((await s.told('InventoryItem', lang))[0] as unknown[]).slice(1);
    // The way a later booking writes it
    await s.book(({ db }) => { db.prepare('UPDATE "CheckoutRecords" SET "ServiceId" = ? WHERE "Id" = ?').run(BigInt(id), BigInt(record)); });
    await s.change(id, { name: 'Managed updates' });
    assert.deepEqual(await newest(), ['Drill', `/Inventory?open=${drill}`, ['Contract: set to Managed updates']]);
    assert.deepEqual(await newest('de'), ['Drill', `/Inventory?open=${drill}`, ['Vertrag: auf Managed updates gesetzt']]);
    const office = s.kit('Office kit', [[drill, 1]]);
    sql(s.file, "INSERT INTO KitCheckouts (KitItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost, NeedsReconciliation) VALUES (?, 'Ada Miller', 1, '2026-12-01 08:00:00', 0, 0)", office);
    const kit = Number(rows(s.file, 'SELECT max(Id) AS Id FROM KitCheckouts')[0]!['Id']), { id: other } = await s.entry({ name: 'Response time' });
    await s.book(({ db }) => { db.prepare('UPDATE "KitCheckouts" SET "ServiceId" = ? WHERE "Id" = ?').run(BigInt(other), BigInt(kit)); });
    assert.deepEqual(await newest(), ['Office kit', `/Inventory?open=${office}`, ['Contract: set to Response time']]);
    assert.doesNotMatch(s.history(), /Managed|Response time/);
    await s.book((c) => deleteClient(c, 4));
    const texts = JSON.stringify(await s.told('InventoryItem'));
    assert.ok(texts.includes(`"Contract: set to #${id}"`) && texts.includes(`"Contract: set to #${other}"`), texts);
    assert.doesNotMatch(texts, /Managed|Response time/);
});

test('its lines: the words for what is not kept, and its days as days, in both languages', async (t) => {
    const s = fixture(t), { id } = await s.entry({ name: 'SLA', number: 'V-1', startsOn: '2026-01-02', endsOn: '2027-03-04', notes: 'by phone' });
    await s.change(id, { name: 'SLA 2', startsOn: '2026-01-02', endsOn: '2027-03-05' });
    const link = `/Services?open=${id}`;
    assert.deepEqual(await s.told('ClientService'), [
        ['Updated', 'SLA 2', link, ['Name changed (the value is not kept)', 'Number removed (the value is not kept)', 'End: Mar 4, 2027 → Mar 5, 2027', 'Notes removed (the value is not kept)']],
        ['Created', 'SLA 2', link, ['Client: Ada Miller', 'Name set (the value is not kept)', 'Number set (the value is not kept)', 'Start: Jan 2, 2026', 'End: Mar 4, 2027', 'Notes set (the value is not kept)', 'Created on: Dec 15, 2026 12:00']]]);
    assert.deepEqual((await s.told('ClientService', 'de'))[0], ['Geändert', 'SLA 2', link, ['Name geändert (der Wert wird nicht aufgezeichnet)', 'Nummer entfernt (der Wert wird nicht aufgezeichnet)',
        'Ende: 4. März 2027 → 5. März 2027', 'Notizen entfernt (der Wert wird nicht aufgezeichnet)']]);
});

test('one taken over from other data has its number only, although an entry here has the same', async (t) => {
    const s = fixture(t), drill = s.drill('Drill', 1), { id } = await s.entry({ name: 'Managed updates' });
    take(s, '2026-05-01 08:00:00', { type: 'ClientService', id, data: { name: String(id), rows: [{ table: 'ClientServices', id, old: { EndsOn: '2026-05-01' }, new: { EndsOn: '2026-06-01' } }] } });
    take(s, '2026-05-01 07:00:00', { type: 'InventoryItem', id: drill, data: { name: 'Saw', rows: [{ table: 'CheckoutRecords', id: 1, old: {}, new: { ServiceId: id } }] } });
    assert.deepEqual((await s.told('ClientService')).at(-1), ['Updated', `#${id}`, null, ['End: May 1, 2026 → Jun 1, 2026']]);
    assert.deepEqual((await s.told('InventoryItem')).at(-1), ['Updated', 'Saw', null, [`Contract: set to #${id}`]]);
});

test('one whose client an older release deleted has its number only, and no page', async (t) => {
    const s = fixture(t), drill = s.drill('Drill', 1), record = await s.out(drill), { id } = await s.entry({ name: 'Left behind' }, 5);
    await s.book(({ db }) => { db.prepare('UPDATE "CheckoutRecords" SET "ServiceId" = ? WHERE "Id" = ?').run(BigInt(id), BigInt(record)); });
    const names = async (): Promise<unknown[]> => [...await s.told('ClientService'), ...await s.told('InventoryItem')].flatMap((row) => [(row as unknown[])[1], (row as unknown[])[2], ...(row as string[][])[3]!]);
    const before = await names();
    assert.ok(before.includes('Left behind') && before.includes(`/Services?open=${id}`) && before.includes('Contract: set to Left behind'), JSON.stringify(before));
    // As that release does it on PostgreSQL, where the table names no client
    sql(s.file, 'UPDATE ClientServices SET ClientId = 77 WHERE Id = ?', id);
    const after = await names();
    assert.ok(after.includes(`#${id}`) && after.includes(`Contract: set to #${id}`), JSON.stringify(after));
    assert.doesNotMatch(JSON.stringify([after, await s.report()]), /Left behind|Services\?open=/);
});
