// t-pwab-noanswer.mjs <appPort> [proxyPort] [dbPath]: a booking whose answer is lost on the way back.
// Based on the security review's t-sec.mjs: a TCP proxy forwards the request but never returns its answer.
// The server books it, so the message must not say "not sent", and the item is shown as it is now.
import net from 'net';
import { execFileSync } from 'child_process';
import { open } from './lib.mjs';

// Defaults for suite.sh: a free port for the proxy (the system picks it), the database of the demo data.
const [appPort, wantPort, db] = (([a, p, d]) => [+a, +p || 0, d || new URL(`./.data/${a}/inventory-dev.db`, import.meta.url).pathname])(process.argv.slice(2));
const sql = q => execFileSync('python3', ['-c', 'import sqlite3,sys;d=sqlite3.connect(sys.argv[1]);print(d.execute(sys.argv[2]).fetchone()[0])', db, q]).toString().trim();
let failures = 0;
const check = (ok, what, extra = '') => { console.log(`${ok ? '  ok' : 'FAIL'} ${what}${extra ? ' — ' + extra : ''}`); if (!ok) { failures++; process.exitCode = 1; } };
const NO_ANSWER = 'Keine Antwort vom Server. Möglicherweise wurde trotzdem gespeichert. Vor einem neuen Versuch prüfen.';

let dropMark = null, dropped = 0;
const proxy = net.createServer(c => {
  const s = net.connect(appPort, '127.0.0.1');
  let drop = false;
  c.on('data', d => { if (dropMark && d.toString('latin1').includes(dropMark)) drop = true; s.write(d); });
  s.on('data', d => { if (drop) { dropped++; c.write('\0\0\0garbage\r\n\r\n'); setTimeout(() => { c.destroy(); s.destroy(); }, 50); } else c.write(d); });
  c.on('error', () => s.destroy()); s.on('error', () => c.destroy());
  c.on('close', () => s.end()); s.on('close', () => c.end());
});
await new Promise(r => proxy.listen(wantPort, '127.0.0.1', r));
const proxyPort = proxy.address().port;

const { browser, page } = await open(proxyPort, { locale: 'de-DE' });
const errors = []; page.on('pageerror', e => errors.push(e.message));
try {
  // 1. The reviewer's call: apiSend of a checkout.
  await page.goto('/');
  let before = +sql('select count(*) from CheckoutRecords where InventoryItemId=14');
  dropMark = 'POST /api/inventory/checkout';
  const msg = await page.evaluate(() => apiSend('/api/inventory/checkout',
    { itemId: 14, checkedOutBy: 'Review Test', clientId: null, quantity: 1, notes: null, jobNumber: null }).then(() => 'ok', m => String(m)));
  dropMark = null;
  await page.waitForTimeout(500);
  const added = +sql('select count(*) from CheckoutRecords where InventoryItemId=14') - before;
  check(msg === NO_ANSWER && !/Nicht gesendet/.test(msg), 'apiSend without an answer: "no answer, may have been saved"', `${msg} | rows added ${added}, dropped ${dropped}`);

  // 2. The Terminal: the message, the item shown as it is now, the typed values kept.
  await page.goto('/Terminal');
  await page.fill('#term-search-input', 'SFP-1G-LX'); await page.press('#term-search-input', 'Enter');
  await page.locator('#term-client-input').waitFor({ state: 'visible' });
  const id = await page.evaluate(() => fetch('/api/inventory/search?q=SFP-1G-LX').then(r => r.json()).then(f => f[0].id));
  const shownBefore = await page.locator('#term-active-list > *').count();
  before = +sql(`select count(*) from CheckoutRecords where InventoryItemId=${id}`);
  await page.fill('#term-client-input', 'Max Probe'); await page.keyboard.press('Escape');
  await page.fill('#term-co-qty', '1'); await page.fill('#term-co-job', 'A-77');
  dropMark = 'POST /api/inventory/checkout';
  await page.click('#term-checkout-btn');
  await page.locator('#term-alert.alert-danger').waitFor();
  dropMark = null;
  await page.waitForTimeout(1500);
  const t = await page.evaluate(() => ({ alert: document.getElementById('term-alert').textContent, name: document.getElementById('term-client-input').value,
    job: document.getElementById('term-co-job').value, listed: document.querySelectorAll('#term-active-list > *').length, button: document.getElementById('term-checkout-btn').disabled }));
  const booked = +sql(`select count(*) from CheckoutRecords where InventoryItemId=${id}`) - before;
  check(t.alert === NO_ANSWER && booked === 1 && t.listed === shownBefore + 1 && t.name === 'Max Probe' && t.job === 'A-77' && !t.button,
    'Terminal without an answer: the message, the checkout it made is shown at once, typed values kept', JSON.stringify({ ...t, shownBefore, booked }));

  // 3. The scanner of the app: the same.
  await page.goto('/');
  await page.evaluate(() => openScannerModal('SFP-1G-LX'));
  await page.locator('#checkout-client-input').waitFor({ state: 'visible' });
  const listBefore = await page.locator('#checkout-list > *').count();
  before = +sql(`select count(*) from CheckoutRecords where InventoryItemId=${id}`);
  await page.fill('#checkout-client-input', 'Erika Muster'); await page.keyboard.press('Escape').catch(() => {});
  await page.fill('#action-notes', 'Halle 3');
  dropMark = 'POST /api/inventory/checkout';
  await page.click('#btn-checkout');
  await page.locator('#scanner-action-alert.alert-danger').waitFor();
  dropMark = null;
  await page.waitForTimeout(1500);
  const s = await page.evaluate(() => ({ alert: document.getElementById('scanner-action-alert').textContent, name: document.getElementById('checkout-client-input').value,
    notes: document.getElementById('action-notes').value, listed: document.querySelectorAll('#checkout-list > *').length }));
  const booked2 = +sql(`select count(*) from CheckoutRecords where InventoryItemId=${id}`) - before;
  check(s.alert === NO_ANSWER && booked2 === 1 && s.listed === listBefore + 1 && s.notes === 'Halle 3',
    'scanner without an answer: the message, the checkout it made is shown at once, typed values kept', JSON.stringify({ ...s, listBefore, booked2 }));
  check(errors.length === 0, 'no script errors', errors.slice(0, 3).join(' | '));
} finally {
  await browser.close(); proxy.close();
}
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
