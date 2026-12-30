// The messages about software and licences (#459, notify/due-plan.ts): once a day from 07:00 by ntfy, mail and webhook, each row once for each thing it has to say, also
// after a stop, a restore or a channel that was down; never a flood after the module was switched on; and nothing at all while it is off.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dropOpen } from '../src/db/notify-data.ts';
import { SERVER } from '../src/audit/who.ts';
import { readTold } from '../src/notify/due-plan.ts';
import { summaryNow } from '../src/notify/mail-write.ts';
import { accessTo, openDb, type At } from './any-db.ts';
import { failing, planHarness, statements, type PlanHarness } from './mail-helpers.ts';
import { addEndpoint, deliveries, fact, MINUTE, notify, ntfyOn, receiver, rows, setting, sql } from './notify-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

type Entry = Readonly<{ version?: string; seats?: number; ends?: string; check?: string; days?: number }>;
/** A licence, unless seats is left out. Its key and notes must not be told by anything. */
function entry(file: At, id: number, name: string, { version, seats, ends, check, days }: Entry = {}): void {
    sql(file, `INSERT INTO SoftwareEntries (Id, Name, Version, Seats, LicenceKey, EndsOn, RemindDays, CheckEvery, CheckUnit, NextCheckOn, Notes, CreatedAt, UpdatedAt)
        VALUES (?, ?, ?, ?, 'KEYMARK-1', ?, ?, ?, ?, ?, 'NOTEMARK', '2026-11-01 00:00:00', '2026-11-01 00:00:00')`, id, name, version ?? null, seats ?? null, ends ?? null, days ?? null,
    check === undefined ? null : 6, check === undefined ? null : 1, check ?? null);
}
const end = (file: At, id: number, day: string): void => sql(file, 'UPDATE SoftwareEntries SET EndsOn = ? WHERE Id = ?', day, id);
const at = async (h: PlanHarness, iso: string): Promise<void> => {
    h.clock.set(Date.parse(iso.length === 10 ? `${iso}T07:00:00Z` : `${iso}:00Z`));
    await h.plan.tick();
};
const moduleOn = (h: PlanHarness, on = true): void => setting(h.file, 'module.software.enabled', String(on));
/** What was queued about software since the last call, and how it reads: a push and a mail by their lines, an event by its entry. */
const news = (h: PlanHarness, seen = { id: 0 }) => (): string[] => {
    const found = rows(h.file, "SELECT Id, Kind, Name, Payload FROM Notifications WHERE Id > ? AND Name IN ('software', 'software.due') ORDER BY Id", seen.id);
    seen.id = Math.max(seen.id, ...found.map((r) => Number(r['Id'])));
    return found.map((r) => {
        const payload = JSON.parse(String(r['Payload'])) as { lines: string[]; entry: { name: string }; why: string; date: string; stage: string };
        if (r['Kind'] === 'notice') return `push: ${payload.lines.join(' / ')}`;
        if (r['Kind'] === 'event') return `hook: ${payload.entry.name} ${payload.why} ${payload.date} ${payload.stage}`;
        const mails = rows(h.file, 'SELECT Target, Body FROM NotificationDeliveries WHERE NotificationId = ? ORDER BY Id', Number(r['Id']));
        return `mail to ${mails.map((m) => String(m['Target']).split('@')[0]).join(' and ')}: ${(JSON.parse(String(mails[0]!['Body'])) as { text: string }).text.split('\n\n')[0]!.replaceAll('\n', ' / ')}`;
    });
};
const told = (h: PlanHarness): unknown => JSON.parse(fact(h.file, 'software.told') ?? 'null');
/** The answers of a server that is not there: refused at once. */
const NOWHERE = 'http://127.0.0.1:1';

/** Tuesday 2026-12-15 12:00 UTC, a day on which nothing is due yet; the module is on and has done its first tick. */
async function setUp(t: Parameters<typeof planHarness>[0], ...entries: (readonly [number, string, Entry])[]): Promise<PlanHarness> {
    const h = await planHarness(t);
    for (const each of entries) entry(h.file, ...each);
    moduleOn(h);
    await h.plan.tick();
    return h;
}

test('switched on with rows that are due: nothing is sent, they are written down; after that each thing is told once', async (t) => {
    const h = await setUp(t, [1, 'Old', { seats: 5, ends: '2026-12-01' }], [2, 'Soon', { seats: 5, ends: '2027-01-05' }], [3, 'Later', { seats: 5, ends: '2027-01-18' }], [4, 'Checked', { seats: 1, check: '2026-12-20' }],
        [5, 'On no device', { ends: '2026-12-16' }]), said = news(h);
    assert.deepEqual([fact(h.file, 'software.day'), told(h), said()], ['daily 2026-12-15', { '1 end': { value: '2026-12-01 past', in: [] }, '2 end': { value: '2027-01-05 soon', in: [] } }, []]);
    for (const day of ['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19T06:59']) await at(h, day);
    assert.deepEqual(said(), []);
    await at(h, '2026-12-19'); // 30 days before 2027-01-18
    assert.deepEqual(said(), ['mail to mona and max: Later expires on Jan 18, 2027 · 5 of 5 seats free']);
    await h.run();
    for (const more of ['2026-12-19T07:01', '2026-12-19T23:59', '2026-12-20T06:59']) await at(h, more);
    assert.deepEqual(said(), []);
    await at(h, '2026-12-20'); // the check is told once, however long nobody does it
    assert.deepEqual(said(), ['mail to mona and max: Checked: check due on Dec 20, 2026 · 1 of 1 seats free']);
    await h.run();
    for (const day of ['2026-12-21', '2026-12-28', '2027-01-04', '2027-01-05']) await at(h, day);
    assert.deepEqual(said(), []); // the last good day
    await at(h, '2027-01-06');
    assert.deepEqual(said(), ['mail to mona and max: Soon expired on Jan 5, 2027 · 5 of 5 seats free']);
    await h.run();
    end(h.file, 2, '2027-01-20'); // a new end is told anew
    await at(h, '2027-01-07');
    assert.deepEqual(said(), ['mail to mona and max: Soon expires on Jan 20, 2027 · 5 of 5 seats free']);
    sql(h.file, 'UPDATE SoftwareEntries SET EndSeenFor = EndsOn WHERE Id = 2'); // "No more reminder"
    await at(h, '2027-01-21');
    assert.deepEqual([said(), Object.keys(told(h) as object).sort()], [['mail to mona and max: Later expired on Jan 18, 2027 · 5 of 5 seats free'], ['1 end', '3 end', '4 check']]);
});

test('a mail: its subject, the rows of the morning together, and the line about My Account; in German too', async (t) => {
    const h = await setUp(t, [1, 'Adobe CC', { seats: 10, ends: '2027-01-15' }], [2, 'CAD', { version: '<b>7</b>', seats: 1, ends: '2027-01-15' }]);
    setting(h.file, 'email.recipients', 'desk@example.test');
    await at(h, '2026-12-16');
    const [mona, , desk] = h.mails();
    assert.deepEqual([mona!.subject, mona!.text, mona!.group, mona!.user, desk!.user], ['Software or licence due',
        'Adobe CC expires on Jan 15, 2027 · 10 of 10 seats free\nCAD <b>7</b> expires on Jan 15, 2027 · 1 of 1 seats free\n\nMy Account sets which of these mails arrive.', 'software:2026-12-16', 4, null]);
    assert.ok(mona!.html.includes('CAD &lt;b&gt;7&lt;/b&gt;') && !desk!.text.includes('My Account'));
    entry(h.file, 3, 'Kasse', { seats: 2, ends: '2027-01-16' });
    setting(h.file, 'email.language', 'de');
    setting(h.file, 'ntfy.language', 'de');
    ntfyOn(h.file, NOWHERE);
    await at(h, '2026-12-17');
    const [push] = rows(h.file, "SELECT Payload FROM Notifications WHERE Kind = 'notice'");
    assert.deepEqual([h.mails().at(-1)!.subject, h.mails().at(-1)!.text, push!['Payload'] && (JSON.parse(String(push!['Payload'])) as object)],
        ['Software oder Lizenz fällig', 'Kasse läuft am 16. Jan. 2027 ab · 2 von 2 Plätzen frei', { lines: ['Kasse läuft am 16. Jan. 2027 ab · 2 von 2 Plätzen frei'], count: 1 }]);
});

test('no double and no flood: down at 07:00, two ticks at once, a failure in the middle, the module off and on again', async (t) => {
    const h = await setUp(t, [1, 'Adobe CC', { seats: 5, ends: '2027-01-15' }], [2, 'CAD', { seats: 5, ends: '2027-01-18' }]), said = news(h);
    h.clock.set(Date.parse('2026-12-16T15:20:00Z')); // back late
    await Promise.all([h.plan.tick(), h.plan.tick()]);
    await h.plan.tick();
    assert.deepEqual(said(), ['mail to mona and max: Adobe CC expires on Jan 15, 2027 · 5 of 5 seats free']);
    await h.run();
    h.clock.set(Date.parse('2026-12-19T07:00:00Z'));
    const before = [told(h), fact(h.file, 'software.day')];
    await failing((text) => (text.includes('INSERT INTO "NotificationDeliveries"') || text.includes('INSERT INTO NotificationDeliveries') ? 'stopped here' : null), () => h.plan.tick());
    assert.deepEqual([said(), told(h), fact(h.file, 'software.day')], [[], ...before], 'all of it or nothing');
    assert.deepEqual(h.lines.filter((l) => l.msg === 'mail-plan-failed').map((l) => l['error']), ['stopped here']);
    await h.plan.tick();
    assert.equal(said().length, 1);
    await h.run();

    moduleOn(h, false);
    end(h.file, 1, '2026-12-01');
    await at(h, '2026-12-20');
    assert.deepEqual([rows(h.file, "SELECT Key FROM NodeState WHERE Key IN ('software.day', 'software.told')"), said()], [[], []]);
    const quiet = await statements(() => at(h, '2026-12-21'));
    assert.ok(quiet.length > 0 && !quiet.some(({ sql: text }) => /BEGIN IMMEDIATE|INSERT|UPDATE|DELETE|SoftwareEntries/.test(text)), 'off: a tick only reads, and nothing of software');
    moduleOn(h);
    await at(h, '2026-12-21T12:00');
    await at(h, '2026-12-22');
    assert.deepEqual([said(), Object.keys(told(h) as object)], [[], ['1 end', '2 end']]);
});

test('a restore, and the data of before an update: what fell due since is told at the next 07:00, once', async (t) => {
    const h = await setUp(t, [1, 'Adobe CC', { seats: 5, ends: '2027-01-15' }], [2, 'CAD', { seats: 5, ends: '2027-01-18' }]), said = news(h);
    const back = async (iso: string, reason: 'restore' | 'rollback'): Promise<void> => {
        const db = openDb(h.file);
        dropOpen(db, reason, Date.parse(`${iso}:00Z`));
        db.close();
        await at(h, iso);
    };
    await back('2026-12-16T02:00', 'restore');
    await back('2026-12-16T06:30', 'rollback');
    assert.deepEqual([said(), fact(h.file, 'software.day')], [[], 'daily 2026-12-15']);
    await at(h, '2026-12-16');
    assert.equal(said().length, 1);
    // Another copy, of 16 December in the afternoon, comes back on 25 December: at once nothing, then what fell due since. The mail that was open in the copy
    // is dropped, so that row is told with it
    await back('2026-12-25T14:00', 'restore');
    assert.deepEqual([said(), h.mails().map((m) => m.state)], [[], ['dropped', 'dropped']]);
    await at(h, '2026-12-26');
    assert.deepEqual(said(), ['mail to mona and max: Adobe CC expires on Jan 15, 2027 · 5 of 5 seats free / CAD expires on Jan 18, 2027 · 5 of 5 seats free']);
    await h.run();
    await back('2026-12-26T14:00', 'restore');
    await at(h, '2026-12-27');
    assert.deepEqual(said(), []); // the copy says it was sent
});

test('told is only what reached somebody: ntfy down over the day, one of two channels, and a message still on its way', async (t) => {
    const h = await setUp(t, [1, 'Adobe CC', { seats: 5, ends: '2027-01-15' }], [2, 'CAD', { seats: 5, ends: '2027-01-16' }]), said = news(h), line = 'Adobe CC expires on Jan 15, 2027 · 5 of 5 seats free';
    setting(h.file, 'module.email.enabled', 'false');
    ntfyOn(h.file, NOWHERE);
    await at(h, '2026-12-16');
    assert.deepEqual([said(), told(h)], [[`push: ${line}`], { '1 end': { value: '2027-01-15 soon', in: [1] } }]);
    await h.run();
    await at(h, '2026-12-16T09:00');
    assert.equal(deliveries(h.file)[0]!['State'], 'pending');
    h.clock.set(Date.parse('2026-12-16T14:00:00Z'));
    await h.run(); // too old by now
    assert.equal(deliveries(h.file)[0]!['State'], 'dropped');
    // The next morning ntfy is back: the row is in the message of that day
    const server = await receiver(t);
    setting(h.file, 'ntfy.server', server.base);
    await at(h, '2026-12-17');
    assert.deepEqual(said(), [`push: ${line} / CAD expires on Jan 16, 2027 · 5 of 5 seats free`]);
    // The sender stands still: what is not handed out yet is on its way, not lost
    entry(h.file, 3, 'Kasse', { seats: 5, ends: '2027-01-17' });
    await at(h, '2026-12-18');
    assert.deepEqual(said(), ['push: Kasse expires on Jan 17, 2027 · 5 of 5 seats free']);
    h.clock.set(Date.parse('2026-12-18T07:00:10Z'));
    await h.run(); // the first of the two is too old for a push, and nobody got it
    assert.deepEqual(server.got.map((g) => g.body), ['Kasse expires on Jan 17, 2027 · 5 of 5 seats free']);
    await at(h, '2026-12-19');
    assert.deepEqual(said(), [`push: ${line} / CAD expires on Jan 16, 2027 · 5 of 5 seats free`]);
    await h.run();
    // One channel is enough: the mail arrives, the push does not
    setting(h.file, 'module.email.enabled', 'true');
    setting(h.file, 'ntfy.server', NOWHERE);
    entry(h.file, 4, 'Office', { seats: 5, ends: '2027-01-19' });
    await at(h, '2026-12-20');
    assert.equal(said().length, 2);
    await h.run();
    h.clock.set(Date.parse('2026-12-20T20:00:00Z'));
    await h.run();
    assert.deepEqual(deliveries(h.file).slice(-3).map((d) => `${String(d['Channel'])} ${String(d['State'])}`).sort(), ['mail sent', 'mail sent', 'ntfy dropped']);
    await at(h, '2026-12-21');
    assert.deepEqual([said(), new Set(Object.values(told(h) as Record<string, { in: number[] }>).map((row) => row.in.length))], [[], new Set([0])]);
    // Cleaned up before anybody looked: told
    entry(h.file, 5, 'Rare', { seats: 5, ends: '2027-01-20' });
    await at(h, '2026-12-22');
    said();
    sql(h.file, 'DELETE FROM NotificationDeliveries');
    sql(h.file, 'DELETE FROM Notifications');
    await at(h, '2027-01-04');
    assert.deepEqual(said(), []);
});

test('with nobody to tell nothing counts as told: the first morning after a channel is there tells all of it in one message', async (t) => {
    const h = await setUp(t, [1, 'January', { seats: 5, ends: '2027-01-31' }], [2, 'February', { seats: 5, ends: '2027-02-28' }], [3, 'Told before', { seats: 5, ends: '2027-01-05' }]), said = news(h);
    setting(h.file, 'email.roles', ''); // the mail server is there, but nobody gets anything
    addEndpoint(h.file, NOWHERE, { events: 'item.checkout' });
    for (const day of ['2026-12-16', '2027-01-06', '2027-02-10', '2027-03-15']) await at(h, day);
    assert.deepEqual([said(), told(h), rows(h.file, 'SELECT Id FROM Notifications').length], [[], { '3 end': { value: '2027-01-05 soon', in: [] } }, 0]);
    ntfyOn(h.file, NOWHERE, { on: [] });
    setting(h.file, 'ntfy.notify.software', 'false');
    addEndpoint(h.file, NOWHERE); // of all events, but its module is off
    setting(h.file, 'module.webhooks.enabled', 'false');
    await at(h, '2027-03-16');
    assert.deepEqual([said(), Object.keys(told(h) as object)], [[], ['3 end']]);
    setting(h.file, 'ntfy.notify.software', null);
    await at(h, '2027-03-17');
    assert.deepEqual(said(), ['push: Told before expired on Jan 5, 2027 · 5 of 5 seats free / January expired on Jan 31, 2027 · 5 of 5 seats free / February expired on Feb 28, 2027 · 5 of 5 seats free']);
});

test('a booking in the same minute: its mail and this one are apart, and what became of one says nothing of the other', async (t) => {
    const h = await setUp(t, [1, 'Adobe CC', { seats: 5, ends: '2027-01-15' }]), said = news(h);
    setting(h.file, 'email.notify.software', 'false');
    ntfyOn(h.file, NOWHERE);
    h.clock.set(Date.parse('2026-12-16T06:59:50Z'));
    h.notice('lost', { item: 'Drill', by: 'Sam', quantity: 1 });
    await at(h, '2026-12-16');
    assert.equal(said().length, 1);
    h.clock.set(Date.parse('2026-12-16T07:01:00Z'));
    await h.plan.tick();
    assert.deepEqual(h.mails().map((m) => [m.group, m.subject]), [['events:1', '1x Drill marked as lost, last with Sam'], ['events:1', '1x Drill marked as lost, last with Sam']]);
    await h.run();
    h.clock.set(Date.parse('2026-12-16T20:00:00Z'));
    await h.run();
    assert.deepEqual(deliveries(h.file).map((d) => `${String(d['Channel'])} ${String(d['State'])}`).sort(), ['mail sent', 'mail sent', 'ntfy dropped', 'ntfy dropped']);
    await at(h, '2026-12-17');
    assert.equal(said().length, 1, 'the mail about the drill arrived, but not the push about the licence');
    assert.ok(!h.lines.some((l) => l.msg === 'mail-bad-row' || l.msg === 'notify-bad-row'));
});

test('beside the summary exactly one mail names a row: daily, weekly on this day and on another, off, and turned off by a person', async (t) => {
    // Wednesday; Monday is the 14th
    for (const [mode, day, ends, summary, own] of [['daily', '2026-12-16', '2027-01-15', 'mona max desk', ''], ['weekly', '2026-12-21', '2027-01-20', 'mona max desk', ''],
        ['weekly', '2026-12-16', '2027-01-15', '', 'mona max desk'], ['off', '2026-12-16', '2027-01-15', '', 'mona max desk']] as const) {
        const h = await setUp(t, [1, 'Adobe CC', { seats: 5, ends }]);
        setting(h.file, 'email.summary.mode', mode);
        setting(h.file, 'email.recipients', 'desk@example.test');
        await h.plan.tick();
        const to = (group: string): string => h.mails().filter((m) => m.group.startsWith(`${group}:`) && m.text.includes('Adobe CC expires on')).map((m) => m.target.split('@')[0]).join(' ');
        await at(h, day);
        assert.deepEqual([to('summary'), to('software')], [summary, own], `${mode} ${day}`);
        await h.run();
        await at(h, new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10));
        // Told by either, so not again on the day after; what was sent has no text any more
        assert.deepEqual([to('software'), told(h)], ['', { '1 end': { value: `${ends} soon`, in: [] } }]);
    }
    const alone = await setUp(t, [1, 'Adobe CC', { seats: 5, ends: '2027-01-15' }]);
    setting(alone.file, 'email.off.5', 'software');
    await at(alone, '2026-12-16');
    assert.deepEqual(alone.mails().map((m) => `${m.group} ${m.target}`), ['software:2026-12-16 mona@example.test'], 'switched off, and no summary either');
    const h = await setUp(t, [1, 'Adobe CC', { seats: 5, ends: '2027-01-15' }]);
    setting(h.file, 'email.summary.mode', 'daily');
    setting(h.file, 'email.off.4', 'summary');
    setting(h.file, 'email.off.5', 'software');
    await h.plan.tick();
    await at(h, '2026-12-16');
    assert.deepEqual(h.mails().map((m) => `${m.group} ${m.target}`), ['summary:2026-12-16 max@example.test', 'software:2026-12-16 mona@example.test']);
    // A summary that did not arrive stands for nothing: sent by hand before 07:00, and refused
    end(h.file, 1, '2027-01-19');
    setting(h.file, 'email.summary.mode', 'off');
    notify(h.file, 'mail', 'summary', { software: ['1 end 2027-01-19 soon'] }, h.clock.now());
    sql(h.file, `INSERT INTO NotificationDeliveries (NotificationId, Key, Channel, Target, Recipient, GroupKey, State, Attempts, NextAt, NotAfter, CreatedAt, DoneAt)
        SELECT max(Id), 'k', 'mail', 'mona@example.test', 4, 'summary:2026-12-20', 'failed', 1, 0, 0, 0, 1 FROM Notifications`);
    await at(h, '2026-12-20');
    assert.deepEqual(h.mails().at(-1)!.group, 'software:2026-12-20');
});

test('beside a summary that does not list a row its mail goes out: more than it has room for, entered after "Send summary now", and a weekly one that is late', async (t) => {
    const names = (h: PlanHarness, group: string, name: string): string => h.mails().filter((m) => m.group === group && m.text.includes(`${name} expires on`)).map((m) => m.target.split('@')[0]).join(' ');
    // 100 that ended long ago fill the list of the summary, and what comes near its end is only counted there; mona has no summary
    const full = await setUp(t);
    setting(full.file, 'email.summary.mode', 'daily');
    setting(full.file, 'email.off.4', 'summary');
    await full.plan.tick();
    for (let i = 1; i <= 100; i++) entry(full.file, i, `Old ${i}`, { seats: 1, ends: i <= 99 ? '2026-11-01' : '2026-12-15' });
    entry(full.file, 200, 'Newest', { seats: 1, ends: '2026-12-30' });
    await at(full, '2026-12-16');
    assert.deepEqual(full.mails().map((m) => `${m.group} ${m.target} ${m.text.split('\n').filter((line) => / expire[sd] on /.test(line)).length}`),
        ['summary:2026-12-16 max@example.test 100', 'software:2026-12-16 mona@example.test 101', 'software:2026-12-16 max@example.test 1']);
    assert.deepEqual([names(full, 'summary:2026-12-16', 'Newest'), names(full, 'software:2026-12-16', 'Newest')], ['', 'mona max']);
    // Each row remembers the messages that name it: the 100 the summary and mona's mail, the new one the two mails
    assert.deepEqual([(told(full) as Record<string, unknown>)['1 end'], (told(full) as Record<string, unknown>)['200 end']], [{ value: '2026-11-01 past', in: [1, 2] }, { value: '2026-12-30 soon', in: [2, 3] }]);

    const byHand = await setUp(t, [1, 'Listed', { seats: 1, ends: '2027-01-15' }], [2, 'Renewed', { seats: 1, ends: '2027-01-15' }]);
    byHand.clock.set(Date.parse('2026-12-16T06:00:00Z'));
    assert.equal(await summaryNow(accessTo(byHand.file), SERVER, repositoryTexts(), byHand.clock.now(), 1_000), 2);
    entry(byHand.file, 3, 'Entered', { seats: 1, ends: '2026-12-30' });
    end(byHand.file, 2, '2027-01-10');
    await at(byHand, '2026-12-16');
    const [first] = byHand.mails().filter((m) => m.group === 'software:2026-12-16');
    assert.deepEqual([byHand.mails().map((m) => m.group), first!.text.split('\n\n')[0]], [['summary:2026-12-16', 'summary:2026-12-16', 'software:2026-12-16', 'software:2026-12-16'],
        'Entered expires on Dec 30, 2026 · 1 of 1 seats free\nRenewed expires on Jan 10, 2027 · 1 of 1 seats free']);
    await byHand.run();
    await at(byHand, '2026-12-17');
    assert.equal(byHand.mails().length, 4);
    // One sent by hand during the day is not that of the next morning
    entry(byHand.file, 4, 'At noon', { seats: 1, ends: '2026-12-31' });
    byHand.clock.set(Date.parse('2026-12-17T12:00:00Z'));
    assert.equal(await summaryNow(accessTo(byHand.file), SERVER, repositoryTexts(), byHand.clock.now(), 1_000), 2);
    await at(byHand, '2026-12-18');
    assert.equal(names(byHand, 'software:2026-12-18', 'At noon'), 'mona max');

    // Monday is the 21st; the server is back on Tuesday, or in the night after it, when the summary goes by the day that has begun
    for (const [back, slot, ends] of [['2026-12-22T09:00', '2026-12-22', '2027-01-20'], ['2026-12-23T02:00', '2026-12-22', '2026-12-22']] as const) {
        const late = await setUp(t);
        setting(late.file, 'email.summary.mode', 'weekly');
        await at(late, '2026-12-20');
        entry(late.file, 1, 'Adobe CC', { seats: 5, ends });
        await at(late, back);
        assert.deepEqual([late.mails().map((m) => m.group), fact(late.file, 'software.day')], [['summary:2026-12-21', 'summary:2026-12-21'], `daily ${slot}`], back);
    }
    // What the summary of that night says of its new day is not said again at 07:00
    const night = await setUp(t);
    setting(night.file, 'email.summary.mode', 'weekly');
    await at(night, '2026-12-20');
    entry(night.file, 1, 'Adobe CC', { seats: 5, ends: '2027-01-22' });
    await at(night, '2026-12-23T02:00');
    entry(night.file, 2, 'Entered', { seats: 1, ends: '2026-12-30' });
    await at(night, '2026-12-23');
    assert.deepEqual([names(night, 'summary:2026-12-21', 'Adobe CC'), names(night, 'software:2026-12-23', 'Adobe CC'), names(night, 'software:2026-12-23', 'Entered')], ['mona max', '', 'mona max']);
});

test('the summary could not be written as the database was busy: the messages wait for it, so nobody gets the rows twice', async (t) => {
    const h = await setUp(t, [1, 'Adobe CC', { seats: 5, ends: '2027-01-15' }]);
    setting(h.file, 'email.summary.mode', 'daily');
    await h.plan.tick();
    h.clock.set(Date.parse('2026-12-16T07:00:00Z'));
    const busy = Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR', errcode: 5 });
    // Only the summary reads what is set aside, so the step of the messages would go through
    let met = 0;
    await failing((text) => { if (text.includes('"PreparedConsumables"')) { met++; throw busy; } return null; }, () => h.plan.tick());
    assert.deepEqual([met > 0, h.mails(), fact(h.file, 'software.day')], [true, [], 'daily 2026-12-15']);
    await h.plan.tick();
    assert.deepEqual(h.mails().map((m) => m.group), ['summary:2026-12-16', 'summary:2026-12-16']);
});

test('many at once: one push below what ntfy takes, one mail with 200 lines, and an event for each at the webhooks that want it', async (t) => {
    const h = await setUp(t), hooked = await receiver(t), all = await receiver(t), ntfy = await receiver(t);
    const chosen = addEndpoint(h.file, hooked.base, { events: 'item.checkout,item.lost' });
    addEndpoint(h.file, all.base);
    ntfyOn(h.file, ntfy.base);
    for (let i = 1; i <= 201; i++) entry(h.file, i, `Licence ${String(i).padStart(3, '0')} für die Werkstatt`, { seats: 5, ends: '2027-01-15' });
    entry(h.file, 300, 'Debian', { version: '13', check: '2026-12-16' });
    sql(h.file, "INSERT INTO InventoryItems (Id, Name, Quantity, MinimumQuantity, ItemType, LocationRequired, IsPublic, IsMetadataMatched, CreatedAt, UpdatedAt, CreatedByUserId) VALUES (1, 'Laptop', 1, 0, 1, 0, 0, 0, '2026-01-05 00:00:00', '2026-01-05 00:00:00', 1)");
    sql(h.file, "INSERT INTO ItemUnits (Id, InventoryItemId, SerialNumber, SerialKey, CreatedAt, LeftStock) VALUES (1, 1, 'L1', 'L1', '2026-01-05 00:00:00', 0)");
    sql(h.file, "INSERT INTO DeviceSoftware (SoftwareId, UnitId, CreatedAt) VALUES (300, 1, '2026-01-05 00:00:00')");
    await at(h, '2026-12-16');
    assert.equal(h.mails()[0]!.text.split('\n\n')[0]!.split('\n').length, 201);
    assert.ok(h.mails()[0]!.text.includes('... and 2 more'));
    for (let i = 0; i < 300 && all.got.length < 202; i++) await h.run();
    const [push] = ntfy.got;
    assert.deepEqual([ntfy.got.length, push!.headers['title'], push!.headers['tags']], [1, 'Software or licence due', 'calendar']);
    const lines = push!.body.split('\n');
    assert.ok(Buffer.byteLength(push!.body) <= 4_000 && lines.at(-1) === `…and ${202 - lines.length + 1} more`, push!.body.slice(-60));
    assert.deepEqual([hooked.got.length, all.got.length], [0, 202]);
    const bodies = all.got.map((g) => JSON.parse(g.body) as { event: string; data: unknown });
    assert.deepEqual(bodies.find((b) => JSON.stringify(b).includes('Debian')), { event: 'software.due', timestamp: '2026-12-16T07:00:00Z',
        data: { entry: { kind: 'software', id: 300, name: 'Debian', version: '13' }, why: 'check', date: '2026-12-16', stage: 'due', devices: 1, seats: null } });
    assert.deepEqual(bodies.find((b) => JSON.stringify(b).includes('Licence 001'))!.data, { entry: { kind: 'licence', id: 1, name: 'Licence 001 für die Werkstatt', version: null },
        why: 'end', date: '2027-01-15', stage: 'soon', devices: 0, seats: 5 });
    // Its box is ticked: from then on it is told too
    sql(h.file, "UPDATE WebhookEndpoints SET Events = 'item.checkout,software.due' WHERE Id = ?", chosen);
    end(h.file, 1, '2026-12-16');
    await at(h, '2026-12-17');
    await h.run();
    await h.run();
    assert.deepEqual(hooked.got.map((g) => (JSON.parse(g.body) as { data: { date: string; stage: string } }).data).map((d) => `${d.date} ${d.stage}`), ['2026-12-16 past']);
    // Nothing holds the key of a licence, whether it has one, or the notes
    const every = JSON.stringify([rows(h.file, 'SELECT Payload FROM Notifications'), deliveries(h.file), rows(h.file, 'SELECT Value FROM NodeState'), h.lines, ntfy.got, all.got, hooked.got]);
    assert.doesNotMatch(every, /KEYMARK|NOTEMARK|hasKey/i);
});

test('a notice this release does not know, as one of a later release would leave: logged and passed over, the others and the mails go', async (t) => {
    const h = await setUp(t), ntfy = await receiver(t);
    ntfyOn(h.file, ntfy.base);
    h.notice('lost', { item: 'Drill', by: 'Sam', quantity: 1 });
    const id = h.notice('of a later release', { lines: ['x'], count: 1 });
    h.notice('lost', { item: 'Saw', by: 'Sam', quantity: 1 });
    await h.later();
    await h.run();
    await h.run();
    assert.deepEqual([ntfy.got.map((g) => g.body).sort(), h.server.recipients().length], [['Drill (last with Sam) marked as lost', 'Saw (last with Sam) marked as lost'], 2]);
    assert.deepEqual(h.lines.filter((l) => l.level !== 'info' && String(l['id']) === String(id)).map((l) => l.msg).sort(), ['mail-bad-row', 'notify-bad-row']);
});

test('the list of what was told: what this release does not write counts as none', () => {
    for (const none of [undefined, '', 'x', '[]', 'null', '7']) assert.equal(readTold(none), null, String(none));
    assert.deepEqual([...readTold('{"1 end":{"value":"a","in":[3]},"2 end":{"value":"b","in":[]},"3 end":{"value":7,"in":[]},"4 end":{"value":"a"},"5 end":{"value":"a","in":["x"]},"6 end":null}')!],
        [['1 end', { value: 'a', in: [3] }], ['2 end', { value: 'b', in: [] }]]);
});

test('a list that cannot be read, or a day that is missing: written anew, and nothing is sent at once', async (t) => {
    const h = await setUp(t, [1, 'Adobe CC', { seats: 5, ends: '2027-01-15' }], [2, 'CAD', { seats: 5, ends: '2027-01-16' }]), said = news(h);
    sql(h.file, "UPDATE NodeState SET Value = 'x' WHERE Key = 'software.told'");
    await at(h, '2026-12-16');
    assert.deepEqual([said(), told(h)], [[], { '1 end': { value: '2027-01-15 soon', in: [] } }]);
    sql(h.file, "DELETE FROM NodeState WHERE Key = 'software.day'");
    await at(h, '2026-12-17T12:00');
    assert.deepEqual([said(), fact(h.file, 'software.day')], [[], 'daily 2026-12-17']);
    await at(h, '2026-12-17T12:00');
    await at(h, '2026-12-18');
    assert.deepEqual(said().length, 1);
});

test('the day begins at 07:00 of the site', async (t) => {
    const h = await setUp(t, [1, 'Adobe CC', { seats: 5, ends: '2027-01-15' }]), said = news(h);
    setting(h.file, 'general.timezone', 'America/New_York');
    await at(h, '2026-12-16T07:00');
    assert.equal(said().length, 0);
    await at(h, '2026-12-16T11:59');
    assert.equal(said().length, 0);
    await at(h, '2026-12-16T12:00');
    assert.equal(said().length, 1);
    h.clock.add(MINUTE);
    await h.plan.tick();
    assert.equal(said().length, 0);
});
