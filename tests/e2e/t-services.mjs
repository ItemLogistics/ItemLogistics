// t-services.mjs <port>: the contracts of the clients (#461), called what an admin chose for them. With the module off nothing leads there, and with it on and no entry only
// the menu. The first one is added on the page: a customer number scanned into "Client", its days; a scan anywhere else books nothing. One is changed while somebody else
// changes another field, one whose answer is lost is there once and in the list once its window is closed, and nothing is saved while a scanned client is refused. One is
// deleted, and the one a checkout names is not. The window of a client has its own, and the question before the client goes says so, also on a page from before the first one. The list with its search and filter. Manager, Staff and Viewer. A name of 40 characters in the menu at 900 px, and in German on a phone, upright and sideways.
import { open, ok, summary, until, settled, watchCalls, signIn, addUsers, apiPost, openMenu, out, dbFile } from './lib.mjs'; import { scanKeys } from './keys.mjs'; import { openDb } from './db.mjs';
const port = +process.argv[2], shots = out(port), flat = text => text.replace(/\s+/g, ' ').trim();
const db = (sql, ...a) => { const d = openDb(dbFile(port)); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const entries = () => db('select * from ClientServices order by Id'), newest = () => entries().at(-1);

const { browser, page } = await open(port, { locale: 'en-US', onContext: watchCalls, viewport: { width: 1280, height: 900 } });
const errors = [], asked = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); p.on('request', r => { if (/\/services\b|\/js\/(client-)?service(?!-(pick|link)\b)/.test(r.url())) asked.push(new URL(r.url()).pathname); }); return p; }; watch(page);
const post = async (what, url, body) => { const r = await apiPost(page, url, body); ok(r.ok(), what, r.ok() ? '' : await r.text()); return r.ok() ? await r.json().catch(() => null) : null; };
const clientOf = async (firstName, lastName, number) => { await post(`${firstName} ${lastName} is a client`, '/api/clients', { firstName, lastName }); const { Id } = db('select max(Id) as Id from Clients')[0]; db('update Clients set Number=? where Id=?', number, Id); return Id; };
const miller = await clientOf('Sana', 'Miller', 'SRV-K7'), roth = await clientOf('Sana', 'Roth', 'SRV-K78');
const go = async (address, p = page) => { await p.goto(address); await settled(p); }, menu = (p = page) => p.locator('.topnav-link[href="/Services"]');
const openClient = async (id, p = page) => { await p.goto(`/Clients?open=${id}`); await p.locator('#clientViewModal.show dl').waitFor({ state: 'attached' }); await settled(p); };
const ofClient = (p = page) => p.locator('#client-services');
/** What makes a page load, until the new one is there. */
const loads = async (press, p = page) => { await Promise.all([p.waitForNavigation(), press()]); await settled(p); };
const call = async name => { await go('/Settings?tab=modules&section=services'); await page.fill('form[action*=SaveModule] input[type=text]', name); await loads(() => page.click('form[action*=SaveModule] button[type=submit]')); };

// ── Off, then on with a name of its own ──
await go('/'); ok(await menu().count() === 0, 'while the module is off nothing links to the page'); ok((await page.goto('/Services')).status() === 404, 'and the page is not there');
asked.length = 0; await openClient(miller); ok(await ofClient().count() === 0 && asked.length === 0, 'nor is anything in the window of a client', asked.join());
db("delete from AppSettings where Key='module.services.enabled'"); db("insert into AppSettings (Key, Value, UpdatedAt) values ('module.services.enabled', 'true', '2026-01-01 00:00:00')");
await go('/'); ok(flat(await menu().innerText()) === 'Contracts', 'switched on it is in the menu', flat(await menu().innerText()));
await call('Sub Services'); await go('/'); ok(flat(await menu().innerText()) === 'Sub Services', 'and is called what was chosen in the settings', flat(await menu().innerText()));
asked.length = 0; await openClient(miller); ok(await ofClient().count() === 0 && asked.length === 0, 'without any entry the window of a client has nothing new', asked.join());
// Somebody else adds the very first one while that window is open
const question = page.locator('#delete-client-services'), askForClient = async () => { await page.locator('#clientViewModal button', { hasText: 'Delete' }).first().click(); await page.locator('#clientDeleteModal.show #btn-delete-client:enabled').waitFor(); await settled(page); return flat(await question.innerText()); };
const early = await post('an entry of somebody else', '/api/services/add', { clientId: miller, name: 'Early' }); let warned = await askForClient(); ok(warned === '1 entry under "Sub Services" is deleted too.', 'the question before the client is deleted knows it, although the page does not', warned);
await post('which is deleted again', '/api/services/delete', { id: early.id });

// ── The first one ──
const view = page.locator('#serviceViewModal'), form = page.locator('#serviceEditModal'), alertOf = async (what = 'edit-') => flat(await page.innerText(`#service-${what}alert`)), says = (text, what) => until(async () => (await alertOf(what)).includes(text));
const value = id => page.inputValue(`#service-${id}`), save = () => page.click('#service-save'), shown = async modal => { await modal.and(page.locator('.show')).waitFor(); await settled(page); };
const lines = (p = page) => p.locator('#services-list tr.il-line'), texts = async (p = page) => (await lines(p).allInnerTexts()).map(flat);
await go('/'); await loads(() => menu().click()); ok(await page.innerText('h1') === 'Sub Services' && (await page.title()).startsWith('Sub Services') && (await page.innerText('#services-list')).includes('Nothing here.'), 'the page is called that too, and is empty', await page.title());
await page.click('#service-add'); await shown(form); ok(await until(() => page.evaluate(() => document.activeElement.id === 'service-for')), 'a new one: the cursor is in "Client"');
await save(); ok(await says('Choose a client.'), 'nobody is chosen yet', await alertOf());
await page.focus('#service-for'); await scanKeys(page, 'srv-k7'); ok(await until(async () => await value('client') === String(miller) && await value('for') === 'Sana Miller') && await page.locator('#service-clients').isHidden(), 'a customer number scanned there chooses the client', await value('for'));
await scanKeys(page, 'SRV-K9'); ok(await says('Not taken. Scan it again.') && await value('client') === String(miller) && await value('for') === 'Sana Miller', 'one that nobody has changes nothing', `${await alertOf()} ${await value('for')}`);
await page.fill('#service-name', 'Managed'); await page.focus('#service-name'); await scanKeys(page, 'SRV-K78'); ok(await until(async () => await value('client') === String(roth)) && await value('name') === 'Managed' && entries().length === 0, 'scanned into the name it is the client too, the name stays, and nothing is saved', `${await value('for')} ${await value('name')}`);
await page.fill('#service-for', 'Sana'); await page.locator('#service-clients .client-list-item, #service-clients [role=option], #service-clients button', { hasText: 'Sana Miller' }).first().click(); ok(await value('client') === String(miller), 'a client is found by the name', await value('for'));
await page.focus('#service-number'); await scanKeys(page, 'MU-0815'); await settled(page); ok(await value('number') === 'MU-0815' && await form.isVisible() && entries().length === 0, 'the number of the entry can be scanned', await value('number'));
await page.fill('#service-start', '2026-01-10'); await page.fill('#service-end', '2026-01-09'); await save(); ok(await says('The end is before the start.') && entries().length === 0, 'an end before the start is refused', await alertOf());
await page.fill('#service-end', '2099-12-31'); await page.fill('#service-notes', 'By phone <b>only</b>'); await page.screenshot({ path: shots + 'form.png' }); await loads(save);
const first = newest(); ok(entries().length === 1 && first.ClientId === miller && first.Name === 'Managed' && first.Number === 'MU-0815' && first.StartsOn === '2026-01-10' && first.EndsOn === '2099-12-31', 'saved', JSON.stringify(first));
const row = (await texts())[0] ?? ''; ok((await texts()).length === 1 && ['Managed', 'Sana Miller', 'MU-0815', 'Active'].every(text => row.includes(text)), 'and it is the only one in the list', row);

// ── Its window, a change beside one of somebody else, an answer that is lost ──
await lines().first().locator('button').focus(); await page.keyboard.press('Enter'); await shown(view); const facts = async () => flat(await page.innerText('#service-facts'));
ok(flat(await page.innerText('#service-title')) === 'Sub Services: Managed' && (await facts()).includes('By phone <b>only</b>') && await page.locator('#service-facts b').count() === 0, 'its window, opened with a key, says what there is, and no markup', `${flat(await page.innerText('#service-title'))} ${await facts()}`); await page.screenshot({ path: shots + 'window.png' });
await page.keyboard.press('Escape'); await view.waitFor({ state: 'hidden' }); ok(await until(() => page.evaluate(() => document.activeElement.closest('[data-service]') !== null)), 'closed, the cursor is back in its row');
await lines().first().locator('td').nth(2).click(); await shown(view); await page.click('#service-edit'); await shown(form); ok(await page.locator('#service-for-line').isHidden() && await value('name') === 'Managed' && await value('end') === '2099-12-31', 'to change one: its fields, and not the client');
await scanKeys(page, 'SRV-K78'); ok(await says('Not taken. Scan it again.') && await value('name') === 'Managed', 'a scan there is not taken', await alertOf());
const fields = { name: 'Managed', number: 'MU-0815', startsOn: '2026-01-10', endsOn: '2099-12-31' };
await post('somebody else changes its number', '/api/services/change', { id: first.Id, ...fields, number: 'MU-2', notes: 'By phone' }); await page.fill('#service-name', 'Managed updates'); await loads(save);
ok(newest().Name === 'Managed updates' && newest().Number === 'MU-2' && newest().Notes === 'By phone', 'each changed another field: both are kept', JSON.stringify(newest()));
await page.click('#service-add'); await shown(form); await page.focus('#service-for'); await scanKeys(page, 'SRV-K7'); await until(async () => await value('client') === String(miller)); await page.fill('#service-name', 'Night & day');
await page.route('**/api/services/add', async route => { await route.fetch(); await route.abort(); }, { times: 1 }); await save(); ok(await until(async () => (await alertOf()) !== '') && await form.isVisible() && entries().length === 2, 'the answer of a new one is lost: the form stays and says so', await alertOf());
await settled(page); await loads(save); ok(entries().length === 2 && newest().Name === 'Night & day', 'saved once more it is there once', JSON.stringify(entries().map(e => e.Name)));
const lose = url => page.route(url, async route => { await route.fetch(); await route.abort(); }, { times: 1 });
/** A customer number scanned into the name, and "Save" before it is looked up. */
const scanAndSave = async (code, answer) => { let go; const wait = new Promise(done => { go = done; }); await page.route('**/api/clients/search?*', async route => { await wait; await answer(route); }, { times: 1 }); await page.focus('#service-name'); await scanKeys(page, code); await save(); go(); await page.locator('#service-save:enabled').waitFor(); };
await page.click('#service-add'); await shown(form); await page.focus('#service-for'); await scanKeys(page, 'SRV-K7'); await until(async () => await value('client') === String(miller)); await page.fill('#service-name', 'Lost one');
for (const [what, code, answer] of [['nobody has the number', 'SRV-K9', route => route.continue()], ['the lookup gets no answer', 'SRV-K78', route => route.abort()]]) {
  await scanAndSave(code, answer); ok(await says('Not taken. Scan it again.') && await form.isVisible() && entries().length === 2, `"Save" right after a scan, and ${what}: nothing is saved for the client chosen before`, `${await alertOf()} ${entries().length}`);
}
await lose('**/api/services/add'); await scanAndSave('SRV-K78', route => route.continue()); ok(await says('No answer from the server.') && entries().length === 3 && newest().ClientId === roth, 'with a number that is found it is saved for that client; here the answer is lost', `${await alertOf()} ${JSON.stringify(newest())}`);
await loads(() => page.keyboard.press('Escape')); ok((await texts()).some(text => text.startsWith('Lost one Sana Roth')), 'the form is closed: the list has it', (await texts()).join(' | '));
const askToDelete = async name => { await lines().filter({ hasText: name }).click(); await shown(view); await page.click('#service-delete'); await shown(page.locator('#serviceDeleteModal')); };
await askToDelete('Lost one'); await lose('**/api/services/delete'); await page.click('#service-delete-go'); ok(await says('No answer from the server.', 'delete-') && entries().length === 2, 'deleted, and that answer is lost too', await alertOf('delete-'));
await loads(() => page.keyboard.press('Escape')); ok((await texts()).length === 2 && !(await texts()).some(text => text.includes('Lost one')), 'the window is closed: it is gone from the list', (await texts()).join(' | '));

// ── The window of a client ──
await openClient(miller); ok(flat(await ofClient().innerText()).startsWith('Sub Services Add') && await ofClient().locator('[data-service]').count() === 2 && flat(await ofClient().innerText()).includes('Managed updates MU-2'), 'the window of the client has both, under the chosen name', flat(await ofClient().innerText())); await page.screenshot({ path: shots + 'client.png' });
await loads(() => ofClient().locator('a', { hasText: 'Night & day' }).click()); await shown(view); ok(flat(await page.innerText('#service-title')) === 'Sub Services: Night & day' && !page.url().includes('open='), 'and leads to the window of one', page.url());
await openClient(roth); ok(await ofClient().locator('[data-service]').count() === 0, 'a client without one has only the way to add one', flat(await ofClient().innerText()));
await loads(() => ofClient().locator('a', { hasText: 'Add' }).click()); await shown(form); ok(await value('client') === String(roth) && await value('for') === 'Sana Roth' && await until(() => page.evaluate(() => document.activeElement.id === 'service-name')), 'which is for this client', await value('for'));
await page.fill('#service-name', 'Old one'); await page.fill('#service-end', '2025-12-31'); await loads(save); ok(newest().ClientId === roth && newest().EndsOn === '2025-12-31', 'one that is over already can be entered');

// ── The list: its search, what has ended, the client ──
await go('/Services'); ok((await texts()).length === 2 && (await texts())[0].startsWith('Managed updates'), 'the list has what has not ended, the earliest end first', (await texts()).join(' | '));
await loads(() => page.selectOption('#services-list select[name=show]', 'ended')); ok((await texts()).length === 1 && (await texts())[0].includes('Old one') && (await texts())[0].includes('Ended'), 'what has ended', (await texts()).join(' | '));
await go('/Services'); await page.fill('#services-list input[name=q]', 'night'); await loads(() => page.keyboard.press('Enter')); ok((await texts()).length === 1 && (await texts())[0].startsWith('Night & day'), 'the search finds a part of the name', (await texts()).join(' | '));
await go(`/Services?client=${roth}&show=all`); ok((await texts()).length === 1 && await page.locator('.il-srv-whose').innerText().then(flat) === 'Client: Sana Roth', 'only one client', (await texts()).join(' | ')); await loads(() => page.locator('.il-srv-whose').click()); ok((await texts()).length === 3, 'and all of them again', page.url());

// ── Deleted, but not while a checkout names it ──
const lent = db('select Id from CheckoutRecords where CheckedInAt is null order by Id limit 1')[0].Id; db('update CheckoutRecords set ServiceId=? where Id=?', first.Id, lent);
await askToDelete('Managed updates'); await page.click('#service-delete-go'); ok(await until(async () => (await alertOf('delete-')) !== '') && entries().length === 3, 'one that a checkout names is kept, and the window says why', await alertOf('delete-'));
await page.screenshot({ path: shots + 'refused.png' }); await page.keyboard.press('Escape'); await page.locator('#serviceDeleteModal').waitFor({ state: 'hidden' });
await askToDelete('Night & day'); await page.focus('#service-delete-go'); asked.length = 0; await scanKeys(page, 'SRV-K7'); await settled(page); ok(asked.length === 0 && entries().length === 3 && await page.locator('#serviceDeleteModal').isVisible(), 'a scan does not press "Delete", which has the cursor', asked.join()); await loads(() => page.click('#service-delete-go')); ok(entries().length === 2 && !(await texts()).some(text => text.includes('Night')), 'the other one is deleted', (await texts()).join(' | '));
await openClient(roth); warned = await askForClient(); ok(warned === '1 entry under "Sub Services" is deleted too.', 'before a client goes it says that its entries go too', warned); await page.screenshot({ path: shots + 'delete-client.png' });
await page.route('**/api/clients/*/services', route => route.abort(), { times: 2 }); await openClient(roth); ok((await ofClient().innerText()).includes('No connection to the server.'), 'they cannot be read: its window says so', flat(await ofClient().innerText()));
warned = await askForClient(); ok(warned === 'Entries under "Sub Services" are deleted too, if there are any.', 'and so does the question', warned);
await openClient(await clientOf('Sana', 'Nobody', 'SRV-N')); warned = await askForClient(); ok(warned === '', 'nothing of the kind for a client without one', warned);

// ── The roles ──
ok((await addUsers(page, [['srvstaff', 'Staff'], ['srvview', 'Viewer'], ['srvmgr', 'Manager']])).every(m => m.includes('success')), 'three more accounts');
for (const [name, may] of [['srvstaff', false], ['srvview', false], ['srvmgr', true]]) {
  const { cookie } = await signIn(port, false, name), context = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US', viewport: { width: 1280, height: 900 } }); await watchCalls(context); await context.addCookies([{ name: 'inv_session', value: cookie, url: `http://localhost:${port}` }]);
  const p = watch(await context.newPage()); await go('/Services', p); await lines(p).first().click(); await p.locator('#serviceViewModal.show').waitFor(); await settled(p);
  const ways = await p.locator('#service-add, #service-edit, #service-delete, #service-save').count(); ok((await p.innerText('#service-facts')).includes('Sana Miller') && ways === (may ? 4 : 0), `${name} reads them, ${may ? 'and may change them' : 'without a button to change one'}`, String(ways));
  const r = await apiPost(p, '/api/services/change', { id: first.Id, ...fields, name: `by ${name}` }); ok(r.ok() === may, `${name}: the server says the same`, String(r.status()));
  await openClient(roth, p); ok(await ofClient(p).locator('[data-service]').count() === 1 && await ofClient(p).locator('a', { hasText: 'Add' }).count() === (may ? 1 : 0), `${name}: the window of a client`, flat(await ofClient(p).innerText())); await context.close();
}

// ── The longest name there can be, on a window of 900 px and on a phone ──
const NAME = 'Wartungsverträge <b>Süd</b> & Co. 2026/27'.slice(0, 40).padEnd(40, 'x'); await call(NAME); await page.setViewportSize({ width: 900, height: 800 }); await go('/Services');
const wide = p => p.evaluate(() => { const box = document.getElementById('content-wrapper'); return [document.documentElement.scrollWidth - innerWidth, box ? box.scrollWidth - box.clientWidth : 0]; }), fits = async p => (await wide(p)).every(more => more <= 0);
ok(await page.innerText('h1') === NAME && await fits(page) && await page.locator('h1 b, .topnav b').count() === 0, 'a name of 40 characters at 900 px: the page is not wider than the window, and it is no markup', `${await wide(page)}`); await page.screenshot({ path: shots + 'long-900.png' });
db("insert into AppSettings (Key, Value, UpdatedAt) values ('module.orders.enabled', 'true', '2026-01-01 00:00:00')");
for (const lang of ['en-US', 'de-DE']) {
  const context = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: lang, viewport: { width: 900, height: 800 }, storageState: await page.context().storageState() }); await watchCalls(context); const q = watch(await context.newPage()); await go('/Services', q);
  const bar = await q.evaluate(() => [...document.querySelectorAll('#topnav-links > a')].map(a => a.getBoundingClientRect())), side = bar.map(r => Math.round(r.right));
  ok(bar.length === 7 && side.at(-1) <= 900 && new Set(bar.map(r => r.top)).size === 1 && await fits(q), `${lang}: all seven pages are in the menu at 900 px`, String(side)); await q.screenshot({ path: `${shots}menu-900-${lang}.png` });
  await scanKeys(q, 'SRV-K7'); await q.locator('#desk-for', { hasText: 'Sana Miller' }).waitFor(); await settled(q);
  for (const width of [900, 1100]) {
    await q.setViewportSize({ width, height: 800 }); const { cut, room, tops } = await q.evaluate(() => { const who = document.querySelector('#desk-for > div'); return { cut: who.scrollWidth - who.clientWidth, room: Math.round(who.getBoundingClientRect().width), tops: new Set([...document.querySelectorAll('#topnav-links > a')].map(a => a.getBoundingClientRect().top)).size }; });
    ok(cut <= 0 && room > 60 && tops === 1 && await fits(q), `${lang}: a kept client beside them at ${width} px: the whole name can be read`, `${cut} ${room} ${tops}`); await q.screenshot({ path: `${shots}kept-${width}-${lang}.png` });
  }
  await context.close();
}
await page.setViewportSize({ width: 1280, height: 900 }); await call('');
await go('/'); ok(flat(await menu().innerText()) === 'Contracts', 'an empty name is the one of the app again'); await call(NAME);
const german = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'de-DE', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, storageState: await page.context().storageState() }); await watchCalls(german); const p = watch(await german.newPage());
/** What of the open window, or of the list, is wider than the phone. */
const over = where => p.evaluate(where => [...document.querySelectorAll(`${where}, ${where} *`)].filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.left < -0.5 || r.right > innerWidth + 0.5); }).map(el => `${el.tagName}.${el.className}`).slice(0, 5), where);
/** What is to be pressed and is too low for a finger. */
const low = where => p.evaluate(where => [...document.querySelectorAll(`${where} :is(a, button, input, select, textarea)`)].filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 43.5; }).map(el => `${el.id || el.className} ${el.getBoundingClientRect().height}`), where);
await go('/Services?show=all', p); ok(await fits(p) && (await over('#services-list')).length === 0 && (await texts(p)).length === 2 && (await texts(p))[0].includes('Beendet'), 'German on a phone: the list fits', `${await wide(p)} ${await over('#services-list')} ${(await texts(p)).join(' | ')}`); await p.screenshot({ path: shots + 'phone-list-de.png', fullPage: true });
await openMenu(p); const link = p.locator('#menuModal a.menu-item[href="/Services"]'); ok(flat(await link.innerText()) === NAME && (await link.boundingBox()).width <= 390, 'the long name is in its menu', flat(await link.innerText())); await p.screenshot({ path: shots + 'phone-menu-de.png' });
const looks = async (where, name) => { ok((await over(where)).length === 0 && (await low(where)).length === 0, `${name}: nothing is wider than the phone or too low for a finger`, `${await over(where)} | ${await low(where)}`); await p.screenshot({ path: `${shots}${name}.png` }); };
await go('/Services?show=all', p); await lines(p).first().click(); await p.locator('#serviceViewModal.show').waitFor(); await settled(p); await looks('#serviceViewModal .modal-content', 'phone-window-de');
await p.click('#service-edit'); await p.locator('#serviceEditModal.show').waitFor(); await settled(p); await looks('#serviceEditModal .modal-content', 'phone-form-de');
await p.setViewportSize({ width: 844, height: 390 }); await p.locator('#service-save').scrollIntoViewIfNeeded(); ok(await p.locator('#service-save').isVisible() && await fits(p), 'held sideways "Save" can be reached'); await looks('#serviceEditModal .modal-content', 'phone-sideways-de');
await p.fill('#service-notes', 'Quer'); await loads(() => p.click('#service-save'), p); ok(db("select count(*) as n from ClientServices where Notes='Quer'")[0].n === 1, 'and saves it');
await p.setViewportSize({ width: 390, height: 844 }); await openClient(roth, p); await ofClient(p).scrollIntoViewIfNeeded(); ok((await over('#client-services')).length === 0 && flat(await ofClient(p).innerText()).includes('Old one'), 'and the window of a client fits', `${await over('#client-services')} ${flat(await ofClient(p).innerText())}`); await p.screenshot({ path: shots + 'phone-client-de.png' });
ok(errors.length === 0, 'no script failed', errors.join(' | '));
summary(); await browser.close();
