// t-roles.mjs <port>: what each role may do (#25, #47). One user per role with the test admin's password (made here),
// the public view on, a long item name. The tunnel API answers 403 for every role but Admin; a Viewer gets 403 for a
// checkout, Manager and Staff get the quantity refused; every role can open the client list. Then, as Admin: the refusal
// messages of the item page, a return keeps the old note, a kit that is out cannot be deleted, the Terminal's maintenance
// warnings, and no sideways scrolling at 390 px.
import { open, ok, summary, PASS, out, settled, watchCalls } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2];
const db = (sql, ...a) => { const d = new DatabaseSync(new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname, { timeout: 20000 });
  try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const users = [['mia-manager-with-a-long-name', 1, 'Manager'], ['vic', 2, 'Viewer'], ['sam', 3, 'Staff']];
for (const [n, r] of users) if (!db('select 1 from Users where Username=?', n).length)
  db("insert into Users(Username,FirstName,LastName,Email,PasswordHash,Role,IsActive,CreatedAt) select ?,?,?,?,PasswordHash,?,1,CreatedAt from Users where Id=1",
    n, n.split('-')[0][0].toUpperCase() + n.split('-')[0].slice(1), "O'Neil", n + '@example.test', r);
db("insert or replace into AppSettings(Key,Value,UpdatedAt) values('public.view.enabled','true','2026-01-01 00:00:00')");
db('update InventoryItems set IsPublic=1');
db("update InventoryItems set Name='A very long item name that does not fit on a phone screen at all' where Id=2");
const { browser, page } = await open(port, { locale: 'de-DE', onContext: watchCalls }); page.on('dialog', d => d.accept());
const errs = []; page.on('pageerror', e => errs.push(e.message));
const tun = ['status', 'start-quick', 'start-named', 'start-localtunnel', 'start-serveo', 'generate-serveo-key', 'regenerate-serveo-key', 'stop'];
const login = async n => {
  const c = await browser.newContext({ baseURL: 'http://localhost:' + port, locale: 'de-DE' }); const p = await c.newPage();
  await p.goto('/Auth/Login'); await p.locator('input[type=text],input:not([type])').first().fill(n); await p.locator('input[type=password]').first().fill(PASS);
  await Promise.all([p.waitForNavigation(), p.locator('input[type=password]').first().press('Enter')]); return p;
};
for (const [n, , role] of users) {
  const p = await login(n); await p.goto('/');
  const tunnel = await p.evaluate(async tun => { const o = []; for (const t of tun) o.push((await fetch('/api/tunnel/' + t,
    { method: t === 'status' ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json' }, body: t === 'status' ? undefined : '{}' })).status); return o; }, tun);
  ok(tunnel.every(s => s === 403), role + ': tunnel API 403 for all ' + tun.length + ' calls', tunnel.join());
  const checkout = await p.evaluate(async () => { const x = await fetch('/api/inventory/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ itemId: 1, checkedOutBy: '', quantity: 99999 }) }); return x.status + ' ' + await x.text(); });
  if (role === 'Viewer') ok(checkout.startsWith('403'), 'Viewer: checkout 403', checkout);
  else ok(checkout.startsWith('400') && checkout.includes('99999'), role + ': checkout allowed, the quantity refused', checkout);
  await p.goto('/Clients'); ok(new URL(p.url()).pathname === '/Clients', role + ': client list opens', p.url());
  await p.context().close();
}
// the refusals of the item page say why
await page.goto('/Inventory');
const msg = await page.evaluate(async () => [
  await bookItem('checkout', { itemId: 1, checkedOutBy: 'x', quantity: 9999, notes: '' }), await bookItem('restock', { itemId: 1, quantity: -5, notes: '' }),
  await bookItem('consume', { itemId: 999999, quantity: 1, notes: '' }), await bookItem('checkin', { recordId: 99999, notes: '' }),
  await bookItem('found', { recordId: 1, notes: '' }), await bookItem('lost', { recordId: 99999, notes: '' })]);
ok(msg.every(m => m && m.success === false && m.error), 'item page: six wrong requests refused, each with a reason', msg.map(m => m?.error).join(' | '));
// an item returned without typing a note keeps the note it went out with (#65 step 10a)
const item = db('select Id id from InventoryItems where ItemType=1 and Quantity-CheckedOutCount-LostCount-OutForMaintenanceCount>=1 limit 1')[0].id;
const out1 = await page.evaluate(id => bookItem('checkout', { itemId: id, checkedOutBy: 'Sam', quantity: 1, notes: 'Koffer mit Schramme', jobNumber: '' }), item);
const rec = db('select max(Id) id from CheckoutRecords')[0].id;
await page.goto('/Inventory?open=' + item); const giveBack = page.locator(`button[onclick^="handleCheckIn(${rec},"]`);
await giveBack.click(); await giveBack.waitFor({ state: 'detached', timeout: 20000 }).catch(() => {}); // gone once booked and shown
const back = db('select Notes, JobNumber, CheckedInAt from CheckoutRecords where Id=?', rec)[0];
ok(out1.success && back.CheckedInAt && back.Notes === 'Koffer mit Schramme' && back.JobNumber === null, 'returned without a new note: the old one stays', JSON.stringify(back));
// a kit that is out cannot be deleted, one that is in can
const kits = db('select i.Id id, i.Name name, exists(select 1 from KitCheckouts k where k.KitItemId=i.Id and k.CheckedInAt is null) out from InventoryItems i where i.ItemType=2');
for (const k of kits) {
  await page.goto('/Inventory'); await page.evaluate(id => confirmDelete({ dataset: { itemId: id, itemName: 'x' } }), k.id); await page.waitForTimeout(500);
  await Promise.all([page.waitForNavigation(), page.locator('#deleteModal button[type=submit]').click()]);
  const gone = !db('select 1 from InventoryItems where Id=?', k.id).length, why = page.url().includes('importResult=error') ? await page.locator('.alert-danger').first().innerText() : '';
  ok(k.out ? !gone && !!why : gone, k.name + (k.out ? ': is out, delete refused with a reason' : ': is in, deleted'), why);
}
// the Terminal warns for maintenance that is overdue, due within 14 days, or away, and not for the others
await page.goto('/Terminal');
const list = await page.evaluate(async () => { const o = []; for (let i = 1; i < 60; i++) { const s = await (await fetch('/api/inventory/status/' + i)).text();
  if (!s) continue; const j = JSON.parse(s); if (j.nextMaintenanceDue || j.maintenanceOut) o.push([j.id, j.nextMaintenanceDue, j.maintenanceOut]); } return o; });
const today = new Date(); today.setHours(0, 0, 0, 0);
for (const [id, due, away] of list) {
  await page.evaluate(id => termPick(id), id); await settled(page);
  const days = due ? Math.round((new Date(due + 'T00:00:00') - today) / 864e5) : null, want = away || (days !== null && days <= 14);
  const seen = await page.locator('#term-maintenance-warning').isVisible(), text = seen ? (await page.locator('#term-maintenance-warning').innerText()).trim() : '';
  ok(seen === want, `maintenance item ${id} (${away ? 'away' : 'due in ' + days + ' days'}): warning ${want ? 'shown' : 'not shown'}`, text);
}
ok(list.length >= 4, 'the demo data has items with maintenance', list.length);
for (const u of ['/public', '/Settings?tab=users']) {
  await page.setViewportSize({ width: 390, height: 800 }); await page.goto(u); await page.waitForTimeout(400);
  const w = await page.evaluate(() => [document.documentElement.scrollWidth, ...[...document.querySelectorAll('.table-responsive')].map(t => t.scrollWidth - t.clientWidth)]);
  ok(w[0] <= 390, u + ': no sideways scrolling at 390 px (tables scroll inside)', w.join());
  await page.screenshot({ path: out(port) + 'shot2-' + u.replace(/\W/g, '') + '.png' });
}
ok(!errs.length, 'no script errors', errs.join(' | '));
await browser.close(); summary();
