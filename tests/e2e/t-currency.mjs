// t-currency.mjs <port>: the valuation shows the currency text exactly as entered, on Reports > Valuation and on
// Settings > Modules > Cost & Valuation. A longer currency text is saved with the form of the settings, and every amount
// of both pages starts with exactly that text. The currency of before is put back at the end and shows again.
import { open, ok, summary, dbFile, WAIT_MS } from './lib.mjs';
import { DatabaseSync } from 'node:sqlite';

const port = +process.argv[2], CURRENCY = '<b>CHF</b>';
const stored = () => {
  const d = new DatabaseSync(dbFile(port), { readOnly: true, timeout: 20000 });
  try { return d.prepare("select Value from AppSettings where Key='module.cost.currency'").get()?.Value; } finally { d.close(); }
};
const places = [['Reports', '/Reports?tab=valuation'], ['Settings', '/Settings?tab=modules&section=cost']];

const { browser, page } = await open(port), before = stored() ?? '$';
const errors = []; page.on('pageerror', e => errors.push(`${page.url()}: ${e.message}`));

// Posts the form of Settings > Modules > Cost & Valuation; returns the message of the page it leads to
async function save(currency) {
  await page.goto('/Settings?tab=modules&section=cost');
  return page.evaluate(async value => {
    const form = document.querySelector('form[action*="handler=SaveCostSettings"]'), body = new URLSearchParams(new FormData(form));
    body.set('currency', value);
    return new URL((await fetch(form.action, { method: 'POST', body })).url).search;
  }, currency);
}

// The amounts of the page: the two totals, then unit cost, line value and book value of every row
async function amounts(url) {
  await page.goto(url);
  await page.locator('#val-tbody tr').first().waitFor({ timeout: WAIT_MS });
  return page.evaluate(() => {
    const cells = [...[...document.querySelectorAll('#val-summary .fs-5')].slice(0, 2),
      ...document.querySelectorAll('#val-tbody td:nth-child(n+4)')];
    return { texts: cells.map(c => c.textContent), elements: cells.reduce((n, c) => n + c.childElementCount, 0),
      bold: document.querySelectorAll('#val-summary b, #val-tbody b').length };
  });
}
const wrong = (texts, currency) => texts.filter(x => !x.startsWith(currency) || !/^[\d.,]+$/.test(x.slice(currency.length)));

async function check(currency, what) {
  for (const [name, url] of places) {
    const a = await amounts(url), bad = wrong(a.texts, currency);
    ok(a.texts.length >= 5 && !bad.length, `${name}: every amount starts with ${what}`, bad.length ? bad : `${a.texts.length} amounts, ${a.texts[0]}`);
    ok(!a.elements && !a.bold, `${name}: the amounts show only text`, a.elements || a.bold ? a : '');
  }
}

try {
  const message = await save(CURRENCY);
  ok(message.includes('success=') && stored() === CURRENCY, 'the currency is stored as entered', `${message} ${stored()}`);
  await check(CURRENCY, 'the currency as entered');
} finally {
  await save(before);
  ok(stored() === before, 'the currency of before is back', stored());
}
await check(before, 'the currency of before');
ok(!errors.length, 'no script errors', errors.join(' | '));
await browser.close();
summary();
