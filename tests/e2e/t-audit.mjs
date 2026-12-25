// t-audit.mjs <port>: Reports > Audit history (#236). It is there from the start, begun by the server, gone while the module is switched off, and
// never there for a Manager. "Check now" in the settings says what it found, on the page and in an entry: no fault, a check that is running already,
// an entry changed in the database file. What is done in the app is in the history: a booking, a changed place, a sign-in with a wrong password, an export. Then with 30,000 older entries: each filter alone
// and together, an item by its name, the many entries of one change behind one row, more than five lines folded and open on paper,
// older and newer pages, and the way back, an emptied item field. The print has all the filter finds and opens by itself, the file has every
// entry, and both end with the check value of the last one. In the item window the tab "History" has what was done to the item, fifty entries at
// a time, for Admin and Manager; Staff and Viewer have no such tab. On a phone nothing is wider than the page, in the light and in the dark theme, in German too.
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { open, ok, summary, settled, until, watchCalls, addUsers, signIn, apiPost, dbFile, holds, launch, out, WAIT_MS } from './lib.mjs';
const port = +process.argv[2], base = `http://localhost:${port}`, O = out(port);
const db = (sql, ...a) => { const d = new DatabaseSync(dbFile(port), { timeout: 20000 }); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const { browser, page } = await open(port, { locale: 'en-US', onContext: watchCalls, viewport: { width: 1300, height: 950 } });
const errs = [], watch = p => p.on('pageerror', e => errs.push(`${p.url()}: ${e.message}`)); watch(page);
const rows = (p = page) => p.locator('#audit-tbody > tr').evaluateAll(all => all.map(tr => ({ id: +tr.dataset.entry, text: tr.innerText.replace(/\s+/g, ' ') })));
const go = async (query = '', p = page) => { await p.goto('/Reports?tab=audit' + query); await settled(p); };
const tabs = p => p.locator('.page-sidenav a[href="/Reports?tab=audit"], .page-sidenav-select option[value="/Reports?tab=audit"]').count();
const apply = async (p = page) => { await Promise.all([p.waitForNavigation({ timeout: WAIT_MS }), p.locator('.il-rep-form button[type=submit]').click()]); await settled(p); };

await go();
ok(await tabs(page) > 0 && (await rows()).at(-1)?.text.includes('HistoryStarted') && db("select count(*) n from AppSettings where Key='module.audit.enabled'")[0].n === 0, 'on without a setting: the history begins by itself', (await rows()).at(-1));
const turn = async on => { await page.goto('/Settings?tab=modules'); await settled(page); await Promise.all([page.waitForNavigation({ timeout: WAIT_MS }), page.locator('#module-audit').setChecked(on)]); await settled(page); };
await turn(false); await go();
ok(await tabs(page) === 0 && await page.locator('#audit-table').count() === 0, 'switched off: no such report');
await turn(true);

// "Check now". The request is held once, then answered as for a second one
const screen = async (p = page) => { await p.goto('/Settings?tab=modules&section=audit'); await settled(p); };
const check = page.locator('#audit-check'), says = page.locator('#audit-check-status'), result = page.locator('#audit-result');
await holds(page.context()); await screen();
const begun = db('select max(Id) id from AuditEntries')[0].id;
ok(await page.locator('#audit-checked').innerText() === 'Never' && !await result.isVisible() && await page.locator('#audit-entries').innerText() === String(begun) && (await page.locator('#audit-last').innerText()).startsWith(`No. ${begun} `), 'the screen of the module: how many entries, the last one, not checked yet');
let free; const held = new Promise(r => { free = r; }); await page.route('**/api/audit/check', async route => { await held; await route.continue(); }); await check.click();
ok(await until(async () => await says.innerText() === 'Checking…') && await check.isDisabled(), 'it says that it is checking, and cannot be clicked again'); free();
ok(await until(() => result.isVisible()) && (await result.innerText()).trim() === `${begun} entries checked. None was changed or removed.` && await check.isEnabled(), 'no fault', await result.innerText());
ok(await page.locator('#audit-entries').innerText() === String(begun + 1) && (await page.locator('#audit-last').innerText()).startsWith(`No. ${begun + 1} `) && await page.locator('#audit-hash').innerText() === db('select Hash h from AuditEntries order by Id desc limit 1')[0].h && await page.locator('#audit-checked').innerText() !== 'Never', 'the check is the last entry now');
await page.unroute('**/api/audit/check'); await page.route('**/api/audit/check', route => route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'The history is being checked already. Try again when that is done.' }) })); await check.click();
ok(await until(async () => await says.innerText() === 'The history is being checked already. Try again when that is done.') && await check.isEnabled(), 'a check that is running already', await says.innerText()); await page.unroute('**/api/audit/check');
await screen(); ok((await result.innerText()).trim() === `${begun} entries checked. None was changed or removed.`, 'what the last check found is there later too', await result.innerText());
await go(); ok((await rows())[0].text.includes('HistoryChecked') && (await rows())[0].text.includes('testadmin'), 'and in the report, with who checked', (await rows())[0]);
await addUsers(page, [['auditmanager', 'Manager'], ['auditstaff', 'Staff'], ['auditviewer', 'Viewer']]);

const item = db("select Id id, Name name, Quantity n from InventoryItems where ItemType=0 and Quantity>5 order by Id")[0];
ok((await apiPost(page, '/api/inventory/consume', { itemId: item.id, quantity: 2, notes: 'For the audit' })).ok(), 'a booking');
const wrong = await launch('chromium'), stranger = await wrong.newPage({ baseURL: base, locale: 'en-US' });
await stranger.goto('/Auth/Login'); await stranger.fill('[name=username]', 'testadmin'); await stranger.fill('[name=password]', 'not-the-password');
await stranger.click('#login-btn'); await stranger.locator('#login-error:not(.d-none)').waitFor({ timeout: WAIT_MS }); await wrong.close();
ok((await page.request.get('/Reports?handler=ExportCsv&tab=stock')).ok(), 'an export');

await go();
let now = await rows();
const booked = now.find(r => r.text.includes('Consume'));
ok(await tabs(page) > 0 && booked?.text.includes(`Quantity: ${item.n} → ${item.n - 2}`) && booked.text.includes('testadmin Page'), 'the booking with the old and the new stock', booked);
ok(now.some(r => r.text.includes('SignInFailed')) && now.some(r => r.text.includes('Exported') && r.text.includes('Rows:')), 'the failed sign-in and the export');
ok(await page.locator('#audit-table a[href="/Inventory?open=' + item.id + '"]').count() > 0, 'the item is linked');
await page.locator('#audit-table a[href="/Inventory?open=' + item.id + '"]').first().click(); await page.waitForURL(/\/Inventory\?open=/, { timeout: WAIT_MS });

// 30,000 older entries, one each ten minutes; one change of 400 items, and one with many lines and odd names
const bad = db('select max(Id)+1 id from AuditEntries')[0].id;
{ const d = new DatabaseSync(dbFile(port), { timeout: 20000 });
  const first = d.prepare('select max(Id)+1 n from AuditEntries').get().n, me = d.prepare("select Id id from Users where Username='testadmin'").get().id;
  d.exec('begin immediate');
  d.prepare(`with recursive n(i) as (select 0 union all select i+1 from n where i<29999) insert into AuditEntries (Id,At,Batch,UserId,Username,Origin,Action,EntityType,EntityId,ValuesHash,Hash)
    select ?+i, strftime('%Y-%m-%d %H:%M:%S','now','-2 days','-'||((30000-i)*10)||' minutes'), ?+i, ?, 'testadmin', case when i%3=0 then 'terminal' else 'page' end, 'Updated','InventoryItem',?,'x','x' from n`).run(first, first, me, item.id);
  const n = first + 30000, add = d.prepare("insert into AuditEntries (Id,At,Batch,UserId,Username,Origin,Action,EntityType,EntityId,ValuesHash,Hash) values (?,strftime('%Y-%m-%d %H:%M:%S','now','-1 day'),?,?,'testadmin','page',?,?,?,'x','x')");
  for (let i = 0; i < 400; i++) add.run(n + i, n, me, i ? 'Updated' : 'Deleted', i ? 'InventoryItem' : 'Category', i ? item.id : 77);
  add.run(n + 400, n + 400, me, 'Updated', 'InventoryItem', 99999);
  const values = d.prepare('insert into AuditValues (EntryId,Data) select Id,? from AuditEntries where Id between ? and ?');
  values.run(JSON.stringify({ name: item.name, rows: [{ table: 'InventoryItems', id: item.id, old: { Quantity: 5 }, new: { Quantity: 8 } }] }), first, n - 1);
  values.run(JSON.stringify({ name: 'Cables', rows: [] }), n, n + 399);
  const long = 'A very long name without an end '.repeat(6) + 'x'.repeat(120), fields = ['Name', 'Quantity', 'Description', 'Location', 'SKU', 'MinimumQuantity', 'ScanWarning', 'ExpiryDate'];
  values.run(JSON.stringify({ name: '<b id="bad">gone</b>', rows: [{ table: 'InventoryItems', id: 99999, old: Object.fromEntries(fields.map(f => [f, f === 'Name' ? long : f + ' 1'])), new: Object.fromEntries(fields.map(f => [f, f + ' 2'])) }] }), n + 400, n + 400);
  d.exec('commit'); d.close(); }

await go(); now = await rows();
ok(now.length === 100, 'a page of 100 rows', now.length);
const many = page.locator('#audit-tbody a', { hasText: '400 entries' });
ok(await many.count() === 1 && (await rows()).find(r => r.text.includes('400 entries')).text.includes('Deleted'), 'the change of 400 items is one row');
ok(await page.locator('#bad').count() === 0 && await page.locator('#audit-tbody', { hasText: '<b id="bad">gone</b>' }).count() === 1, 'a name is text');
const more = page.locator('#audit-tbody > tr', { hasText: '<b id="bad">' }).locator('.il-audit-more'); ok(!(await more.evaluate(e => e.open)) && await more.locator('summary').innerText() === '... and 3 more', 'five lines are in sight', await more.locator('summary').innerText());
await page.evaluate(() => window.dispatchEvent(new Event('beforeprint'))); ok(await more.evaluate(e => e.open), 'all of them on paper');
await page.evaluate(() => window.dispatchEvent(new Event('afterprint'))); ok(!(await more.evaluate(e => e.open)), 'and folded again after it');
await page.screenshot({ path: O + 'audit-desk.png' });
await many.click(); await page.waitForURL(/batch=/, { timeout: WAIT_MS }); await settled(page);
ok((await page.locator('.il-rep-form').innerText()).includes('400 entries of one change') && (await rows()).length === 100, 'all of its entries, page by page');

// Older, older, newer: nothing twice
await go(); const first = await rows();
const turnTo = async id => { await Promise.all([page.waitForNavigation({ timeout: WAIT_MS }), page.locator('#' + id).click()]); await settled(page); return rows(); };
const second = await turnTo('audit-older'), third = await turnTo('audit-older');
ok(new Set([...first, ...second, ...third].map(r => r.id)).size === 300, 'three pages, no entry twice');
ok(JSON.stringify(await turnTo('audit-newer')) === JSON.stringify(second), 'and back');

// The filters by the form
await go(); await page.selectOption('#audit-kind', 'accounts'); await apply(); now = await rows();
ok(now.length > 0 && now.every(r => /Account|Login/.test(r.text)), 'accounts and sign-in', now);
await page.selectOption('#audit-origin', 'cli'); await apply();
ok(await page.locator('#audit-none').count() === 1 && await page.inputValue('#audit-kind') === 'accounts', 'both filters: nothing recorded', await page.locator('#audit-none').innerText().catch(() => ''));
await go(); await page.selectOption('#audit-user', { label: 'testadmin' }); await page.selectOption('#audit-kind', 'accounts'); await apply(); now = await rows();
ok(now.some(r => r.text.includes('SignInFailed')) && now.every(r => !r.text.includes('Exported')), 'an account finds its failed sign-in');
await go(); await page.fill('#audit-item', item.name); await page.selectOption('#audit-origin', 'terminal'); await apply(); now = await rows();
const choice = page.locator('#audit-found a', { hasText: item.name }); if (await choice.count()) { await choice.first().click(); await page.waitForURL(/item=/, { timeout: WAIT_MS }); await settled(page); now = await rows(); }
ok(now.length === 100 && now.every(r => r.text.includes('Terminal')), 'one item, from the Terminal', now[0]);
await go(`&item=${item.id}&kind=items`); ok(await page.inputValue('#audit-item') === item.name, 'the field has the item'); await page.fill('#audit-item', ''); await apply(); now = await rows();
ok(await page.inputValue('#audit-item') === '' && await page.inputValue('#audit-kind') === 'items' && now.some(r => r.text.includes('<b id="bad">')), 'emptied: all items again, the other filters stay', page.url());
const day = new Date(Date.now() - 100 * 86400000).toISOString().slice(0, 10);
await go(`&from=${day}&to=${day}`); now = await rows(); ok(now.length === 100 && await page.inputValue('#audit-from') === day, 'one day', now.length);
await page.locator('.il-rep-form a', { hasText: 'Clear' }).click(); await page.waitForURL(/tab=audit$/, { timeout: WAIT_MS }); ok(await page.inputValue('#audit-from') === '', 'cleared');

// The print: a page of its own with every entry, the end of the history below them; too many are refused
await page.addInitScript(() => { window.__prints = 0; window.print = () => { window.__prints++; }; });
const prints = () => page.evaluate(() => window.__prints), toPrint = async () => { await Promise.all([page.waitForNavigation({ timeout: WAIT_MS }), page.locator('#print-report').click()]); await settled(page); };
await go(`&from=${day}&to=${day}&origin=page`); const some = (await rows()).length; await toPrint(); now = await rows(); await page.waitForFunction(() => window.__prints > 0, null, { timeout: WAIT_MS });
const last = db('select Id id, Hash hash from AuditEntries order by Id desc limit 1')[0], wanted = db("select count(*) n from AuditEntries where Origin='page' and date(At)=?", day)[0].n;
ok(await prints() === 1 && some <= now.length && now.length === wanted && await page.locator('.il-inv-pager').count() === 0, 'the print opens once, with all of the day', [some, now.length, wanted]);
await page.emulateMedia({ media: 'print' }); const under = page.locator('#audit-end');
ok(await under.isVisible() && (await under.innerText()).includes(`Last entry of the history: ${last.id}, check value ${last.hash}`) && await page.locator('#audit-part').count() === 0, 'below it the end of the history', await under.innerText());
await page.pdf({ path: O + 'audit-print.pdf', format: 'A4' }); await page.emulateMedia({ media: null }); ok(!await under.isVisible(), 'only on paper');
await go(); await toPrint();
ok(await page.locator('#audit-refused').innerText() === 'More than 2,000 entries. Choose a shorter period.' && await prints() === 0 && (await rows()).length === 100, 'too many for a print: refused, and the page stays'); await page.screenshot({ path: O + 'audit-refused.png' });

// The file: every entry, a line for each value, the end of the history on the last line; then it is an entry itself
await go(); const all = db('select count(*) n from AuditEntries')[0].n, exportLink = page.locator('a[href^="/Reports?handler=ExportAuditCsv"]');
const [download] = await Promise.all([page.waitForEvent('download', { timeout: WAIT_MS }), exportLink.click()]);
const csv = readFileSync(await download.path(), 'utf8').trimEnd().split('\n'), newest = db('select Id id, Hash hash from AuditEntries order by Id desc limit 1 offset 1')[0];
ok(/^audit-\d{4}-\d\d-\d\d\.csv$/.test(download.suggestedFilename()) && csv[0].endsWith('Entry,Time (UTC),User,UserId,Origin,ApiKey,Action,Thing,ThingId,Name,Field,Old,New,Batch,TakenFrom,Hash'), 'the file', download.suggestedFilename());
ok(new Set(csv.slice(1, -1).map(line => /^\d+,/.exec(line)?.[0])).size === all && csv.some(line => line.includes(`,Quantity,${item.n},${item.n - 2},`)), 'every entry is in it, with the old and the new value', all);
ok(csv.at(-1).startsWith(newest.id + ',') && csv.at(-1).includes('Last entry of the history') && csv.at(-1).endsWith(newest.hash), 'and at its end the last one', csv.at(-1));
await go(); ok((await rows())[0].text.includes('List: Audit history'), 'the export is an entry', (await rows())[0].text);

// A manager sees the reports, not this one
{ const context = await browser.newContext({ baseURL: base, locale: 'en-US' }); await watchCalls(context); await context.addCookies([{ name: 'inv_session', value: (await signIn(port, false, 'auditmanager')).cookie, url: base }]);
  const p = await context.newPage(); watch(p); await go('', p);
  ok(await tabs(p) === 0 && await p.locator('#audit-table').count() === 0 && await p.locator('.page-content').count() === 1, 'a Manager has no such report');
  ok((await p.request.get('/Reports?handler=ExportAuditCsv')).status() === 403, 'nor its file'); await context.close(); }

// The tab in the item window: a changed item, both values are there; an item with thousands of entries, fifty at a time
const inItem = async (p, id) => { await p.goto('/Inventory?open=' + id); await p.locator('#item-panel #modal-content').waitFor(); await settled(p); };
const history = async (p, id) => { await inItem(p, id); await p.locator('#view-tab-audit-btn').click(); await p.locator('#view-pane-audit.active').waitFor(); await settled(p); return p.locator('#audit-list .il-out'); };
const other = db('select Id id, Name name, MinimumQuantity least from InventoryItems where ItemType=0 and Id<>? order by Id', item.id)[0];
await page.goto('/Inventory'); await page.evaluate(id => { openEditModal(id); }, other.id); await page.locator('#edit-form').waitFor(); await settled(page);
await page.fill('#edit-min-quantity', String(other.least + 3)); await page.locator('#edit-save-btn').click();
ok(await until(() => db('select MinimumQuantity least from InventoryItems where Id=?', other.id)[0].least === other.least + 3), 'an item is changed'); await settled(page);
let told = await history(page, other.id); const changed = (await told.first().innerText()).replace(/\s+/g, ' ');
ok(['testadmin', 'Page', 'Updated', `Minimum Quantity: ${other.least} → ${other.least + 3}`].every(text => changed.includes(text)), 'the change of an item is in its window, with both values', changed);
await page.locator('#audit-report').click(); await page.waitForURL(new RegExp(`tab=audit&item=${other.id}$`), { timeout: WAIT_MS }); await settled(page);
ok(await page.inputValue('#audit-item') === other.name && (await rows()).length === await db("select count(*) n from AuditEntries where EntityType='InventoryItem' and EntityId=?", other.id)[0].n, 'and an admin comes to the report of the item');
told = await history(page, item.id); const of = () => told.evaluateAll(all => all.map(e => +e.dataset.entry)); ok((await of()).length === 50, 'fifty entries at a time', (await of()).length);
await page.locator('#audit-show-more').press('Enter'); ok(await told.nth(99).waitFor({ timeout: WAIT_MS }).then(() => true, () => false), 'then fifty more'); await settled(page);
ok(await page.evaluate(() => document.activeElement.id) === 'audit-show-more', 'and the button pressed with a key still has the cursor');
{ const ids = await of(), wanted = db("select Id id from AuditEntries where EntityType='InventoryItem' and EntityId=? order by At desc, Id desc limit 100", item.id).map(e => e.id);
  ok(ids.join() === wanted.join() && await page.locator('#audit-show-more').isEnabled(), 'none twice, none left out, the newest first', ids.length); }
for (const [name, status] of [['auditmanager', 200], ['auditstaff', 403], ['auditviewer', 403]]) {
  const context = await browser.newContext({ baseURL: base, locale: 'en-US' }); await watchCalls(context); await context.addCookies([{ name: 'inv_session', value: (await signIn(port, false, name)).cookie, url: base }]);
  const p = await context.newPage(); watch(p); await inItem(p, other.id);
  ok(await p.locator('#view-tab-audit-btn').count() === (status === 200 ? 1 : 0) && (await p.request.get(`/api/inventory/item/${other.id}/audit`)).status() === status, `${name}: ${status === 200 ? 'has' : 'has no'} history in the item window`);
  if (status === 200) ok((await (await history(p, other.id)).first().innerText()).includes('testadmin') && await p.locator('#audit-report').count() === 0, 'with the names, and no way to the report');
  await context.close();
}
for (const locale of ['en-US', 'de-DE']) for (const width of [1300, 390]) {
  const o = await open(port, { locale, onContext: watchCalls, reducedMotion: 'reduce', viewport: { width, height: width < 500 ? 800 : 950 }, ...(width < 500 ? { hasTouch: true } : {}) }); watch(o.page); told = await history(o.page, item.id);
  const lines = (await told.first().innerText()).replace(/\s+/g, ' ');
  for (const theme of ['light', 'dark']) {
    await o.page.evaluate(theme => document.documentElement.setAttribute('data-bs-theme', theme), theme);
    const over = await o.page.evaluate(() => { const pane = document.getElementById('view-pane-audit'), edge = pane.getBoundingClientRect().right; return [document.documentElement.scrollWidth - innerWidth, Math.max(...[...pane.querySelectorAll('*')].map(e => e.getBoundingClientRect().right)) - edge]; });
    ok(over[0] <= 0 && over[1] <= 1, `${locale}, ${width} px, ${theme}: the history is not wider than the window`, over); await o.page.screenshot({ path: `${O}audit-item-${locale}-${width}-${theme}.png` });
  }
  ok(await o.page.locator('#view-tab-audit-btn').innerText() === (locale === 'de-DE' ? 'Verlauf' : 'History') && lines.includes(locale === 'de-DE' ? 'Menge: ' : 'Quantity: '), `${locale}, ${width} px: in its language`, lines);
  await o.page.locator('#audit-show-more').scrollIntoViewIfNeeded(); await o.page.screenshot({ path: `${O}audit-item-${locale}-${width}-end.png` }); await o.browser.close();
}

for (const locale of ['en-US', 'de-DE']) for (const width of [1300, 1000, 390, 360]) {
  const o = await open(port, { locale, onContext: watchCalls, reducedMotion: 'reduce', viewport: { width, height: width < 500 ? 800 : 950 }, ...(width < 500 ? { hasTouch: true } : {}) }); watch(o.page); await go('', o.page);
  for (const theme of ['light', 'dark']) {
    await o.page.evaluate(theme => document.documentElement.setAttribute('data-bs-theme', theme), theme);
    const wide = await o.page.evaluate(() => ({ page: document.documentElement.scrollWidth - innerWidth, table: document.querySelector('.table-responsive').scrollWidth - document.querySelector('.table-responsive').clientWidth }));
    ok(wide.page <= 0 && wide.table <= 0, `${locale}, ${width} px, ${theme}: nothing wider than the page`, wide);
    await o.page.screenshot({ path: `${O}audit-${locale}-${width}-${theme}.png` });
  }
  await o.page.evaluate(() => [...document.querySelectorAll('#audit-tbody > tr')].find(tr => tr.innerText.includes('<b id="bad">')).scrollIntoView({ block: 'center' })); await o.page.screenshot({ path: `${O}audit-${locale}-${width}-rows.png` });
  if (locale === 'de-DE' && width === 1300) {
    const text = await o.page.locator('main').innerText();
    ok(['Änderungsnachweis', 'Herkunft', 'Konten und Anmeldung', 'Menge: 5 → 8', '... und 3 weitere', 'Ältere', '400 Einträge'].filter(t => !text.includes(t)).length === 0, 'in German');
  }
  if (width === 1300) {
    // 210 mm less two margins of 10 mm
    await o.page.setViewportSize({ width: 718, height: 1000 }); await o.page.emulateMedia({ media: 'print' }); await o.page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    const over = await o.page.evaluate(() => Math.max(...[...document.querySelectorAll('#audit-table *')].filter(e => e.checkVisibility()).map(e => e.getBoundingClientRect().right)) - document.querySelector('.page-content').getBoundingClientRect().right);
    ok(over <= 1, `${locale}: nothing over the edge of an A4 sheet`, over); await o.page.pdf({ path: `${O}audit-${locale}.pdf`, format: 'A4', pageRanges: '1' });
  }
  await o.browser.close();
}
// The entries made by hand above have no check value that fits: the check names the first of them, on every screen
await screen(); await check.click(); const fault = `Entry ${bad} was changed.`; ok(await until(async () => (await result.innerText()).includes(fault)) && await result.evaluate(e => e.classList.contains('il-note-alarm')), 'an entry that does not fit is named', await result.innerText());
for (const locale of ['en-US', 'de-DE']) for (const width of [1300, 390]) {
  const o = await open(port, { locale, onContext: watchCalls, reducedMotion: 'reduce', viewport: { width, height: width < 500 ? 800 : 1100 }, ...(width < 500 ? { hasTouch: true } : {}) }); watch(o.page); await screen(o.page);
  for (const theme of ['light', 'dark']) {
    await o.page.evaluate(theme => document.documentElement.setAttribute('data-bs-theme', theme), theme);
    const over = await o.page.evaluate(() => { const sheet = document.getElementById('audit-check').closest('.il-sheet'), edge = sheet.getBoundingClientRect().right; return [document.getElementById('content-wrapper').scrollWidth - document.getElementById('content-wrapper').clientWidth, Math.max(...[...sheet.querySelectorAll('*')].map(e => e.getBoundingClientRect().right)) - edge]; });
    ok(over[0] <= 0 && over[1] <= 1, `${locale}, ${width} px, ${theme}: "Check now" and what it found are not wider than the page`, over); await o.page.locator('#audit-result').scrollIntoViewIfNeeded(); await o.page.screenshot({ path: `${O}audit-check-${locale}-${width}-${theme}.png`, fullPage: true });
  }
  ok((await o.page.locator('#audit-result').innerText()).includes(locale === 'de-DE' ? `Eintrag ${bad} wurde geändert.` : fault), `${locale}, ${width} px: in its language`, await o.page.locator('#audit-result').innerText()); await o.browser.close();
}
// A time that is none, put into the file past the app: the page still opens, and the check says what is wrong
{ const d = new DatabaseSync(dbFile(port), { timeout: 20000 }); for (const { name } of d.prepare("select name from sqlite_schema where type='trigger' and tbl_name='AuditEntries'").all()) d.exec(`drop trigger "${name}"`); d.exec("update AuditEntries set At='x' where Id=1"); d.close(); }
const began = page.locator('#audit-first'); await page.evaluate(() => document.getElementById('audit-first').replaceChildren('before')); await check.click();
ok(await until(async () => (await result.innerText()).includes('Entry 1 was changed.')) && await began.innerText() === '—', 'a first entry without a time: the check names it, and the time is a dash', [await began.innerText(), await result.innerText()]);
await screen(); ok(await began.innerText() === '—' && (await result.innerText()).includes('Entry 1 was changed.'), 'and so after the page is opened again', await result.innerText());
ok(!errs.length, 'no script errors', errs.join('|'));
await browser.close(); summary();
