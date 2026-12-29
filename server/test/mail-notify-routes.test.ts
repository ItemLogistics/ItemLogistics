// The routes of the card "Email notifications" (#13, modules/email/mail-notify-routes.ts) on a real createApp and database file:
// who may use them, what is saved and refused, that no answer or log line holds the address of a user, the extra
// addresses on a provider-hosted site, "Send summary now" once a minute, and the line about the last mail.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { MAIL_TARGET, writeTargets } from '../src/db/notify-queue.ts';
import { statusText } from '../src/modules/email/mail-errors.ts';
import type { NotifyContext } from '../src/notify/sender.ts';
import { cleaned, cleanUpRun } from '../src/notify/retention.ts';
import { mailSettings } from '../src/notify/settings.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { accessTo, openDb, type At } from './any-db.ts';
import { newKey } from './helpers.ts';
import { item, person } from './mail-helpers.ts';
import { deliveries, notifyDb, NOW, rows, SECOND, setting, sql, type LogLine } from './notify-helpers.ts';
import { ALEX, clock } from './signin-helpers.ts';
import { smtpOn } from './smtp-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

type Test = { after(fn: () => void): void };
const KEY = newKey();
const FORM = { roles: 'Manager', recipients: '', checkout: false, checkin: false, lost: true, lowstock: false, login: false, summary: 'off' };
const PATHS: [string, string, unknown][] = [['GET', '/api/mail/notify', undefined], ['POST', '/api/mail/notify', FORM], ['POST', '/api/mail/summary', undefined]];

function setUp(t: Test, options: { db?: boolean; ready?: boolean } = {}) {
    const file = notifyDb(t);
    setting(file, 'module.email.enabled', 'true');
    setting(file, 'general.timezone', 'UTC');
    if (options.ready !== false) {
        setting(file, 'module.email.fromAddress', 'store@example.test');
        smtpOn(file, { port: '1' }); // nothing is sent here: the sender does not run
    }
    person(file, 4, 1, 'mona.secret@example.test');
    person(file, 5, 1, null);
    person(file, 6, 1, 'gone.secret@example.test', { active: false });
    person(file, 7, 2, 'broken.secret');
    const lines: LogLine[] = [], answers: string[] = [], time = clock(NOW);
    const log = (level: string, msg: string, fields = {}) => void lines.push({ level, msg, ...fields });
    const notify: NotifyContext = { place: file, second: SECOND, outbound: 'loopback', now: time.now, log };
    const sessions = createSessionStore(file, { now: time.now });
    const app = createApp(KEY, repositoryTexts(), log, options.db === false ? {} : { notify, sessions, db: accessTo(file), now: time.now });
    const call = async (method: string, path: string, o: { body?: unknown; roles?: string; lang?: string; cookie?: string | undefined; key?: string } = {}) => {
        const headers: Record<string, string> = { 'X-Internal-Key': o.key ?? KEY, 'X-Internal-Roles': o.roles ?? 'Admin', 'X-Internal-Culture': o.lang ?? 'en' };
        if (o.cookie !== undefined) headers['Cookie'] = o.cookie;
        if (o.body !== undefined) headers['Content-Type'] = 'application/json';
        const res = await app.request(path, { method, headers, ...(o.body === undefined ? {} : { body: typeof o.body === 'string' ? o.body : JSON.stringify(o.body) }) });
        const text = await res.text();
        answers.push(text);
        return { status: res.status, headers: res.headers, json: text === '' ? null : JSON.parse(text) as Record<string, unknown> };
    };
    const save = async (change: object = {}, o: Parameters<typeof call>[2] = {}) => {
        const { status, json } = await call('POST', '/api/mail/notify', { body: { ...FORM, ...change }, ...o });
        return [status, json];
    };
    const card = async (o: Parameters<typeof call>[2] = {}) => (await call('GET', '/api/mail/notify', o)).json!;
    const stored = () => rows(file, "SELECT Key, Value FROM AppSettings WHERE substr(Key, 1, 6) = 'email.' ORDER BY Key").map((r) => `${String(r['Key'])}=${String(r['Value'])}`);
    const mails = () => deliveries(file).filter((d) => d['Channel'] === 'mail');
    return { file, lines, answers, sessions, call, save, card, stored, mails, time };
}

/** A delivery of notification 900 that is done. */
const finished = (file: At, state: string, result: string, at: number, channel = 'mail'): void => sql(file, `INSERT INTO NotificationDeliveries (NotificationId, Key,
    Channel, Target, State, Attempts, NextAt, NotAfter, CreatedAt, DoneAt, LastResult) VALUES (900, ?, ?, ?, ?, 1, 0, 0, ?, ?, ?)`, `k${at}`, channel, `${channel}:${at}`, state, NOW, at, result);

test('only an admin, with the key; 503 without a database; never cached; 404 and nothing done while the module is off', async (t) => {
    const s = setUp(t), none = setUp(t, { db: false });
    for (const [method, path, body] of PATHS) {
        for (const roles of ['', 'Staff', 'Viewer,Manager', 'admin']) assert.equal((await s.call(method, path, { body, roles })).status, 403, `${path} ${roles}`);
        assert.equal((await s.call(method, path, { body, key: 'wrong' })).status, 401);
        assert.equal((await none.call(method, path, { body })).status, 503);
    }
    assert.deepEqual(s.stored(), []);
    assert.equal((await s.call('GET', '/api/mail/notify')).headers.get('cache-control'), 'no-store');
    assert.equal((await s.call('POST', '/api/mail/notify', { body: FORM })).headers.get('cache-control'), 'no-store');
    const before = s.stored();
    setting(s.file, 'module.email.enabled', 'false');
    for (const [method, path, body] of PATHS) {
        const res = await s.call(method, path, { body });
        assert.deepEqual([res.status, res.json, res.headers.get('cache-control')], [404, null, 'no-store'], path);
        assert.equal((await s.call(method, path, { body, roles: 'Manager' })).status, 403);
    }
    assert.deepEqual([s.stored(), s.mails()], [before, []]);
});

test('the card: nobody gets a mail at first; saved settings come back, with how many people have an address and never which', async (t) => {
    const s = setUp(t);
    const off = { checkout: false, checkin: false, lost: false, lowstock: false, login: false }, atFirst = { ...off, lost: true, lowstock: true };
    const people = (on: string[]) => [['Admin', 1, 0], ['Manager', 2, 1], ['Viewer', 1, 0], ['Staff', 1, 0]]
        .map(([role, count, withAddress]) => ({ role, on: on.includes(String(role)), people: count, withAddress }));
    assert.deepEqual(await s.card(), { ready: true, roles: people([]), recipients: '', recipientsLocked: false, events: atFirst, summary: 'off', last: null });
    assert.deepEqual(await s.save({ roles: 'Staff, Manager', recipients: ' A@one.test ,b@two.test,, a@ONE.test', login: true, summary: 'weekly' }, { lang: 'de' }), [200, { success: true }]);
    assert.deepEqual(await s.card(), { ready: true, roles: people(['Manager', 'Staff']), recipients: 'A@one.test, b@two.test', recipientsLocked: false,
        events: { ...off, lost: true, login: true }, summary: 'weekly', last: null });
    assert.deepEqual(s.stored(), ['email.language=de', 'email.notify.checkin=false', 'email.notify.checkout=false', 'email.notify.login=true', 'email.notify.lost=true',
        'email.notify.lowstock=false', 'email.recipients=A@one.test,b@two.test', 'email.roles=Manager,Staff', 'email.summary.mode=weekly']);
    assert.deepEqual(await s.save({ roles: '' }), [200, { success: true }]);
    assert.deepEqual([(await s.card())['roles'], (await s.card())['recipients']], [people([]), '']);
    for (const text of [...s.answers, JSON.stringify(s.lines)]) assert.ok(!text.includes('secret'), text);
});

test('a wrong form is a sentence in the visitor\'s language, which names a wrong address, and writes nothing', async (t) => {
    const s = setUp(t);
    await s.save({ recipients: 'keep@example.test', summary: 'daily' });
    const before = s.stored();
    const { summary: _, ...missing } = FORM;
    for (const body of [missing, { ...FORM, lost: 'x' }, { ...FORM, roles: null }, { ...FORM, roles: ['Admin'] }, '{', '[]']) {
        const res = await s.call('POST', '/api/mail/notify', { body });
        assert.deepEqual([res.status, typeof res.json!['error']], [400, 'string'], JSON.stringify(body));
    }
    const many = (count: number) => Array.from({ length: count }, (_, i) => `a${i}@example.test`).join(',');
    for (const [change, error] of [
        [{ roles: 'Manager,Owner' }, 'Die Anfrage ist ungültig.'], [{ summary: 'hourly' }, 'Die Anfrage ist ungültig.'], [{ recipients: `${'x'.repeat(8_000)}@example.test` }, 'Die Anfrage ist ungültig.'],
        [{ recipients: 'good@example.test, not-one' }, 'not-one ist keine gültige E-Mail-Adresse.'], [{ recipients: 'a@' }, 'a@ ist keine gültige E-Mail-Adresse.'],
        [{ recipients: 'a@b.test c@d.test' }, 'a@b.test c@d.test ist keine gültige E-Mail-Adresse.'], [{ recipients: 'Bcc: <a@b.test>' }, 'Bcc: <a@b.test> ist keine gültige E-Mail-Adresse.'],
        [{ recipients: 'a@b.test\r\nx@y.test' }, 'a@b.test\r\nx@y.test ist keine gültige E-Mail-Adresse.'], [{ recipients: 'a\u0000b@c.test' }, 'a\u0000b@c.test ist keine gültige E-Mail-Adresse.'],
        [{ recipients: 'a@b\u0085c.test' }, 'a@b\u0085c.test ist keine gültige E-Mail-Adresse.'], [{ recipients: many(21) }, 'Höchstens 20 Adressen eingeben.'],
    ] as [object, string][]) assert.deepEqual(await s.save(change, { lang: 'de' }), [400, { error }], JSON.stringify(change).slice(0, 60));
    assert.deepEqual(s.stored(), before);
    assert.deepEqual(await s.save({ recipients: `${many(20)},A0@example.test` }), [200, { success: true }]); // twenty, one of them twice
    // The field: 8,000 characters are taken, one more is not
    const long = 'a@example.test'.padEnd(8_000, ',');
    assert.deepEqual([await s.save({ recipients: long }), await s.save({ recipients: `${long},` })], [[200, { success: true }], [400, { error: 'The request is not valid.' }]]);
});

test('the event of software and licences (#459): on at first, there and saved only while the module is on, and a form without it leaves it', async (t) => {
    const s = setUp(t), events = async () => (await s.card())['events'] as Record<string, boolean>, row = () => s.stored().filter((r) => r.includes('software'));
    assert.ok(!('software' in await events()));
    assert.deepEqual([await s.save({ software: false }), row()], [[200, { success: true }], []], 'off: nothing is saved');
    setting(s.file, 'module.software.enabled', 'true');
    assert.equal((await events())['software'], true);
    for (const [change, stored, isOn] of [[{}, [], true], [{ software: false }, ['email.notify.software=false'], false], [{}, ['email.notify.software=false'], false], [{ software: null }, ['email.notify.software=false'], false],
        [{ software: true }, ['email.notify.software=true'], true]] as const) {
        assert.deepEqual([await s.save(change), row(), (await events())['software']], [[200, { success: true }], stored, isOn], JSON.stringify(change));
    }
    setting(s.file, 'module.software.enabled', 'false');
    assert.deepEqual([await s.save({ software: false }), row()], [[200, { success: true }], ['email.notify.software=true']]);
    assert.equal((await s.call('POST', '/api/mail/notify', { body: { ...FORM, software: 'x' } })).status, 400);
});

test('a save drops the switches of accounts that are gone, and only those', async (t) => {
    const s = setUp(t);
    for (const id of ['4', '6', '40', '99']) setting(s.file, `email.off.${id}`, 'lost');
    await s.save();
    assert.deepEqual(s.stored().filter((row) => row.startsWith('email.off.')), ['email.off.4=lost', 'email.off.6=lost']);
});

test('a provider-hosted site: every admin sets roles and events, only the first one the other addresses', async (t) => {
    const before = process.env['PROFESSIONAL_SERVICES_HOSTED'];
    t.after(() => {
        if (before === undefined) delete process.env['PROFESSIONAL_SERVICES_HOSTED'];
        else process.env['PROFESSIONAL_SERVICES_HOSTED'] = before;
    });
    const s = setUp(t);
    person(s.file, 9, 0, null);
    const cookie = (userId: number, username: string): string => `inv_session=${s.sessions.start({ userId, username, persistent: false, replaces: [] })}`;
    const [first, second] = [cookie(ALEX.id, ALEX.username), cookie(9, 'user9')];
    // Who may not see the mail server (403 from its settings) reads neither its name nor its port in the line about the last mail
    const db = openDb(s.file);
    t.after(() => db.close());
    setting(s.file, 'module.email.smtpHost', 'relay.provider.test');
    setting(s.file, 'module.email.smtpPort', '2525');
    process.env['PROFESSIONAL_SERVICES_HOSTED'] = 'true';
    for (const reason of ['dns', 'no-server', 'no-starttls', 'not-tls', 'cert-untrusted', 'cert-name', 'cert-date', 'auth']) {
        writeTargets(db, { [MAIL_TARGET]: { reason, since: NOW, retryAt: NOW, step: 1, fingerprint: null, state: reason === 'auth' ? 'paused' : 'down' } });
        const line = async (who: string | undefined) => (await s.card({ cookie: who }))['last'];
        assert.match(JSON.stringify(await line(first)), reason === 'auth' ? /user name or password/ : /relay\.provider\.test|2525/, reason);
        for (const other of [second, undefined]) assert.deepEqual(await line(other),
            { at: null, error: reason === 'auth' ? 'The mail server refused the user name or password.' : 'The last email could not be sent.' }, reason);
    }
    assert.equal((await s.call('GET', '/api/mail/settings', { cookie: second })).status, 403);
    writeTargets(db, {});
    assert.deepEqual(await s.save({ recipients: 'a@one.test,b@two.test' }, { cookie: first }), [200, { success: true }]);
    assert.equal((await s.card({ cookie: first }))['recipientsLocked'], false);
    const kept = s.stored();
    for (const other of [second, undefined, 'inv_session=x']) {
        assert.equal((await s.card({ cookie: other }))['recipientsLocked'], true);
        for (const recipients of ['a@one.test', '', 'a@one.test,b@two.test,c@three.test', 'not-one']) {
            assert.deepEqual(await s.save({ roles: 'Admin', recipients }, { cookie: other }), [403, { error: 'Only the system administrator can change these addresses.' }]);
        }
    }
    assert.deepEqual(s.stored(), kept);
    // What the card shows comes back as it is, in any order
    assert.deepEqual(await s.save({ roles: 'Admin', recipients: 'B@two.test, a@one.test', summary: 'daily' }, { cookie: second }), [200, { success: true }]);
    assert.deepEqual(s.stored().filter((row) => /recipients|roles|mode/.test(row)), ['email.recipients=a@one.test,b@two.test', 'email.roles=Admin', 'email.summary.mode=daily']);
});

test('the summary now: one mail to each who would get it, with the summary off too; once a minute; the regular one stays due', async (t) => {
    const s = setUp(t);
    setting(s.file, 'module.audit.enabled', 'true');
    const now = async (lang = 'en') => {
        const res = await s.call('POST', '/api/mail/summary', { lang });
        return [res.status, res.json, res.headers.get('retry-after')];
    };
    assert.deepEqual(await now(), [400, { error: 'Nobody gets the summary yet. Tick a role or enter an address, then save.' }, null]);
    await s.save({ roles: 'Manager,Viewer', recipients: 'x@one.test' });
    // Not counted while nobody would have got it, but counted with nothing to report
    assert.deepEqual(await now(), [200, { sent: 0 }, null]);
    s.time.add(59_000);
    assert.deepEqual(await now('de'), [429, { error: 'Die Zusammenfassung kann einmal pro Minute gesendet werden.' }, '1']);
    assert.deepEqual(s.mails(), []);
    s.time.add(1_000);
    item(s.file, 20, 'Gloves', { quantity: 1, minimum: 5 });
    const both = await Promise.all([now(), now()]);
    assert.deepEqual(both.map(([status]) => status).sort(), [200, 429]);
    assert.deepEqual(both.find(([status]) => status === 200)![1], { sent: 2 });
    const mails = s.mails().map((d) => [d['Recipient'] === null ? null : Number(d['Recipient']), d['GroupKey'], d['State'], (JSON.parse(String(d['Body'])) as { text: string }).text.includes('Gloves')]);
    assert.deepEqual(mails, [[4, 'summary:2026-12-15', 'pending', true], [null, 'summary:2026-12-15', 'pending', true]]);
    assert.deepEqual(rows(s.file, "SELECT Value FROM NodeState WHERE Key = 'mail.summary-day'"), []);
    // Who turned the summary off gets none
    setting(s.file, 'email.off.4', 'summary');
    s.time.add(60_000);
    assert.deepEqual(await now(), [200, { sent: 1 }, null]);
    // What was sent is in the audit history as data that left the app (#236), without an address
    assert.deepEqual(rows(s.file, "SELECT v.Data FROM AuditEntries AS e INNER JOIN AuditValues AS v ON v.EntryId = e.Id WHERE e.Action = 'Exported' ORDER BY e.Id")
        .map((row) => (JSON.parse(String(row['Data'])) as { values: unknown }).values), [{ list: 'summary', recipients: 2 }, { list: 'summary', recipients: 1 }]);
    for (const text of [...s.answers, JSON.stringify(s.lines)]) assert.ok(!text.includes('secret'), text);
});

test('the summary now: maintenance due is in it only while the maintenance module is on', async (t) => {
    const s = setUp(t);
    await s.save({ roles: 'Manager' });
    item(s.file, 20, 'Drill');
    item(s.file, 21, 'Gloves', { quantity: 1, minimum: 5 });
    sql(s.file, `INSERT INTO MaintenanceSchedules (InventoryItemId, LastMaintainedDate, IntervalValue, IntervalUnit, UpdatedAt)
        VALUES (20, '2026-11-20', 1, 1, '2026-01-05 00:00:00')`);
    for (const on of [true, false]) {
        setting(s.file, 'module.maintenance.enabled', String(on));
        assert.equal((await s.call('POST', '/api/mail/summary')).status, 200);
        const { text } = JSON.parse(String(s.mails().at(-1)!['Body'])) as { text: string };
        assert.deepEqual([text.includes('Gloves'), text.includes('Drill')], [true, on]);
        s.time.add(60_000);
    }
});

test('the summary now: software and licences are in it only while their module is on, and are enough for a mail', async (t) => {
    const s = setUp(t);
    await s.save({ roles: 'Manager' });
    // NOW is 2026-12-15: 30 days ahead it is told, a day more it is not
    sql(s.file, `INSERT INTO SoftwareEntries (Name, Seats, LicenceKey, EndsOn, CreatedAt, UpdatedAt) VALUES
        ('Adobe CC', 5, 'KEY-secret', '2027-01-14', '2026-11-01 00:00:00', '2026-11-01 00:00:00'), ('Later', 5, NULL, '2027-01-15', '2026-11-01 00:00:00', '2026-11-01 00:00:00')`);
    for (const on of [true, false]) {
        setting(s.file, 'module.software.enabled', String(on));
        const { status, json } = await s.call('POST', '/api/mail/summary');
        assert.deepEqual([status, json], [200, { sent: on ? 1 : 0 }]);
        s.time.add(60_000);
    }
    const mails = s.mails().map((d) => (JSON.parse(String(d['Body'])) as { text: string }).text);
    assert.equal(mails.length, 1);
    assert.ok(mails[0]!.includes('Software and licences') && mails[0]!.includes('Adobe CC expires on') && mails[0]!.includes('5 of 5 seats free') && !mails[0]!.includes('Later'), mails[0]);
    assert.ok(!mails[0]!.includes('KEY-secret'));
});

test('without a mail server: not ready, and no summary', async (t) => {
    const s = setUp(t, { ready: false });
    assert.equal((await s.card())['ready'], false);
    const res = await s.call('POST', '/api/mail/summary', { lang: 'de' });
    assert.deepEqual([res.status, res.json], [400, { error: 'E-Mail ist noch nicht eingerichtet.' }]);
});

test('the line about the last mail: when one was sent, else a sentence for why not; an unknown code never shows as it is', async (t) => {
    const s = setUp(t);
    const t9n = repositoryTexts().translator('de');
    const db = openDb(s.file);
    t.after(() => db.close());
    const text = (code: string) => statusText(t9n, code, mailSettings(db));
    const last = async () => (await s.card({ lang: 'de' }))['last'];
    sql(s.file, "INSERT INTO Notifications (Id, Kind, Name, Payload, CreatedAt) VALUES (900, 'mail', 'events', '{}', ?)", NOW);
    const done = (state: string, result: string, at: number, channel?: string) => finished(s.file, state, result, at, channel);
    done('sent', '250', NOW);
    assert.deepEqual(await last(), { at: new Date(NOW).toISOString(), error: null });
    for (const [i, code] of ['auth', 'sender', 'cert-untrusted', 'recipient', '550 someone.secret@example.test'].entries()) {
        done('failed', code, NOW + 10 * (1 + i));
        const line = await last();
        assert.deepEqual(line, { at: null, error: text(code) }, code);
        assert.ok(text(code).length > 10 && !text(code).includes('secret'), code);
    }
    // The newest is the one that finished last, not the one that was queued last
    done('sent', '250', NOW + 15);
    assert.deepEqual(await last(), { at: null, error: text('550 x') });
    // The state of the mail server counts more than the last mail
    const target = { reason: 'auth', since: NOW, retryAt: NOW, step: 1, fingerprint: null };
    for (const state of ['paused', 'down'] as const) {
        writeTargets(db, { [MAIL_TARGET]: { ...target, state } });
        assert.deepEqual(await last(), { at: null, error: text('auth') }, state);
    }
    writeTargets(db, { [MAIL_TARGET]: { ...target, state: 'up' } });
    done('sent', '250', NOW + 60_000);
    const newest = { at: new Date(NOW + 60_000).toISOString(), error: null };
    assert.deepEqual(await last(), newest);
    // Pushes and webhooks that finished later say nothing about mails
    done('sent', '200', NOW + 70_000, 'webhook');
    done('failed', 'timeout', NOW + 80_000, 'ntfy');
    assert.deepEqual(await last(), newest);
});

test('the line about the last mail: an old failure does not come back once clean-up has dropped the mails sent after it', async (t) => {
    const s = setUp(t), day = 24 * 3_600_000;
    sql(s.file, "INSERT INTO Notifications (Id, Kind, Name, Payload, CreatedAt) VALUES (900, 'mail', 'events', '{}', ?)", NOW);
    finished(s.file, 'failed', 'recipient', NOW);
    const failed = { at: null, error: 'The mail server refused the recipient.' };
    assert.deepEqual((await s.card())['last'], failed);
    s.time.add(7 * day);
    assert.deepEqual((await s.card())['last'], failed);
    finished(s.file, 'sent', '250', NOW + day);
    s.time.add(2 * day);
    const totals = cleaned();
    cleanUpRun(s.file, s.time.now(), () => {}, totals);
    assert.deepEqual(rows(s.file, 'SELECT State FROM NotificationDeliveries').map((r) => r['State']), ['failed']);
    assert.equal((await s.card())['last'], null);
});
