// t-software-notify.mjs <port>: the messages about software and licences and their report (#459), with an ntfy server, a webhook receiver and a mail server of its own on 127.0.0.1.
// While the module is off neither the settings nor My Account nor the reports have anything of it. With it on: the switches at ntfy, at the mails and at a webhook, one push, one mail for
// each who gets it and an event for each row, once, and not again the next morning; what a person switched off; no key anywhere. A new morning is made in the database: the day handled
// last is set back, and the plan of the app does the rest. Then the report: its filter, the pages, the print and the file, with a device that is out; a Viewer has it, Staff do not; in German on a phone.
import { readFileSync } from 'node:fs'; import http from 'node:http';
import { openDb } from './db.mjs'; import { addUsers, apiPost, dbFile, ok, open, out, settled, signIn, summary, until, watchCalls } from './lib.mjs'; import { relay } from './relay.mjs';
const port = +process.argv[2], shots = out(port), flat = text => text.replace(/\s+/g, ' ').trim(), same = (a, b) => JSON.stringify(a) === JSON.stringify(b), MARK = 'KEYMARK';
const db = (sql, ...a) => { const d = openDb(dbFile(port)); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const set = (key, value) => { db('delete from AppSettings where Key=?', key); db("insert into AppSettings (Key, Value, UpdatedAt) values (?, ?, '2026-01-01 00:00:00')", key, value); };
const stored = key => db('select Value from AppSettings where Key=?', key)[0]?.Value ?? null, fact = key => db('select Value from NodeState where Key=?', key)[0]?.Value ?? null;
const server = await relay(), { mails } = server, got = [];
const receiver = http.createServer((q, s) => { let body = ''; q.on('data', c => body += c); q.on('end', () => { got.push({ path: q.url, title: q.headers.title, event: q.headers['x-itemlogistics-event'], body }); s.end('{}'); }); });
await new Promise(r => receiver.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${receiver.address().port}`, pushes = () => got.filter(g => g.path === '/ntfy/ts'), hooks = () => got.filter(g => g.path === '/hook');
// The plain text of a mail: quoted-printable undone, up to the HTML part
const textOf = m => Buffer.from(m.text.replace(/=\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8').split('Content-Type: text/html')[0];

for (const [key, value] of Object.entries({ 'module.software.enabled': 'false', 'module.webhooks.enabled': 'true', 'module.email.enabled': 'true', 'module.asset-number.enabled': 'false', 'ntfy.server': `${base}/ntfy`, 'ntfy.topic': 'ts' })) set(key, value);
const { browser, page } = await open(port, { locale: 'en-US', viewport: { width: 1280, height: 900 }, onContext: watchCalls }), errors = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); return p; }; watch(page);
const go = async (address, p = page) => { await p.goto(address); await settled(p); }, NOTIFY = '/Settings?tab=notifications', CARD = '/Settings?tab=modules&section=email', HOOKS = '/Settings?tab=modules&section=webhooks';
const post = async (url, body) => { const r = await apiPost(page, url, body); if (!r.ok()) ok(false, url, await r.text()); return r.json().catch(() => null); };
await addUsers(page, [['mona', 'Manager'], ['stan', 'Staff'], ['vera', 'Viewer']]); db("update Users set Email='mona@example.test' where Username='mona'");

// ── The mail server, then everything while the module is off ──
await go(CARD); await page.locator('#mail-form').waitFor(); await page.fill('#mail-host', '127.0.0.1'); await page.selectOption('#mail-security', 'none'); await page.fill('#mail-port', server.port); await page.fill('#mail-from', 'inventory@example.test');
await page.click('#mail-save'); await page.locator('#mail-form [role=status] .alert-success').waitFor(); await page.locator('#mail-notify-form').waitFor(); await settled(page);
ok(await page.locator('#mail-notify-software').count() === 0 && await page.locator('#mail-notify-lost').count() === 1, 'off: the mails have no such event');
await go(NOTIFY); ok(await page.locator('#ntfy-software').count() === 0 && !await page.evaluate(() => document.querySelector('form[action*=SaveNotifications]').outerHTML.includes('ntfyOnSoftware')), 'off: ntfy has none either');
const saveNtfy = async () => { await Promise.all([page.waitForNavigation(), page.locator('form[action*=SaveNotifications] [type=submit]').click()]); await settled(page); };
await saveNtfy(); ok(stored('ntfy.notify.software') === null, 'and a save of the page writes nothing about it'); await go(HOOKS); ok(await page.locator('.wh-event[value="software.due"]').count() === 0, 'off: nor has a webhook');
await go('/Reports'); ok(await page.locator('a[href*="tab=software"]').count() === 0, 'off: no report'); ok(fact('software.day') === null && fact('software.told') === null, 'and nothing is kept of it');

// ── Switched on with something that is due: nothing is sent ──
const today = await (async () => { await go('/'); return page.getAttribute('#day', 'datetime'); })(), day = ahead => new Date(Date.parse(today) + ahead * 864e5).toISOString().slice(0, 10);
let n = 0; const add = async (kind, name, more) => { const { id } = await post('/api/software/add', { requestId: `notify-${++n}`, kind, name, ...more }); return id; };
set('module.software.enabled', 'true'); ok(await until(() => fact('software.told') === '{}'), 'switched on: from now on it is kept what was told', String(fact('software.told')));
await go('/Reports'); ok(await page.locator('a[href*="tab=software"]').count() === 0, 'without an entry there is no report yet');
await go(NOTIFY); ok(await page.isChecked('#ntfy-software'), 'on: ntfy has the event, switched on'); await page.uncheck('#ntfy-software'); await saveNtfy(); ok(stored('ntfy.notify.software') === 'false' && !await page.isChecked('#ntfy-software'), 'it can be switched off');
await page.check('#ntfy-software'); await saveNtfy(); ok(stored('ntfy.notify.software') === 'true' && await page.isChecked('#ntfy-software'), 'and on again'); await page.screenshot({ path: shots + 'settings-ntfy.png', fullPage: true });
await go(CARD); await page.locator('#mail-notify-form').waitFor(); ok(await page.isChecked('#mail-notify-software'), 'the mails have it too, switched on'); await page.check('#mail-notify-role-Manager'); await page.click('#mail-notify-save');
await page.locator('#mail-notify-form [role=status] .alert-success').waitFor(); await settled(page); ok(stored('email.notify.software') === 'true' && stored('email.roles') === 'Manager', 'and it is saved', String(stored('email.notify.software'))); await page.screenshot({ path: shots + 'settings-mail.png', fullPage: true });
await go(HOOKS); await page.fill('#wh-url', `${base}/hook`); for (const box of await page.locator('.wh-event').all()) await box.setChecked(await box.getAttribute('value') === 'software.due'); await page.click('button[onclick="saveWebhook()"]');
ok(await until(() => db('select Events from WebhookEndpoints where Url=?', `${base}/hook`)[0]?.Events === 'software.due'), 'and a webhook can have this event alone'); await settled(page); await page.screenshot({ path: shots + 'settings-webhooks.png', fullPage: true });

const old = await add('software', 'Debian', { version: '11', endsOn: day(-10) }), adobe = await add('licence', 'Adobe CC', { seats: 5, endsOn: day(20), key: `${MARK}-1` }), backup = await add('licence', 'Backup', { seats: 1, checkEvery: 6, checkUnit: 1, nextCheckOn: day(-2), notes: `${MARK}-2` });
await add('licence', 'Later', { seats: 2 }); const spare = await add('software', 'Spare', { version: '1', endsOn: day(-10) });
// Sixty laptops, one of them out; the first has everything
db("insert into Categories (Name, LocationRequired, HasSoftware) values ('SN computers', 0, 1)"); db("insert into Locations (Name) values ('SN shelf')");
db("insert into InventoryItems (Name, SKU, Quantity, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, CreatedAt, UpdatedAt, CreatedByUserId, ItemType, CheckedOutCount, LostCount, OutForMaintenanceCount, Location, CategoryId) values ('SN laptop', 'SN-1', 60, 0, 0, 0, 0, '2026-01-01 00:00:00', '2026-01-01 00:00:00', 1, 1, 0, 0, 0, 'SN shelf', (select Id from Categories where Name='SN computers'))");
const item = db("select Id from InventoryItems where SKU='SN-1'")[0].Id; for (let i = 1; i <= 60; i++) db("insert into ItemUnits (InventoryItemId, SerialNumber, SerialKey, CreatedAt, LeftStock) values (?, ?, ?, '2026-01-01 00:00:00', 0)", item, `SNX-${i}`, `SNX-${i}`);
const units = db('select Id from ItemUnits where InventoryItemId=? order by Id', item).map(r => r.Id); for (const unit of units) db("insert into DeviceSoftware (SoftwareId, UnitId, CreatedAt) values (?, ?, '2026-01-01 00:00:00')", old, unit);
db("insert into DeviceSoftware (SoftwareId, UnitId, CreatedAt) values (?, ?, '2026-01-01 00:00:00')", adobe, units[0]); await post('/api/inventory/checkout', { itemId: item, unitId: units[0], checkedOutBy: 'Anna', quantity: 1 });

// ── The next morning ──
/** Another morning for the plan of the app, and until all it queued is sent. */
const morning = async () => { db("update NodeState set Value='daily 2020-01-01' where Key='software.day'"); if (!await until(() => fact('software.day') !== 'daily 2020-01-01')) ok(false, 'the plan has done the morning');
  await until(() => db("select 1 from NotificationDeliveries where State in ('pending','sending')").length === 0 && db('select coalesce(max(Id),0) m from Notifications')[0].m <= Number(fact('notify.expanded-to') ?? 0)); };
const say = iso => new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(Date.parse(iso)), lines = [`Debian 11 expired on ${say(day(-10))} · on 60 devices`, `Adobe CC expires on ${say(day(20))} · 4 of 5 seats free`, `Backup: check due on ${say(day(-2))} · 1 of 1 seats free`].sort();
await morning(); ok(await until(() => pushes().length === 1 && mails.length === 1 && hooks().length === 3), 'one push, one mail and an event for each row', JSON.stringify([pushes().length, mails.length, hooks().length]));
ok(pushes()[0]?.title === 'Software or licence due', 'the push has its title', pushes()[0]?.title); ok(same(pushes()[0].body.split('\n').sort(), lines), 'and a line for each', pushes()[0].body);
ok(mails[0].to === 'mona@example.test' && lines.every(line => textOf(mails[0]).includes(line)), 'the mail has the same', textOf(mails[0]));
const events = hooks().map(h => JSON.parse(h.body)), one = events.find(e => e.data.entry.id === adobe); ok(events.every(e => e.event === 'software.due') && same(one.data, { entry: { kind: 'licence', id: adobe, name: 'Adobe CC', version: null }, why: 'end', date: day(20), stage: 'soon', devices: 1, seats: 5 }), 'a webhook is told all of a row', JSON.stringify(one));
ok(!JSON.stringify([got, mails, db('select Payload from Notifications'), db('select Body from NotificationDeliveries')]).includes(MARK), 'and nowhere is a key or a note');
await until(() => JSON.parse(fact('software.told'))[`${adobe} end`] !== undefined); await morning(); await morning(); ok(pushes().length === 1 && mails.length === 1 && hooks().length === 3, 'the mornings after nothing comes again', JSON.stringify([pushes().length, mails.length, hooks().length]));

// ── My Account: a switch of its own ──
const as = async (name, options = {}) => { const its = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US', viewport: { width: 1280, height: 900 }, ...options }); await watchCalls(its);
  await its.addCookies([{ name: 'inv_session', value: (await signIn(port, false, name)).cookie, url: `http://localhost:${port}` }]); return watch(await its.newPage()); };
const mona = await as('mona'); await go('/Account', mona); ok(await mona.isChecked('#mail-software') && flat(await mona.innerText('label[for=mail-software]')) === 'Software or licence due', 'My Account has a switch for it'); await mona.screenshot({ path: shots + 'account.png', fullPage: true });
await mona.uncheck('#mail-software'); await Promise.all([mona.waitForNavigation(), mona.click('#account-mails button[type=submit]')]); ok(!await mona.isChecked('#mail-software'), 'and it stays switched off');
// Two days ago, as before 07:00 the morning is that of yesterday
db('update SoftwareEntries set EndsOn=? where Id=?', day(-2), adobe); await morning(); ok(await until(() => pushes().length === 2 && hooks().length === 4) && mails.length === 1 && pushes()[1].body === `Adobe CC expired on ${say(day(-2))} · 4 of 5 seats free`, 'once it is past it is said once more, and mona gets no mail', JSON.stringify([pushes().slice(1), mails.length]));
db('update SoftwareEntries set EndsOn=? where Id=?', day(20), adobe);

// ── The report ──
const rows = async (p = page) => (await p.locator('#rsw-tbody tr:visible').allInnerTexts()).map(flat), apply = (p = page) => Promise.all([p.waitForNavigation(), p.click('.il-rep-form button[type=submit]')]).then(() => settled(p));
const filter = async (text, kind, show, p = page) => { await p.fill('#sw-text', text); await p.selectOption('#sw-kind', kind); await p.selectOption('#sw-show', show); await apply(p); };
const file = async (p = page) => { const [d] = await Promise.all([p.waitForEvent('download'), p.click('a[href*="handler=ExportSoftwareCsv"]')]); return [d.suggestedFilename(), readFileSync(await d.path(), 'utf8')]; };
const print = async (p, body) => { await p.emulateMedia({ media: 'print' }); await p.evaluate(() => window.dispatchEvent(new Event('beforeprint'))); await body(); await p.evaluate(() => window.dispatchEvent(new Event('afterprint'))); await p.emulateMedia({ media: null }); };
await go('/Reports'); await Promise.all([page.waitForNavigation(), page.click('.page-sidenav a[href="/Reports?tab=software"]')]); await settled(page); let texts = await rows();
ok(flat(await page.innerText('#software-table thead')) === 'Name Seats End Next check Item Serial number Location With' && texts.length === 50 && await page.locator('#rsw-tbody tr').count() === 63, 'the report has a row for each entry and device, the first 50 of them', `${texts.length} ${await page.locator('#rsw-tbody tr').count()}`);
ok(texts[0] === `Debian 11 Software - ${say(day(-10))} Expired - SN laptop SN-1 SNX-1 SN shelf Anna` && flat(await page.innerText('.page-content')).includes('4 entries · on 60 devices'), 'what is over and on a device comes first, with who has it', texts[0]); await page.screenshot({ path: shots + 'report.png' });
await page.click('#rsw-pg-next'); texts = await rows(); ok(texts.length === 13 && texts.some(t => t.startsWith('Later Licence 2 of 2 free No end - On no device')) && !texts.some(t => t.startsWith('Spare')), 'the rest is on the next page, also what is on no device', texts.slice(-3).join(' | ')); ok(await page.locator('#rsw-pg-next').isDisabled() && await page.locator('#rsw-pg-prev').isEnabled(), 'the last page leads back only'); await page.screenshot({ path: shots + 'report-end.png', animations: 'disabled' });
await print(page, async () => { ok((await rows()).length === 63 && !await page.locator('.il-rep-form').isVisible() && flat(await page.innerText('.page-content')).includes('Filter: Show: Not expired or still on a device'), 'printed are all of them, with the filter'); await page.pdf({ path: shots + 'report.pdf', format: 'A4' }); await page.screenshot({ path: shots + 'report-print.png' }); });
await filter('', 'licence', 'free'); ok((await rows()).length === 3 && new URL(page.url()).searchParams.get('show') === 'free', 'the licences with free seats', (await rows()).join(' | ')); await filter('anna', 'all', 'current'); ok((await rows()).length === 2 && (await rows()).every(t => t.includes('SNX-1')), 'a text finds a device by who has it', (await rows()).join(' | '));
let [name, text] = await file(); ok(/^software-\d{4}-\d\d-\d\d\.csv$/.test(name) && text.startsWith('\ufeffKind,Name,Version,Seats,Used,End,NextCheck,State,Item,SKU,SerialNumber,Location,With\n') && text.includes(`\nLicence,Adobe CC,,5,1,${day(20)},,Expiring soon,SN laptop,SN-1,SNX-1,SN shelf,Anna\n`) && text.trimEnd().split('\n').length === 3, 'Export CSV: the same two', `${name} ${text}`);
await Promise.all([page.waitForNavigation(), page.click('.il-rep-form a')]); await settled(page); await filter('', 'all', 'all'); ok(await page.locator('#rsw-tbody tr').count() === 64, 'with "Everything" also what is over and on no device'); [name, text] = await file(); ok(text.trimEnd().split('\n').length === 65 && !text.includes(MARK) && !(await page.content()).includes(MARK), 'and neither the page nor the file has a key or a note');
await filter('nothing like this', 'all', 'current'); ok(flat(await page.innerText('.page-content')).includes('Nothing matches the filter.') && await page.locator('#software-table').count() === 0, 'nothing found is said');

// ── Viewer and Staff, then German on a phone ──
const vera = await as('vera'); await go('/Reports?tab=software', vera); ok((await rows(vera)).length === 50, 'a Viewer has the report'); const stan = await as('stan'); await stan.goto('/Reports?tab=software'); ok(await stan.locator('#rsw-tbody').count() === 0, 'Staff do not');
const phone = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'de-DE', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, storageState: await page.context().storageState() }); await watchCalls(phone); const q = watch(await phone.newPage());
const fits = () => q.evaluate(() => { const box = document.getElementById('content-wrapper'); return document.documentElement.scrollWidth <= innerWidth && (box === null || box.scrollWidth <= box.clientWidth); }), shot = what => q.screenshot({ path: `${shots}phone-${what}.png`, fullPage: true });
await go('/Reports?tab=software&show=due', q); texts = await rows(q); ok(texts.length === 50 && texts[0].startsWith('Debian 11 Software') && texts[0].includes('Abgelaufen') && await fits(), 'in German on a phone: the report', texts[0]); await q.fill('#sw-text', 'anna'); await apply(q); await shot('report');
[name, text] = await file(q); ok(text.split('\n')[0] === '\ufeffKind;Name;Version;Seats;Used;End;NextCheck;State;Item;SKU;SerialNumber;Location;With' && text.includes(';Expiring soon;'), 'its file has semicolons, and the headings and states stay English', text);
await print(q, async () => ok(flat(await q.innerText('.page-content')).includes('Filter: Anzeigen: Fällig, Suche: anna'), 'and its print says the filter in German', flat(await q.innerText('.page-content')).slice(0, 300)));
for (const [what, address, field] of [['ntfy', NOTIFY, '#ntfy-software'], ['mail', CARD, '#mail-notify-software'], ['webhooks', HOOKS, '.wh-event[value="software.due"]']]) { await go(address, q); await q.locator(field).waitFor(); await q.locator(field).evaluate(el => el.scrollIntoView({ block: 'center' })); ok(await fits(), `the settings of ${what} fit too`); await shot(what); }
db("update Users set Email='admin@example.test' where Id=1"); set('email.roles', 'Admin,Manager'); await go('/Account', q); ok(flat(await q.innerText('label[for=mail-software]')) === 'Software oder Lizenz fällig' && await fits(), 'and My Account'); await shot('account');

// ── Off again ──
set('module.software.enabled', 'false'); ok(await until(() => fact('software.told') === null && fact('software.day') === null), 'off again: what was told is forgotten'); await go('/Reports?tab=software'); ok(await page.locator('#stock-tbody').count() === 1 && await page.locator('a[href*="tab=software"]').count() === 0, 'and the report is gone');
ok(spare > 0 && backup > 0 && errors.length === 0, 'no error in a script', errors.join(' | ')); await browser.close(); receiver.close(); server.close(); summary();
