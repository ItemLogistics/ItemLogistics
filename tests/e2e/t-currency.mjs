// t-currency.mjs <port>: the valuation shows the currency text exactly as entered, on Reports > Valuation and on
// Settings > Modules > Cost & Valuation. A currency text with markup is saved with the form of the settings, and every amount
// of both pages has exactly that text, in English before the number, in German behind it. The currency of before is put back
// at the end and shows again. The unit cost of an item is typed with a comma and with a point, on pages in both languages in a
// browser set to English: it is stored as the number that was meant, or refused.
import { open, ok, settled, summary, dbFile, until, WAIT_MS } from './lib.mjs';
import { DatabaseSync } from 'node:sqlite';

const port = +process.argv[2], CURRENCY = '<b>$</b>';
const get = (sql, ...args) => {
  const d = new DatabaseSync(dbFile(port), { readOnly: true, timeout: 20000 });
  try { return d.prepare(sql).get(...args); } finally { d.close(); }
};
const stored = () => get("select Value from AppSettings where Key='module.cost.currency'")?.Value;
const places = [['Reports', '/Reports?tab=valuation'], ['Settings', '/Settings?tab=modules&section=cost']];

const { browser, page } = await open(port, { locale: 'en-US' }), before = stored() ?? '$';
const errors = []; page.on('pageerror', e => errors.push(`${page.url()}: ${e.message}`));

// Posts the form of Settings > Modules > Cost & Valuation; returns the message of the page it leads to
async function save(currency) {
  await page.goto('/Settings?tab=modules&section=cost');
  return page.evaluate(async value => {
    const form = document.querySelector('form[action*="handler=SaveModule"]'), body = new URLSearchParams(new FormData(form));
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
const ENGLISH = /^\d{1,3}(?:,\d{3})*\.\d\d$/, GERMAN = /^\d{1,3}(?:\.\d{3})*,\d\d$/;
const right = (text, currency, lang) => (lang === 'de' ? text.endsWith(`\u00a0${currency}`) && GERMAN.test(text.slice(0, -currency.length - 1)) : text.startsWith(currency) && ENGLISH.test(text.slice(currency.length)));
const speak = lang => page.goto(`/language/${lang}?returnUrl=%2F`);

async function check(currency, what) {
  for (const lang of ['en', 'de']) {
    await speak(lang);
    for (const [name, url] of places) {
      const a = await amounts(url), bad = a.texts.filter(text => !right(text, currency, lang));
      ok(a.texts.length >= 5 && !bad.length, `${name}, ${lang}: every amount has ${what} on its side`, bad.length ? bad : `${a.texts.length} amounts, ${a.texts[0]}`);
      ok(!a.elements && !a.bold, `${name}, ${lang}: the amounts show only text`, a.elements || a.bold ? a : '');
    }
  }
  await speak('en');
}

// What is typed as the unit cost, and what is stored: null when it is refused
async function type(lang, item, sign) {
  await speak(lang);
  await page.goto(`/Inventory?open=${item.Id}`); await settled(page);
  await page.evaluate(id => { openEditModal(id); }, item.Id); await page.locator('#edit-form').waitFor(); await settled(page);
  await page.locator('#edit-tab-cost-btn').click(); await page.locator('#edit-cost-unit').waitFor();
  const places = await page.evaluate(() => ['edit-cost-currency', 'edit-cost-unit'].map(id => document.getElementById(id).getBoundingClientRect().left));
  ok(lang === 'de' ? places[0] > places[1] : places[0] < places[1], `${lang}: the sign stands ${lang === 'de' ? 'behind' : 'before'} the field`, places);
  const cost = () => Number(get('select UnitCost c from ItemCosts where InventoryItemId=?', item.Id)?.c), status = page.locator('#edit-cost-status');
  for (const [text, number] of [['12,50', 12.5], ['7.25', 7.25], [lang === 'de' ? '1.234' : '1,234', null], ['1.234,50', null], [lang === 'de' ? '1234,5' : '1234.5', 1234.5]]) {
    const was = cost(); await page.locator('#edit-cost-unit').fill(text); await page.locator('#edit-cost-save-btn').click();
    if (number === null) ok(await until(async () => (await status.innerText()).includes(lang === 'de' ? '1234,50' : '1234.50')) && cost() === was, `${lang}: ${text} is refused with an example`, [await status.innerText(), cost()]);
    else ok(await until(() => cost() === number), `${lang}: ${text} is stored as ${number}`, cost());
  }
  await page.goto(`/Inventory?open=${item.Id}`); await settled(page);
  await page.locator('#view-tab-cost-btn').click();
  const shown = lang === 'de' ? `1.234,50\u00a0${sign}` : `${sign}1,234.50`;
  ok(await until(async () => await page.locator('#modal-cost-unit').textContent() === shown), `${lang}: and shown as ${shown}`, await page.locator('#modal-cost-unit').textContent());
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
const item = get('select i.Id from InventoryItems i join ItemCosts c on c.InventoryItemId=i.Id where i.ItemType=1 order by i.Id limit 1');
for (const lang of ['de', 'en']) await type(lang, item, before);
ok(!errors.length, 'no script errors', errors.join(' | '));
await browser.close();
summary();
