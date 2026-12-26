// t-cam.mjs <port>: camera scans need three equal reads (#33). A real browser with a fake camera; the barcode detector is
// replaced: it misreads the first picture (TL-CABLE), then reads SFP-1G-LX. On the Terminal and in the scan window the
// item is SFP-1G-LX after four pictures, the misread is never looked up, the camera is off afterwards.
import { open, ok, summary, launch, watchCalls, settled, until } from './lib.mjs';
const port = process.argv[2];
const first = await open(port); const state = await first.context.storageState(); await first.browser.close();
const b = await launch('chromium', { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const ctx = await b.newContext({ baseURL: `http://localhost:${port}`, storageState: state, viewport: { width: 800, height: 1200 }, hasTouch: true, isMobile: true });
await watchCalls(ctx); await ctx.addInitScript(() => {
  window.__n = 0;
  window.BarcodeDetector = class { static async getSupportedFormats() { return ['ean_13', 'code_128', 'qr_code']; }
    async detect(v) { window.__n++; return [{ rawValue: window.__n === 1 ? 'TL-CABLE' : 'SFP-1G-LX' }]; } };
});
const p = await ctx.newPage(); const errors = []; p.on('pageerror', e => errors.push(e.message));
const misread = []; p.on('request', r => r.url().includes('TL-CABLE') && misread.push(r.url()));
const cameraOff = () => p.evaluate(() => ![...document.querySelectorAll('video')].some(v => v.srcObject));
// The camera has read enough and is off: the code is looked up in that same moment, and settled waits for the item
const read = async () => { await until(async () => await p.evaluate(() => __n >= 4) && await cameraOff()); await settled(p); };
await p.goto('/Terminal'); const t0 = Date.now(); await p.evaluate(() => termStartScan());
await read();
const n1 = await p.evaluate(() => __n);
ok((await p.textContent('#term-item-name')) === 'SFP 1G LX' && n1 === 4, 'Terminal: the item after one misread and three equal reads',
  (await p.textContent('#term-item-name')) + ', ' + n1 + ' pictures, ' + (Date.now() - t0) + ' ms');
ok(await cameraOff(), 'Terminal: camera off afterwards');
console.log('     focus:', await p.evaluate(() => document.activeElement.tagName));
await p.goto('/'); await p.evaluate(() => bootstrap.Modal.getOrCreateInstance(document.getElementById('scannerModal')).show());
await p.locator('#scannerModal.show').waitFor();
await p.evaluate(() => { window.__n = 0; });
await p.click('#scanBtn');    // the camera, not "Scan several" (#8)
await read();
const n2 = await p.evaluate(() => __n), name = (await p.textContent('#item-name'))?.trim();
ok(name === 'SFP 1G LX' && n2 === 4, 'scan window: the item after one misread and three equal reads', name + ', ' + n2 + ' pictures');
ok(await cameraOff(), 'scan window: camera off afterwards');
ok(!misread.length, 'the misread code was never looked up', misread.join(' '));
ok(!errors.length, 'no script errors', errors.join(' | '));
await b.close(); summary();
