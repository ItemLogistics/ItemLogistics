// The mail summary over time (notify/mail-plan.ts, #13): once per slot, never for a time when it was off or could not be
// sent, and what a restore does to the marks.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dropOpen } from '../src/db/notify-data.ts';
import { openDb } from '../src/db/sqlite.ts';
import { failing, item, mailReady, planHarness, statements, type PlanHarness } from './mail-helpers.ts';
import { fact, notify, rows, setting, sql } from './notify-helpers.ts';

const HOUR = 3_600_000;
const mark = (h: PlanHarness): string | undefined => fact(h.file, 'mail.summary-day');
const summaries = (h: PlanHarness): string[] => h.mails().filter((m) => m.group.startsWith('summary:')).map((m) => `${m.group} ${m.target}`);
const at = async (h: PlanHarness, iso: string): Promise<void> => {
    h.clock.set(Date.parse(iso));
    await h.plan.tick();
};

/** The clock starts on Tuesday 2026-12-15 12:00 UTC; one item is low. */
async function setUp(t: Parameters<typeof planHarness>[0], mode: string | null = 'daily'): Promise<PlanHarness> {
    const h = await planHarness(t);
    item(h.file, 7, 'Tape', { quantity: 1, minimum: 5 });
    if (mode !== null) setting(h.file, 'email.summary.mode', mode);
    await h.plan.tick();
    return h;
}

test('daily: switched on at noon, the first one comes at the next 07:00, one per day and person', async (t) => {
    const h = await setUp(t);
    assert.deepEqual([mark(h), summaries(h)], ['daily 2026-12-15', []]);
    await at(h, '2026-12-16T06:59:59Z');
    assert.deepEqual(summaries(h), []);
    setting(h.file, 'email.off.5', 'summary');
    setting(h.file, 'email.recipients', 'desk@example.test');
    await at(h, '2026-12-16T07:00:00Z');
    await at(h, '2026-12-16T07:00:05Z');
    await at(h, '2026-12-16T23:00:00Z');
    assert.deepEqual(summaries(h), ['summary:2026-12-16 mona@example.test', 'summary:2026-12-16 desk@example.test']);
    const [mona, desk] = h.mails();
    assert.deepEqual([mona!.subject, mona!.user, desk!.user], ['Inventory summary', 4, null]);
    assert.equal(mona!.text, 'Low stock\nTape (1 left, minimum 5)\n\nMy Account sets which of these mails arrive.');
    assert.equal(desk!.text, 'Low stock\nTape (1 left, minimum 5)');
    assert.deepEqual(rows(h.file, 'SELECT Kind, Name, Payload, Source FROM Notifications'), [{ Kind: 'mail', Name: 'summary', Payload: '{}', Source: 'node' }]);
    await at(h, '2026-12-17T07:00:00Z');
    assert.equal(summaries(h).length, 4);
});

test('the server was down at 07:00: later; down for a week: one', async (t) => {
    const h = await setUp(t);
    await at(h, '2026-12-16T10:30:00Z');
    assert.equal(summaries(h).length, 2);
    await at(h, '2026-12-23T18:00:00Z');
    assert.deepEqual(summaries(h).slice(2), ['summary:2026-12-23 mona@example.test', 'summary:2026-12-23 max@example.test']);
});

test('weekly: Mondays; from daily to weekly, and off for three weeks: nothing until the next slot', async (t) => {
    const h = await setUp(t, 'weekly');
    assert.equal(mark(h), 'weekly 2026-12-14');
    await at(h, '2026-12-20T12:00:00Z');
    assert.equal(summaries(h).length, 0);
    await at(h, '2026-12-21T07:00:00Z');
    assert.equal(summaries(h).length, 2);
    setting(h.file, 'email.summary.mode', 'daily');
    await at(h, '2026-12-22T09:00:00Z');
    assert.deepEqual([mark(h), summaries(h).length], ['daily 2026-12-22', 2]);
    setting(h.file, 'email.summary.mode', 'weekly');
    await at(h, '2026-12-22T09:00:05Z');
    assert.deepEqual([mark(h), summaries(h).length], ['weekly 2026-12-21', 2]);
    setting(h.file, 'email.summary.mode', 'off');
    await at(h, '2026-12-22T09:00:10Z');
    assert.equal(mark(h), 'off');
    await at(h, '2027-01-12T10:00:00Z');
    setting(h.file, 'email.summary.mode', 'daily');
    await at(h, '2027-01-12T10:00:05Z');
    assert.equal(summaries(h).length, 2, 'off for three weeks');
    await at(h, '2027-01-13T07:00:00Z');
    assert.equal(summaries(h).length, 4);
});

test('the module off, mail not set up or nobody to get it at 07:00: that one is not sent later', async (t) => {
    const h = await setUp(t);
    const cases: [string, string, string][] = [['module.email.enabled', 'false', 'true'], ['module.email.fromAddress', '', 'store@example.test'], ['email.roles', '', 'Manager']];
    for (const [i, [key, off, on]] of cases.entries()) {
        const day = `2026-12-${16 + i}`;
        setting(h.file, key, off);
        await at(h, `${day}T07:00:00Z`);
        assert.equal(mark(h), `daily ${day}`, key);
        assert.equal((await statements(h.plan.tick)).filter((s) => s.sql === 'BEGIN IMMEDIATE').length, 0, 'said once');
        setting(h.file, key, on);
        await at(h, `${day}T15:00:00Z`);
        assert.equal(summaries(h).length, 0, key);
    }
    await at(h, '2026-12-19T07:00:00Z');
    assert.equal(summaries(h).length, 2);
});

test('nothing to report: no mail, and the slot is done', async (t) => {
    const h = await setUp(t);
    sql(h.file, 'UPDATE InventoryItems SET Quantity = 9');
    await at(h, '2026-12-16T07:00:00Z');
    sql(h.file, 'UPDATE InventoryItems SET Quantity = 1');
    await at(h, '2026-12-16T08:00:00Z');
    assert.deepEqual([mark(h), h.mails().length], ['daily 2026-12-16', 0]);
    assert.deepEqual(rows(h.file, 'SELECT count(*) AS n FROM Notifications'), [{ n: 0 }]);
});

test('maintenance due is in it only while the maintenance module is on', async (t) => {
    const h = await setUp(t);
    sql(h.file, `INSERT INTO MaintenanceSchedules (InventoryItemId, LastMaintainedDate, IntervalValue, IntervalUnit, UpdatedAt)
        VALUES (7, '2026-11-20', 1, 1, '2026-01-05 00:00:00')`);
    for (const [day, on] of [['2026-12-16', 'false'], ['2026-12-17', 'true']] as const) {
        setting(h.file, 'module.maintenance.enabled', on);
        await at(h, `${day}T07:00:00Z`);
    }
    assert.deepEqual(h.mails().filter((m) => m.user === 4).map((m) => m.text.split('\n\n').slice(0, -1)),
        [['Low stock\nTape (1 left, minimum 5)'], ['Low stock\nTape (1 left, minimum 5)', 'Maintenance due\nTape: Dec 20, 2026']]);
});

test('07:00 in the zone of the settings', async (t) => {
    const h = await setUp(t);
    setting(h.file, 'general.timezone', 'Asia/Kolkata');
    await at(h, '2026-12-16T01:29:59Z');
    assert.equal(summaries(h).length, 0);
    await at(h, '2026-12-16T01:30:00Z');
    assert.equal(summaries(h).length, 2);
});

test('an error while the summary is collected does not stop the events; it is sent once that works again', async (t) => {
    const h = await setUp(t);
    h.clock.set(Date.parse('2026-12-16T07:00:00Z'));
    notify(h.file, 'notice', 'lost', { item: 'Drill', by: 'Sam', quantity: 1 }, h.clock.now() - 60_000);
    await failing((sql) => (sql.includes('"KitComponents"') ? 'no such table: KitComponents' : null), h.plan.tick);
    assert.deepEqual([h.mails().map((m) => m.group), mark(h)], [['events:1', 'events:1'], 'daily 2026-12-15']);
    assert.deepEqual(h.lines.map((l) => [l.msg, l['error']]), [['mail-plan-failed', 'no such table: KitComponents']]);
    await h.plan.tick();
    assert.equal(summaries(h).length, 2);
});

test('events planned after a summary, to the same people, are not lost', async (t) => {
    const h = await setUp(t);
    h.clock.set(Date.parse('2026-12-16T06:59:30Z'));
    h.notice('lost', { item: 'Drill', by: 'Sam', quantity: 1 });
    await at(h, '2026-12-16T07:00:00Z');
    assert.equal(summaries(h).length, 2);
    await at(h, '2026-12-16T07:00:31Z');
    assert.deepEqual(h.mails().map((m) => m.group), ['summary:2026-12-16', 'summary:2026-12-16', 'events:1', 'events:1']);
    assert.equal(fact(h.file, 'mail.planned-to'), '2', 'past the row of the summary');
});

test('after a restore or a rollback of the data: no old event and no second summary', async (t) => {
    const h = await setUp(t);
    await at(h, '2026-12-16T07:00:00Z');
    h.notice('lost', { item: 'Drill', by: 'Sam', quantity: 1 });
    sql(h.file, "UPDATE NodeState SET Value = 'daily 2026-12-10' WHERE Key = 'mail.summary-day'"); // an older copy
    const db = openDb(h.file);
    dropOpen(db, 'restore');
    db.close();
    h.clock.add(2 * HOUR);
    await h.plan.tick();
    await h.plan.tick();
    assert.deepEqual(h.mails().map((m) => m.state), ['dropped', 'dropped']);
    assert.deepEqual([mark(h), fact(h.file, 'mail.planned-to')], ['daily 2026-12-16', '2']);
    await at(h, '2026-12-17T07:00:00Z');
    assert.equal(h.mails().filter((m) => m.state === 'pending').length, 2);
});

test('the mode changed while the data was read: nothing is sent, the new mode starts', async (t) => {
    const h = await setUp(t);
    h.clock.set(Date.parse('2026-12-16T07:00:00Z'));
    let changed = false;
    await failing((sql) => {
        if (!changed && sql.includes('"KitComponents"')) {
            changed = true;
            setting(h.file, 'email.summary.mode', 'weekly');
        }
        return null;
    }, h.plan.tick);
    assert.deepEqual([changed, summaries(h).length, mark(h)], [true, 0, 'weekly 2026-12-14']);
});

test('the sender passes the row of the summary over without a word and sends its mails', async (t) => {
    const h = await setUp(t);
    await at(h, '2026-12-16T07:00:00Z');
    for (let i = 0; i < 3; i++) await h.run();
    assert.deepEqual(h.mails().map((m) => m.state), ['sent', 'sent']);
    assert.deepEqual(h.lines.filter((l) => l.level !== 'debug' && l.level !== 'info'), []);
    mailReady(h.file, false);
});
