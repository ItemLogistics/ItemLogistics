// t-software.mjs <port>: the software and the licences that can be on devices (#459). With the module off nothing leads there, and with it on and no entry the page says what it is
// for. Software and a licence with a key of several lines are added: a scan is taken in the key field alone, and in every other field, the search of the page and the open windows it
// is taken out again; no address, message or page ever has a key. It is shown, copied with the clipboard of the browser and without it, and gone from the page once the window is
// closed, also when its answer comes late. Two windows at once: each keeps its field, and the same field asks first. A save whose answer is lost is there once. The list with its
// search and filters, Manager, Staff and Viewer, and in German on a phone, upright and sideways.
import { open, ok, summary, until, settled, watchCalls, watchToasts, toasts, signIn, addUsers, apiPost, openMenu, out, dbFile } from './lib.mjs'; import { scanKeys } from './keys.mjs'; import { openDb, openLicenceKey } from './db.mjs';
const port = +process.argv[2], shots = out(port), flat = text => text.replace(/\s+/g, ' ').trim();
const db = (sql, ...a) => { const d = openDb(dbFile(port)); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const entries = () => db('select * from SoftwareEntries order by Id'), newest = () => entries().at(-1), withId = id => entries().find(e => e.Id === id), stored = row => openLicenceKey(port, row.LicenceKey);
const MARK = 'KEYMARK', KEY = `${MARK}-1111-AAAA\n${MARK}-2222-BBBB`, onBoth = async context => { await watchCalls(context); await watchToasts(context); };

const { browser, context, page } = await open(port, { locale: 'en-US', onContext: onBoth, viewport: { width: 1280, height: 900 } });
const errors = [], addresses = []; let read = [];
/** Every address, and every answer but that of the one way to a key. */
const watch = p => {
  p.on('pageerror', e => errors.push(e.message)); p.on('request', r => addresses.push(r.url()));
  p.on('response', r => { if (/\/(Software|api)\b/.test(r.url()) && !r.url().endsWith('/key')) read.push(r.text().then(text => [r.url(), text], () => [r.url(), ''])); }); return p;
}; watch(page);
const post = async (what, url, body) => { const r = await apiPost(page, url, body); ok(r.ok(), what, r.ok() ? '' : await r.text()); return r.ok() ? await r.json().catch(() => null) : null; };
const go = async (address, p = page) => { await p.goto(address); await settled(p); }, menu = (p = page) => p.locator('.topnav-link[href="/Software"]');
/** What makes a page load, until the new one is there. */
const loads = async (press, p = page) => { await Promise.all([p.waitForNavigation(), press()]); await settled(p); };
const view = page.locator('#softwareViewModal'), form = page.locator('#softwareEditModal'), shown = async modal => { await modal.and(page.locator('.show')).waitFor(); await settled(page); };
const alertOf = async (what = 'edit-') => flat(await page.innerText(`#software-${what}alert`)), says = (text, what) => until(async () => (await alertOf(what)).includes(text));
const value = id => page.inputValue(`#software-${id}`), save = () => page.click('#software-save'), add = async kind => { await page.locator(`[data-add=${kind}]`).click(); await shown(form); };
const lines = (p = page) => p.locator('#software-list tr.il-line'), texts = async (p = page) => (await lines(p).allInnerTexts()).map(flat);
const openEntry = async name => { await lines().filter({ hasText: name }).click(); await shown(view); }, editEntry = async name => { await openEntry(name); await page.click('#software-edit'); await shown(form); };
const facts = async () => flat(await page.innerText('#software-facts')), closed = async modal => { await page.keyboard.press('Escape'); await modal.waitFor({ state: 'hidden' }); };
const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return new Intl.DateTimeFormat('sv').format(d); };
/** Where the page has a text: in the HTML, or in a field. */
const has = (text, p = page) => p.evaluate(text => [document.documentElement.outerHTML.includes(text) && 'html', ...[...document.querySelectorAll('input, textarea')].filter(el => el.value.includes(text)).map(el => el.id || el.name)].filter(Boolean), text);

// ── Off, then on without an entry ──
await go('/'); ok(await menu().count() === 0, 'while the module is off nothing links to the page'); ok((await page.goto('/Software')).status() === 404, 'and the page is not there');
db("delete from AppSettings where Key='module.software.enabled'"); db("insert into AppSettings (Key, Value, UpdatedAt) values ('module.software.enabled', 'true', '2026-01-01 00:00:00')");
await go('/'); await loads(() => menu().click()); ok(await page.innerText('h1') === 'Software' && flat(await page.innerText('#software-list')).startsWith('No software and no licences yet. Keep which software') && await page.locator('[data-add]').count() === 2, 'switched on it is in the menu, and the page says what it is for', flat(await page.innerText('#software-list')));
await page.screenshot({ path: shots + 'empty.png' });

// ── The first software ──
await add('software'); ok(await until(() => page.evaluate(() => document.activeElement.id === 'software-name')) && await page.locator('#software-seats, #software-key').filter({ visible: true }).count() === 0 && flat(await page.innerText('#software-end-label')) === 'End of life', 'software has no seats and no key, and its end is an end of life');
await save(); ok(await says('Name is required.'), 'it needs a name', await alertOf());
await page.fill('#software-name', 'Debian'); await page.fill('#software-version', '13'); await page.fill('#software-next', day(10)); await save(); ok(await says('Enter a whole number from 1 to 999.') && entries().length === 0, 'a day for the next check needs to know how often', await alertOf());
await page.fill('#software-every', '30'); await page.fill('#software-remind', '731'); await save(); ok(await says('Enter a whole number from 0 to 730.') && entries().length === 0, 'so many days before are refused', await alertOf());
await page.fill('#software-remind', ''); await page.fill('#software-notes', 'Root: <b>none</b>'); await page.screenshot({ path: shots + 'form-software.png' }); await loads(save);
const debian = newest(); ok(entries().length === 1 && debian.Name === 'Debian' && debian.Version === '13' && debian.Seats === null && debian.RemindDays === null && debian.CheckEvery === 30 && debian.CheckUnit === 0 && debian.NextCheckOn === day(10), 'saved', JSON.stringify(debian));
ok((await texts()).length === 1 && (await texts())[0].startsWith('Debian 13 Software On no device Not entered'), 'and in the list, which says that nobody entered its end', (await texts()).join(' | '));
await add('software'); await page.fill('#software-name', ' debian  13 '); await save(); ok(await says('There is already an entry Debian 13.') && entries().length === 1, 'the same once more, written otherwise, is refused', await alertOf()); await closed(form);

// ── A licence, and where a scan goes ──
await add('licence'); ok(await page.locator('#software-seats, #software-key').filter({ visible: true }).count() === 2 && await page.locator('#software-remove-key').isHidden() && flat(await page.innerText('#software-key-hint')).startsWith('Only Admin and Manager can see it. It is stored encrypted.'), 'a licence has both, and says who can see the key and that it is stored encrypted');
await page.fill('#software-name', 'Adobe CC'); await save(); ok(await says('Enter a whole number from 1 to 100000.') && entries().length === 1, 'it needs seats', await alertOf()); await page.fill('#software-seats', '10'); await page.fill('#software-end', day(20));
const before = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#softwareEditModal :is(input, select, textarea)')].map(el => [el.id, el.value])));
for (const id of Object.keys(before).filter(id => !['software-key', 'software-remove-key'].includes(id))) {
  await page.focus(`#${id}`); await scanKeys(page, `${MARK}-9`); ok(await until(async () => (await alertOf()) === 'Not taken. Scan it again.') && await page.inputValue(`#${id}`) === before[id] && (await has(MARK)).length === 0 && await form.isVisible(), `a scan into ${id} is taken out again`, `${await alertOf()} ${await page.inputValue(`#${id}`)} ${await has(MARK)}`);
  await page.evaluate(() => { document.getElementById('software-edit-alert').className = 'd-none'; });
}
await page.focus('#software-save'); await scanKeys(page, `${MARK}-9`); ok(entries().length === 1 && await form.isVisible() && (await has(MARK)).length === 0, 'and with the cursor on "Save" it saves nothing');
await page.focus('#software-key'); for (const line of KEY.split('\n')) await scanKeys(page, line); await settled(page); ok((await value('key')).trim() === KEY && entries().length === 1 && (await has(MARK)).join() === 'software-key', 'the key field takes it, with every line', JSON.stringify(await value('key')));
await page.screenshot({ path: shots + 'form-licence.png' }); await loads(save); const adobe = newest();
ok(adobe.Name === 'Adobe CC' && adobe.Seats === 10 && stored(adobe) === KEY && !JSON.stringify(adobe).includes(MARK) && (await has(MARK)).length === 0, 'saved with the key, which is encrypted in the database, and it is nowhere on the page', `${JSON.stringify(adobe)} ${await has(MARK)}`);
ok((await texts())[0].startsWith('Adobe CC Licence 10 of 10 free') && (await texts())[0].includes('Expiring soon') && (await texts())[1].startsWith('Debian 13'), 'the earliest end first, none last', (await texts()).join(' | '));
await toasts(page); await page.focus('#software-list input[type=search]'); await scanKeys(page, `${MARK}-9`); ok(await until(async () => (await toasts(page)).includes('Not taken. Scan it again.')) && (await has(MARK)).length === 0 && new URL(page.url()).search === '', 'a scan into the search of the page is taken out again', page.url());

// ── The key: shown, copied, gone ──
const key = page.locator('#software-key-text'), clip = () => page.evaluate(() => navigator.clipboard.readText()), empty = async () => (await has(MARK)).length === 0 && await value('key-text') === '' && await value('key') === '' && await page.evaluate(() => ['software-key-text', 'software-key'].every(id => document.getElementById(id).textContent === ''));
await context.grantPermissions(['clipboard-read', 'clipboard-write']);
await openEntry('Adobe CC'); ok(flat(await page.innerText('#software-title')) === 'Adobe CC' && /Kind Licence Seats 0 of 10 seats used End .* Expiring soon Reminder 30 days before/.test(await facts()) && await key.isHidden() && await empty(), 'the window of the licence, without its key', await facts());
await page.click('#software-key-show'); await key.waitFor(); ok(await value('key-text') === KEY && (await has(MARK)).join() === 'software-key-text', 'it is shown when it is asked for, in its field alone', await value('key-text')); await page.screenshot({ path: shots + 'key.png' });
await page.click('#software-key-copy'); ok(await until(async () => flat(await page.innerText('#software-key-copy')) === 'Copied') && await clip() === KEY, 'copied, the clipboard has exactly it', JSON.stringify(await clip()));
await page.evaluate(() => navigator.clipboard.writeText('x')); await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('no')); });
await page.click('#software-key-copy'); ok(await until(async () => await clip() === KEY), 'and without the clipboard of the browser too', JSON.stringify(await clip()));
await scanKeys(page, `${MARK}-9`); ok(await until(async () => flat(await page.innerText('#software-said')) === 'No device found.') && await view.isVisible() && await value('key-text') === KEY && (await has(MARK)).join() === 'software-key-text', 'a scan in the open window is meant for a device, and nobody knows this one', await page.innerText('#software-said'));
await page.click('#software-key-hide'); ok(await key.isHidden() && await empty(), 'hidden again it is gone'); await page.click('#software-key-show'); await key.waitFor(); await closed(view); ok(await empty(), 'and so it is once the window is closed', String(await has(MARK)));
let answerNow; const held = new Promise(done => { answerNow = done; }), late = new Promise(done => { page.route('**/api/software/*/key', async route => { const r = await route.fetch(); await held; await route.fulfill({ response: r }); done(); }, { times: 1 }); });
await openEntry('Adobe CC'); await page.click('#software-key-show'); await closed(view); await lines().filter({ hasText: 'Debian 13' }).click(); await view.and(page.locator('.show')).waitFor(); await settled(page, { except: '/key' }); answerNow(); await late; await settled(page); ok(await empty() && await page.locator('#software-key-part').isHidden(), 'an answer that comes after the window was closed is dropped', String(await has(MARK)));
ok((await facts()).includes('Repeated check every 30 days') && (await facts()).includes('Root: <b>none</b>') && await page.locator('#software-facts b').count() === 0, 'software says how often it is checked, and its notes are no markup', await facts()); await page.screenshot({ path: shots + 'window-software.png' }); await closed(view);
ok(db("select count(*) as n from AuditEntries where Action='LicenceKeyShown'")[0].n === 3, 'the audit history has each time it was shown', JSON.stringify(db("select count(*) as n from AuditEntries where Action='LicenceKeyShown'")));

// ── Two people, and answers that are lost ──
const now = async id => await (await page.request.get(`/api/software/${id}`)).json();
/** Somebody else changes fields of an entry. */
const others = async (what, id, change) => { const { updatedAt, name, version, seats, endsOn, remindDays, checkEvery, checkUnit, nextCheckOn, notes } = await now(id); await post(what, '/api/software/change', { requestId: `other-${what.length}-${Date.now()}`, id, updatedAt, removeKey: false, key: null, name, version, seats, endsOn, remindDays, checkEvery, checkUnit, nextCheckOn, notes, ...change }); };
await editEntry('Adobe CC'); ok(await value('key') === '' && await page.getAttribute('#software-key', 'placeholder') === 'Leave blank to keep the key' && await page.locator('#software-remove-key').isVisible(), 'to change it: the form never has the key');
await others('somebody else writes the notes', adobe.Id, { notes: 'For the studio' }); await page.fill('#software-seats', '12'); await loads(save);
ok(withId(adobe.Id).Seats === 12 && withId(adobe.Id).Notes === 'For the studio' && stored(withId(adobe.Id)) === KEY, 'each changed another field: both are kept, and so is the key', JSON.stringify(withId(adobe.Id)));
await editEntry('Adobe CC'); await others('somebody else moves the end', adobe.Id, { endsOn: '2031-05-06' }); await page.fill('#software-end', '2032-01-02'); await page.fill('#software-notes', 'Mine'); await save();
ok(await says('End was changed by somebody else. Now it is: May 6, 2031. Save again to replace that.') && withId(adobe.Id).EndsOn === '2031-05-06' && await value('end') === '2032-01-02' && await value('notes') === 'Mine', 'both changed the end: it says so, and nothing typed is lost', await alertOf()); await page.screenshot({ path: shots + 'conflict.png' });
await loads(save); ok(withId(adobe.Id).EndsOn === '2032-01-02' && withId(adobe.Id).Notes === 'Mine', 'saved again it is replaced', JSON.stringify(withId(adobe.Id)));
await editEntry('Adobe CC'); await page.route('**/api/software/change', async route => { await others('somebody else is faster than the save', adobe.Id, { seats: 15 }); await route.continue(); }, { times: 1 }); await page.fill('#software-notes', 'Mine too'); await loads(save);
ok(withId(adobe.Id).Seats === 15 && withId(adobe.Id).Notes === 'Mine too', 'changed between reading and saving: it is saved once more by itself', JSON.stringify(withId(adobe.Id)));
const lose = url => page.route(url, async route => { await route.fetch(); await route.abort(); }, { times: 1 }), sent = () => addresses.filter(a => a.endsWith('/api/software/change')).length;
await editEntry('Adobe CC'); await page.fill('#software-key', `${MARK}-3`); await lose('**/api/software/change'); await save(); ok(await says('No answer from the server.') && stored(withId(adobe.Id)) === `${MARK}-3` && await form.isVisible(), 'a new key, and the answer is lost', await alertOf());
const stamp = withId(adobe.Id).UpdatedAt, calls = sent(); await settled(page); await loads(save); ok(withId(adobe.Id).UpdatedAt === stamp && sent() === calls + 1 && await empty(), 'saved again it is the same request, and it counts once');
await add('licence'); await page.fill('#software-name', 'Adobe CC'); await page.fill('#software-seats', '1'); await page.fill('#software-end', day(-3)); await lose('**/api/software/add'); await save(); await says('No answer from the server.'); await settled(page); await loads(save); ok(entries().length === 3, 'a new one whose answer is lost is there once', JSON.stringify(entries().map(e => e.Name)));
await editEntry('Adobe CC (End Jan 2, 2032)'); await page.check('#software-remove-key'); ok(await page.locator('#software-key').isDisabled(), 'the key is removed: none can be typed'); await loads(save); ok(withId(adobe.Id).LicenceKey === null, 'and it is gone');
await openEntry('Adobe CC'); ok(await page.locator('#software-key-part').isHidden() && flat(await page.innerText('#software-title')).startsWith('Adobe CC (End '), 'its window has no key any more, and two of one name are told apart by the end', flat(await page.innerText('#software-title'))); await closed(view);
await page.goto('/Software?add=licence'); await shown(form); await page.fill('#software-key', `${MARK}-4`); await closed(form); ok(await empty() && page.url().endsWith('/Software'), 'a form that is closed without saving has no key left', page.url());

// ── The list, and what is on a device ──
await go('/Software'); ok((await texts()).length === 2, 'what has expired is on no device, so it is not in the list', (await texts()).join(' | '));
const old = newest(), laptop = db('select Id from InventoryItems where ItemType=1 order by Id limit 1')[0].Id; db("insert into ItemUnits (InventoryItemId, SerialNumber, SerialKey, CreatedAt) values (?, 'SW-1', 'SW-1', '2026-01-01 00:00:00')", laptop);
const unit = db("select Id from ItemUnits where SerialNumber='SW-1'")[0].Id; db('insert into DeviceSoftware (SoftwareId, UnitId, CreatedAt) values (?, ?, ?)', old.Id, unit, '2026-01-01 00:00:00');
await go('/Software'); ok((await texts()).length === 3 && (await texts())[0].includes('Expired') && await lines().first().locator('.il-st-bad').count() === 1, 'on a device it comes first, in red', (await texts()).join(' | ')); await page.screenshot({ path: shots + 'list.png' });
await loads(() => page.selectOption('#software-list select[name=kind]', 'software')); ok((await texts()).length === 1 && (await texts())[0].startsWith('Debian 13'), 'only software', (await texts()).join(' | '));
await go('/Software'); await loads(() => page.selectOption('#software-list select[name=show]', 'expired')); ok((await texts()).length === 1 && (await texts())[0].startsWith('Adobe CC (End '), 'only what has expired', (await texts()).join(' | '));
await go('/Software'); await page.fill('#software-list input[name=q]', 'BIAN 1'); await loads(() => page.keyboard.press('Enter')); ok((await texts()).length === 1 && (await texts())[0].startsWith('Debian 13'), 'the search reads name and version', (await texts()).join(' | '));
await page.fill('#software-list input[name=q]', 'nothing'); await loads(() => page.keyboard.press('Enter')); ok((await page.innerText('#software-list')).includes('Nothing matches the filter.'), 'and says when nothing matches'); await loads(() => page.click('#software-list .il-inv-count a')); ok((await texts()).length === 3, 'the filters are cleared');
const askToDelete = async name => { await openEntry(name); await page.click('#software-delete'); await shown(page.locator('#softwareDeleteModal')); };
await askToDelete('Expired'); await page.click('#software-delete-go'); ok(await says('Adobe CC is still on 1 device. Take it off there first.', 'delete-') && entries().length === 3, 'what is on a device is not deleted', await alertOf('delete-')); await closed(page.locator('#softwareDeleteModal'));
db('delete from DeviceSoftware'); await askToDelete('Expired'); await page.focus('#software-delete-go'); await scanKeys(page, `${MARK}-9`); ok(entries().length === 3, 'a scan does not press "Delete"'); await loads(() => page.click('#software-delete-go')); ok(entries().length === 2, 'off the device it is', JSON.stringify(entries().map(e => e.Name)));

// ── The roles ──
await others('the licence has a key again', adobe.Id, { key: `${MARK}-5` });
ok((await addUsers(page, [['swstaff', 'Staff'], ['swview', 'Viewer'], ['swmgr', 'Manager']])).every(m => m.includes('success')), 'three more accounts');
for (const [name, may] of [['swstaff', false], ['swview', false], ['swmgr', true]]) {
  const { cookie } = await signIn(port, false, name), other = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US', viewport: { width: 1280, height: 900 } }); await onBoth(other); await other.addCookies([{ name: 'inv_session', value: cookie, url: `http://localhost:${port}` }]);
  const p = watch(await other.newPage()); await go('/Software', p); const from = await p.content(); await lines(p).first().click(); await p.locator('#softwareViewModal.show').waitFor(); await settled(p);
  const ways = await p.locator('[data-add], #software-edit, #software-delete, #software-save, #software-key-show').count(), text = await p.innerText('#software-facts'), r = await (await p.request.get(`/api/software/${adobe.Id}`)).json();
  ok(text.includes('Licence') && ways === (may ? 6 : 0) && text.includes('Mine too') === may && 'hasKey' in r === may && 'notes' in r === may && !from.includes('Mine too') && !from.includes('hasKey'), `${name} reads them, ${may ? 'and may change them' : 'without the notes, a key or a word of one'}`, `${ways} ${flat(text)} ${JSON.stringify(r)}`);
  const asked = await apiPost(p, `/api/software/${adobe.Id}/key`, {}), text2 = await asked.text(); ok(asked.status() === (may ? 200 : 403) && text2.includes(`${MARK}-5`) === may, `${name}: the server says the same of the key`, String(asked.status()));
  // A scan, for each of them: with the window open and the cursor on its "Close", where it is a device for who may put something on one, and in the search of the page
  const refused = async () => await until(async () => (await toasts(p)).includes('Not taken. Scan it again.')) && (await has(MARK, p)).length === 0, close = p.locator('#softwareViewModal .modal-footer [data-bs-dismiss]');
  await toasts(p); await close.focus(); await scanKeys(p, `${MARK}-9`); const heard = name === 'swview' ? await refused() : await until(async () => flat(await p.innerText('#software-said')) === 'No device found.');
  ok(heard && await p.locator('#softwareViewModal.show').isVisible() && (await has(MARK, p)).length === 0, `${name}: a scan in the open window ${name === 'swview' ? 'is not taken' : 'is looked for as a device'}, and presses nothing`);
  await close.click(); await p.locator('#softwareViewModal').waitFor({ state: 'hidden' }); await p.focus('#software-list input[type=search]'); await scanKeys(p, `${MARK}-9`);
  ok(await refused() && await p.inputValue('#software-list input[type=search]') === '' && new URL(p.url()).search === '', `${name}: a scan into the search of the page is taken out again`, p.url()); await other.close();
}
const answers = await Promise.all(read); ok(answers.length > 40 && answers.every(([, text]) => !text.includes(MARK)), 'no page and no answer but the one that was asked for it had a key', answers.filter(([, text]) => text.includes(MARK)).map(([url]) => url).join()); read = [];
ok(addresses.length > 100 && addresses.every(a => !a.includes(MARK)), 'and no address', addresses.filter(a => a.includes(MARK)).join());

// ── The menu at 900 px with every page in it, and German on a phone ──
for (const module of ['orders', 'services', 'reports']) { db('delete from AppSettings where Key=?', `module.${module}.enabled`); db("insert into AppSettings (Key, Value, UpdatedAt) values (?, 'true', '2026-01-01 00:00:00')", `module.${module}.enabled`); }
const kept = db('select Id, FirstName, LastName from Clients order by Id limit 1')[0], who = kept.LastName; db("update Clients set Number='SW-K7' where Id=?", kept.Id);
const wide = p => p.evaluate(() => { const box = document.getElementById('content-wrapper'); return [document.documentElement.scrollWidth - innerWidth, box ? box.scrollWidth - box.clientWidth : 0]; }), fits = async p => (await wide(p)).every(more => more <= 0);
for (const lang of ['en-US', 'de-DE']) {
  const small = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: lang, viewport: { width: 900, height: 800 }, storageState: await context.storageState() }); await watchCalls(small); const q = watch(await small.newPage()); await go('/Software', q);
  const bar = await q.evaluate(() => [...document.querySelectorAll('#topnav-links > a')].map(a => a.getBoundingClientRect())), side = bar.map(r => Math.round(r.right));
  ok(bar.length === 8 && side.at(-1) <= 900 && new Set(bar.map(r => r.top)).size === 1 && await fits(q), `${lang}: all eight pages are in the menu at 900 px`, String(side)); await q.screenshot({ path: `${shots}menu-900-${lang}.png` });
  await scanKeys(q, 'SW-K7'); await q.locator('#desk-for', { hasText: who }).waitFor(); await settled(q);
  for (const width of [900, 1000, 1100]) {
    await q.setViewportSize({ width, height: 800 }); const { cut, room, tops } = await q.evaluate(() => { const who = document.querySelector('#desk-for > div'); return { cut: who.scrollWidth - who.clientWidth, room: Math.round(who.getBoundingClientRect().width), tops: new Set([...document.querySelectorAll('#topnav-links > a')].map(a => a.getBoundingClientRect().top)).size }; });
    ok(cut <= 0 && room > 60 && tops === 1 && await fits(q), `${lang}: a kept client beside them at ${width} px: the whole name can be read`, `${cut} ${room} ${tops}`); await q.screenshot({ path: `${shots}kept-${width}-${lang}.png` });
  }
  await small.close();
}
const german = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'de-DE', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, storageState: await context.storageState() }); await watchCalls(german); const p = watch(await german.newPage());
/** What of the open window, or of the list, is wider than the phone. */
const over = where => p.evaluate(where => [...document.querySelectorAll(`${where}, ${where} *`)].filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.left < -0.5 || r.right > innerWidth + 0.5); }).map(el => `${el.tagName}.${el.className}`).slice(0, 5), where);
/** What is to be pressed and is too low for a finger. */
const low = where => p.evaluate(where => [...document.querySelectorAll(`${where} :is(a, button, input, select, textarea)`)].filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (el.type === 'checkbox' ? el.parentElement.getBoundingClientRect() : r).height < 43.5; }).map(el => `${el.id || el.className} ${el.getBoundingClientRect().height}`), where);
const looks = async (where, name) => { ok((await over(where)).length === 0 && (await low(where)).length === 0, `${name}: nothing is wider than the phone or too low for a finger`, `${await over(where)} | ${await low(where)}`); await p.screenshot({ path: `${shots}${name}.png` }); };
await go('/Software', p); ok(await fits(p) && (await over('#software-list')).length === 0 && (await texts(p)).length === 2 && (await texts(p))[1].includes('Nicht eingetragen'), 'German on a phone: the list fits', `${await wide(p)} ${await over('#software-list')} ${(await texts(p)).join(' | ')}`); await p.screenshot({ path: shots + 'phone-list-de.png', fullPage: true });
await openMenu(p); ok(await p.locator('#menuModal a.menu-item[href="/Software"]').isVisible(), 'the page is in its menu'); await p.screenshot({ path: shots + 'phone-menu-de.png' });
await go('/Software', p); await lines(p).first().click(); await p.locator('#softwareViewModal.show').waitFor(); await settled(p); await p.click('#software-key-show'); await p.locator('#software-key-text').waitFor(); await settled(p); await looks('#softwareViewModal .modal-content', 'phone-window-de');
await p.click('#software-edit'); await p.locator('#softwareEditModal.show').waitFor(); await settled(p); await looks('#softwareEditModal .modal-content', 'phone-form-de'); await p.locator('#software-notes').scrollIntoViewIfNeeded(); await p.screenshot({ path: shots + 'phone-form-2-de.png' });
await p.setViewportSize({ width: 844, height: 390 }); await p.locator('#software-save').scrollIntoViewIfNeeded(); ok(await p.locator('#software-save').isVisible() && await fits(p), 'held sideways "Save" can be reached'); await looks('#softwareEditModal .modal-content', 'phone-sideways-de');
await p.fill('#software-notes', 'Quer'); await loads(() => p.click('#software-save'), p); ok(withId(adobe.Id).Notes === 'Quer', 'and saves it');
const last = await Promise.all(read); ok(last.every(([, text]) => !text.includes(MARK)) && addresses.every(a => !a.includes(MARK)), 'nor was there a key anywhere else on the phone');
ok(errors.length === 0, 'no script failed', errors.join(' | '));
summary(); await browser.close();
