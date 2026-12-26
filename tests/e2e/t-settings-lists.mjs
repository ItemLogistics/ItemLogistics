// t-settings-lists.mjs <port>: what the Settings page says and sends beyond t-settings (#336): the window with the items of a
// category, a tag and a location (its two lists, what a change sends, each way it can fail, a late answer), the pages of the lists,
// the colours, the window that renames a location, categories and tags added, renamed and deleted, the switches and the code of the
// public view, the push test and its token, the restart without an answer, the check for a newer version, and the window that edits
// a user.
import { DatabaseSync } from 'node:sqlite';
import { dbFile, holds, ok, open, settled, summary, until, watchCalls, WAIT_MS } from './lib.mjs';

const port = +process.argv[2];
const db = (sql, ...a) => { const d = new DatabaseSync(dbFile(port), { timeout: 20000 }); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const set = (key, value) => db("insert or replace into AppSettings(Key,Value,UpdatedAt) values(?,?,'2026-01-01 00:00:00')", key, value);
for (let i = 10; i < 22; i++) {
  db('insert into Categories(Name,LocationRequired) values(?,0)', `Zz ${i}`); db('insert into Tags(Name) values(?)', `Zz ${i}`); db('insert into Locations(Name) values(?)', `Zz ${i}`);
}
set('public.view.enabled', 'true'); set('ntfy.token', 'e2e-token'); set('ntfy.enabled', 'true');

const { browser, context, page } = await open(port, { locale: 'en-US', onContext: watchCalls }); await holds(context);
const errors = [], asked = []; let accept = true;
page.on('pageerror', e => errors.push(`${page.url()} ${e.message}`));
page.on('dialog', d => { asked.push(d.message()); return accept ? d.accept() : d.dismiss(); });
const go = tab => page.goto(`/Settings?tab=${tab}`);
const text = async sel => (await page.locator(sel).innerText()).replace(/\s+/g, ' ').trim();
const hidden = async (...ids) => (await page.evaluate(ids => ids.filter(id => document.getElementById(id).classList.contains('d-none')), ids)).join();
const modal = id => page.locator(`#${id}.show`).waitFor({ timeout: WAIT_MS });
const shut = async id => { await page.evaluate(id => new Promise(r => { document.getElementById(id).addEventListener('hidden.bs.modal', () => r(), { once: true }); bootstrap.Modal.getInstance(document.getElementById(id)).hide(); }), id); };
const json = body => ({ contentType: 'application/json', body: JSON.stringify(body) });
const once = (address, answer) => page.route(address, r => (answer === null ? r.abort('connectionrefused') : r.fulfill(answer)), { times: 1 });

// ── The window with the items, for a category, a tag and a location ──
const strange = db('select Id, Name, SKU from InventoryItems order by Id limit 1')[0];
db("update InventoryItems set Name='A <b>first</b> & \"one\"', SKU='S<1>' where Id=?", strange.Id);
const KINDS = [
  { tab: 'categories', prefix: 'mgr-cat', list: 'mgr-cat-in-list', modal: 'manageCategoryModal', pager: 'cats-pg', read: 'CategoryItemsJson', set: 'SetItemCategory', inside: 'inCategory', row: 'Categories',
    open: name => page.locator(`.js-manage-category[data-name="${name}"]`), add: 'button[onclick="mgrCatAddItem()"]', none: 'No items in this category.', all: 'All items are already in this category',
    asks: { categoryId: id => id }, more: { category: 'Tools & <i>' }, tail: ' - Tools & <i>', sent: (item, id, on) => ({ itemId: item, newCategoryId: on ? id : '0' }) },
  { tab: 'tags', prefix: 'mgr-tag', list: 'mgr-tag-in-list', modal: 'manageTagModal', pager: 'tags-pg', read: 'TagItemsJson', set: 'SetItemTag', inside: 'tagged', row: 'Tags',
    open: name => page.locator(`.js-manage-tag[data-name="${name}"]`), add: 'button[onclick="mgrTagAddItem()"]', none: 'No items have this tag.', all: 'All items already have this tag',
    asks: { tagId: id => id }, more: {}, tail: '', sent: (item, id, on) => ({ itemId: item, tagId: id, assigned: String(on) }) },
  { tab: 'locations', prefix: 'mgr', list: 'mgr-at-list', modal: 'manageLocationModal', pager: 'locs-pg', read: 'LocationItemsJson', set: 'SetItemLocation', inside: 'atLocation', row: 'Locations',
    open: name => page.locator(`button[onclick^=openManage][data-name="${name}"]`), add: 'button[onclick="mgrAddItem()"]', none: 'No items at this location.', all: 'All items are already at this location',
    asks: { location: (id, name) => name }, more: { location: 'Shelf & <i>' }, tail: ' - Shelf & <i>', sent: (item, id, on, name) => ({ itemId: item, newLocation: on ? name : '' }) },
];
for (const k of KINDS) {
  const name = 'Zz 10', id = String(db(`select Id from ${k.row} where Name=?`, name)[0].Id), P = k.prefix, item = String(strange.Id);
  const parts = [`${P}-loading`, `${P}-content`, `${P}-error`], error = `#${P}-error`, pick = `#${P}-add-select`, reads = `**/Settings?handler=${k.read}*`, sets = `**/Settings?handler=${k.set}`;
  const rows = () => page.locator(`#${k.tab === 'categories' ? 'cats' : k.tab === 'tags' ? 'tags' : 'locs'}-tbody tr:visible`).count();
  const label = () => text(`#${k.pager}-range`);
  await go(k.tab);
  const all = db(`select count(*) n from ${k.row}`)[0].n;
  ok(await rows() === 10 && (await label()).includes(String(all)), `${k.tab}: ten rows on a page`, await label());
  await page.click(`#${k.pager}-next`); ok(await rows() === Math.min(10, all - 10), `${k.tab}: and the next ones`);
  await page.selectOption(`#${k.pager}-bar select`, '100');

  // Opened: first it waits, then the two lists
  let answerNow, asks; const held = new Promise(r => { answerNow = r; });
  await page.route(reads, async r => { asks = r.request().url(); await held; await r.fulfill(json({ [k.inside]: [{ id: 5, name: 'In <b>it</b>', sku: 'A&B' }, { id: 6, name: 'Plain', sku: null }],
    others: [{ id: 7, name: 'Out <b>side</b>', sku: 'X"1', ...k.more }, { id: 8, name: 'Bare', sku: null, ...(k.tail ? { [Object.keys(k.more)[0]]: '' } : {}) }] })); }, { times: 1 });
  await k.open(name).click(); await modal(k.modal);
  ok(await hidden(...parts) === `${P}-content,${P}-error`, `${k.tab}: the window waits for its items`, await hidden(...parts));
  answerNow(); await settled(page);
  const query = Object.fromEntries(new URL(asks).searchParams), wanted = { handler: k.read, ...Object.fromEntries(Object.entries(k.asks).map(([key, f]) => [key, f(id, name)])) };
  ok(JSON.stringify(query) === JSON.stringify(wanted), `${k.tab}: it asks for this one`, asks);
  ok((await text(`#${k.modal}-title`)).endsWith(name) && await hidden(...parts) === `${P}-loading,${P}-error`, `${k.tab}: then it has the name and the lists`, await text(`#${k.modal}-title`));
  ok(await text(`#${k.list}`) === 'In <b>it</b> A&B Remove Plain Remove' && await page.locator(`#${k.list} small`).count() === 1, `${k.tab}: what is in it, as text`, await text(`#${k.list}`));
  const options = await page.locator(`${pick} option`).evaluateAll(all => all.map(o => [o.value, o.textContent]));
  ok(JSON.stringify(options) === JSON.stringify([['7', `Out <b>side</b> (X"1)${k.tail}`], ['8', 'Bare']]) && await page.isEnabled(pick), `${k.tab}: the others with their code`, options);
  await shut(k.modal);

  // Nothing in it, or nothing left
  await once(reads, json({ [k.inside]: [], others: [] })); await k.open(name).click(); await modal(k.modal); await settled(page);
  ok(await text(`#${k.list}`) === k.none && await page.locator(`${pick} option`).innerText().then(t => t.trim()) === k.all && await page.isDisabled(pick), `${k.tab}: two empty lists say so`, await text(`#${k.list}`));
  let sent = 0; const count = r => { if (r.url().includes(k.set)) sent++; }; page.on('request', count);
  await page.click(k.add); await settled(page); page.off('request', count); ok(sent === 0, `${k.tab}: and then there is nothing to add`);
  await shut(k.modal);

  // Not loaded
  for (const answer of [null, { status: 500, body: 'no' }]) {
    await once(reads, answer); await k.open(name).click(); await modal(k.modal); await settled(page);
    ok(await text(error) === 'Failed to load items.' && await hidden(...parts) === `${P}-loading,${P}-content`, `${k.tab}: what could not be loaded is said (${answer ? answer.status : 'no answer'})`, await text(error));
    await shut(k.modal);
  }

  // Put in and taken out: what is sent, and what is said when it fails
  await k.open(name).click(); await modal(k.modal); await settled(page);
  ok(await hidden(...parts) === `${P}-loading,${P}-error`, `${k.tab}: opened again, the message is gone`);
  const change = async click => { const [r] = await Promise.all([page.waitForRequest(r => r.url().includes(k.set)), click()]); await settled(page);
    const { __RequestVerificationToken: _, ...fields } = Object.fromEntries(new URLSearchParams(r.postData())); return JSON.stringify([r.method(), !!r.headers().requestverificationtoken, fields]); };
  const add = () => page.click(k.add), take = () => page.locator(`#${k.list} button`).first().click();
  await page.selectOption(pick, item);
  for (const [answer, said] of [[json({ success: false, error: 'No <b>way</b>.' }), 'No <b>way</b>.'], [json({ success: false }), 'Action failed.'], [{ status: 500, body: 'no' }, 'Action failed.'],
    [{ status: 401, body: '' }, 'You have been signed out. Nothing was saved.'], [null, 'No answer from the server']]) {
    await once(sets, answer); await change(add);
    ok((await text(error)).startsWith(said) && await page.inputValue(pick) === item && await hidden(...parts) === `${P}-loading`, `${k.tab}: refused, it says "${said}" and the lists stay`, await text(error));
  }
  const put = await change(add), expected = on => JSON.stringify(['POST', true, k.sent(item, id, on, name)]);
  ok(put === expected(true) && await text(`#${k.list}`) === 'A <b>first</b> & "one" S<1> Remove' && await hidden(`${P}-error`) !== '', `${k.tab}: put in, and the message is gone`, put);
  ok(await page.locator(`${pick} option[value="${item}"]`).count() === 0, `${k.tab}: it is no longer among the others`);
  const out = await change(take); ok(out === expected(false) && await text(`#${k.list}`) === k.none, `${k.tab}: and taken out`, out);

  // A change that was made, and then the lists do not come
  await page.selectOption(pick, item); await once(reads, null); await change(add);
  ok(await text(error) === 'Failed to load items.', `${k.tab}: the lists are missing after a change`, await text(error));
  if (k.tab === 'locations') { await Promise.all([page.waitForNavigation(), page.locator(`#${k.modal} .btn-close`).click()]); ok(page.url().endsWith('/Settings?tab=locations'), 'locations: after a change the page is loaded again', page.url()); }
}
// Only looked at, the page stays; a late answer for another location is not shown
await go('locations'); await page.selectOption('#locs-pg-bar select', '100');
const manage = name => page.locator(`button[onclick^=openManage][data-name="${name}"]`);
await page.evaluate(() => { window.stays = true; }); await manage('Zz 11').click(); await modal('manageLocationModal'); await settled(page); await shut('manageLocationModal');
ok(await page.evaluate(() => window.stays === true), 'locations: closed without a change, the page stays');
let late; const letGo = new Promise(r => { late = r; });
// One route for both: a route that is set while another one holds a request lets that go
const both = u => /^Zz 1[12]$/.test(u.searchParams.get('location'));
await page.route(both, async r => {
  if (new URL(r.request().url()).searchParams.get('location') === 'Zz 12') return r.fulfill(json({ atLocation: [], others: [], pieces: [{ name: 'Drill <i>', serialNumber: 'SN<1>' }] }));
  await letGo; return r.fulfill(json({ atLocation: [{ id: 5, name: 'Late', sku: null }], others: [] }));
});
await manage('Zz 11').click(); await modal('manageLocationModal'); await shut('manageLocationModal');
await manage('Zz 12').click(); await modal('manageLocationModal'); await page.locator('#mgr-content:not(.d-none)').waitFor({ timeout: WAIT_MS });
ok(await text('#mgr-at-list') === '1 piece with a serial number Drill <i> S/N SN<1>' && await page.locator('#mgr-at-list button').count() === 0, 'locations: pieces with their own shelf, only to look at', await text('#mgr-at-list'));
late(); await settled(page); ok((await text('#mgr-at-list')).includes('Drill'), 'locations: a late answer for the one before is not shown', await text('#mgr-at-list')); await page.unroute(both);

// ── The window that renames a location ──
await go('locations'); await page.selectOption('#locs-pg-bar select', '100');
await page.locator('button[onclick^=openRename][data-name="Zz 13"]').click(); await modal('renameLocationModal');
const marked = () => page.evaluate(() => { const f = document.getElementById('renameLocTo'); return document.activeElement === f && f.selectionStart === 0 && f.selectionEnd === f.value.length; });
ok(await until(marked) && await page.inputValue('#renameLocTo') === 'Zz 13' && await page.inputValue('#renameLocFromDisplay') === 'Zz 13' && await page.inputValue('#renameLocId') === String(db("select Id from Locations where Name='Zz 13'")[0].Id), 'the window to rename a location has its name, selected to type over');

// ── The colours of a category and the windows that edit ──
db("update Categories set Color='#198754', LocationRequired=1 where Name='Zz 10'"); await go('categories');
const colours = where => page.evaluate(where => [document.getElementById(where + 'Color').value, ...[...document.querySelectorAll(`#${where}Swatches [aria-pressed=true]`)].map(b => b.dataset.color)].join(), where);
await page.selectOption('#cats-pg-bar select', '100'); await page.locator('[data-bs-target="#addCategoryModal"]').click(); await modal('addCategoryModal');
await page.click('#addCatSwatches [data-color="#dc3545"]'); ok(await colours('addCat') === '#dc3545,#dc3545', 'a new category: the chosen colour is marked and kept', await colours('addCat'));
await page.click('#addCatSwatches [data-color=""]'); ok(await colours('addCat') === ',', 'and none again', await colours('addCat')); await shut('addCategoryModal');
const edit = async name => { await page.locator(`.js-edit-category[data-name="${name}"]`).click(); await modal('editCategoryModal'); return [await page.inputValue('#editCatId') === String(db('select Id from Categories where Name=?', name)[0].Id), await page.inputValue('#editCatName'), await colours('editCat'), await page.isChecked('#editCatLocationRequired')].join('|'); };
const first = await edit('Zz 10'); await page.click('#editCatSwatches [data-color="#6f42c1"]'); const picked = await colours('editCat'); await shut('editCategoryModal'); const second = await edit('Zz 11');
ok(first === 'true|Zz 10|#198754,#198754|true' && picked === '#6f42c1,#6f42c1' && second === 'true|Zz 11|,|false', 'the window has the values of each category', [first, picked, second].join(' / '));
await go('tags'); await page.selectOption('#tags-pg-bar select', '100'); await page.locator('.js-edit-tag[data-name="Zz 14"]').click(); await modal('editTagModal');
ok(await page.inputValue('#editTagId') === String(db("select Id from Tags where Name='Zz 14'")[0].Id) && await page.inputValue('#editTagName') === 'Zz 14', 'and that of a tag');

// ── Categories and tags sent as a person does it: added, renamed, a name that is taken, deleted. The item of the windows above is in 'Zz 10' ──
const send = async click => { await Promise.all([page.waitForNavigation(), click()]); const said = new URL(page.url()).searchParams; return said.get('success') ?? `refused: ${said.get('error')}`; };
for (const { tab, one, table, edit, pager, links } of [
  { tab: 'categories', one: 'Category', table: 'Categories', edit: 'editCat', pager: 'cats-pg', links: 'select count(*) n from InventoryItems where CategoryId=?' },
  { tab: 'tags', one: 'Tag', table: 'Tags', edit: 'editTag', pager: 'tags-pg', links: 'select count(*) n from InventoryItemTags where TagId=?' }]) {
  const kind = one.toLowerCase(), odd = 'New "<b>', row = name => db(`select * from ${table} where Name=?`, name)[0], items = id => db(links, id)[0].n;
  const all = () => db(`select count(*) n from ${table}`)[0].n, list = async () => { await go(tab); await page.selectOption(`#${pager}-bar select`, '100'); };
  const change = async (from, to) => { await list(); await page.locator(`.js-edit-${kind}[data-name="${from}"]`).click(); await modal(`edit${one}Modal`); await page.fill(`#${edit}Name`, to);
    if (kind === 'category') await page.click('#editCatSwatches [data-color="#6f42c1"]');
    return send(() => page.click(`#edit${one}Modal button[type=submit]`)); };
  const before = all(), { Id: id } = row('Zz 10'), had = items(id);
  await list(); await page.click(`[data-bs-target="#add${one}Modal"]`); await modal(`add${one}Modal`); await page.fill(`#add-${kind}-name`, odd);
  if (kind === 'category') await page.click('#addCatSwatches [data-color="#dc3545"]');
  const added = await send(() => page.click(`#add${one}Modal button[type=submit]`));
  ok(added === `${one} '${odd}' created.` && all() === before + 1 && (kind === 'tag' || row(odd).Color === '#dc3545'), `${tab}: one is added`, added);
  const renamed = await change('Zz 10', 'Zz renamed'), now = row('Zz renamed');
  ok(renamed === `${one} updated.` && now?.Id === id && !row('Zz 10') && had === 1 && items(id) === 1 && (kind === 'tag' || now.Color === '#6f42c1' && now.LocationRequired === 1), `${tab}: it is renamed and keeps its item`, [renamed, now]);
  const taken = await change('Zz renamed', 'zz 11'); ok(taken === `refused: A ${kind} named 'zz 11' already exists.` && row('Zz renamed')?.Id === id && all() === before + 1, `${tab}: a name that is taken is refused, the two are not joined`, taken);
  const bin = name => page.locator(`form[action$="handler=Delete${one}"][data-name="${name.replaceAll('"', '\\"')}"] button[type=submit]`).click();
  const question = name => `Delete ${kind} '${name}'? ${kind === 'tag' ? 'It will be removed from all items.' : 'Items in this category will become uncategorized.'}`;
  await list(); accept = false; asked.length = 0; await page.evaluate(() => { window.stays = true; }); await bin('Zz renamed');
  ok(asked.join() === question('Zz renamed') && await page.evaluate(() => window.stays === true) && row('Zz renamed')?.Id === id, `${tab}: deleting asks first, and Cancel keeps it`, asked.join());
  accept = true; const gone = await send(() => bin('Zz renamed'));
  ok(gone === `${one} deleted.` && !row('Zz renamed') && items(id) === 0 && all() === before && db('select count(*) n from InventoryItems where Id=?', strange.Id)[0].n === 1, `${tab}: OK deletes it, and its item stays without it`, gone);
  await list(); asked.length = 0; const last = await send(() => bin(odd)); ok(last === `${one} deleted.` && asked.join() === question(odd) && !row(odd) && all() === before - 1, `${tab}: also one with quotes in its name`, asked.join());
}

// ── The public view ──
const copy = db("select group_concat('\"'||name||'\"') c from pragma_table_info('InventoryItems') where name not in ('Id','SKU')")[0].c;
for (let i = 0; i < 3; i++) db(`insert into InventoryItems(${copy}) select ${copy} from InventoryItems where Id=?`, strange.Id);
await context.grantPermissions(['clipboard-read', 'clipboard-write']); await page.clock.install(); await go('publicview');
const total = db('select count(*) n from InventoryItems')[0].n, on = () => db('select count(*) n from InventoryItems where IsPublic=1')[0].n;
ok(total > 50 && await page.locator('#pubview-tbody tr:visible').count() === 50 && await text('#pubview-count') === `${on()} of ${total} shown`, 'fifty items on a page, all of them counted', await text('#pubview-count'));
const toggle = page.locator('.public-item-toggle').first(), was = await toggle.isChecked(), before = on(), item = await toggle.getAttribute('data-item-id');
for (const [answer, what] of [[json({ success: false, error: 'x' }), 'refused'], [null, 'without an answer'], [{ status: 500, body: 'no' }, 'with an answer nobody can read']]) {
  await once('**/Settings?handler=TogglePublicItem', answer); await toggle.click(); await settled(page);
  ok(await toggle.isChecked() === was && await text('#pubview-count') === `${before} of ${total} shown`, `the switch goes back when it is ${what}`, await text('#pubview-count'));
}
const [toggled] = await Promise.all([page.waitForRequest(r => r.url().includes('TogglePublicItem')), toggle.click()]); await settled(page);
ok(toggled.method() === 'POST' && toggled.postData().includes(item) && toggled.postData().includes(String(!was)) && on() === before + (was ? -1 : 1) && await text('#pubview-count') === `${on()} of ${total} shown`, 'and stays when it was saved');
// The clock of the page stands from here until it is moved, however long the checks take: the button changes back after two seconds
await page.clock.pauseAt(await page.evaluate(() => Date.now()) + WAIT_MS);
const copied = page.locator('button[onclick^=copyEmbedCode]'); await copied.click(); await copied.filter({ hasText: 'Copied' }).waitFor({ timeout: WAIT_MS });
ok(await page.evaluate(() => navigator.clipboard.readText()) === await page.inputValue('#embed-code') && await copied.locator('.bi-check').count() === 1, 'the code to embed is copied, and the button says so');
await page.clock.fastForward(2100); ok(await copied.locator('.bi-clipboard').count() === 1 && await copied.innerText() === '', 'for two seconds'); await page.clock.resume();

// ── The push message ──
await go('notifications'); const note = '#ntfy-test-result', tests = '**/api/ntfy/test'; let free; const wait = new Promise(r => { free = r; });
await page.route(tests, async r => { await wait; await r.fulfill(json({ ok: true, code: 200 })); }, { times: 1 });
await page.click('#btn-test-ntfy'); ok(await text(note) === 'Sending…' && await page.isDisabled('#btn-test-ntfy'), 'the push test: sending', await text(note)); free(); await settled(page);
const push = async () => [await text(note), await page.getAttribute(note, 'class'), await page.isEnabled('#btn-test-ntfy')].join('|');
ok(await push() === '✓ Sent (HTTP 200)|small text-success|true', 'sent', await push());
for (const [answer, said] of [[json({ ok: false, code: 403 }), '✗ Failed (HTTP 403)'], [null, '✗ Network error'], [{ body: 'no' }, '✗ Network error']]) { await once(tests, answer); await page.click('#btn-test-ntfy'); await settled(page); ok(await push() === `${said}|small text-danger|true`, said, await push()); }
const token = () => db("select Value from AppSettings where Key='ntfy.token'")[0]?.Value, clear = page.locator('button[onclick="clearToken()"]');
accept = false; asked.length = 0; await clear.click(); ok(asked.join() === 'Clear the stored ntfy auth token?' && token() === 'e2e-token', 'the token: asked first, and Cancel keeps it', asked.join());
accept = true; await Promise.all([page.waitForNavigation(), clear.click()]); ok(!token() && page.url().includes('tab=notifications') && page.url().includes('success='), 'OK clears it', page.url());

// ── The restart, on a tab that has the script: behind a proxy the page has no button for it ──
await go('network'); await page.evaluate(() => document.querySelector('.page-content').insertAdjacentHTML('beforeend', '<button type="button" onclick="restartService()">Restart</button><span id="restart-status"></span>'));
const restart = page.locator('button[onclick="restartService()"]'), RESTART = '**/api/admin/restart', state = async () => [await text('#restart-status'), await page.getAttribute('#restart-status', 'class'), await restart.isEnabled()].join('|');
for (const answer of [null, { status: 500, body: '' }]) { await once(RESTART, answer); await restart.click(); await settled(page); ok(await state() === 'Restart failed.|small text-danger|true', 'a restart that failed', await state()); }
await once(RESTART, { status: 200, body: '' }); let asks = 0; await page.route('**/health', r => { asks++; return asks === 1 ? r.fulfill({ status: 503 }) : r.abort('connectionrefused'); });
await restart.click(); await settled(page); ok(await state() === 'Service stopping - page will reload shortly...|small text-muted|false', 'a restart: the page waits', await state());
const gone = await until(async () => { await page.clock.runFor(1000); await settled(page); return (await state()).startsWith('The service did not'); });
ok(gone && await state() === 'The service did not start again. Start it by hand.|small text-danger|false' && asks > 30, 'after a minute without an answer it says so', `${await state()} ${asks}`);
await page.unroute('**/health');

// ── The check for a newer version ──
await go('info'); const CHECK = '**/api/updates/check', found = '#update-check-result', button = '#btn-check-updates';
let answer; const asking = new Promise(r => { answer = r; });
await page.route(CHECK, async r => { await asking; await r.fulfill(json({ hasUpdate: true, latestVersion: '9.<b>9', releaseUrl: 'https://example.test/"r"', currentVersion: '1' })); }, { times: 1 });
await page.click(button); ok(await text(button) === 'Checking…' && await page.isDisabled(button) && await page.locator(`${button} .spinner-border`).count() === 1, 'the check for a newer version: under way', await text(button)); answer(); await settled(page);
const link = page.locator(`${found} a`); ok(await text(found) === 'v9.<b>9 available' && await link.getAttribute('href') === 'https://example.test/"r"' && await link.getAttribute('target') === '_blank' && await text(button) === 'Check for Updates' && await page.isEnabled(button), 'there is one, with its link', await text(found));
for (const [reply, said, look] of [[json({ hasUpdate: false, currentVersion: '1.2' }), 'v1.2 is up to date.', 'small text-muted'], [{ status: 502, body: '' }, 'Check failed — ensure internet access is available.', 'small text-danger'], [null, 'Check failed — ensure internet access is available.', 'small text-danger']]) {
  await once(CHECK, reply); await page.click(button); await settled(page);
  ok(await text(found) === said && await page.getAttribute(found, 'class') === look && await text(button) === 'Check for Updates' && await page.isEnabled(button), said, await text(found));
}
await once(CHECK, { status: 403, body: '' }); await Promise.all([page.waitForEvent('load'), page.click(button)]); ok(await text(found) === '', 'switched off meanwhile: the page is loaded again');

// ── The window that edits a user ──
db("insert into Users(Username,FirstName,LastName,Email,PasswordHash,Role,IsActive,CreatedAt) values('e2e <b>','Eva','O''Neil','eva@example.test','x',1,0,'2026-01-01 00:00:00')");
await go('users'); await page.locator('.js-edit-user[data-username="e2e <b>"]').click(); await modal('editUserModal');
const user = await page.evaluate(() => [...['editUserId', 'editFirstName', 'editLastName', 'editEmail', 'editRole'].map(id => document.getElementById(id).value), document.getElementById('editIsActive').checked, document.getElementById('editModalUsername').textContent].join('|'));
ok(user === `${db("select Id from Users where Username='e2e <b>'")[0].Id}|Eva|O'Neil|eva@example.test|1|false|e2e <b>`, 'the window that edits a user has all its values', user);
ok(!errors.length, 'no script error', errors.join(' | ')); await browser.close(); summary();
