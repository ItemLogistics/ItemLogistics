// probes/late-release.mjs <port>: a probe, not a test (it prints, it checks nothing). Two open questions of #51 on the
// Terminal and in the scan window, recorded from t-late2.mjs (cases 8t, 8w and 11), where they were only printed.
//   8t, 8w  The user lets go of the picked client while a scanned customer number is still on its way. On master the late
//           answer then picks that client. Picking a client by hand while a scan is on its way wins over the late
//           answer (t-late2.mjs case 8h). 8t goes on: a client typed into the checkout card, then the button. Who is it
//           booked for, the late client in the bar or the typed one?
//   11      A quantity typed fast ("2" and "7" right after each other, then Enter) into the quantity of a consumable,
//           with a client whose customer number is "7": a quantity of 27, or a scan? Then "use". As in t-late2 the field
//           is selected with Ctrl+A first; 11n empties it without a key instead, to tell the two apart.
// Which is right is open. Clients by number: A-100 Muster GmbH, B-200 Beispiel AG, 7 Praxis Dr. Probe, Z-900 Stadtwerke Demo.
import { open } from '../lib.mjs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2]; const F = new URL(`../.data/${port}/inventory-dev.db`, import.meta.url).pathname;
const run = (sql, ...a) => { const d = new DatabaseSync(F, { timeout: 20000 }); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
for (const [id, nr] of [[1, 'A-100'], [2, 'B-200'], [3, '7'], [4, 'Z-900']]) run('update Clients set Number=? where Id=?', nr, id);
run('update InventoryItems set CheckedOutCount=0,LostCount=0,Quantity=40 where ItemType=1'); run('update InventoryItems set Quantity=900 where ItemType=0');
const { browser, context } = await open(port, { locale: 'en-US' });
let page; const w = ms => page.waitForTimeout(ms);
const delay = (pat, ms) => page.route(pat, async r => { await new Promise(d => setTimeout(d, ms)); await r.continue().catch(() => {}); });
const sc = id => async (c, ms = 700) => { await page.fill(id, c); await page.press(id, 'Enter'); await w(ms); };
const S = sc('#term-search-input'), W = sc('#modal-manual-sku');
const T = async s => (await page.locator(s).count()) ? (await page.locator(s).innerText()).replace(/\s+/g, ' ').trim() : '(none)';
const V = async s => (await page.locator(s).count()) ? await page.inputValue(s) : '-';
const client = id => id == null ? 'no client' : run("select trim(coalesce(FirstName,'')||' '||coalesce(LastName,'')) n, Number nr from Clients where Id=?", id).map(c => `${c.n} (${c.nr})`)[0] || 'client ' + id;
const lastC = () => run('select c.Id, i.SKU sku, c.ClientId cid, c.Quantity q from CheckoutRecords c join InventoryItems i on i.Id=c.InventoryItemId order by c.Id desc limit 1')[0];
const lastM = () => run('select m.Id, i.SKU sku, m.ClientId cid, m.Quantity q, m.ChangeType t from StockMovements m join InventoryItems i on i.Id=m.InventoryItemId order by m.Id desc limit 1')[0];
const term = async l => console.log(`      ${l}: bar: ${await T('#term-for')} | item: ${(await page.locator('#term-item-name').textContent()).trim()}` +
  ` | alert: ${await T('#term-alert')} | qty: ${await V('#term-co-qty')} / ${await V('#term-adjust-qty')} | search field: "${await V('#term-search-input')}"`);
const t = async (n, url, f) => {
  page = await context.newPage(); page.on('pageerror', e => console.log('      script error:', e.message)); console.log('== ' + n);
  try { await page.goto(url); await w(400); await f(); } catch (e) { console.log('      stopped:', e.message.split('\n')[0]); }
  await page.close();
};
const openW = async () => { await page.evaluate(() => openScannerModal()); await w(700); };

for (const [n, url] of [['8t', '/Terminal'], ['8w', '/Inventory']]) await t(n, url, async () => {
  if (url === '/Inventory') { await openW(); await W('A-100'); await W('SSD-480-SATA'); } else { await S('A-100'); await S('SSD-480-SATA'); }
  await delay('**/api/scan?code=B-200', 900); if (url === '/Inventory') await W('B-200', 200); else await S('B-200', 200);
  await page.click(url === '/Inventory' ? '#scan-for button' : '#term-for button'); await w(1500);
  console.log('      released while B-200 was on its way, then:', await T(url === '/Inventory' ? '#scan-for' : '#term-for'));
  if (url !== '/Terminal') return;
  await term('after the release');
  const c0 = lastC();
  if (await page.locator('#term-client-input').isVisible()) { await page.fill('#term-client-input', 'Eva'); console.log('      "Eva" typed into the card'); }
  else console.log('      the card asks for no borrower ("Eva" cannot be typed): the late client is picked');
  await page.click('#term-checkout-btn', { timeout: 5000 }); await w(900); const c = lastC();
  await term('button pressed');
  console.log('      booked:', c.Id === c0.Id ? 'nothing' : `${c.q} x ${c.sku} for ${client(c.cid)}`);
});

for (const n of ['11', '11n']) await t(n, '/Terminal', async () => {
  await S('A-100'); await S('CT-200');
  await page.click('#term-adjust-qty');
  if (n === '11') await page.keyboard.press('Control+A'); else await page.fill('#term-adjust-qty', '');
  await page.keyboard.type('2'); await page.keyboard.type('7');
  await term('"2" and "7" typed fast');
  await page.keyboard.press('Enter'); await w(700);
  await term('then Enter');
  const m0 = lastM();
  try { await page.click('#term-consume-btn', { timeout: 5000 }); await w(700); } catch (e) { console.log('      "use" cannot be pressed:', e.message.replace(/\x1b\[[0-9;]*m/g, '').split('\n').map(l => l.trim()).filter(Boolean).slice(-3).join(' / ')); }
  const m = lastM(); await term('then "use"');
  console.log('      booked:', m.Id === m0.Id ? 'nothing' : `${m.t} ${m.q} x ${m.sku} for ${client(m.cid)}`);
});
await browser.close();
