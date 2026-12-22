// The labels of the Barcode Sheet printed by Firefox and read back from the PDF (#14): label printer with 203 and 300 dpi,
// labels and list on A4. Needs zbarimg, pdfinfo and pdftoppm, so it runs by hand: ./suite.sh ../.. <port> t-labels-firefox
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dbFile, launch, ok, out, signIn, summary } from './lib.mjs';
import { openFirefox } from './firefox-print.mjs';

const port = +process.argv[2], O = out(port);
const LONG = 'AB-CDEF-GHIJK-XYZ', UMLAUT = 'MÜLLER-01', A4 = { width: 21, height: 29.7 };
const db = new DatabaseSync(dbFile(port), { timeout: 20000 });
const ids = db.prepare('select Id, SKU from InventoryItems where SKU is not null order by Id limit 6').all();
for (const [index, sku] of [LONG, UMLAUT].entries()) db.prepare('update InventoryItems set SKU = ? where Id = ?').run(sku, ids[index].Id);
db.close();
const three = [LONG, ids[4].SKU, ids[5].SKU];

// The pages of a PDF as pictures, in order
function pictures(file, dpi, ...options) {
  const stem = file.slice(O.length) + '-';
  for (const name of readdirSync(O).filter(name => name.startsWith(stem))) rmSync(O + name);
  execFileSync('pdftoppm', ['-gray', '-r', String(dpi), ...options, file, file]);
  return readdirSync(O).filter(name => name.startsWith(stem)).sort().map(name => O + name);
}
function codes(picture) {
  try { return execFileSync('zbarimg', ['-q', picture], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim().split('\n').filter(Boolean); }
  catch (error) { if (error.status === 4) return []; throw error; } // 4: no code in the picture
}
const scan = (file, dpi) => [...new Set(pictures(file, dpi).flatMap(codes))];
function info(file) {
  const text = execFileSync('pdfinfo', [file]).toString();
  return { pages: +text.match(/Pages:\s+(\d+)/)[1], mm: text.match(/size:\s+([\d.]+) x ([\d.]+)/).slice(1).map(pt => pt / 72 * 25.4) };
}
const sized = ({ mm }, width, height) => Math.abs(mm[0] - width) < 0.4 && Math.abs(mm[1] - height) < 0.4;

// The widths in dots of the bars and gaps in the middle row of a gray picture (PGM), from the first bar to the last
function middleRow(picture) {
  const data = readFileSync(picture), head = data.toString('latin1', 0, 60).match(/^P5\s+(\d+)\s+(\d+)\s+255\s/);
  const width = +head[1], start = head[0].length + Math.floor(+head[2] / 2) * width;
  const runs = [];
  let dark = null;
  for (const value of data.subarray(start, start + width)) {
    if (value < 128 === dark) runs[runs.length - 1]++;
    else { runs.push(1); dark = value < 128; }
  }
  return runs.slice(1, -1);
}

const { cookie } = await signIn(port);
const fx = await openFirefox(port, cookie);
try {
  const set = (id, value) => fx.run(`const field = document.getElementById('${id}'); field.value = '${value}';
    field.dispatchEvent(new Event('change', { bubbles: true })); return field.value;`);
  const value = id => fx.run(`return document.getElementById('${id}').value`);
  const watch = () => fx.run(`window.addEventListener('error', event => { document.documentElement.dataset.errors = event.message; });`);
  const errors = [];
  const collect = async () => errors.push(await fx.run('return document.documentElement.dataset.errors || ""'));
  const print = async (name, page) => { const file = `${O}fx-${name}.pdf`; await fx.pdf(file, page); return file; };

  await fx.go('/Reports?tab=barcodes');
  await watch();
  const cards = await fx.run(`return Array.from(document.querySelectorAll('.barcode-card'), card => card.dataset.skuVal)`);
  ok(three.every(sku => cards.includes(sku)) && cards.includes(UMLAUT), 'signed in, the cards are there', cards.length);
  const shown = () => fx.run(`return !document.getElementById('label-dpi').parentElement.classList.contains('d-none')`);
  ok(!await shown(), 'list: no resolution');

  // Label printer, three cards ticked
  await set('label-paper', 'printer');
  ok(await shown() && await value('label-dpi') === '203', 'label printer: the resolution is there, 203 dpi at first');
  ok(await value('label-width') === '62' && await value('label-height') === '29', 'default size 62 x 29 mm');
  await fx.run(`for (const card of document.querySelectorAll('.barcode-card')) if (${JSON.stringify(three)}.includes(card.dataset.skuVal)) card.click();`);
  for (const dpi of [203, 300])
    for (const [kind, name] of [['barcode', 'CODE-128:'], ['qr', 'QR-Code:']]) {
      await set('label-dpi', dpi);
      await set('label-code', kind);
      const file = await print(`${kind}-${dpi}`), pdf = info(file), read = scan(file, dpi);
      ok(pdf.pages === 3 && sized(pdf, 62, 29), `${kind}, ${dpi} dpi: 3 pages of 62 x 29 mm`, `${pdf.pages} ${pdf.mm}`);
      ok(read.length === 3 && three.every(sku => read.includes(name + sku)), `${kind}, ${dpi} dpi: 3 codes read`, read.join(' '));
      if (dpi === 300 && kind === 'barcode') {
        const page = pictures(file, 300).find(picture => codes(picture).includes(name + LONG));
        const runs = page ? middleRow(page) : [];
        ok(runs.length > 100 && runs.every(run => run % 3 === 0), '300 dpi: every bar and gap is a multiple of 3 dots', [...new Set(runs)].join(' '));
      }
    }
  await collect();
  await fx.go('/Reports?tab=barcodes');
  await watch();
  ok(await value('label-paper') === 'printer' && await value('label-dpi') === '300' && await shown(), 'the resolution is remembered');

  // Labels on A4, every card
  await set('label-paper', 'a4');
  ok(!await shown(), 'labels on A4: no resolution');
  let file = await print('a4', A4), pdf = info(file), read = scan(file, 300);
  ok(pdf.pages === Math.ceil(cards.length / 27) && sized(pdf, 210, 297), 'labels on A4: 27 on a page', `${pdf.pages} ${pdf.mm}`);
  ok(cards.every(sku => read.includes('QR-Code:' + sku)), 'labels on A4: every code read', `${read.length} of ${cards.length}`);

  // List on A4
  await set('label-paper', 'list');
  await set('label-code', 'barcode');
  const fit = await fx.run(`return Array.from(document.querySelectorAll('.barcode-card')).filter(card =>
    card.querySelector('.barcode-missing').classList.contains('d-none')).map(card => card.dataset.skuVal)`);
  file = await print('list', A4); pdf = info(file); read = scan(file, 300);
  ok(sized(pdf, 210, 297), 'list on A4: the paper', `${pdf.pages} ${pdf.mm}`);
  ok(fit.length === cards.length - 2 && fit.every(sku => read.includes('CODE-128:' + sku)), 'list on A4: every code that fits is read',
    `${read.length} of ${fit.length}; unread: ${fit.filter(sku => !read.includes('CODE-128:' + sku)).join(' ')}`);
  ok(!read.some(code => code.includes(LONG)), 'list on A4: the long code is text only');
  await collect();
  ok(errors.every(error => !error), 'no script errors', errors.join(' '));
} finally { await fx.close(); }

// Errors while the page loads come before anybody can listen through Marionette, so Playwright's Firefox looks for them
const browser = await launch('firefox');
try {
  const context = await browser.newContext({ baseURL: `http://localhost:${port}` });
  await context.addCookies([{ name: 'inv_session', value: cookie, domain: 'localhost', path: '/' }]);
  await context.addInitScript(() => localStorage.setItem('label-print', '{"paper":"printer","code":"barcode","dpi":"300","width":62,"height":29}'));
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/Reports?tab=barcodes');
  ok(await page.inputValue('#label-dpi') === '300' && await page.locator('.print-label svg').count() > 0 && !errors.length, 'the page loads without script errors', errors.join(' '));
} finally { await browser.close(); }
summary();
