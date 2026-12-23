// t-scan-window.mjs <port>: "Scan several" in the scan window (#68): scans typed into "Where to" by a barcode scanner, also
// with slow first keys and while a customer number is being looked up, and the camera with a replaced barcode detector.
import { ok, out, summary, launch, open, watchCalls } from './lib.mjs';
import { port, db, hold, ntfy, sendKeys, settled, until } from './n7/common.mjs';
db("update Clients set Number='B-200' where Id=2");
const name = id => db("select trim(coalesce(FirstName,'')||' '||coalesce(LastName,'')) n from Clients where Id=?", id)[0].n;
const first = await open(port), state = await first.context.storageState(); await first.browser.close();
const b = await launch('chromium', { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const ctx = await b.newContext({ baseURL: `http://localhost:${port}`, storageState: state, locale: 'en-US', viewport: { width: 900, height: 1200 } });
await watchCalls(ctx);
await ctx.addInitScript(() => {
  // The pictures of the camera: __show(n) gives the codes of the n-th picture since it was set
  window.__show = () => []; let last = null, n = 0;
  window.BarcodeDetector = class { static async getSupportedFormats() { return ['ean_13', 'code_128', 'qr_code']; }
    async detect() { if (last !== __show) { last = __show; n = 0; } return __show(n++).map(([rawValue, format = 'code_128']) => ({ rawValue, format })); } };
});
const p = await ctx.newPage(), errors = []; p.on('pageerror', e => errors.push(e.message));
const LIST = '#scan-list-box', WHO = LIST + ' .position-relative > input[type=text]', ALERT = '#scanner-action-alert';
const done = () => settled(p, { text: ALERT }), who = () => p.inputValue(WHO), rows = () => p.locator(LIST + ' [data-i]').count();
const has = text => p.locator(LIST + ' [data-i]', { hasText: text }).count();
// A fresh list: the page again, the scan window, "Scan several"
const fresh = async () => {
  await p.goto('/'); await p.evaluate(() => { onbeforeunload = null; bootstrap.Modal.getOrCreateInstance(document.getElementById('scannerModal')).show(); });
  await p.waitForFunction(() => document.querySelector('#scannerModal.show') && !document.querySelector('.modal-backdrop:not(.show)')); await p.click('#scan-list-btn'); await done();
};
p.on('dialog', d => d.accept());
// A scan into "Where to": gaps between its first keys in ms, 8 between the others; at: its first key
const keys = (code, slow = [], at = Date.now()) => [...code, 'Enter'].map((key, i) => [key, at += i ? slow[i - 1] ?? 8 : 0]);
const into = async list => { await p.focus(WHO); await sendKeys(p, list); return done(); };
const muster = name(1), second = name(2);

await fresh();
await into(keys('K-100')); ok(await who() === muster, 'a customer number scanned into "Where to" picks the client', await who());
// (1) B-200 is answered while the scanner types SFP-1G-LX: its keys are those of a scan, B-200 picks its client. The keys carry
// times 20 s ahead, so that the page finds itself in the middle of the scan when the answer comes, however slow the machine is.
const answer = await hold(p, '**/api/scan?code=B-200*');
await into2(keys('B-200')); await answer.come;
const scan = keys('SFP-1G-LX', [], Date.now() + 20000);
await p.focus(WHO); await sendKeys(p, scan.slice(0, 5));
answer.go(); await done(); await answer.off();
ok(!await p.locator(ALERT).isVisible(), 'the answer in the middle of the scan is not dropped', await done());
await sendKeys(p, scan.slice(5));
await until(async () => await rows() === 1 && await who() === second);
ok(await who() === second && await has('SFP 1G LX') === 1 && !await done(), 'after the scan: the client of the answer, and the item', await who() + ' | ' + await done());
async function into2(list) { await p.focus(WHO); await sendKeys(p, list); }

// (4) The first keys come slowly
await into(keys('PSU-800', [60, 70])); await until(async () => await rows() === 2);
ok(await who() === second && await rows() === 2, 'slow first keys: "Where to" keeps the client, the item is in the list', await who());
// The same with the text selected, as after the Tab key: the first key replaces it
const pieces = () => p.locator(LIST + ' [data-i]', { hasText: 'PSU' }).locator('[data-qty]').inputValue();
await p.locator(WHO).selectText(); await sendKeys(p, keys('PSU-800', [60]));
await until(async () => await pieces() === '2' && await who() === second);
ok(await who() === second && await pieces() === '2' && !await done(), 'slow first keys over the selected client: it is there again', await who() + ' | ' + await done());
await fresh();
await into(keys('K-100')); await p.fill(WHO, '');    // the client picked, then typed over
await into2([['E', Date.now()], ['v', Date.now() + 120], ['a', Date.now() + 250], ...keys('PSU-800', [], Date.now() + 330)]);
await until(async () => await rows() === 1);
ok(await who() === 'Eva' && await rows() === 1, 'a name typed by hand just before a scan stays whole', await who());
ok((await p.innerText(LIST + ' [data-act=send]')).trim() === 'Check out 1 to Eva', 'the button says so', await p.innerText(LIST + ' [data-act=send]'));
await p.click('#scan-list-btn');
const bar = await p.innerText('#scan-for');
ok(bar.includes('Pick a client first') && !bar.includes(muster), 'the client typed over is let go of', bar);

// (3) The label held for more than 0.8 s, then a serial number sticker beside it, reported in turns
await fresh();
const show = f => p.evaluate(`window.__show = ${f}`), asked = code => p.waitForResponse(r => r.url().includes('code=' + code));
let counted = asked('PSU-800'); await show(() => [['PSU-800']]); await p.click('#scanBtn'); await counted;
await p.waitForTimeout(1000);    // held
counted = asked('SN-4711'); await show(n => [[n % 2 ? 'PSU-800' : 'SN-4711']]); await counted; await done();
await p.waitForTimeout(1200);    // to see that nothing is said in it
ok(!await p.locator(ALERT).isVisible() && await rows() === 1, 'a sticker reported in turns with the label: nothing is said', await done());
// Another box after it, its label unknown: named
await show(() => [['XX-99']]);
ok(await until(async () => await done() === 'XX-99: No item found.'), 'a second box after the label is named', await done());
ok((await p.getAttribute(ALERT, 'class')).includes('alert-danger'), 'alone it is red');

// (2) and (5): the ITF-14 of a carton in the picture with its label, then an unknown code
await show(() => []); await p.click('#scan-list-btn'); await p.click('#scan-list-btn'); await done();
counted = asked('15901234123454'); await show(() => [['PSU-800'], ['15901234123454', 'itf']]); await counted;
const quiet = "15901234123454: Unknown maker's code, not counted.";
ok(await until(async () => await done() === quiet), 'the ITF-14 of a carton beside its label gets the quiet line', await done());
await show(() => []); await into(keys('XX-55'));
await until(async () => (await done()).includes('XX-55'));
const red = p.locator(ALERT + ' .bg-danger-subtle');
ok((await p.getAttribute(ALERT, 'class')).includes('alert-info') && await red.count() === 1 && await red.innerText() === 'XX-55: No item found.' && (await done()).includes(quiet),
  'an unknown code after it: only its line is red', await done());
await p.screenshot({ path: out(port) + 'scan-window-lines.png' });
ok(!errors.length, 'no script errors', errors.join(' | '));
ntfy.close(); await b.close(); summary();
