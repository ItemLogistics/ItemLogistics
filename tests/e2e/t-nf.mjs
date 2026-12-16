// t-nf.mjs <port>: the scan window shows an item; the scanner types an unknown code while the "Check out" button has the
// focus: the code goes into the code field, and "not found" leaves nothing of the item before (no edit link, no stock
// badge, no picture, no warning).
import { open, ok, summary, out } from './lib.mjs';
const { browser, page } = await open(+process.argv[2], { locale: 'de-DE' });
const errs = []; page.on('pageerror', e => errs.push(e.message));
await page.goto('/'); await page.evaluate(() => openScannerModal('SFP-1G-LX')); await page.waitForTimeout(900);
await page.locator('#btn-checkout').focus();
const shown = id => page.evaluate(id => { const e = document.getElementById(id); return !!e && e.offsetParent !== null; }, id);
const name = () => page.textContent('#item-name');
ok((await name()) === 'SFP 1G LX' && await shown('item-edit-link') && !await shown('not-found'), 'the item is shown, with its edit link', await name());
await page.keyboard.type('GIBTSNICHT', { delay: 8 });
const field = await page.evaluate(() => [document.getElementById('modal-manual-sku').value, document.activeElement.id]);
ok(field[0] === 'GIBTSNICHT' && field[1] === 'modal-manual-sku', 'the typed code goes into the code field', field);
await page.keyboard.press('Enter'); await page.waitForTimeout(900);
ok(await shown('not-found'), 'not found is shown', await name());
const left = [];
for (const id of ['item-edit-link', 'item-stock-badge', 'item-image-container', 'scan-warning']) if (await shown(id)) left.push(id);
ok(!left.length && (await name()) !== 'SFP 1G LX', 'nothing left of the item before', left.join() + ' ' + await name());
ok(!errs.length, 'no script errors', errs.join(' | '));
await page.screenshot({ path: out(process.argv[2]) + 'shot-nf.png' }); await browser.close(); summary();
