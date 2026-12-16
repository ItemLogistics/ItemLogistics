// t-sep.mjs <port>: CSV exports open in Excel: a UTF-8 BOM, and the list separator of the browser's language (";" for
// German, "," for English). A request with the same language gets the same file.
import { open, ok, summary } from './lib.mjs'; import fs from 'node:fs';
const port = +process.argv[2];
for (const [locale, sep] of [['de-DE', ';'], ['en-US', ',']]) {
  const { browser, context, page } = await open(port, { locale });
  await page.goto('/Reports?tab=checkout');
  const [d] = await Promise.all([page.waitForEvent('download'), page.locator('a:has-text("CSV")').first().click()]);
  const b = fs.readFileSync(await d.path()), head = b.toString('utf8').replace(/^﻿/, '').split(/\r?\n/)[0];
  ok(/^checkouts-\d{4}-\d\d-\d\d\.csv$/.test(d.suggestedFilename()), locale + ': file name', d.suggestedFilename());
  ok(b.subarray(0, 3).toString('hex') === 'efbbbf', locale + ': starts with a UTF-8 BOM', b.subarray(0, 3).toString('hex'));
  ok(head.split(sep).length > 5 && !head.includes(sep === ';' ? ',' : ';'), locale + `: columns separated by "${sep}"`, head);
  const r = await context.request.get('/Reports?handler=ExportCheckoutsCsv', { headers: { 'Accept-Language': locale } });
  const rhead = (await r.text()).replace(/^﻿/, '').split(/\r?\n/)[0];
  ok(r.status() === 200 && rhead === head, locale + ': a request with the same language gets the same columns', rhead);
  await browser.close();
}
summary();
