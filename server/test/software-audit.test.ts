// The software and the licences (#459) in the audit history: what was added, changed and deleted, by its name and version, never a key or notes; who had a
// key shown; what an item's piece got and lost, with its serial number; and a category, whose entry is as before while nobody ticks anything.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { checkHistory } from '../src/audit/check.ts';
import { historyReport } from '../src/modules/audit/report.ts';
import { addCategory, deleteCategory, editCategory } from '../src/stock/categories.ts';
import { shownKey } from '../src/stock/software.ts';
import { NO_QUERY, take } from './audit-report-helpers.ts';
import { allOn } from './pages-helpers.ts';
import { textsOf } from './report-helpers.ts';
import { licence, software, withSoftware } from './software-helpers.ts';
import { NOW, rows, setting } from './step7-helpers.ts';
import { ALEX } from './stock-helpers.ts';

const WORDS = /ZAUB3R|geheim/;

function fixture(t: TestContext) {
    const s = withSoftware(t);
    setting(s.file, 'module.audit.enabled', 'true');
    const history = (): string => JSON.stringify([rows(s.file, 'SELECT * FROM AuditEntries'), rows(s.file, 'SELECT * FROM AuditValues')]);
    /** What the report says of the things of this type, the newest entry first: what was done, what the thing is called, its page and its lines. */
    const told = async (type: string, lang = 'en', modules = allOn(), hosted = false): Promise<unknown[]> => {
        const of = new Map(rows(s.file, 'SELECT Id, EntityType FROM AuditEntries').map((r) => [Number(r['Id']), r['EntityType']]));
        const shown = await s.access.readPaged((db) => historyReport(db, NO_QUERY, { texts: textsOf(lang), modules, zone: 'UTC', ownZone: true, hosted, viewer: null }));
        return shown.rows.filter(({ id }) => of.get(id) === type).map(({ action, thing, changes }) => [action, thing?.name, thing?.href, changes]);
    };
    return { ...s, history, told };
}

test('an entry from the first to the last: its lines in both languages, and neither key nor notes anywhere', async (t) => {
    const s = fixture(t), full = licence({ version: '2026', key: 'ZAUB3R-1', endsOn: '2027-03-04', remindDays: 60, checkEvery: 1, checkUnit: 1, nextCheckOn: '2027-01-02', notes: 'streng geheim' });
    const id = await s.add('licence', full), link = `/Software?open=${id}`;
    await s.access.write(ALEX, (db) => shownKey(db, id));
    await s.change(id, { ...full, key: 'ZAUB3R-2', seats: 7, endsOn: '2027-03-05', checkUnit: 2, notes: 'geheimer' }, {}, { now: NOW + 1_000 });
    await s.change(id, licence({ version: '2026', seats: 7 }), { removeKey: true }, { now: NOW + 2_000 });
    const lines = [
        ['Updated', 'Adobe CC 2026', link, ['End: Mar 5, 2027 removed', 'Reminder (days before the end): 60 removed', 'Repeat check every: 1 removed', 'Unit of the interval: Years removed', 'Next check: Jan 2, 2027 removed',
            'Notes removed (the value is not kept)', 'Licence key removed (the value is not kept)']],
        ['Updated', 'Adobe CC 2026', link, ['Seats: 5 → 7', 'End: Mar 4, 2027 → Mar 5, 2027', 'Unit of the interval: Months → Years', 'Licence key changed (the value is not kept)', 'Notes changed (the value is not kept)']],
        ['LicenceKeyShown', 'Adobe CC 2026', link, []],
        ['Created', 'Adobe CC 2026', link, ['Name: Adobe CC', 'Version: 2026', 'Seats: 5', 'Licence key set (the value is not kept)', 'End: Mar 4, 2027', 'Reminder (days before the end): 60', 'Repeat check every: 1', 'Unit of the interval: Months',
            'Next check: Jan 2, 2027', 'Notes set (the value is not kept)', 'Created on: Dec 15, 2026 12:00']]];
    assert.deepEqual(sorted(await s.told('Software')), sorted(lines));
    const german = await s.told('Software', 'de');
    assert.deepEqual((german[2] as unknown[]).slice(0, 2), ['Lizenzschlüssel angezeigt', 'Adobe CC 2026']);
    for (const said of ['Lizenzschlüssel geändert (der Wert wird nicht aufgezeichnet)', 'Einheit des Abstands: Monate → Jahre']) assert.ok(JSON.stringify(german).includes(said), said);
    assert.ok(!JSON.stringify(await s.told('Software', 'en', allOn('software'))).includes('/Software?open='), 'no link while the module is off');
    await s.remove(id);
    // Its name is no secret, so what was deleted can be told
    const last = await s.told('Software');
    assert.deepEqual((last[0] as unknown[]).slice(0, 3), ['Deleted', 'Adobe CC 2026', null]);
    assert.ok((last[0] as string[][])[3]!.includes('Seats: was 7'));
    for (const text of [s.history(), JSON.stringify(last)]) assert.doesNotMatch(text, WORDS);
    assert.equal((await s.access.readPaged((db) => checkHistory(db, null))).fault, null);
});
/** The lines of an entry in the order of their text: which one stands first is that of the columns. */
const sorted = (entries: readonly unknown[]): unknown[] => entries.map((entry) => { const [action, name, href, changes] = entry as [string, string, string, string[]]; return [action, name, href, [...changes].sort()]; });

test('a check that was done, and a reminder that nobody wants again: days as days, and who checked as an account', async (t) => {
    const s = fixture(t), id = await s.add('software', software());
    // The way a later release writes it
    const write = (set: string): Promise<unknown> => s.book(({ db }) => { db.prepare(`UPDATE "SoftwareEntries" SET ${set} WHERE "Id" = ?`).run(BigInt(id)); });
    const said = async (lang = 'en', hosted = false): Promise<unknown> => ((await s.told('Software', lang, allOn(), hosted))[0] as unknown[])[3];
    await write(`"CheckedOn" = '2026-12-01', "CheckedBy" = 'alex', "EndSeenFor" = '2027-01-31'`);
    assert.deepEqual(await said(), ['Last checked on: set to Dec 1, 2026', 'Checked by: set to alex', 'No more reminder for the end on: set to Jan 31, 2027']);
    // Where a provider runs the app, its account has no name
    assert.deepEqual(await said('en', true), ['Last checked on: set to Dec 1, 2026', 'Checked by: set to Hosting provider', 'No more reminder for the end on: set to Jan 31, 2027']);
    await write(`"CheckedOn" = '2026-12-15', "EndSeenFor" = NULL`);
    assert.deepEqual(await said(), ['Last checked on: Dec 1, 2026 → Dec 15, 2026', 'No more reminder for the end on: Jan 31, 2027 removed']);
});

test('what a piece gets, changes and loses is in the history of its item, with the version and the serial number', async (t) => {
    const s = fixture(t), drill = s.drill('Laptop', 1), unit = s.unitOf(drill, '5CG1'), link = `/Inventory?open=${drill}`, old = await s.add('software', software({ version: '12' })), next = await s.add('software', software());
    // The way a later release writes it
    const write = async (sql: string, ...values: number[]): Promise<unknown> => {
        await s.book(({ db }) => { db.prepare(sql).run(...values.map(BigInt)); });
        return (await s.told('InventoryItem'))[0];
    };
    assert.deepEqual(await write(`INSERT INTO "DeviceSoftware" ("SoftwareId", "UnitId", "CreatedAt") VALUES (?, ?, '2026-12-15 12:00:00')`, old, unit), ['Updated', 'Laptop', link, ['Software: Debian 12', 'Serial number: 5CG1', 'Created on: Dec 15, 2026 12:00']]);
    assert.deepEqual(await write('UPDATE "DeviceSoftware" SET "SoftwareId" = ? WHERE "UnitId" = ?', next, unit), ['Updated', 'Laptop', link, ['S/N 5CG1, Software: Debian 12 → Debian 13']]);
    await s.change(old, software({ name: 'Debian', version: '12.9' }), {}, { now: NOW + 1_000 });
    assert.ok(JSON.stringify(await s.told('InventoryItem')).includes('Debian 12 → Debian 13'), 'what it was called then');
    await write('DELETE FROM "DeviceSoftware" WHERE "UnitId" = ?', unit);
    await s.remove(old);
    assert.ok(JSON.stringify(await s.told('InventoryItem')).includes('Debian 12'));
    assert.equal((await s.access.readPaged((db) => checkHistory(db, null))).fault, null);
});

test('one taken over from other data is not taken for an entry here with the same number', async (t) => {
    const s = fixture(t), id = await s.add('software', software());
    take(s, '2026-05-01 08:00:00', { type: 'Software', id, data: { name: 'Fedora 40', rows: [{ table: 'SoftwareEntries', id, old: { EndsOn: '2026-05-01' }, new: { EndsOn: '2026-06-01' } }] } });
    assert.deepEqual((await s.told('Software')).at(-1), ['Updated', 'Fedora 40', null, ['End: May 1, 2026 → Jun 1, 2026']]);
});

test('a category that is added, changed and deleted has the entry it had before, and the tick a line of its own', async (t) => {
    const s = fixture(t);
    setting(s.file, 'module.software.enabled', 'false');
    const id = await s.book((c) => addCategory(c, { name: 'Cables', color: '#112233', locationRequired: false, template: null }));
    await s.book((c) => editCategory(c, id, { name: 'Wires', color: null, locationRequired: true, template: null }));
    const values = (): string => JSON.stringify(rows(s.file, 'SELECT Data FROM AuditValues'));
    assert.ok(!values().includes('HasSoftware'));
    // As a later release sets it
    const tick = async (value: string): Promise<unknown> => { await s.book(({ db }) => { db.prepare(`UPDATE "Categories" SET "HasSoftware" = ${value}`).run(); }); return ((await s.told('Category'))[0] as unknown[])[3]; };
    assert.deepEqual([await tick('1'), await tick('NULL')], [['Its devices can have software: set to yes'], ['Its devices can have software: yes removed']]);
    const before = values();
    await s.book((c) => deleteCategory(c, id));
    assert.ok(!values().slice(before.length - 1).includes('HasSoftware'));
});
