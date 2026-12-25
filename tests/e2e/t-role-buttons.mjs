// t-role-buttons.mjs <port>: no button for people who may not use it (#200). As Staff and as Viewer the scan window, the Terminal,
// the item window, the item beside the list, the clients, the overview and the hits of the field at the top are opened, and every
// button there is pressed, also those that come up after a press. Each call it makes and each link shown is looked up in the list of
// routes (tests/contract/routes.json): the route must let the role in. Bookings are held back here, so nothing changes and every
// button is still there for the next press. A button that was seen and is gone when it is pressed fails, and so does a place where the
// walk did not reach the buttons named below. The same walk as an admin must find in each place what Staff may not do, or it proves
// nothing. Then what each role does see: the texts, the form of the own password, and the way to the Terminal, on a computer and on a phone.
import { readFileSync } from 'node:fs'; import { DatabaseSync } from 'node:sqlite';
import { open, ok, summary, watchCalls, addUsers, signIn, apiPost, out, WAIT_MS } from './lib.mjs';
const port = +process.argv[2], base = `http://localhost:${port}`, shots = out(port);
const db = (sql, ...a) => { const d = new DatabaseSync(new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname, { timeout: 20000 });
  try { return d.prepare(sql).all(...a); } finally { d.close(); } };

const routes = JSON.parse(readFileSync(new URL('../contract/routes.json', import.meta.url), 'utf8')).map(r => ({ ...r, match: [r.path, ...r.aliases].map(path =>
  new RegExp('^' + path.replace(/[.]/g, '\\.').replace(/\{\*\*\w+\}/g, '.*').replace(/\{\w+:int\}/g, '\\d+').replace(/\{\w+\}/g, '[^/]+') + '/?$', 'i')) }));
const routeOf = (method, path) => routes.find(r => r.method === method && r.match.some(m => m.test(path)));
const mayUse = (role, method, path) => { const r = routeOf(method, path); return !r || !r.roles.length || r.roles.includes(role); };
ok(!mayUse('Staff', 'POST', '/api/inventory/restock') && mayUse('Staff', 'POST', '/api/inventory/checkin') && !mayUse('Viewer', 'GET', '/terminal') && mayUse('Viewer', 'GET', '/api/inventory/item/7') && !!routeOf('GET', '/api/inventory/item/7'),
  'the list of routes says who may do what');

// Every kind of item, with something to do on each: lent, lost, away, a kit that is out, and pieces with a serial number
const { browser, page } = await open(port, { locale: 'en-US', onContext: watchCalls }); page.on('dialog', d => d.accept());
await addUsers(page, [['rolestaff', 'Staff'], ['roleviewer', 'Viewer']]);
const post = async (action, body) => { const r = await apiPost(page, '/api/inventory/' + action, body); if (!r.ok()) ok(false, action, await r.text()); return r.json().catch(() => null); };
const item = sku => db('select Id id from InventoryItems where SKU=?', sku)[0].id;
const [laptop, meter, kit, cable] = ['NB-14', 'TL-OPM', 'KIT-WORK', 'PC-6A-3'].map(item), tool = item('TL-CABLE');
const lend = (itemId, more = {}) => post('checkout', { itemId, checkedOutBy: 'Anna Berger', quantity: 1, ...more });
// The history of an item is a tab for who may change it (#236)
db("insert into AppSettings (Key,Value,UpdatedAt) values ('module.audit.enabled','true','2026-01-01') on conflict (Key) do update set Value='true'");
await page.goto('/Inventory');
db('update InventoryItems set Quantity=Quantity+9 where Id in (?,?)', tool, meter);
await lend(tool); await post('lost', { recordId: db('select max(Id) id from CheckoutRecords')[0].id }); await lend(tool); await lend(meter);
const pieces = {}; for (const n of ['RB-FREE', 'RB-OUT', 'RB-LOST']) pieces[n] = (await post('units/add', { itemId: tool, serialNumber: n })).id;
await lend(tool, { unitId: pieces['RB-OUT'] }); await lend(tool, { unitId: pieces['RB-LOST'] }); await post('lost', { recordId: db('select max(Id) id from CheckoutRecords')[0].id });
db("insert into Locations (Name) values ('Returns')"); db("insert into CheckPlaces (LocationId) select Id from Locations where Name='Returns'");
const label = id => 'LOC' + String(id).padStart(5, '0'), shelf = label(db('select Id id from Locations order by Id')[0].id), check = label(db("select Id id from Locations where Name='Returns'")[0].id), client = db('select Id id from Clients order by Id')[0].id;

const as = async (username, options = {}) => {
  const context = await browser.newContext({ baseURL: base, locale: 'en-US', reducedMotion: 'reduce', ...options }); await watchCalls(context); await watchLeaving(context); await watchButtons(context);
  await context.addCookies([{ name: 'inv_session', value: (await signIn(port, false, username)).cookie, url: base }]);
  // What would change something never reaches the server
  await context.route('**/*', route => (route.request().method() === 'GET' ? route.continue() : route.fulfill({ status: 409, contentType: 'text/plain', body: 'Held back by the test.' })));
  const p = await context.newPage(); p.on('dialog', d => d.accept()); p.on('pageerror', e => errors.push(username + ': ' + e.message)); return p;
};
const errors = [];

// A page that is about to give way to another one says so (window.__leaving): a form that was sent, or an address that was set.
// A window that opens or closes takes some milliseconds (window.__moving). What goes by itself after some seconds, such as a
// message, stays, so that a slow computer can press what is on it, and the camera is never there, so its stop button stays too.
const watchLeaving = context => context.addInitScript(wait => {
  addEventListener('submit', e => queueMicrotask(() => { if (!e.defaultPrevented) window.__leaving = true; }), true);
  navigation.addEventListener('navigate', e => { if (!e.destination.sameDocument && e.downloadRequest === null) window.__leaving = true; });
  const moving = window.__moving = new Set();
  for (const kind of ['modal', 'offcanvas', 'collapse', 'toast']) for (const [from, to] of [['show', 'shown'], ['hide', 'hidden']]) {
    addEventListener(`${from}.bs.${kind}`, e => { moving.add(e.target); queueMicrotask(() => { if (e.defaultPrevented) moving.delete(e.target); }); });
    addEventListener(`${to}.bs.${kind}`, e => moving.delete(e.target));
  }
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = () => new Promise(() => {});
  const start = window.setTimeout; window.setTimeout = (f, ms, ...rest) => start(f, ms > 1000 && ms <= 10000 ? wait : ms, ...rest);
}, WAIT_MS);
// Waits until the page stays, is loaded and has no call open, all at the same moment
const quiet = p => p.waitForFunction(() => document.readyState === 'complete' && !window.__pressing && !window.__leaving && !window.__moving.size && !window.__calls.size, null, { polling: 20, timeout: WAIT_MS });

// The places: how each is opened, and where its buttons are. What opens over it (a window, a message) belongs to it
const inScan = (code, name = false, before = null) => async p => {
  await p.goto('/Clients'); await quiet(p);
  await p.evaluate(async ([code, name, before]) => { if (name) document.getElementById('modal-search-name').checked = true; openScannerModal(name ? null : code, before && { item: await itemStatus(before) }); if (name) { skuInput.value = code; doManualSearch(); } }, [code, name, before]);
  await p.locator('#scanner-result').waitFor(); await quiet(p);
};
const atTerminal = (...codes) => async p => { await p.goto('/Terminal'); for (const code of codes) { await quiet(p); await p.fill('#term-search-input', code); await p.evaluate(() => termSearch()); } };
const inWindow = (id, unit) => async p => { await p.goto('/Clients'); await quiet(p); await p.evaluate(([id, unit]) => openItemModal(id, unit && { unit }), [id, unit]); await p.locator('#modal-content').waitFor(); };
const page_ = (path, ready) => async p => { await p.goto(path); await quiet(p); if (ready) await p.locator(ready).first().waitFor(); };
const typed = text => async p => { await p.goto('/Clients'); await quiet(p); await p.locator('#desk-q').pressSequentially(text); await p.locator('#desk-hits').waitFor(); await p.keyboard.press('Enter'); await quiet(p); };
const PLACES = [['scan window', '#scannerModal', { lent: inScan('TL-CABLE'), 'a kit that is out': inScan('KIT-WORK'), 'a consumable': inScan('PC-6A-3'), 'a free piece': inScan('RB-FREE'), 'a piece that is out': inScan('RB-OUT'),
  'a lost piece': inScan('RB-LOST'), 'a location': inScan(shelf), 'an item, then a check place': inScan(check, false, tool), 'an unknown code': inScan('NO-SUCH-CODE'), 'several hits': inScan('cable', true) }],
  ['Terminal', '#term-app', { lent: atTerminal('TL-CABLE'), 'a kit that is out': atTerminal('KIT-WORK'), 'a kit that is in': atTerminal('KIT-FIBER'), 'a consumable': atTerminal('PC-6A-3'), 'a free piece': atTerminal('RB-FREE'), 'a piece that is out': atTerminal('RB-OUT'),
    'a lost piece': atTerminal('RB-LOST'), 'a location': atTerminal(shelf), 'an item, then a check place': atTerminal('TL-CABLE', check), 'an unknown code': atTerminal('NO-SUCH-CODE'), 'several hits': atTerminal('cable') }],
  ['item window', '#itemDetailModal', { lent: inWindow(tool), 'due for maintenance': inWindow(meter), 'away for maintenance': inWindow(laptop), 'a kit': inWindow(kit), 'a consumable': inWindow(cable), 'a free piece': inWindow(tool, { id: pieces['RB-FREE'], serialNumber: 'RB-FREE' }) }],
  ['item beside the list', '#item-panel', { lent: page_(`/Inventory?open=${tool}`, '#modal-content') }],
  ['clients', '#content-wrapper', { list: page_('/Clients'), 'one client': page_(`/Clients?open=${client}`, '#clientViewModal.show') }],
  ['overview', '#content-wrapper', { 'to do today': page_('/') }],
  ['field at the top', '.desk-field', { 'an unknown code': typed('NO-SUCH-CODE'), hits: typed('cable') }]];

// A press can lead to another page, and that page can come while the one before is asked: then asked once more
const steady = async f => { for (let i = 0; ; i++) try { return await f(); } catch (e) { if (i === 9 || !/context was destroyed|navigat/i.test(e.message)) throw e; } };
// What can be pressed there now, each under a name without numbers, so that ten rows with the same button count once
const watchButtons = context => context.addInitScript(() => { window.__buttons = scope => {
  const found = new Map();
  for (const el of document.querySelectorAll([scope, '.modal.show', '#toast-container'].flatMap(s => [s + ' button', s + ' [onclick]', s + ' a[href="#"]']).join())) {
    if (el.disabled || !el.checkVisibility({ visibilityProperty: true })) continue;
    const name = (el.id || el.getAttribute('onclick') || [el.dataset.act, el.dataset.bsTarget, Object.keys(el.dataset).join(), el.textContent.trim() || (el.getAttribute('aria-label') ?? '').replace(/:.*/, '')].filter(Boolean).join('|'))
      .replace(/\d+|'[^']*'/g, '#').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!found.has(name)) found.set(name, el);
  }
  return found;
}; });
const buttons = (p, scope) => steady(() => p.evaluate(scope => [...window.__buttons(scope).keys()], scope));
const links = p => steady(() => p.evaluate(() => [...document.querySelectorAll('a[href]')].filter(a => a.origin === location.origin && a.checkVisibility({ visibilityProperty: true }) && a.getAttribute('href') !== '#')
  .map(a => [a.pathname, a.id || a.getAttribute('title') || a.textContent.replace(/\s+/g, ' ').trim()])));
// Presses it if it is still there to press, and says whether it was; then waits for what comes of it, also another page
const press = async (p, scope, name) => {
  const there = await steady(() => p.evaluate(([scope, name]) => {
    const el = window.__buttons(scope).get(name); if (!el) return false;
    for (const field of document.querySelectorAll('input[type=text]:not(#maint-vendor-input), input:not([type])')) if (!field.value && !field.closest('.desk-field') && field.checkVisibility()) field.value = 'Walk';    // a name, or the button would only ask for one; a vendor who is only typed is asked for
    window.__pressing = true; setTimeout(() => { el.click(); window.__pressing = false; }); return true;    // only after this answer, as the page can go with the press
  }, [scope, name]));
  await quiet(p); return there;
};

// Presses everything in a place as a role, once: pressed has what was pressed in the places before. Gives what was called and shown
// that the role may not use, what would have been booked, which buttons were there (found), which were gone when it was their turn
// (missed), and how many were pressed for the first time. A place is opened again only when a press
// changed what can be pressed there.
const walk = async (p, role, [place, scope, states], pressed, judged = role) => {
  const refused = new Set(), booked = new Set(), missed = new Set(), found = new Set(), before = pressed.size; let from = '';
  const look = r => { const { origin, pathname } = new URL(r.url()); if (origin !== base) return; const method = r.method();
    if (method !== 'GET') { booked.add(pathname.replace(/\d+/g, '#')); if (!routeOf(method, pathname)) refused.add(`${method} ${pathname} is no route (${from})`); }
    if (!mayUse(judged, method, pathname)) refused.add(`${method} ${pathname} (${from})`); };
  const shown = async () => { for (const [path, what] of await links(p)) if (!mayUse(judged, 'GET', path)) refused.add(`link ${path} "${what}" (${from})`); };
  const looked = async () => { const names = await buttons(p, scope); for (const name of names) found.add(name); return names; };
  const now = async () => { const names = await looked(); return `${p.url()} ${names.join()}`; };
  p.on('request', look);
  for (const [state, enter] of Object.entries(states)) {
    const open = async path => { from = state; await enter(p); await quiet(p); for (const step of path) { await looked(); if (!await press(p, scope, step)) missed.add(`${state}: ${path.join(', ')} (again)`); } };
    await open([]); await shown();
    let next = [[[], await looked()]], at = await now(), is = at;
    for (let deep = 0; deep < 3 && next.length; deep++) {
      const after = [];
      for (const [path, names] of next) {
        is = '';    // the way to these buttons is gone again
        for (const name of names) {
          if (pressed.has(name)) continue; pressed.add(name);
          if (is !== at) { await open(path); at = is = await now(); }
          from = `${state}: ${[...path, name].join(', ').slice(0, 120)}`; if (!await press(p, scope, name)) missed.add(from);
          is = await now(); if (is === at) continue;
          await shown(); after.push([[...path, name], (await looked()).filter(n => !names.includes(n))]);
        }
      }
      next = after;
    }
  }
  p.off('request', look);
  return { refused: [...refused], booked: [...booked].sort(), pressed: pressed.size - before, missed: [...missed], found: [...found].filter(name => pressed.has(name)) };
};

// What each walk must have pressed, or it did not get where it should: everybody, then Staff, and an admin also what is not for Staff
const TABS = ['general', 'details', 'cost', 'maintenance', 'jobs'].map(tab => `view-tab-${tab}-btn`);
const REACHED = {
  'scan window': [['doManualSearch()', 'resetScanner()', 'closeModal()', 'scanBtn', 'scanStopBtn', 'lookupById(#)'], ['btn-checkout', 'doCheckin(#,false)', 'btn-consume', 'scan-list-btn', 'choose|Choose in the list'], ['doMarkLost(#)', 'btn-restock', 'btn-quick-add']],
  Terminal: [[], ['term-checkout-btn', 'termCheckin(#,false)', 'termKitCheckout()', 'termKitCheckin(#)', 'term-consume-btn', 'term-list-btn', 'termPick(#)'], ['term-restock-btn']],
  'item window': [TABS, ['Check Out', 'handleCheckIn(#, false)', 'handleKitCheckin(#)', 'Consume stock', 'Remove S/N RB-FREE'], ['btn-switch-edit', 'handleMaintenanceOut()', 'view-tab-audit-btn']],
  'item beside the list': [['btn-item-beside', 'btn-item-wide', ...TABS], ['Check Out'], ['btn-delete-item']],
  clients: [['Search', 'BA Beispiel AG', 'MG Muster GmbH', 'PP Praxis Dr. Probe', 'SD Stadtwerke Demo', 'show|Everything #', 'show|Checked out #', 'show|Returned #', 'show|Lost #'], [], ['openClientEdit(null)', 'view-edit-btn', 'view-delete-btn']],
  overview: [['openItemModal(#)', 'avail-next', 'avail-prev', 'co-pg-next', 'co-pg-prev'], ['note|Notes', 'book|Check In', 'lookupById(#)'], ['service|Send Out', 'refill|Refill']],
  'field at the top': [['quickScan()', 'view-tab-general-btn'], ['scanSeveralNow()'], ['Add Item']] };
// What Staff may not do and an admin finds there: the walk would have seen it
const CAUGHT = {
  'scan window': ['/api/inventory/restock', '/api/inventory/lost', '/api/inventory/found', '/api/inventory/quick-add', 'link /Inventory/Edit'], Terminal: ['/api/inventory/restock'],
  'item window': ['/api/inventory/lost', '/api/inventory/writeoff', '/api/inventory/found', '/api/inventory/restock', '/api/inventory/kit/lost', '/api/inventory/maintenance/out', '/audit ('],
  'item beside the list': ['/api/inventory/delete'], clients: ['POST /api/clients', 'DELETE /api/clients/'], overview: ['link /Reports "View report"'], 'field at the top': ['link /Reports'] };

const walked = {};
await Promise.all([['Viewer', 'roleviewer'], ['Staff', 'rolestaff'], ['Admin', 'testadmin']].map(async ([role, name], rank) => {
  const p = await as(name), pressed = new Set();
  for (const place of PLACES) {
    const what = place[0], who = `${role}, ${what}: `;
    if (role === 'Viewer' && what === 'Terminal') { await p.goto('/Terminal'); ok(new URL(p.url()).pathname === '/', 'Viewer: the address of the Terminal leads to the overview', p.url()); continue; }
    const w = walked[`${role} ${what}`] = await walk(p, role, place, pressed, role === 'Admin' ? 'Staff' : role), refused = w.refused.join(' | ');
    const absent = REACHED[what].slice(0, rank + 1).flat().filter(button => !w.found.includes(button));
    ok(!w.missed.length && !absent.length, `${who}every button was reached and pressed (${w.pressed} new)`, [...absent.map(button => 'never seen: ' + button), ...w.missed.map(way => 'gone: ' + way)].join(' | '));
    if (role === 'Admin') { const unseen = CAUGHT[what].filter(route => !refused.includes(route)); ok(!unseen.length, `${who}the walk finds what Staff may not do`, unseen.join(', ')); }
    else ok(!w.refused.length, `${who}no button or link leads to something the role may not use`, refused);
  }
  await p.context().close();
}));
const books = (key, ...routes) => routes.every(route => walked[key].booked.includes('/api/inventory/' + route));
ok(books('Staff scan window', 'checkout', 'checkin', 'consume') && walked['Staff scan window'].booked.includes('/api/scan/move'), 'Staff still book in the scan window', walked['Staff scan window'].booked);
ok(books('Staff Terminal', 'checkout', 'checkin', 'consume', 'kit/checkout', 'kit/checkin'), 'and on the Terminal', walked['Staff Terminal'].booked);
ok(books('Staff item window', 'checkout', 'checkin', 'consume', 'kit/checkin'), 'and in the item window', walked['Staff item window'].booked);
const byViewer = Object.entries(walked).filter(([key]) => key.startsWith('Viewer')).flatMap(([, w]) => w.booked);
ok(!byViewer.length, 'no button of a Viewer books anything', byViewer);

// What is there to read, and the way to the Terminal: on a computer and on a phone
for (const [size, viewport] of [['computer', { width: 1280, height: 900 }], ['phone', { width: 390, height: 800 }]]) for (const [role, name] of [['Staff', 'rolestaff'], ['Viewer', 'roleviewer']]) {
  const p = await as(name, { viewport }), who = `${role}, ${size}: `, seen = selector => p.locator(selector).filter({ visible: true }).count();
  const texts = async () => (await p.locator('#scannerModal').innerText()).replace(/\s+/g, ' '), shot = what => p.screenshot({ path: `${shots}${role}-${size}-${what}.png` });
  await inScan('NO-SUCH-CODE')(p); let text = await texts();
  ok(text.includes('No item found.') && !text.includes('Add Item'), who + 'nothing found, and only that is said', text); await shot('nothing');
  await inScan('TL-CABLE')(p); text = await texts();
  ok(!text.includes('Mark Lost') && text.includes('Anna Berger') && await seen('#item-edit-link') === 0 && await seen('#btn-checkout') === (role === 'Staff' ? 1 : 0) && text.includes('Check In') === (role === 'Staff'), who + 'a reusable item in the scan window', text); await shot('reusable');
  await inScan('PC-6A-3')(p); text = await texts();
  ok(!text.includes('Refill') && text.includes('In Stock') && await seen('#btn-consume') === (role === 'Staff' ? 1 : 0), who + 'a consumable in the scan window', text); await shot('consumable');
  await inWindow(meter)(p); await p.click('#view-tab-maintenance-btn'); await p.locator('#modal-maintenance-actions p').waitFor();
  ok(await seen('#modal-maintenance-actions button') === 0, who + 'the maintenance is only read'); await shot('item');
  // The own password: every role has the form on My Account, and its route lets the role in
  await p.goto('/Account'); const own = p.locator('form[action="/Account?handler=ChangePassword"]');
  ok(await own.isVisible() && await p.locator('main a[href^="/Settings"]').count() === 0, who + 'the form of the own password'); await shot('account');
  for (const field of await own.locator('input[type=password]').all()) await field.fill('Held-Back-1');
  const [held] = await Promise.all([p.waitForNavigation({ timeout: WAIT_MS }), own.locator('button[type=submit]').click()]), sent = held.request();
  ok(sent.method() === 'POST' && sent.url() === base + '/Account?handler=ChangePassword' && !!routeOf('POST', '/Account') && mayUse(role, 'POST', '/Account'), who + 'and may press its button', `${sent.method()} ${sent.url()}`);
  await p.goto('/');
  if (size === 'phone') { await p.click('#phone-bar [data-bs-target="#menuModal"]'); await p.locator('#menuModal.show').waitFor(); await shot('menu'); }
  const link = p.locator(`${size === 'phone' ? '#menuModal' : '#topnav'} a[href="/Terminal"]`).filter({ visible: true });
  ok(await link.count() === (role === 'Staff' ? 1 : 0), who + (role === 'Staff' ? 'a link leads to the Terminal' : 'no link to the Terminal'));
  if (role === 'Staff') { await link.click(); await p.locator('#term-search-input').waitFor(); ok(new URL(p.url()).pathname === '/Terminal', who + 'and opens it'); await atTerminal('PC-6A-3')(p); await p.locator('#term-consumable').waitFor(); await shot('terminal'); }
  await p.context().close();
}
ok(!errors.length, 'no script errors', errors.join(' | '));
await browser.close(); summary();
