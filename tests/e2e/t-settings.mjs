// t-settings.mjs <port>: the scripts of the Settings page (/js/settings-*.js, #65 step 11). Every tab and module
// section opens without a script error and loads only its own file; then what the buttons do whose values come in data
// attributes: edit and suspend a user, also with the box of the edit window, the own password with its brake, edit a category and a tag and put items into them, edit a number template,
// the windows of the locations, the public view's switch, a vendor added, edited and deleted, a webhook endpoint, the tables of three modules, and
// the forms and links of the modules: saved, refused outside the limits, and all of it on a phone without sideways scrolling;
// then what the section of the safety data sheets says while its module is off; at last the addresses of the project under "App Info" and the
// line at the foot of every page, in both languages: nothing goes there before a click.
import { openDb, POSTGRES } from './db.mjs';
import { open, ok, summary, addUsers, signIn, session, out, PASS, WAIT_MS } from './lib.mjs';

const port = +process.argv[2];
const live = new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname;
const db = (sql, ...a) => {
  const d = openDb(live);
  try { return d.prepare(sql).all(...a); } finally { d.close(); }
};
for (const m of ['sds', 'cost', 'forecast', 'webhooks', 'api', 'maintenance', 'numbers', 'kits'])
  db("INSERT OR REPLACE INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, 'true', '2026-01-01 00:00:00')", `module.${m}.enabled`);

const { browser, page } = await open(port, { locale: 'en-US' });
const errors = [], asked = [];
page.on('pageerror', e => errors.push(`${page.url()} ${e.message}`));
let accept = true;
page.on('dialog', d => { asked.push(d.message()); return accept ? d.accept() : d.dismiss(); });
const go = where => page.goto(`/Settings?tab=${where}`);
const files = () => page.evaluate(() => [...document.scripts].map(s => s.src.match(/\/js\/(settings-[a-z-]+)\.js\?v=/)?.[1]).filter(Boolean).join());
const modal = id => page.locator(`#${id}.show`).waitFor({ timeout: WAIT_MS });
// Whether the condition comes true within 8 s
const soon = async check => { for (let i = 0; i < 300; i++) { if (await check()) return true; await page.waitForTimeout(100); } return false; };
const submit = locator => Promise.all([page.waitForNavigation(), locator.click()]);

for (const [where, file] of Object.entries({
  account: '', general: '', notifications: '', users: 'settings-users', categories: 'settings-catalog', tags: 'settings-catalog',
  locations: 'settings-catalog,settings-locations', numbers: 'settings-numbers', network: 'settings-network', publicview: 'settings-public-view',
  database: POSTGRES ? '' : 'settings-database', info: '', vendors: 'settings-vendors', modules: '',
  'modules&section=sds': 'settings-lookups,settings-sds', 'modules&section=lookup': 'settings-lookups', 'modules&section=cost': 'settings-cost', 'modules&section=forecast': 'settings-forecast',
  'modules&section=kits': '', 'modules&section=maintenance': '', 'modules&section=numbers': '',
  'modules&section=webhooks': 'settings-webhooks', 'modules&section=api': 'settings-apikeys', 'modules&section=audit': 'settings-audit',
})) {
  await go(where); await page.waitForLoadState('networkidle');
  const got = await files(); ok(got === file, `${where}: its script`, got || 'none');
}
ok(!errors.length, 'no script error on any tab', errors.join(' | '));

// Users: a user of this test's own
await go('users');
await page.evaluate(() => fetch('/Settings?handler=AddUser', { method: 'POST',
  body: new URLSearchParams({ username: 'e2e-suspend', firstName: 'Su', lastName: "O'Spend", email: '', password: 'E2e-Suspend-1!', role: '3' }) }));
const user = () => db("SELECT Id, IsActive, FirstName FROM Users WHERE Username='e2e-suspend'")[0];
ok(!!user(), 'the user of the test is there');
await go('users');
const row = page.locator('tr', { has: page.locator('.js-edit-user[data-username="e2e-suspend"]') });
await row.locator('.js-edit-user').click(); await modal('editUserModal');
ok(await page.inputValue('#editUserId') === String(user().Id) && await page.inputValue('#editLastName') === "O'Spend" && await page.isChecked('#editIsActive'), 'the edit window has the values of the user');
await go('users'); accept = false; asked.length = 0;
await row.locator('.js-suspend-user button').click(); await page.waitForTimeout(500);
ok(asked.join() === 'Suspend e2e-suspend? They will be unable to log in.' && user().IsActive === 1, 'suspending asks first, and Cancel changes nothing', asked.join(' | '));
accept = true; asked.length = 0; await submit(row.locator('.js-suspend-user button'));
ok(asked.length === 1 && user().IsActive === 0, 'OK suspends');
asked.length = 0; await submit(row.locator('.js-suspend-user button'));
ok(asked.join() === 'Reactivate e2e-suspend?' && user().IsActive === 1, 'the other question reactivates', asked.join(' | '));
// The box "Active" of the edit window: taken out it suspends, set it reactivates
for (const [box, wanted] of [['uncheck', 0], ['check', 1]]) {
  await go('users'); await row.locator('.js-edit-user').click(); await modal('editUserModal');
  await page[box]('#editIsActive'); await submit(page.locator('#editUserModal button[type=submit]'));
  ok(user().IsActive === wanted && user().FirstName === 'Su', `the edit window: ${box} the box "Active"`, JSON.stringify(user()));
}

// The own password, as a user of its own: another device is signed out, this one goes on; 5 wrong ones make even the right one wait
await addUsers(page, [['e2e-own', 'Viewer']]);
const NEW = 'E2e-Own-Only-43!', other = await signIn(port, false, 'e2e-own'), own = await signIn(port, false, 'e2e-own');
const mine = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US' });
await mine.addCookies([{ name: 'inv_session', value: own.cookie, url: `http://localhost:${port}` }]);
const me = await mine.newPage(); me.on('pageerror', e => errors.push(`${me.url()} ${e.message}`));
const change = async (current, next, again = next) => {
  await me.goto('/Settings');
  for (const [name, value] of Object.entries({ CurrentPassword: current, NewPassword: next, ConfirmPassword: again })) await me.fill(`[name=${name}]`, value);
  await Promise.all([me.waitForNavigation(), me.locator('form[action*="ChangePassword"] button[type=submit]').click()]);
  return (await me.locator('.alert:visible').first().innerText()).trim();
};
ok(await change(PASS, NEW, NEW + 'x') === 'Passwords do not match.', 'the own password: both new ones must be equal');
ok(await change('wrong', NEW) === 'Current password is incorrect.', 'and the current one right');
ok(await change(PASS, NEW) === 'Password updated successfully.', 'then it is changed');
ok(session(live, own.cookie) !== undefined && (await me.goto('/Settings')).url().endsWith('/Settings'), 'this device stays signed in');
const kept = await fetch(`http://localhost:${port}/Settings`, { headers: { cookie: `inv_session=${other.cookie}` }, redirect: 'manual' });
ok(kept.status === 302 && kept.headers.get('location').includes('/Auth/Login'), 'the other one is signed out', `${kept.status} ${kept.headers.get('location')}`);
const wrong = []; for (let i = 0; i < 5; i++) wrong.push(await change('wrong', PASS));
const waits = await change(NEW, PASS);
ok(wrong.every(m => m === 'Current password is incorrect.') && /^Too many failed sign-ins\. Try again in \d+ minutes?\.$/.test(waits), 'after 5 wrong ones the right one has to wait too', `${wrong.at(-1)} | ${waits}`);
await mine.close();

// Categories and tags: the windows, and an item put in and taken out again
await go('tags');
await page.evaluate(() => fetch('/Settings?handler=AddTag', { method: 'POST', body: new URLSearchParams({ name: 'e2e-tag' }) }));
await page.evaluate(() => fetch('/Settings?handler=AddCategory', { method: 'POST', body: new URLSearchParams({ name: 'e2e "cat"', color: '#dc3545', locationRequired: 'true' }) }));
for (const [tab, kind, name, prefix] of [['categories', 'category', 'e2e "cat"', 'cat'], ['tags', 'tag', 'e2e-tag', 'tag']]) {
  const item = db('SELECT Id FROM InventoryItems ORDER BY Id LIMIT 1')[0].Id;
  await go(tab); await page.evaluate(p => pgSz(p, 100), `${prefix}s-pg`);
  const at = k => page.locator(`.js-${k}-${kind}[data-name='${name}']`);
  await at('edit').click(); await modal(kind === 'tag' ? 'editTagModal' : 'editCategoryModal');
  ok(await page.inputValue(kind === 'tag' ? '#editTagName' : '#editCatName') === name, `${tab}: the edit window has the name`);
  if (kind === 'category') ok(await page.isChecked('#editCatLocationRequired') && await page.inputValue('#editCatColor') === '#dc3545', 'categories: and the colour and the location switch');
  await go(tab); await page.evaluate(p => pgSz(p, 100), `${prefix}s-pg`);
  const before = db('SELECT CategoryId FROM InventoryItems WHERE Id=?', item)[0].CategoryId;
  await at('manage').click(); await page.locator(`#mgr-${prefix}-content:not(.d-none)`).waitFor({ timeout: WAIT_MS });
  await page.selectOption(`#mgr-${prefix}-add-select`, String(item)); await page.locator(`button[onclick="mgr${prefix === 'cat' ? 'Cat' : 'Tag'}AddItem()"]`).click();
  ok(await soon(async () => await page.locator(`#mgr-${prefix}-in-list button`).count() === 1), `${tab}: an item is put in`);
  await page.locator(`#mgr-${prefix}-in-list button`).click();
  ok(await soon(async () => await page.locator(`#mgr-${prefix}-in-list button`).count() === 0), `${tab}: and taken out again`);
  if (kind === 'category') db('UPDATE InventoryItems SET CategoryId=? WHERE Id=?', before, item);
}

// Number templates
await go('numbers');
await page.evaluate(() => fetch('/Settings?handler=AddNumberTemplate', { method: 'POST', body: new URLSearchParams({ kind: 'Item', next: 'E2E-0017' }) }));
await go('numbers');
const edit = page.locator('button[onclick^=openEditNumberTemplate][data-next="E2E-0017"]');
await edit.click(); await modal('editNumberTemplateModal');
ok(await page.inputValue('#edit-template-id') === await edit.getAttribute('data-id') && await page.inputValue('#edit-template-next') === 'E2E-0017', 'the template window has the values of the template');

// Locations: added, renamed, an item put there and taken away, two put together after the warning, and deleted
const places = () => db("SELECT Name FROM Locations WHERE Name LIKE 'E2E %' ORDER BY Id").map(r => r.Name).join();
const place = name => page.locator('#locs-tbody tr', { has: page.locator(`button[data-id][data-name='${name}']`) });
const openRename = async name => { await page.evaluate(() => pgSz('locs-pg', 100)); await place(name).locator('button[onclick^=openRename]').click(); await modal('renameLocationModal'); };
await go('locations');
for (const name of ["E2E 'Rack' <b>", 'E2E Shelf']) {
  await page.click('button[data-bs-target="#addLocationModal"]'); await modal('addLocationModal');
  await page.fill('#add-loc-name', name); await submit(page.locator('#addLocationModal button[type=submit]'));
}
ok(places() === "E2E 'Rack' <b>,E2E Shelf" && await page.locator('#locs-tbody b').count() === 0, 'two locations are added, their names only text', places());
await openRename("E2E \\'Rack\\' <b>");
await page.fill('#renameLocTo', 'E2E Rack'); ok(await page.locator('#renameLocWarning.d-none').count() === 1, 'a new name asks nothing');
await submit(page.locator('#renameLocSubmit')); ok(places() === 'E2E Rack,E2E Shelf', 'a location is renamed', places());
const stored = db('SELECT Id, Location FROM InventoryItems ORDER BY Id LIMIT 1')[0], placeOf = () => db('SELECT Location FROM InventoryItems WHERE Id=?', stored.Id)[0].Location;
const openItems = async name => { await page.evaluate(() => pgSz('locs-pg', 100)); await place(name).locator('button[onclick^=openManage]').click(); await page.locator('#mgr-content:not(.d-none)').waitFor({ timeout: WAIT_MS }); };
await openItems('E2E Shelf'); await page.selectOption('#mgr-add-select', String(stored.Id)); await page.locator('button[onclick="mgrAddItem()"]').click();
ok(await soon(async () => await page.locator('#mgr-at-list button').count() === 1) && placeOf() === 'E2E Shelf', 'an item is put there');
await page.locator('#mgr-at-list button').click();
ok(await soon(async () => await page.locator('#mgr-at-list button').count() === 0) && placeOf() === null, 'and taken away again');
await page.selectOption('#mgr-add-select', String(stored.Id)); await page.locator('button[onclick="mgrAddItem()"]').click(); await soon(() => placeOf() === 'E2E Shelf');
await go('locations'); await openRename('E2E Shelf'); await page.fill('#renameLocTo', 'e2e rack');
ok(await page.locator('#renameLocWarning:not(.d-none)').innerText().then(t => t.startsWith("'E2E Rack' already exists.")) && await page.innerText('#renameLocSubmit') === 'Merge', 'a name in use warns');
await submit(page.locator('#renameLocSubmit')); ok(places() === 'E2E Rack' && placeOf() === 'E2E Rack', 'and puts both together', `${places()} ${placeOf()}`);
await page.evaluate(() => pgSz('locs-pg', 100)); asked.length = 0;
await submit(place('E2E Rack').locator('form button')); ok(places() === '' && placeOf() === null && asked.join().startsWith("Delete location 'E2E Rack'? 1 item will have no location."), 'a location is deleted after the question', asked.join());
db('UPDATE InventoryItems SET Location=? WHERE Id=?', stored.Location, stored.Id);

// Public view: the switch saves, and the counter follows
db("INSERT OR REPLACE INTO AppSettings (Key, Value, UpdatedAt) VALUES ('public.view.enabled', 'true', '2026-01-01 00:00:00')");
await go('publicview');
const toggle = page.locator('.public-item-toggle').first(), was = await toggle.isChecked(), id = await toggle.getAttribute('data-item-id');
const shown = () => page.locator('.public-item-toggle:checked').count(), n = await shown();
await Promise.all([page.waitForResponse(r => r.url().includes('TogglePublicItem')), toggle.click()]);
ok(await soon(async () => (await page.locator('#pubview-count').innerText()).startsWith(String(n + (was ? -1 : 1)))), 'the counter of the public view follows the switch');
await go('publicview'); ok(await page.locator(`.public-item-toggle[data-item-id="${id}"]`).isChecked() !== was, 'and the switch is saved');
await page.locator('#pubview-tbody tr').first().locator('td').nth(1).click();
ok(await page.locator('.public-item-toggle').first().isChecked() !== was, 'a click on the name does not show or hide the item');
// The chosen colour is marked, and has the ring of the keyboard like every other
await go('categories'); await page.locator('[data-bs-target="#addCategoryModal"]').click(); await modal('addCategoryModal');
const ring = () => page.evaluate(() => { const e = document.activeElement, s = getComputedStyle(e); return `${e.className} ${e.getAttribute('aria-pressed')} ${s.outlineStyle} ${s.outlineWidth} ${s.borderTopWidth}`; });
await page.locator('#addCatSwatches .swatch-btn').nth(1).focus(); await page.keyboard.press('Shift+Tab'); const none = await ring();
await page.keyboard.press('Tab'); const plain = await ring(); await page.keyboard.press('Space'); const chosen = await ring();
ok(none === 'swatch-btn true solid 3px 2px' && plain === 'swatch-btn false solid 3px 0px' && chosen === none, 'the ring of the keyboard is seen on the chosen colour, too', [none, plain, chosen].join(' | '));

// Vendors, webhooks and the tables of the modules
await go('vendors'); await page.locator('button[onclick="openVendorEdit(null)"]').click(); await modal('vendorEditModal');
await page.fill('#vendor-name', 'E2E <b>Vendor</b>'); await page.click('#vendor-save-btn');
const vendor = page.locator('#vendors-tbody tr', { hasText: 'E2E <b>Vendor</b>' });
ok(await soon(async () => await vendor.count() === 1), 'a vendor is added, its name only text');
await vendor.locator('button[onclick*="Delete"]').first().click(); await modal('vendorDeleteModal');
await page.locator('button[onclick="deleteVendor()"]').click(); ok(await soon(async () => await vendor.count() === 0), 'and deleted');
await go('modules&section=webhooks'); await page.fill('#wh-url', 'http://127.0.0.1:9/e2e-hook'); await page.uncheck('#wh-ev-item\\.created'); await page.locator('button[onclick="saveWebhook()"]').click();
const hook = page.locator('#wh-tbody tr', { hasText: 'e2e-hook' });
ok(await soon(async () => await hook.count() === 1), 'a webhook endpoint is added');
ok(/kit\.checkout, maintenance\.out, maintenance\.returned/.test(await hook.innerText()) && !(await hook.innerText()).includes('item.created'), 'with the events of kits and of maintenance, whose modules are on', await hook.innerText());
asked.length = 0; await hook.locator('button[onclick^="deleteWebhook"]').click();
ok(await soon(async () => await hook.count() === 0) && asked.join() === 'Delete this endpoint?', 'and deleted after the question', asked.join());
for (const [section, table] of [['sds', 'sds-table'], ['cost', 'val'], ['forecast', 'fc']]) {
  await go(`modules&section=${section}`);
  ok(await soon(async () => await page.locator(`#${table}-tbody tr`).count() > 0 || await page.locator(`#${table}-empty:not(.d-none)`).count() === 1)
    && await page.locator(`#${table}-error:not(.d-none)`).count() === 0, `${section}: the table is filled, or says that it is empty`);
}
// The forms of the modules
const setting = key => db('SELECT Value FROM AppSettings WHERE Key=?', key)[0]?.Value;
const save = () => submit(page.locator('form[action$="handler=SaveModule"] button[type=submit]'));
const said = async kind => (await page.locator(`.alert-${kind}.alert-dismissible`).innerText()).trim();
await go('modules&section=kits');
await page.getByLabel('Reconcile consumables at check-in').check(); await page.getByLabel('Remaining: count up what came back unused').check(); await save();
ok(await said('success') === 'Settings saved.' && setting('module.kits.reconcile') === 'true' && setting('module.kits.reconcile.mode') === 'remain'
  && await page.isChecked('#kits-reconcileEnabled') && await page.isChecked('#kits-mode-remain'), 'the form of the kits is saved, and shows what is saved');
await page.uncheck('#kits-reconcileEnabled'); await page.check('#kits-mode-used'); await save();
ok(setting('module.kits.reconcile') === null && setting('module.kits.reconcile.mode') === 'used', 'and back');
await go('modules&section=forecast'); await page.getByLabel('Usage window (days)').fill('45'); await save();
ok(await said('success') === 'Settings saved.' && setting('module.forecast.windowdays') === '45' && await page.inputValue('#forecast-windowDays') === '45', 'the days of the forecast are saved');
await page.fill('#forecast-windowDays', '0'); await page.locator('form[action$="handler=SaveModule"] button[type=submit]').click();
ok(await page.evaluate(() => document.getElementById('forecast-windowDays').validity.rangeUnderflow) && !page.url().includes('error='), 'the browser does not send 0 days');
await page.evaluate(() => { document.querySelector('form[action$="handler=SaveModule"]').noValidate = true; }); await save();
ok((await said('danger')).startsWith("'Usage window (days)': enter a whole number from 1 to") && setting('module.forecast.windowdays') === '45'
  && await page.inputValue('#forecast-windowDays') === '45', 'sent all the same, they are refused with the name of the field, and nothing is saved', await said('danger'));
await page.fill('#forecast-windowDays', '30'); await save();
for (const [section, link, to] of [['numbers', 'Manage Number Templates', '/Settings?tab=numbers'], ['maintenance', 'Manage Vendors', '/Settings?tab=vendors']]) {
  await go('modules'); await page.locator(`a[href="/Settings?tab=modules&section=${section}"]`).click(); await page.waitForURL(`**&section=${section}`);
  await page.locator('.page-content a.btn', { hasText: link }).click(); await page.waitForURL(`**${to}`);
  ok(page.url().endsWith(to), `${section}: from the list of the modules over its screen to its own tab`);
}
// What a page says after saving stays until it is closed: going by itself, it moved the rows up under the pointer, and a click met another button
const calm = await page.context().newPage(); await calm.clock.install(); await calm.goto('/Settings?tab=locations&success=Saved.');
const note = calm.locator('.alert-success.alert-dismissible'), topRow = () => calm.locator('.page-content tbody tr').first().evaluate(e => e.getBoundingClientRect().top), first = await topRow();
await calm.clock.fastForward(60000);
// Bootstrap takes the class away at once and the message itself only after it has faded
ok(await note.evaluate(e => e.classList.contains('show')) && await topRow() === first, 'a minute later the message is still there, and the rows are where they were', [first, await topRow()]);
await note.locator('.btn-close').click(); await note.waitFor({ state: 'detached', timeout: WAIT_MS }); ok(await topRow() < first, 'closed, it is gone'); await calm.close();
// On a phone. #content-wrapper is what scrolls in this layout: the document keeps its width, however wide the page is
await page.setViewportSize({ width: 390, height: 844 });
db("INSERT OR REPLACE INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.email.enabled', 'true', '2026-01-01 00:00:00'), ('module.asset-number.enabled', 'true', '2026-01-01 00:00:00')");
const tabs = ['general', 'users', 'network', 'certificates', 'publicview', 'database', 'notifications', 'modules', 'categories', 'tags', 'conditions', 'locations', 'numbers', 'vendors', 'info', 'account'];
for (const where of [...tabs, ...['sds', 'cost', 'forecast', 'webhooks', 'api', 'kits', 'numbers', 'asset-number', 'maintenance', 'email', 'lookup', 'audit'].map(section => `modules&section=${section}`)]) {
  await go(where); await page.waitForLoadState('networkidle');
  const got = await page.evaluate(() => {
    const main = document.querySelector('.page-content'), shown = [...main.querySelectorAll('.il-btn')].filter(e => e.checkVisibility());
    return {
      wide: Math.max(...[document.documentElement, document.getElementById('content-wrapper')].map(e => e.scrollWidth - e.clientWidth)),
      low: shown.filter(e => e.getBoundingClientRect().height < 43.5).map(e => e.innerText.trim() || e.title),
      empty: shown.filter(e => !e.innerText.trim() && ![...e.querySelectorAll('.bi')].some(i => i.checkVisibility())).map(e => e.outerHTML.slice(0, 90)),
    };
  });
  ok(got.wide <= 0 && !got.low.length && !got.empty.length && await page.locator('.alert-warning a[href="/Settings?tab=modules"]').count() === 0,
    `${where}: at 390 px no sideways scrolling, buttons for a finger, none without a text or an icon`, JSON.stringify(got));
}
// What has no column there stands below the name
await go('modules&section=api');
await page.evaluate(async () => {
  const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  await post('/api/apikeys', { name: 'E2E Phone' }); await post('/api/webhooks', { url: 'http://127.0.0.1:9/e2e-phone', secret: 'x', events: 'item.lost,item.found' });
});
const [{ Prefix: prefix }] = db("SELECT Prefix FROM ApiKeys WHERE Name='E2E Phone'");
for (const [section, name, wanted] of [['api', 'E2E Phone', [prefix, 'Created: ', 'Last used: never']], ['webhooks', 'e2e-phone', ['item.lost, item.found', 'Signed']]]) {
  await go(`modules&section=${section}`); const line = page.locator('.page-content tbody tr', { hasText: name }); await line.waitFor({ timeout: WAIT_MS });
  const text = await line.innerText();    // only what is shown
  ok(wanted.every(w => text.includes(w)), `${section}: on a phone a row still says ${section === 'api' ? 'which key it is' : 'what it gets'}`, text);
}
db("DELETE FROM ApiKeys WHERE Name='E2E Phone'"); db("DELETE FROM WebhookEndpoints WHERE Url LIKE '%e2e-phone'");
// The side list is a select there, and goes to the tab
await go('general'); const side = page.locator('select:has(option[value="/Settings?tab=tags"])');
await side.selectOption('/Settings?tab=tags'); await page.waitForURL('**/Settings?tab=tags');
ok(await side.isVisible() && await side.inputValue() === '/Settings?tab=tags' && !await page.locator('a.il-line[href="/Settings?tab=tags"]').isVisible(), 'on a phone the list of the tabs is a select');
db("DELETE FROM AppSettings WHERE Key='module.email.enabled'");
await page.setViewportSize({ width: 1280, height: 720 });
// A module that is off: the section says only that, with the way to switch it on
db("UPDATE AppSettings SET Value='false' WHERE Key='module.sds.enabled'");
for (const [lang, text] of [['en', 'The Safety Data Sheets module is disabled. Enable it to configure.'],
  ['de', 'Das Modul „Sicherheitsdatenblätter“ ist deaktiviert. Zum Einrichten aktivieren.']]) {
  await page.goto(`/language/${lang}?returnUrl=${encodeURIComponent('/Settings?tab=modules&section=sds')}`);
  const line = page.locator('.alert', { has: page.locator('a[href="/Settings?tab=modules"]') });
  ok((await line.innerText()).replace(/\s+/g, ' ').trim() === text && await page.locator('#sds-tbody').count() === 0, `the sheets while their module is off (${lang})`, await line.innerText());
}
// The addresses of the project. A pretended internet answers here, so that a request that goes out is seen
const context = page.context(), outside = [];
await context.route(url => url.hostname !== 'localhost', route => { outside.push(route.request().url()); return route.fulfill({ contentType: 'text/html', body: '<title>outside</title>' }); });
const G = 'https://github.com/ItemLogistics/ItemLogistics', links = [G, `${G}/releases`, `${G}/issues/new/choose`, 'https://forgejo.skyfar.de/SkyfaR/ItemLogistics', `${G}/blob/master/LICENSE`, `${G}/blob/master/NOTICES.md`];
for (const [lang, title, names, hint] of [
  ['en', 'Project', ['Project page', 'Releases', 'Report a problem or ask', 'Source code', 'Licence (MIT)', 'Third-party software'], 'The app loads nothing from there and works without them.'],
  ['de', 'Projekt', ['Projektseite', 'Versionen', 'Problem melden oder fragen', 'Quellcode', 'Lizenz (MIT)', 'Software anderer Hersteller'], 'Die App lädt nichts von dort und läuft auch ohne sie.']]) {
  await page.goto(`/language/${lang}?returnUrl=${encodeURIComponent('/Settings?tab=info')}`); await page.waitForLoadState('networkidle');
  const part = page.locator('.il-set-sheet', { has: page.getByRole('heading', { name: title, exact: true }) });
  ok((await part.locator('dt').allInnerTexts()).join() === names.join() && (await part.innerText()).includes(hint), `App Info: the project (${lang})`, await part.innerText());
  const got = await part.locator('dd a').evaluateAll(all => all.map(a => [a.href, `https://${a.innerText}`, a.target, a.rel].join(' ')));
  ok(got.join() === links.map(l => `${l} ${l} _blank noopener`).join(), `its addresses, written out (${lang})`, got.join());
  ok(!outside.length, `nothing is asked there (${lang})`, outside.join());
  const [tab] = await Promise.all([context.waitForEvent('page', { timeout: WAIT_MS }), part.locator('dd a').first().click()]);
  await tab.waitForURL(G, { timeout: WAIT_MS });
  ok(outside.join() === G && page.url().endsWith('/Settings?tab=info'), `a click opens it in a new tab (${lang})`, outside.join()); await tab.close(); outside.length = 0;
  ok(await page.locator('#content-wrapper > footer').innerText() === `© ${new Date().getFullYear()} LevelXStudios`, `the foot of the page (${lang})`, await page.locator('#content-wrapper > footer').innerText());
  await page.screenshot({ path: `${out(port)}info-${lang}.png`, fullPage: true });
}
await page.setViewportSize({ width: 390, height: 844 }); await page.screenshot({ path: `${out(port)}info-phone.png`, fullPage: true });
ok(!errors.length, 'no script error', errors.join(' | '));
await browser.close(); summary();
