// scan-view-pages.mjs: the scan window and the Terminal with the scan views (#462), for t-scan-views.mjs, t-scan-views-more.mjs, t-scan-views-in.mjs and t-scan-views-review.mjs.
// begin(port): the browser, signed in as an administrator, a shelf, a check place and two clients (Miller V-100, Huber V-200), and what these tests ask of a page.
import { open, ok, until, settled, watchCalls, watchToasts, addUsers, signIn, apiPost, out, holds, shutWindow } from './lib.mjs'; import { openDb } from './db.mjs';
export const flat = text => text.replace(/\s+/g, ' ').trim(), label = id => 'LOC' + String(id).padStart(5, '0'), AT = '2026-01-01 00:00:00';

// A scanner with the cursor nowhere. Two scans are 200 ms apart, or the page takes them for one (sendScansTo, site.js)
export const key = async (p, c) => { await p.evaluate(() => { document.activeElement?.blur(); return new Promise(next => setTimeout(next, 220)); }); await p.keyboard.type(c); await p.keyboard.press('Enter'); };
export const shown = (p, how) => p.evaluate(how => new Promise(done => { const el = document.getElementById('scannerModal'); if (el.classList.contains('show')) { done(); return; } el.addEventListener('shown.bs.modal', () => done(), { once: true }); if (how === 'several') scanSeveralNow(); else if (how === 'tap') quickScan(); else openScannerModal(how); }), how);
// Its event "hidden" comes once the grey behind it is gone, and ends what is looked up: before that nothing opens it again
export const shut = async p => { await shutWindow(p, 'scannerModal'); await until(() => p.evaluate(() => !document.querySelector('.modal-backdrop'))); };
export const card = (p, name) => until(async () => await p.locator('#item-name').isVisible() && await p.locator('#item-name').innerText() === name);
export const list = w => w.l.locator('[data-act=send]').isVisible();
/** The view this device remembers: what it is, and another one or none (null) */
export const kept = p => p.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('it-scan-view-')).map(([, v]) => JSON.parse(v).view));
export const keep = (p, view) => p.evaluate(view => { for (const k of Object.keys(localStorage)) if (k.startsWith('it-scan-view-')) { if (view === null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify({ view })); } }, view);

/** For a phone with a camera: the page reads what __show() gives, picture by picture. */
export const asCamera = context => context.addInitScript(() => { window.__show = () => []; window.__seen = 0;
  // The clock goes on with the pictures: a computer that stands still between two of them does not look like a label that was taken away
  let first = 0, pictures = 0; const now = Date.now; Date.now = () => (pictures ? first + 100 * pictures : now());
  window.BarcodeDetector = class { static async getSupportedFormats() { return ['code_128']; } async detect() { first ||= now(); pictures++; window.__seen++; return __show().map(rawValue => ({ rawValue, format: 'code_128' })); } }; });

export async function begin(port) {
  const shots = out(port), base = `http://localhost:${port}`, errors = [], sent = [];
  const db = (sql, ...a) => { const d = openDb(new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
  const turn = (on, module = 'scan-views') => db('insert or replace into AppSettings (Key, Value, UpdatedAt) values (?, ?, ?)', `module.${module}.enabled`, String(on), AT);
  const add = (name, sku, quantity, type = 1) => { db(`insert into InventoryItems (Name, SKU, ItemType, Quantity, MinimumQuantity, CheckedOutCount, LostCount, OutForMaintenanceCount, Location, LocationRequired, IsPublic, IsMetadataMatched, CreatedByUserId, CreatedAt, UpdatedAt)
    values (?, ?, ?, ?, 0, 0, 0, 0, 'View Shelf', 0, 0, 0, 1, ?, ?)`, name, sku, type, quantity, AT, AT); return db('select Id from InventoryItems where SKU=?', sku)[0].Id; };
  for (const name of ['View Shelf', 'View Check']) db('insert into Locations (Name) values (?)', name);
  const [shelf, check] = ['View Shelf', 'View Check'].map(name => db('select Id from Locations where Name=?', name)[0].Id);
  db('insert into CheckPlaces (LocationId) values (?)', check);
  for (const [number, name] of [['V-100', 'Miller'], ['V-200', 'Huber']]) db('insert into Clients (Number, FirstName, CreatedAt, UpdatedAt) values (?, ?, ?, ?)', number, name, AT, AT);
  const client = Object.fromEntries(db("select Id, FirstName n from Clients where Number like 'V-%'").map(r => [r.n, r.Id]));
  /** Who has how many of an item, "Miller 2" */
  const held = id => db('select CheckedOutBy w, sum(Quantity) q from CheckoutRecords where InventoryItemId=? and CheckedInAt is null group by CheckedOutBy order by 1', id).map(r => `${r.w} ${r.q}`).join(', ');

  const watching = async context => { await watchCalls(context); await watchToasts(context); await holds(context); };
  const watch = p => { p.on('pageerror', e => errors.push(e.message)); p.on('dialog', d => d.accept()); p.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/api/scan/move')) sent.push(r.postDataJSON()); }); return p; };
  const { browser, page } = await open(port, { locale: 'en-US', viewport: { width: 1300, height: 950 }, onContext: watching }); watch(page);
  await addUsers(page, [['viewstaff', 'Staff'], ['viewviewer', 'Viewer']]);
  const post = async (path, body, by = page) => { const r = await apiPost(by, '/api/' + path, body); if (!r.ok()) ok(false, path, await r.text()); return r.json().catch(() => null); };
  const lend = (itemId, who, more = {}, by = page) => post('inventory/checkout', { itemId, checkedOutBy: who, clientId: null, quantity: 1, notes: null, jobNumber: null, ...more }, by);
  const as = async (username, options = {}, by = browser) => {
    const context = await by.newContext({ baseURL: base, locale: 'en-US', viewport: { width: 1300, height: 950 }, ...options }); await watching(context);
    await context.addCookies([{ name: 'inv_session', value: (await signIn(port, false, username)).cookie, url: base }]); return watch(await context.newPage());
  };

  const at = (p, name, root, list, field, said, open) => { const l = p.locator(list), all = async (selector, of = p) => (await of.locator(selector).allInnerTexts()).map(flat); return {
    p, name, open, l, field: p.locator(field), send: l.locator('[data-act=send]'), who: l.locator('input[placeholder^="Name"]').first(), job: l.locator('input[maxlength="50"]'), back: p.locator('#scan-back button'),
    scan: async (...codes) => { for (const c of codes) { await key(p, c); await settled(p); } },
    view: () => p.locator(root).getAttribute('data-scan-view'), rows: async () => (await l.locator('[data-i] .fs-5').allInnerTexts()).map(flat), lines: () => all('[data-line]', l), ask: l.locator('.scan-ask'),
    said: async () => flat(await p.locator(said).innerText()), tile: view => p.locator(`#scan-tiles [data-view=${view}]`), bar: view => p.locator(`#scan-bar .scan-all [data-view=${view}]`),
    empty: async () => { const el = l.locator('[data-act=clear]'); if (await l.locator('[data-i]').count()) await el.click(); for (const x of await l.locator('[data-line-close]').all()) await l.locator('[data-line-close]').first().click(); },
    shot: what => p.screenshot({ path: `${shots}${name}-${what}.png` }) }; };
  const window_ = p => at(p, 'window', '#scannerModal', '#scan-list', '#modal-manual-sku', '#scanner-action-alert', async (how = 'several') => { await p.goto('/Inventory'); await shown(p, how); await settled(p); });
  const terminal = p => at(p, 'terminal', '#term-app', '#term-list', '#term-search-input', '#term-alert', async () => { await p.goto('/Terminal'); await settled(p); });
  return { base, errors, sent, db, turn, add, shelf, check, client, held, watching, watch, browser, page, post, lend, as, window_, terminal };
}
