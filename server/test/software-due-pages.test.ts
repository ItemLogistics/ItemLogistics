// What ends or needs a check of the software and the licences (#459) over HTTP and on the pages: the three routes that do something about it, for whom and
// with which answer; "Due" on the page Software; the group on the overview with its chip; the paragraph of the summary mail. Without an entry that is
// due, and with the module off, each of them is as it was before. The rules are in software-due.test.ts, the browser's part in tests/e2e/t-software-due.mjs.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { dashboardSummary, LIMIT } from '../src/modules/dashboard/summary.ts';
import { summaryData } from '../src/notify/mail-summary.ts';
import { summaryMail } from '../src/notify/mail-text.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { openDb } from './any-db.ts';
import { item, planHarness } from './mail-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { textsOf } from './report-helpers.ts';
import { licence, software, withSoftware } from './software-helpers.ts';
import { answer, JSON_TYPE, justSent, NOW, rows, setting, sql, stepApp, type Call } from './step7-helpers.ts';

const KIM = Buffer.from(JSON.stringify({ id: 7, username: 'kim', account: '7:2026' })).toString('base64url'), KEY = 'software-due-'.padEnd(43, 'k');
const ROLES = ['Admin', 'Manager', 'Staff', 'Viewer'];

/** The clock stands at 2026-12-15 12:00, in the time zone UTC. */
function fixture(t: TestContext) {
    const s = withSoftware(t);
    setting(s.file, 'general.timezone', 'UTC');
    const { call } = stepApp(s.file, NOW), app = createApp(KEY, texts, () => undefined, { assets, db: s.access, now: () => NOW });
    const post = async (action: string, body: unknown, more: Call = {}) => answer(await call(`/api/software/${action}`, { method: 'POST', body, ...more, headers: { [USER_HEADER]: KIM } }));
    /** off: the modules that are, of the three this is about */
    const page = async (path: string, { role = 'Manager', lang = 'en', off = [] as readonly string[] } = {}): Promise<string> => {
        for (const key of ['orders', 'maintenance', 'software']) setting(s.file, `module.${key}.enabled`, String(!off.includes(key)));
        const state = shell({ user: {}, path: path.split('?')[0]!, returnUrl: encodeURIComponent(path), zone: 'UTC' });
        const res = await app.request(path, { headers: { [KEY_HEADER]: KEY, [CULTURE_HEADER]: lang, [ROLES_HEADER]: role, ...justSent(), [SHELL_HEADER]: encodeShell(state) } }), text = await res.text();
        assert.equal(res.status, 200, path);
        return text.slice(text.indexOf('<main'), text.indexOf('</main>'));
    };
    return { ...s, post, page };
}
const textOf = (markup: string): string => markup.replace(/<[^>]+>/g, ' ').replace(/&#x([0-9A-F]+);/g, (_, code: string) => String.fromCodePoint(parseInt(code, 16))).replace(/\s+/g, ' ').trim();
const lines = (page: string): string[] => [...page.matchAll(/<tr class="il-line"[\s\S]*?<\/tr>/g)].map(([row]) => textOf(row));
const todoOf = (page: string): string => page.slice(page.indexOf('id="todo-list"'), page.indexOf('</section>', page.indexOf('id="todo-list"')));
const jobs = (page: string): string[] => todoOf(page).split('<li class="il-job">').slice(1).map((row) => row.split('</li>')[0]!);
const chips = (page: string): string[] => [...page.matchAll(/<a class="il-chip"[^>]*>([^<]*)</g)].map((m) => textOf(m[1]!));

test('checked, renewed, no more reminder: who may, the answers, and the refusals in the language of who asks', async (t) => {
    const s = fixture(t), id = await s.add('licence', licence({ endsOn: '2027-01-10', checkEvery: 1, checkUnit: 1, nextCheckOn: '2026-12-01' }));
    const asked = { requestId: 'r1', id, endsOnBefore: '2027-01-10', endsOn: '2028-01-10' }, bodies = { checked: { id, dueOn: '2020-01-01' }, renew: asked, quiet: { id, endsOn: '2020-01-01' } };
    for (const roles of [...ROLES, null]) for (const [action, body] of Object.entries(bodies)) {
        const may = roles === 'Admin' || roles === 'Manager' || roles === 'Staff' && action === 'checked';
        if (!may) assert.equal((await s.post(action, body, { roles }))[0], 403, `${roles} ${action}`);
        else for (const wrong of ['{', '[]', '{"id":"x"}', `{"id":1.5}`]) assert.deepEqual(await s.post(action, wrong, { roles }), [400, JSON_TYPE, '{"error":"The request is not valid."}'], `${roles} ${action} ${wrong}`);
    }
    for (const action of ['checked', 'quiet']) assert.deepEqual(await s.post(action, bodies[action as 'quiet'], { roles: 'Admin' }), [200, null, ''], 'another day than the entry has: a success without a change');
    assert.deepEqual(await s.post('checked', { id, dueOn: '2026-12-01' }, { roles: 'Staff' }), [200, null, '']);
    const read = (): Record<string, unknown> => rows(s.file, 'SELECT * FROM SoftwareEntries')[0]!;
    assert.deepEqual([read()['CheckedOn'], read()['CheckedBy'], read()['NextCheckOn']], ['2026-12-15', 'kim', '2027-01-15']);
    assert.deepEqual(await s.post('quiet', { id, endsOn: '2027-01-10' }), [200, null, '']);
    assert.equal(read()['EndSeenFor'], '2027-01-10');
    const [status, type, text] = await s.post('renew', asked), entry = JSON.parse(text) as Record<string, unknown>;
    assert.deepEqual([status, type, entry['endsOn'], entry['isQuiet'], entry['state'], entry['seats'], entry['hasKey']], [200, JSON_TYPE, '2028-01-10', false, 'current', 5, false]);
    assert.deepEqual(await s.post('renew', asked), [status, type, text], 'its answer was lost');
    for (const [culture, meanwhile, after, gone] of [['en', 'This entry was changed in the meantime. Open it again.', 'The new end must be after Jan 10, 2028.', 'This entry no longer exists.'],
        ['de', 'Der Eintrag wurde inzwischen geändert. Den Eintrag neu öffnen.', 'Das neue Ende muss nach dem 10. Jan. 2028 liegen.', 'Diesen Eintrag gibt es nicht mehr.']] as const) {
        assert.deepEqual(await s.post('renew', { ...asked, requestId: 'r2' }, { culture }), [400, 'text/plain', meanwhile]);
        assert.deepEqual(await s.post('renew', { ...asked, requestId: 'r2', endsOnBefore: '2028-01-10' }, { culture }), [400, 'text/plain', after]);
        for (const body of [{ checked: { id: 99, dueOn: null } }, { quiet: { id: 99, endsOn: null } }]) for (const [action, of] of Object.entries(body)) assert.deepEqual(await s.post(action, of, { culture }), [400, 'text/plain', gone]);
    }
    await s.remove(id);
    assert.equal((await s.post('renew', asked))[0], 400, 'sent again once somebody has deleted it');
    setting(s.file, 'module.software.enabled', 'false');
    for (const [action, body] of Object.entries(bodies)) assert.equal((await s.post(action, body))[0], 404, action);
});

test('the page: "Due" shows the entries there is something to do about, and a check whose day has come says so', async (t) => {
    const s = fixture(t);
    await s.add('licence', licence({ endsOn: '2027-01-14' }));
    await s.add('licence', licence({ name: 'Backup', checkEvery: 1, checkUnit: 1, nextCheckOn: '2026-12-15' }));
    await s.add('licence', licence({ name: 'Mail', checkEvery: 1, checkUnit: 1, nextCheckOn: '2026-12-14', endsOn: '2020-01-01' }));
    await s.add('licence', licence({ name: 'Quiet', endsOn: '2027-01-01' }));
    await s.quiet(4, '2027-01-01');
    await s.add('software', software({ endsOn: '2026-12-01', checkEvery: 1, checkUnit: 1, nextCheckOn: '2026-12-01' }));
    await s.add('licence', licence({ name: 'Later', endsOn: '2027-01-15', checkEvery: 1, checkUnit: 1, nextCheckOn: '2026-12-16' }));
    const mail = 'Mail Licence Seats: 5 of 5 free End Jan 1, 2020 Expired Next check Dec 14, 2026 Overdue', adobe = 'Adobe CC Licence Seats: 5 of 5 free End Jan 14, 2027 Expiring soon', backup = 'Backup Licence Seats: 5 of 5 free No end Next check Dec 15, 2026 Check due';
    assert.deepEqual(lines(await s.page('/Software?show=due')), [mail, adobe, backup]);
    assert.deepEqual(lines(await s.page('/Software?show=due&q=back')), [backup]);
    assert.ok(lines(await s.page('/Software?show=unused')).every((line) => line.endsWith('Next check Dec 1, 2026')), 'on no device there is nothing to check');
    const drill = s.computer('PC');
    s.put(5, s.unitOf(drill, 'A'));
    assert.deepEqual(lines(await s.page('/Software?show=due', { lang: 'de' })), ['Debian 13 Software auf 1 Gerät Ende 1. Dez. 2026 Abgelaufen Nächste Kontrolle 1. Dez. 2026 Überfällig', 'Mail Lizenz Plätze: 5 von 5 frei Ende 1. Jan. 2020 Abgelaufen Nächste Kontrolle 14. Dez. 2026 Überfällig',
        'Adobe CC Lizenz Plätze: 5 von 5 frei Ende 14. Jan. 2027 Läuft bald ab', 'Backup Lizenz Plätze: 5 von 5 frei Unbefristet Nächste Kontrolle 15. Dez. 2026 Kontrolle fällig']);
    for (const role of ROLES) {
        const page = await s.page('/Software', { role }), may = role !== 'Viewer', manages = role === 'Admin' || role === 'Manager';
        assert.match(page, /<option value="due">Due<\/option>/);
        assert.deepEqual(['id="software-checked"', 'id="software-renew"', 'id="software-quiet"', 'id="softwareRenewModal"'].map((part) => page.includes(part)), [may, manages, manages, manages], role);
    }
});

test('the overview: the group with each reason, what each role can do, and its place in the list', async (t) => {
    const s = fixture(t), drill = s.computer('PC', 5), four = ['A', 'B', 'C', 'D'].map((number) => s.unitOf(drill, number)), before = await s.page('/', { off: ['orders'] });
    assert.ok(before.includes('Nothing to do today.'));
    await s.add('licence', licence({ name: '<b>', seats: 10, endsOn: '2026-12-15', key: 'S3CR3T', notes: 'S3CR3T' }));
    await s.add('software', software({ endsOn: '2026-12-01', checkEvery: 1, checkUnit: 1, nextCheckOn: '2026-12-15' }));
    await s.add('licence', licence({ name: 'Backup', seats: 2, checkEvery: 1, checkUnit: 1, nextCheckOn: '2026-12-14' }));
    s.put(1, ...four.slice(1));
    s.put(2, four[0]!);
    s.put(3, ...four);
    for (const role of ROLES) {
        const page = await s.page('/', { role, off: ['orders'] }), may = role !== 'Viewer', does = may ? 'Mark as checked' : 'Open';
        assert.deepEqual(jobs(page).map(textOf), ['Dec 1 Expired Debian 13 Software · on 1 device Open', `Dec 14 Overdue Backup Licence · 0 of 2 seats free ${does}`,
            'Dec 15 Expiring soon &lt;b&gt; Licence · 7 of 10 seats free Open', `Dec 15 Check due Debian 13 Software · on 1 device ${does}`], role);
        assert.match(page, /<span class="il-st il-st-bad"><i class="bi bi-pc-display" aria-hidden="true"><\/i><\/span><h2>Software and licences<\/h2><span class="il-cnt" data-fresh="soft">4<\/span>/);
        assert.equal([...page.matchAll(/<button type="button" class="btn il-btn" data-checked="(\d)" data-due="([\d-]+)" aria-label="Mark as checked: (?:Backup|Debian 13)">/g)].map((m) => `${m[1]} ${m[2]}`).join(), may ? '3 2026-12-14,2 2026-12-15' : '', role);
        assert.match(jobs(page)[0]!, /<a class="il-open" href="\/Software\?open=2">[^]*<a class="btn il-btn" href="\/Software\?open=2" aria-label="Open: Debian 13">/);
        assert.ok(!page.includes('Nothing to do today.') && !page.includes('S3CR3T') && !page.includes('il-chip'), role);
    }
    assert.deepEqual(jobs(await s.page('/', { lang: 'de', off: ['orders'] })).map(textOf), ['1. Dez. Abgelaufen Debian 13 Software · auf 1 Gerät Öffnen', '14. Dez. Überfällig Backup Lizenz · 0 von 2 Plätzen frei Als kontrolliert melden',
        '15. Dez. Läuft bald ab &lt;b&gt; Lizenz · 7 von 10 Plätzen frei Öffnen', '15. Dez. Kontrolle fällig Debian 13 Software · auf 1 Gerät Als kontrolliert melden']);
    sql(s.file, 'UPDATE InventoryItems SET MinimumQuantity = 9');
    assert.deepEqual([...(await s.page('/', { off: ['orders'] })).matchAll(/data-fresh="(\w+)">\d/g)].map((m) => m[1]), ['soft', 'low'], 'before what is low');
    sql(s.file, 'UPDATE InventoryItems SET MinimumQuantity = 0');
    assert.equal(await s.page('/', { off: ['orders', 'software'] }), before, 'the module off: byte for byte as without an entry');
});

test('the overview: the chip is there with the others and brings none itself', async (t) => {
    const s = fixture(t);
    s.drill();
    await s.add('licence', licence({ endsOn: '2026-12-15' }));
    assert.deepEqual(chips(await s.page('/', { off: ['orders'] })), []);
    assert.equal(await s.page('/?todo=software', { off: ['orders'] }), await s.page('/', { off: ['orders'] }));
    const all = await s.page('/');
    assert.deepEqual(chips(all), ['All', 'Maintenance', 'Checkout time overdue', 'Overdue prepared orders', 'Software']);
    assert.equal(jobs(await s.page('/?todo=software')).length, 1);
    assert.match(await s.page('/?todo=software'), /<a class="il-chip" href="\?todo=software" aria-current="page">Software<\/a>/);
    assert.match(todoOf(await s.page('/?todo=orders')), /Nothing matches the filter\./);
    const off = await s.page('/?todo=software', { off: ['software'] });
    assert.deepEqual([chips(off), off], [['All', 'Maintenance', 'Checkout time overdue', 'Overdue prepared orders'], await s.page('/', { off: ['software'] })]);
});

test('the overview: many of them, and the day by the clock of the site', async (t) => {
    const s = fixture(t), read = async (zone: string) => (await dashboardSummary(s.access, { now: Date.parse('2026-12-14T23:30:00Z'), zone, hosted: false, maintenance: false, software: true, unknown: 'Unknown' })).software;
    await s.add('licence', licence({ endsOn: '2027-01-14' }));
    assert.deepEqual([(await read('UTC')).count, (await read('Europe/Berlin')).count, (await read('America/New_York')).count], [0, 1, 0]);
    sql(s.file, `INSERT INTO SoftwareEntries (Name, Seats, EndsOn, CreatedAt, UpdatedAt) SELECT 'Many', 1, '2026-12-01', '2026-11-01 00:00:00', '2026-11-01 00:00:00' FROM (${Array.from({ length: LIMIT + 2 }, (_, i) => `SELECT ${i} AS n`).join(' UNION ALL ')}) AS x`);
    s.drill();
    const { count, rows: shown } = await read('Europe/Berlin');
    assert.deepEqual([count, shown.length], [LIMIT + 3, LIMIT]);
    assert.match(await s.page('/'), /<p class="il-rest"><a href="\/Software\?show=due">\.\.\. and 3 more<\/a><\/p>/);
});

test('the summary mail: a paragraph of its own, which is enough for a mail, and none of it while the module is off', async (t) => {
    const s = fixture(t), drill = s.computer('PC'), today = '2026-12-15';
    await s.add('licence', licence({ name: 'A <1>\n', seats: 10, endsOn: '2026-12-31', key: 'S3CR3T', notes: 'S3CR3T' }));
    await s.add('software', software({ endsOn: '2026-12-01', checkEvery: 1, checkUnit: 1, nextCheckOn: today }));
    s.put(1, s.unitOf(drill, 'A'));
    s.put(2, 1);
    const db = openDb(s.file, { readOnly: true });
    t.after(() => { db.close(); });
    const data = await summaryData(db, today, true, true), off = await summaryData(db, today, true, false);
    assert.deepEqual([off.software, summaryMail(textsOf('en'), off, null)], [[], null]);
    const mail = summaryMail(textsOf('en'), data, null)!;
    assert.equal(mail.text, 'Software and licences\nDebian 13 expired on Dec 1, 2026 · on 1 device\nDebian 13: check due on Dec 15, 2026 · on 1 device\nA <1> expires on Dec 31, 2026 · 9 of 10 seats free');
    assert.ok(mail.html.includes('A &lt;1&gt; expires on') && !JSON.stringify(mail).includes('S3CR3T'));
    assert.equal(summaryMail(textsOf('de'), data, null)!.text, 'Software und Lizenzen\nDebian 13 ist am 1. Dez. 2026 abgelaufen · auf 1 Gerät\nDebian 13: Kontrolle fällig am 15. Dez. 2026 · auf 1 Gerät\nA <1> läuft am 31. Dez. 2026 ab · 9 von 10 Plätzen frei');
    const low = [{ name: 'Tape', available: 1, minimum: 5 }], many = Array(103).fill(data.software[0]!);
    assert.match(summaryMail(textsOf('en'), { ...off, low, software: many }, null)!.text, /^Low stock\nTape[^\n]*\n\nSoftware and licences\n(?:Debian[^\n]*\n){100}\.\.\. and 3 more$/, 'last, and at most 100 lines');
    assert.equal(summaryMail(textsOf('en'), { ...data, low, software: [] }, null)!.text, 'Low stock\nTape (1 left, minimum 5)');
});

test('the summary at 07:00: sent with nothing but software in it, and not while the module is off', async (t) => {
    const h = await planHarness(t), at = async (iso: string): Promise<string[]> => { h.clock.set(Date.parse(iso)); await h.plan.tick(); return h.mails().map((m) => m.text.split('\n\n')[0]!); };
    item(h.file, 7, 'Tape');
    sql(h.file, "INSERT INTO SoftwareEntries (Name, Seats, EndsOn, CreatedAt, UpdatedAt) VALUES ('Adobe CC', 5, '2027-01-16', '2026-01-01 00:00:00', '2026-01-01 00:00:00')");
    setting(h.file, 'email.summary.mode', 'daily');
    await h.plan.tick();
    assert.deepEqual(await at('2026-12-17T07:00:00Z'), [], 'the module is off');
    setting(h.file, 'module.software.enabled', 'true');
    const line = 'Software and licences\nAdobe CC expires on Jan 16, 2027 · 5 of 5 seats free';
    assert.deepEqual(await at('2026-12-18T07:00:00Z'), [line, line]);
});
