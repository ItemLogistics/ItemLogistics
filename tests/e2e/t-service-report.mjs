// t-service-report.mjs <port>: what belongs to an entry of what is agreed with a client (#461), in the report. The filter is there once there is an entry, in the window of an entry a
// link leads to all its checkouts, also to one that ended 60 days ago, and is not there without a checkout or for Staff. Chosen by hand it is kept in the address, on paper and in the
// file, also for the parts in a machine, whose number stands below the list. In German on a phone with the longest names. The page Services itself: t-services.mjs.
import { readFileSync } from 'node:fs';
import { open, ok, summary, settled, watchCalls, holds, signIn, addUsers, apiPost, out, dbFile } from './lib.mjs';
import { openDb } from './db.mjs';

const port = +process.argv[2], shots = out(port), flat = text => text.replace(/\s+/g, ' ').trim();
const db = (sql, ...a) => { const d = openDb(dbFile(port)); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const set = (key, value) => { db('delete from AppSettings where Key=?', key); db("insert into AppSettings (Key, Value, UpdatedAt) values (?, ?, '2026-01-01 00:00:00')", key, value); };
const put = (table, row) => { const keys = Object.keys(row); db(`insert into ${table} (${keys}) values (${keys.map(() => '?')})`, ...Object.values(row)); return db(`select max(Id) as Id from ${table}`)[0].Id; };
const ago = days => new Date(Date.now() - days * 86_400_000).toISOString().replace('T', ' ').slice(0, 19), T = '2026-01-01 00:00:00';
const item = (Name, Quantity, CheckedOutCount) => put('InventoryItems', { Name, SKU: Name.toUpperCase(), ItemType: 1, Quantity, MinimumQuantity: 0, CheckedOutCount, LostCount: 0, OutForMaintenanceCount: 0, Location: 'Shelf', LocationRequired: 0, IsPublic: 0, IsMetadataMatched: 0, CreatedByUserId: 1, CreatedAt: T, UpdatedAt: T });
const laptop = item('Rep-Laptop', 3, 2), ram = item('Rep-Ram', 90, 11), drill = item('Rep-Drill', 9, 0);
const [mine, others] = ['RL-1', 'RL-2'].map(SerialNumber => put('ItemUnits', { InventoryItemId: laptop, SerialNumber, SerialKey: SerialNumber, CreatedAt: T }));

const { browser, page, context } = await open(port, { locale: 'en-US', onContext: watchCalls, viewport: { width: 1280, height: 900 } }); await holds(context);
const errors = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); return p; }; watch(page);
const go = async (address, p = page) => { await p.goto(address); await settled(p); };
await go('/');
const post = async (what, url, body) => { const r = await apiPost(page, url, body), text = await r.text(); if (!r.ok()) ok(false, what, text); return text ? JSON.parse(text) : null; };
const clientOf = async (firstName, lastName) => { await post(firstName, '/api/clients', { firstName, lastName }); return db('select max(Id) as Id from Clients')[0].Id; };
const miller = await clientOf('Rena', 'Miller'), roth = await clientOf('Rena', 'Roth');
const list = (p = page) => p.locator('#rco-tbody tr').allInnerTexts().then(rows => rows.map(flat)), filter = page.locator('#co-entry');

// ── On without an entry: the report as ever ──
set('module.services.enabled', 'true'); await go('/Reports?tab=checkout&service=any'); ok(await filter.count() === 0, 'without an entry there is no filter');
const entry = async (clientId, name, more = {}) => (await post(name, '/api/services/add', { clientId, name, ...more })).id;
const updates = await entry(miller, 'Updates'), quiet = await entry(miller, 'Quiet'), care = await entry(roth, 'Care'), over = await entry(miller, 'Long over', { endsOn: ago(50).slice(0, 10) });
const record = (InventoryItemId, days, more) => put('CheckoutRecords', { InventoryItemId, CheckedOutBy: 'Rena', CheckedOutAt: ago(days), Quantity: 1, IsLost: 0, ...more });
record(laptop, 3, { UnitId: mine, ClientId: miller, ServiceId: updates }); record(laptop, 3, { UnitId: others, ClientId: roth, ServiceId: care });
record(ram, 2, { Quantity: 8, CheckedOutBy: 'RL-1', InstalledInUnitId: mine }); record(ram, 2, { Quantity: 3, CheckedOutBy: 'RL-2', InstalledInUnitId: others });
record(drill, 90, { ClientId: miller, CheckedInAt: ago(60), ServiceId: over }); record(drill, 80, { ClientId: miller, CheckedInAt: ago(70), ServiceId: updates });

// ── From the window of an entry to the report ──
const openEntry = async (id, p = page) => { await go(`/Services?open=${id}`, p); await p.locator('#serviceViewModal.show').waitFor(); await settled(p); };
const link = (p = page) => p.locator('#serviceViewModal a', { hasText: 'Show in the report' });
await openEntry(quiet); ok(await link().count() === 0, 'an entry without a checkout has no link to the report');
await openEntry(over); ok(await link().isVisible() && (await page.innerText('#serviceViewModal')).includes('Nothing is out under it.'), 'one whose only checkout ended 60 days ago has it'); await page.screenshot({ path: shots + 'window.png' });
await link().click(); await page.waitForURL('**/Reports?**'); await settled(page); let rows = await list();
ok(rows.length === 1 && rows[0].startsWith('Rep-Drill Contract: Long over') && await filter.inputValue() === String(over) && await page.inputValue('#co-show') === 'All', 'and leads to it, although it is older than 30 days', rows.join(' | ')); await page.screenshot({ path: shots + 'report.png' });
await openEntry(updates); await link().click(); await page.waitForURL('**/Reports?**'); await settled(page); rows = await list();
ok(rows.length === 3 && ['Rep-Laptop', 'Rep-Ram', 'Rep-Drill'].every(name => rows.some(row => row.startsWith(name) && row.includes('Contract: Updates'))), 'an entry with a machine that is out: the machine, the parts in it and what came back', rows.join(' | '));

// ── Chosen by hand ──
await go('/Reports?tab=checkout'); ok(JSON.stringify((await filter.locator('option').allTextContents()).map(flat)) === JSON.stringify(['All', 'With any entry', 'Care · Rena Roth', 'Long over · Rena Miller', 'Updates · Rena Miller']), 'the filter offers what has a checkout', (await filter.locator('option').allTextContents()).join(' | '));
const apply = async () => { await page.getByRole('button', { name: 'Apply', exact: true }).click(); await page.waitForURL(/service=[^&]/); await settled(page); };
await filter.selectOption(String(updates)); await apply(); rows = await list();
ok(rows.length === 1 && rows[0].includes('RL-1') && await filter.inputValue() === String(updates), 'one is chosen: what is out under it', rows.join(' | '));
const more = page.locator('.il-rep-more a'); ok(await more.innerText() === 'Installed: 8', 'and how many parts are in its machine', await more.innerText());
await page.emulateMedia({ media: 'print' }); ok(await page.getByText('Filter: Contract: Updates · Rena Miller', { exact: true }).isVisible() && !await filter.isVisible(), 'on paper the filter stands above the list'); await page.emulateMedia({ media: 'screen' });
await more.click(); await page.waitForURL('**show=Installed**'); await settled(page); rows = await list(); ok(rows.length === 1 && rows[0].startsWith('Rep-Ram') && rows[0].includes('Contract: Updates') && await filter.inputValue() === String(updates), 'the way to the parts keeps the filter', rows.join(' | '));
const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Export CSV' }).click()]), csv = readFileSync(await file.path(), 'utf8').trimEnd().split('\n');
ok(csv.length === 2 && csv[0].endsWith(',CheckPlace,Contract') && csv[1].includes('Rep-Ram') && csv[1].endsWith(',Updates'), 'the file has the same, with the entry in the last column', csv.join(' | '));
await go('/Reports?tab=checkout&service=any&q=care'); ok((await list()).length === 1 && (await list())[0].includes('RL-2'), 'the search finds the name of an entry'); await page.getByRole('link', { name: 'Clear', exact: true }).click(); await page.waitForURL(url => url.search === '?tab=checkout'); await settled(page); rows = await list(); ok(['RL-1', 'RL-2'].every(serial => rows.some(row => row.includes(serial))) && await filter.inputValue() === '', '"Clear" shows everything again', rows.join(' | '));

// ── Staff cannot open the reports, a Viewer can ──
ok((await addUsers(page, [['repstaff', 'Staff'], ['repview', 'Viewer']])).every(m => m.includes('success')), 'two more accounts');
for (const [name, may] of [['repstaff', false], ['repview', true]]) {
  const { cookie } = await signIn(port, false, name), own = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US', viewport: { width: 1280, height: 900 } }); await watchCalls(own); await own.addCookies([{ name: 'inv_session', value: cookie, url: `http://localhost:${port}` }]);
  const p = watch(await own.newPage()); await openEntry(updates, p); ok(await link(p).count() === (may ? 1 : 0) && flat(await p.innerText('#serviceViewModal')).includes('Rep-Laptop'), `${name}: ${may ? 'the link is there' : 'no link'}`); await own.close();
}

// ── The longest names, in German on a phone and on a small window ──
const NAME = 'Wartungsverträge_<b>Süd</b>&Co._2026/27__'.slice(0, 40).padEnd(40, 'x'), LONG = 'Softwareaktualisierungen_ohne_Leerzeichen_'.repeat(3).slice(0, 100); set('module.services.name', NAME); db('update ClientServices set Name=? where Id=?', LONG, updates);
const german = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'de-DE', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, storageState: await context.storageState() }); await watchCalls(german); const p = watch(await german.newPage());
const wider = where => p.evaluate(where => [...document.querySelectorAll(`${where}, ${where} *`)].filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && !el.closest('option') && (r.left < -0.5 || r.right > innerWidth + 0.5); }).map(el => `${el.tagName}.${el.className}`).slice(0, 5), where);
const fits = () => p.evaluate(() => { const box = document.getElementById('content-wrapper'); return Math.max(document.documentElement.scrollWidth - innerWidth, box ? box.scrollWidth - box.clientWidth : 0) <= 0; });
await go(`/Services?open=${updates}`, p); await p.locator('#serviceViewModal.show').waitFor(); await settled(p); const to = p.locator('#serviceViewModal a', { hasText: 'Im Bericht anzeigen' }); await to.scrollIntoViewIfNeeded();
ok((await wider('#serviceViewModal .modal-content')).length === 0 && (await to.boundingBox()).height >= 43.5, 'German on a phone: the window with its link fits', `${await wider('#serviceViewModal .modal-content')} ${(await to.boundingBox()).height}`); await p.screenshot({ path: shots + 'phone-window-de.png' });
await to.click(); await p.waitForURL('**/Reports?**'); await settled(p);
for (const [width, height] of [[390, 844], [844, 390], [1024, 768]]) {
  await p.setViewportSize({ width, height }); await settled(p); const found = await wider('.il-rep-form');
  ok(await fits() && found.length === 0 && await p.locator('label[for=co-entry]').innerText() === NAME && await p.locator('.il-rep-form b').count() === 0, `German at ${width} px: the filter with the longest names fits, and a name is no markup`, `${await fits()} ${found}`); await p.screenshot({ path: `${shots}report-${width}-de.png`, fullPage: true });
}
rows = await list(p); ok(rows.length === 3 && rows.every(row => row.includes(`${NAME}: ${LONG}`)), 'and the rows say it whole', rows[0]);
ok(errors.length === 0, 'no script failed', errors.join(' | '));
summary(); await browser.close();
