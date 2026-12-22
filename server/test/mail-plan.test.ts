// The plan of the mails about events (notify/mail-plan.ts, #13) on a real database file: who gets which mail, once, and
// when nothing is written at all. The low stock rules over time: mail-plan-stock.test.ts; the summary: mail-plan-summary.test.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMailPlan, PLAN_CHARS } from '../src/notify/mail-plan.ts';
import { failing, mailReady, person, planHarness, SENT, statements } from './mail-helpers.ts';
import { deliveries, fact, MINUTE, notify, NOW, ntfyOn, receiver, setting, sql } from './notify-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

const LOST = { item: 'Drill', by: 'Sam', quantity: 1 };
const out = (n: number) => ({ item: `Item ${n}`, by: 'Sam', client: null, quantity: n });
const writes = (seen: { sql: string }[]): number => seen.filter((s) => s.sql === 'BEGIN IMMEDIATE').length;

test('20 checkouts within a minute are one mail of 20 lines per recipient, sent a minute after the first', async (t) => {
    const h = await planHarness(t);
    setting(h.file, 'email.notify.checkout', 'true');
    for (let n = 1; n <= 20; n++) {
        h.notice('checkout', out(n));
        h.clock.add(2_000);
        await h.plan.tick();
    }
    assert.equal(h.mails().length, 0, 'nothing before the minute is over');
    h.clock.add(MINUTE - 40_001);
    await h.plan.tick();
    assert.equal(h.mails().length, 0, 'a millisecond early');
    h.clock.add(1);
    await h.plan.tick();
    const mails = h.mails();
    assert.deepEqual(mails.map((m) => [m.target, m.to, m.user, m.group, m.state, m.subject]), [
        ['mona@example.test', 'mona@example.test', 4, 'events:20', 'pending', '20 inventory messages'],
        ['max@example.test', 'max@example.test', 5, 'events:20', 'pending', '20 inventory messages'],
    ]);
    assert.deepEqual(mails[0]!.text.split('\n').slice(0, 20), Array.from({ length: 20 }, (_, i) => `Sam checked out ${i + 1}x Item ${i + 1}`));
    const [row] = deliveries(h.file);
    assert.deepEqual([row!['NotificationId'], row!['Attempts'], row!['NextAt'], row!['NotAfter'], row!['CreatedAt'], row!['DoneAt']],
        [20, 0, h.clock.now(), h.clock.now() + 24 * 60 * MINUTE, h.clock.now(), null]);
    assert.match(String(row!['Key']), /^[0-9a-f]{32}$/);
    await h.later();
    await h.later();
    assert.equal(h.mails().length, 2, 'once');
    assert.equal(fact(h.file, 'mail.planned-to'), '20');
    await h.run();
    await h.run();
    assert.deepEqual(h.server.recipients().sort(), ['max@example.test', 'mona@example.test']);
    assert.deepEqual(h.lines.filter((l) => l.level !== 'debug' && l.level !== 'info'), []);
});

test('only the ticked roles, only active accounts; nobody ticked: no mail, and the mark moves on', async (t) => {
    const h = await planHarness(t, { roles: null });
    sql(h.file, "UPDATE Users SET Email = Username || '@example.test' WHERE Id < 4");
    person(h.file, 6, 1, 'gone@example.test', { active: false });
    person(h.file, 7, 1, null);
    h.notice('lost', LOST);
    await h.later();
    assert.deepEqual([h.mails().length, fact(h.file, 'mail.planned-to')], [0, '1']);
    setting(h.file, 'email.roles', 'Manager');
    await h.later();
    assert.equal(h.mails().length, 0, 'an event of before is not mailed later');
    h.notice('lost', LOST);
    await h.later();
    assert.deepEqual(h.mails().map((m) => [m.target, m.subject]), ['mona', 'max'].map((n) => [`${n}@example.test`, '1x Drill marked as lost, last with Sam']));
});

test('who turned an event off gets the other lines, or no mail; extra addresses get everything, without the note about My Account', async (t) => {
    const h = await planHarness(t);
    setting(h.file, 'email.notify.checkin', 'true');
    setting(h.file, 'email.off.4', 'lost');
    setting(h.file, 'email.off.5', 'lost,checkin');
    setting(h.file, 'email.recipients', 'Desk@example.test');
    setting(h.file, 'app.publicBaseUrl', 'https://store.example.test/');
    setting(h.file, 'email.language', 'de');
    h.notice('lost', LOST);
    h.notice('checkin', { item: 'Saw', by: 'Kim', quantity: 2 });
    h.notice('login', { user: 'alex' });
    await h.later();
    const note = 'Unter „Mein Konto“ lässt sich einstellen, welche dieser E-Mails ankommen.\nhttps://store.example.test/Account';
    assert.deepEqual(h.mails().map((m) => [m.target, m.to, m.user, m.subject, m.text]), [
        ['mona@example.test', 'mona@example.test', 4, 'Kim hat 2x Saw zurückgegeben', `Kim hat 2x Saw zurückgegeben\n\n${note}`],
        ['desk@example.test', 'Desk@example.test', null, '2 Meldungen aus dem Inventar', '1x Drill als verloren gemeldet, zuletzt bei Sam\nKim hat 2x Saw zurückgegeben'],
    ]);
});

test('somebody who turned nothing off and an extra address: the same lines, the note only for the user', async (t) => {
    const h = await planHarness(t);
    setting(h.file, 'email.recipients', 'desk@example.test');
    setting(h.file, 'app.publicBaseUrl', 'https://store.example.test');
    h.notice('lost', LOST);
    await h.later();
    const line = '1x Drill marked as lost, last with Sam';
    const withNote = `${line}\n\nMy Account sets which of these mails arrive.\nhttps://store.example.test/Account`;
    assert.deepEqual(h.mails().map((m) => [m.target, m.text, m.html.includes('/Account')]),
        [['mona@example.test', withNote, true], ['max@example.test', withNote, true], ['desk@example.test', line, false]]);
});

test('an address two users share, or one that is an extra address too, gets one mail', async (t) => {
    const h = await planHarness(t);
    setting(h.file, 'email.off.4', 'lost');
    person(h.file, 6, 1, 'MONA@example.test');
    setting(h.file, 'email.recipients', 'max@EXAMPLE.test');
    h.notice('lost', LOST);
    await h.later();
    assert.deepEqual(h.mails().map((m) => [m.target, m.user]), [['mona@example.test', 4], ['max@example.test', null]]);
});

test('one refused address: the others get their mail once', async (t) => {
    const h = await planHarness(t);
    person(h.file, 6, 1, 'kim@example.test');
    h.server.refuse(2);
    h.notice('lost', LOST);
    await h.later();
    for (let i = 0; i < 4; i++) await h.run();
    await h.later();
    await h.run();
    assert.deepEqual(h.mails().map((m) => [m.target, m.state]), [['mona@example.test', 'sent'], ['max@example.test', 'failed'], ['kim@example.test', 'sent']]);
    assert.equal(h.server.recipients().length, 3);
});

test('the email module off, or mail not set up: no mail, and the mark moves on', async (t) => {
    const h = await planHarness(t);
    for (const [key, value] of [['module.email.enabled', 'false'], ['module.email.fromAddress', '']] as const) {
        mailReady(h.file);
        setting(h.file, key, value);
        const id = h.notice('lost', LOST);
        await h.later();
        assert.deepEqual([h.mails().length, fact(h.file, 'mail.planned-to')], [0, String(id)], key);
    }
    mailReady(h.file);
    await h.later();
    assert.equal(h.mails().length, 0);
});

test('the first start mails nothing old, also with a mark that is no number', async (t) => {
    const h = await planHarness(t, { first: false });
    for (let i = 0; i < 3; i++) notify(h.file, 'notice', 'lost', LOST, NOW - 10 * MINUTE);
    await h.plan.tick();
    assert.deepEqual([h.mails().length, fact(h.file, 'mail.planned-to'), fact(h.file, 'mail.summary-day')], [0, '3', 'off']);
    h.notice('lost', LOST);
    sql(h.file, "UPDATE NodeState SET Value = 'x' WHERE Key = 'mail.planned-to'");
    await h.later();
    assert.deepEqual([h.mails().length, fact(h.file, 'mail.planned-to')], [0, '4']);
});

test('a crash before the commit leaves neither mails nor the mark; the next tick makes each mail once', async (t) => {
    const h = await planHarness(t);
    h.notice('lost', LOST);
    let inserted = false;
    await failing((sql) => {
        inserted ||= sql.startsWith('INSERT OR IGNORE INTO NotificationDeliveries');
        return inserted && sql === 'COMMIT' ? 'database or disk is full' : null;
    }, h.later);
    assert.deepEqual([inserted, h.mails().length, fact(h.file, 'mail.planned-to')], [true, 0, '0']);
    assert.deepEqual(h.lines.map((l) => [l.level, l.msg, l['error']]), [['error', 'mail-plan-failed', 'database or disk is full']]);
    await h.plan.tick();
    assert.deepEqual([h.mails().length, fact(h.file, 'mail.planned-to')], [2, '1']);
});

test('the same error is logged once a minute, whatever else fails; a busy database is no error', async (t) => {
    const h = await planHarness(t);
    setting(h.file, 'email.summary.mode', 'daily');
    h.notice('lost', LOST);
    h.clock.add(2 * MINUTE);
    const both = (sql: string): string | null => (sql.includes('INSERT OR IGNORE INTO NotificationDeliveries') ? 'events' : sql.includes('INSERT INTO NodeState') ? 'summary' : null);
    for (let i = 0; i < 5; i++) {
        await failing(both, h.plan.tick);
        h.clock.add(5_000);
    }
    assert.deepEqual(h.lines.map((l) => l['error']), ['events', 'summary']);
    h.clock.add(MINUTE);
    await failing(both, h.plan.tick);
    assert.equal(h.lines.length, 4);
    // Another program holds the write lock: left to the next tick within the time the sender waits
    const { DatabaseSync } = await import('node:sqlite');
    const other = new DatabaseSync(h.file);
    other.exec('BEGIN IMMEDIATE');
    const started = performance.now();
    await h.plan.tick();
    const took = performance.now() - started;
    other.exec('ROLLBACK');
    other.close();
    assert.deepEqual([h.lines.length, h.mails().length], [4, 0]);
    assert.ok(took < 1_000, `gave up after ${took} ms`);
    await h.plan.tick();
    assert.equal(h.mails().length, 2);
});

test('an idle tick opens no write transaction, with mail on, off or an event that is not a minute old', async (t) => {
    const h = await planHarness(t);
    const idle = async (why: string): Promise<void> => {
        const seen = await statements(h.plan.tick);
        assert.ok(seen.length > 0, why);
        assert.equal(writes(seen), 0, why);
    };
    await idle('nothing new');
    setting(h.file, 'email.summary.mode', 'daily');
    assert.equal(writes(await statements(h.plan.tick)), 1, 'the mode changed');
    await idle('the summary waits for its time');
    mailReady(h.file, false);
    await idle('the module off');
    h.notice('lost', LOST);
    await idle('collecting');
    h.clock.add(MINUTE);
    assert.equal(writes(await statements(h.plan.tick)), 1, 'the module off: the mark only');
    await idle('the module off, after that');
});

test('a bad row is logged once with its id and never stops the plan; an old one gives no line', async (t) => {
    const h = await planHarness(t);
    h.notice('lost', 'no json');
    sql(h.file, "INSERT INTO Notifications (Kind, Name, Payload, Source, CreatedAt) VALUES ('notice', 'lost', '{}', 'dotnet', 'yesterday')");
    notify(h.file, 'notice', 'lost', { ...LOST, item: 'Old' }, NOW - 25 * 60 * MINUTE);
    h.notice('lost', { ...LOST, item: 'x'.repeat(300_000) });
    h.notice('checkout', {}); // off, and bad
    h.notice('lost', LOST);
    await h.later();
    await h.later();
    assert.deepEqual(h.mails().map((m) => m.subject), Array(2).fill('1x Drill marked as lost, last with Sam'));
    assert.deepEqual(h.lines.map((l) => [l.level, l.msg, l['id']]), [1, 2, 4, 5].map((id) => ['warn', 'mail-bad-row', id]));
    assert.ok(!JSON.stringify(h.lines).includes('Drill'));
});

test('names of any length: short lines in the mails, and large rows in several plans', async (t) => {
    const h = await planHarness(t);
    const count = 40;
    for (let n = 0; n < count; n++) h.notice('lost', { item: `Drill ${n}`, by: 'x'.repeat(250_000), quantity: 1 });
    h.clock.add(MINUTE);
    await h.plan.tick();
    const first = Number(fact(h.file, 'mail.planned-to'));
    assert.ok(first * 250_000 >= PLAN_CHARS && (first - 1) * 250_000 < PLAN_CHARS, `${first} rows`);
    await h.plan.tick();
    assert.equal(fact(h.file, 'mail.planned-to'), String(count));
    const mona = h.mails().filter((m) => m.user === 4);
    assert.deepEqual(mona.flatMap((m) => m.text.split('\n\n')[0]!.split('\n')),
        Array.from({ length: count }, (_, n) => `1x Drill ${n} marked as lost, last with ${'x'.repeat(199)}…`));
    assert.ok(mona.every((m) => m.html.length < 20_000));
});

test('a clock that stepped back holds nothing up', async (t) => {
    const h = await planHarness(t);
    h.notice('lost', LOST);
    h.clock.add(-60 * MINUTE);
    await h.plan.tick();
    assert.equal(h.mails().length, 2);
});

test('more than 2,000 rows: the rest at the next tick; for 50 people under 100 ms in the transaction', async (t) => {
    const h = await planHarness(t);
    setting(h.file, 'email.notify.checkout', 'true');
    for (let id = 100; id < 148; id++) person(h.file, id, 1, `user${id}@example.test`, id % 3 === 0 ? { off: 'lost' } : id % 3 === 1 ? { off: 'login' } : {});
    const times: number[] = [];
    for (let round = 1; round <= 3; round++) {
        sql(h.file, `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2001) INSERT INTO Notifications (Kind, Name, Payload, Source, CreatedAt)
            SELECT 'notice', CASE i % 2 WHEN 0 THEN 'checkout' ELSE 'lost' END, json_object('item', 'Item ' || i, 'by', 'Sam', 'client', NULL, 'quantity', 1), 'dotnet', ? FROM n`, h.clock.now());
        h.clock.add(MINUTE);
        const seen = await statements(h.plan.tick);
        const [begin, commit] = [seen.find((s) => s.sql === 'BEGIN IMMEDIATE')!, seen.find((s) => s.sql === 'COMMIT')!];
        times.push(commit.at - begin.at);
        assert.equal(h.mails().length, round * 100 - 50 - (round - 1) * 16, 'a mail for each of the 50');
        await h.plan.tick();
        // The row left over is a lost one, which a third of the 48 turned off
        assert.equal(h.mails().length, round * 100 - round * 16);
    }
    assert.equal(h.mails()[0]!.text.split('\n')[200], '... and 1800 more');
    assert.ok(Math.min(...times) < 100, `took ${times.map(Math.round).join(', ')} ms`);
});

test('without mails, pushes and their bytes are what they were; the plan writes no delivery', async (t) => {
    const h = await planHarness(t, { roles: null });
    const r = await receiver(t);
    ntfyOn(h.file, r.base);
    for (const [name, payload] of [['checkout', { item: 'Drill', by: 'Sam', client: null }], ['checkin', { item: 'Drill', by: 'Sam' }], ['lost', { item: 'Drill', by: 'Sam' }]] as const) {
        h.notice(name, payload);
        h.notice(name, { ...payload, quantity: 3 });
    }
    await h.later();
    for (let i = 0; i < 3; i++) await h.run();
    assert.equal(r.got.length, 6);
    const said = r.got.map((g) => [g.body, g.headers['title'], g.headers['tags'], g.headers['priority']]);
    for (const i of [0, 2, 4]) assert.deepEqual(said[i], said[i + 1]);
    assert.deepEqual(deliveries(h.file).filter((d) => d['Channel'] === 'mail'), []);
});

test('a plan that was stopped writes nothing more, and a tick during another one does nothing', async (t) => {
    const h = await planHarness(t);
    h.notice('lost', LOST);
    h.clock.add(MINUTE);
    await Promise.all([h.plan.tick(), h.plan.tick()]);
    assert.equal(h.mails().length, 2);
    h.notice('lost', LOST);
    h.clock.add(MINUTE);
    const plan = createMailPlan(h.ctx, repositoryTexts());
    const going = plan.tick();
    plan.stop();
    await going;
    await plan.tick();
    assert.deepEqual([h.mails().length, fact(h.file, 'mail.planned-to')], [2, '1']);
});

test('suspended after the plan: the mail is not sent, the others are', async (t) => {
    const h = await planHarness(t);
    h.notice('lost', LOST);
    await h.later();
    sql(h.file, 'UPDATE Users SET IsActive = 0 WHERE Id = 4');
    for (let i = 0; i < 3; i++) await h.run();
    assert.deepEqual(deliveries(h.file).map((d) => [d['Target'], d['State'], d['LastResult']]),
        [['mona@example.test', 'dropped', 'recipient-gone'], ['max@example.test', 'sent', SENT]]);
});

test('mails to several domains go one at a time', async (t) => {
    const h = await planHarness(t);
    person(h.file, 6, 1, 'kim@other.test');
    h.notice('lost', LOST);
    await h.later();
    h.sender.tick();
    assert.equal(deliveries(h.file).filter((d) => d['State'] === 'sending').length, 1);
    for (let i = 0; i < 3; i++) await h.run();
    assert.deepEqual(h.mails().map((m) => m.state), ['sent', 'sent', 'sent']);
});
