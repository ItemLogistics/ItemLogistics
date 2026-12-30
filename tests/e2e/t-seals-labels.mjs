// t-seals-labels.mjs <port>: printed seals (#460). "Next number" and "Print seal label" in the scan window, on the Terminal and in the view of an item: the number, one after another, for two people at once, after "Wrong
// number", when the answer got lost and by keyboard alone; who has the link to the label, and with which modules. The labels on the Barcode Sheet: which seals, the search, their own filters, a label with and without
// its note, on a label printer and on A4, the note of the settings, and a Viewer. In German on a phone, light and dark. window.print is replaced by a function that only keeps what would be on paper.
import { cases, flat, ok, settled, until } from './seal-pages.mjs'; import { out, summary } from './lib.mjs';
const port = +process.argv[2], shots = out(port), c = await cases(port), { db, turn, unit, put, seal, box, errors, browser, page, post, as, window_, terminal } = c;
const SHEET = '/Reports?tab=barcodes&show=seals', EN = 'When broken, check it. Never re-seal.', DE = 'Bei Bruch prüfen. Nie wieder versiegeln.';
/** No print window ever opens: what would be on paper is kept in __printed. */
const noPrinter = p => p.context().addInitScript(() => { window.__printed = []; window.print = () => { window.dispatchEvent(new Event('beforeprint')); window.__printed.push({ labels: [...document.querySelectorAll('#label-print .print-label')].map(el => [...el.querySelectorAll('.print-label-name, .print-label-place, .print-label-code')].map(part => part.textContent)), pages: document.querySelectorAll('#label-print .label-page').length }); window.dispatchEvent(new Event('afterprint')); }; });
const its = p => p.locator('[data-unit] [data-seal]'), act = (p, what) => its(p).locator(`[data-do="${what}"]`), link = p => its(p).locator('[data-print]');
const press = async (p, el) => { await el.click(); await settled(p); };
/** "Seal", then "Next number" */
const next = async p => { await press(p, act(p, 'put')); await press(p, its(p).locator('[data-next]')); };
/** The sheet that the link opens, in a tab of its own */
const opened = async (p, el) => { const [tab] = await Promise.all([p.waitForEvent('popup'), el.click()]); await tab.waitForLoadState(); await settled(tab); return tab; };
const cards = p => p.locator('.barcode-card').evaluateAll(all => all.map(el => `${el.dataset.name}: ${el.dataset.skuVal}${el.classList.contains('ticked') ? ' *' : ''}`));
const printed = async p => { await p.locator('#print-report').click(); return p.evaluate(() => window.__printed.pop()); };
/** A label of this size on the sheet, and whether nothing in it is cut off but the name behind the serial number */
const sized = async (p, width, height, { paper = 'printer', code = 'barcode', of = '.barcode-card' } = {}) => {
  await p.selectOption('#label-paper', paper); await p.selectOption('#label-code', code);
  // Both fields in one step, as each is drawn a moment after it was typed: the labels that come next are the last ones
  await p.evaluate(size => { for (const el of document.querySelectorAll('.print-label')) el.dataset.old = ''; for (const [i, id] of ['label-width', 'label-height'].entries()) { const field = document.getElementById(id); field.value = size[i]; field.dispatchEvent(new Event('input', { bubbles: true })); } }, [width, height].map(String));
  await until(() => p.evaluate(size => { const el = document.querySelector('.print-label'); return el && !('old' in el.dataset) && el.style.width === `${size[0]}mm` && el.style.height === `${size[1]}mm`; }, [width, height]));
  return p.locator(`${of} .print-label`).first().evaluate(el => {
    const fits = part => part.scrollWidth <= part.clientWidth + 1 && part.scrollHeight <= part.clientHeight + 1, name = el.querySelector('.print-label-name'), all = name.textContent, serial = `S/N\u00a0${el.closest('.barcode-card').dataset.serial}`, [number, rest] = name.childNodes;
    // The number alone, with the dots of a name that is cut off behind it: does it fit where the name is?
    const lines = name.style.webkitLineClamp; number.append('…'); rest.remove(); name.style.webkitLineClamp = 'none'; const high = name.scrollHeight; name.style.webkitLineClamp = lines; const isWhole = name.clientHeight >= high - 1 && name.scrollWidth <= name.clientWidth + 1; number.lastChild.remove(); name.append(rest);
    return { note: el.querySelector('.print-label-place')?.textContent ?? null, whole: all.startsWith(serial + ' · ') && isWhole && [el, ...el.querySelectorAll('.print-label-place, .print-label-code')].every(fits), font: name.style.fontSize, bars: el.querySelector('svg')?.style.height ?? null };
  });
};
await noPrinter(page); const staff = await as('viewstaff'); await noPrinter(staff); const viewer = await as('viewviewer'); await noPrinter(viewer);

// ── The number, in the scan window and on the Terminal ──
let at = 0; const no = n => `SEAL-${String(n).padStart(5, '0')}`;
for (const w of [window_(page), terminal(page)]) { const { p, name } = w, serial = name === 'window' ? 'SC-1' : 'SC-2', is = (cond, what, detail) => ok(cond, `${name}: ${what}`, detail);
  await w.open(''); await w.scan(serial); is(await link(p).count() === 0, 'nothing to print before it is sealed'); await press(p, act(p, 'put')); await w.shot('next'); await press(p, its(p).locator('[data-next]')); at++;
  is(await until(() => seal(serial) === `${no(at)} on`), '"Next number" seals it with the next one', seal(serial)); is(await until(async () => flat(await its(p).innerText()).startsWith(`Sealed: ${no(at)}`)), 'and the card shows it', flat(await its(p).innerText())); await w.shot('sealed');
  const tab = await opened(p, link(p)); is(tab.url().endsWith(`${SHEET}&pick=${unit(serial)}`) && (await cards(tab)).includes(`Seal Case (S/N ${serial}): ${no(at)} *`) && await tab.locator('.barcode-card.ticked').count() === 1, 'its label is selected on the sheet, in a tab of its own', `${tab.url()} ${(await cards(tab)).join(', ')}`);
  await sized(tab, 62, 29); const paper = await printed(tab); is(JSON.stringify(paper) === JSON.stringify({ labels: [[`S/N\u00a0${serial} · Seal Case`, EN, no(at)]], pages: 1 }), 'one label is printed: the case, the note and the number', JSON.stringify(paper)); await tab.close();
  await press(p, act(p, 'wrong')); is(await until(async () => await its(p).locator('input').isVisible()) && seal(serial) === '', '"Wrong number" opens the field again', seal(serial)); await press(p, its(p).locator('[data-next]')); is(await until(() => seal(serial) === `${no(at)} on`), 'and that number comes again', seal(serial)); }

// ── Staff: the number, and nobody else's label. An answer that got lost, and by keyboard alone ──
{ const w = window_(staff); await w.open(''); await w.scan('SC-3'); await staff.route('**/api/seals/put', async route => { await route.fetch(); await route.abort(); }, { times: 1 }); await next(staff); at++;
  ok(await until(() => seal('SC-3') === `${no(at)} on`), 'the answer got lost: it is sealed', seal('SC-3')); const again = its(staff).locator('[data-next]'); if (await again.isVisible()) await press(staff, again);
  ok(await until(async () => flat(await its(staff).innerText()).startsWith(`Sealed: ${no(at)}`)) && db('select count(*) n from Seals where UnitId=?', unit('SC-3'))[0].n === 1, 'pressed again: the same seal, and no second number', flat(await its(staff).innerText())); ok(await link(staff).count() === 0, 'Staff have no link, as they cannot open the sheet');
  const t = terminal(staff); await t.open(''); await t.scan('SC-4'); await act(staff, 'put').focus(); await staff.keyboard.press('Enter'); await until(() => staff.evaluate(() => document.activeElement.id.startsWith('seal-number-'))); await staff.keyboard.press('Tab'); await staff.keyboard.press('Tab');
  ok(await staff.evaluate(() => 'next' in document.activeElement.dataset), 'by keyboard: the field, "Seal", "Next number"'); await staff.keyboard.press('Enter'); await settled(staff); at++; ok(await until(() => seal('SC-4') === `${no(at)} on`) && await link(staff).count() === 0, 'and Enter seals it', seal('SC-4')); }

// ── Two at once, and a higher number typed once ──
{ const a = window_(page), b = terminal(staff); await a.open(''); await a.scan('SC-5'); await b.open(''); await b.scan('SC-6'); await Promise.all([next(page), next(staff)]); at += 2;
  ok(await until(() => [seal('SC-5'), seal('SC-6')].sort().join() === `${no(at - 1)} on,${no(at)} on`), 'two at once get two numbers', `${seal('SC-5')} ${seal('SC-6')}`); await put('SC-7', 'seal-00100'); await a.scan('SC-8'); await next(page); ok(await until(() => seal('SC-8') === 'SEAL-00101 on'), 'it counts on from a higher one', seal('SC-8')); }

// ── The view of an item ──
{ await post('seals/open', { sealId: db("select Id from Seals where Number='SEAL-00101'")[0].Id }); await page.goto(`/Inventory?open=${box}`); const row = page.locator(`[data-piece="${unit('SC-8')}"]`); await row.waitFor(); await settled(page); await row.locator('summary').click(); await press(page, row.locator('[data-do=put]')); await press(page, row.locator('[data-next]'));
  ok(await until(async () => seal('SC-8') === 'SEAL-00102 on' && await row.locator('[data-print]').isVisible()), 'item: the row stays open and offers the label', seal('SC-8')); await row.scrollIntoViewIfNeeded(); await page.screenshot({ path: shots + 'item.png' }); const tab = await opened(page, row.locator('[data-print]')); ok(await tab.locator('.barcode-card.ticked').count() === 1, 'item: its label is selected'); await tab.close();
  for (const module of ['labels', 'reports']) { turn(false, module); await page.goto(`/Inventory?open=${box}`); await row.waitFor(); await settled(page); ok(await row.locator('[data-do=open]').count() === 1 && await row.locator('[data-print]').count() === 0, `no link while the module ${module} is off`); turn(true, module); } }

// ── The sheet ──
await post('seals/open', { sealId: db('select Id from Seals where UnitId=? and EndedAt is null', unit('SC-7'))[0].Id });
await page.goto('/Reports?tab=barcodes'); await settled(page); await page.fill('#f-bc-q', 'nothing like it'); await press(page, page.locator('.il-chips a', { hasText: 'Seals' })); await page.waitForURL('**' + SHEET);
ok((await cards(page)).join() === [1, 2, 3, 4, 5, 6, 8].map(n => `Seal Case (S/N SC-${n}): ${seal(`SC-${n}`).split(' ')[0]}`).join(), 'the seals that are on a case now, by serial number', (await cards(page)).join(', ')); ok(await page.inputValue('#f-bc-q') === '' && await page.locator('#f-bc-location').count() === 0, 'with filters of their own, and none by location');
await page.fill('#f-bc-q', '00102'); ok(await until(async () => await page.locator('.barcode-card:visible').count() === 1) && flat(await page.innerText('#f-bc-count')) === '1 of 7 seals', 'the search finds a number, and counts seals', await page.innerText('#f-bc-count')); await page.fill('#f-bc-q', 'SC-2'); ok(await until(async () => (await page.locator('.barcode-card:visible').innerText()).includes('SC-2')), 'or a serial number'); await page.fill('#f-bc-q', '');
await page.selectOption('#label-paper', 'list'); await page.screenshot({ path: shots + 'sheet-list.png' });
for (const [width, height, how, note] of [[62, 29, {}, EN], [62, 29, { code: 'qr' }, EN], [62, 22, {}, EN], [62, 21.9, {}, null], [62, 21.9, { code: 'qr' }, null], [89, 36, { paper: 'a4' }, EN], [100, 50, { paper: 'a4', code: 'qr' }, EN]]) {
  const is = await sized(page, width, height, how); ok(is.note === note && is.whole, `${width} x ${height} mm ${JSON.stringify(how)}: ${note ? 'with the whole note' : 'without the note'}`, JSON.stringify(is)); await page.screenshot({ path: `${shots}sheet-${width}-${height}-${how.paper ?? 'printer'}-${how.code ?? 'barcode'}.png` }); }
{ await sized(page, 62, 29, { paper: 'a4' }); const all = await printed(page); ok(all.pages === 1 && all.labels.length === 7 && all.labels.every(label => label[1] === EN), 'A4: all of them on one page', JSON.stringify(all)); }

// ── The note of the settings ──
{ await page.goto('/Settings?tab=modules&section=seals'); const field = page.locator('input[name=note]'), save = () => page.locator('form[action*=SaveModule] button[type=submit]').click(); await page.screenshot({ path: shots + 'settings.png' }); ok(await field.inputValue() === '' && await field.getAttribute('maxlength') === '60', 'the note is empty, and has at most 60 characters', await field.getAttribute('maxlength'));
  const long = 'Bei Bruch: Büro anrufen, Tel. 0123 456789, nichts entnehmen!'; await field.fill(long); await save(); await page.waitForURL(/success=/); await page.goto(SHEET); await settled(page);
  for (const code of ['barcode', 'qr']) { const is = await sized(page, 62, 29, { code }); ok(is.note === long && is.whole, `${code}: a note of 60 characters is on the label, whole`, JSON.stringify(is)); await page.screenshot({ path: `${shots}note-${code}.png` }); }
  // Long names, serial numbers and notes, on every usual size: the piece and the note can be read, whatever is cut off of the name. Only the widest
  // letters for both have no room on 40 mm
  const long2 = [['19-Zoll-Koffer Netzwerk', 'KF-0017'], ['Server HPE ProLiant DL380 Gen10', 'CZJ1234ABC'], ['Messkoffer', 'WWWW-2026-MMMM-0000-1234567890-ABCDEF']]; for (const [name, serial] of long2) { await c.number(c.add(name, serial.slice(0, 7) + '-SKU', 1), serial); await put(serial, `L-${serial.slice(0, 7)}`); }
  for (const text of [long, 'GEBROCHEN? SOFORT ZURÜCK AN DAS LAGER HAMBURG, NICHT NUTZEN!', 'W'.repeat(60), '']) { await page.goto('/Settings?tab=modules&section=seals'); await field.fill(text); await save(); await page.waitForURL(/success=/); await page.goto(SHEET); await settled(page); const bad = [];
    for (const code of ['barcode', 'qr']) for (const [width, height] of [[62, 29], [62, 22], [50, 25], [89, 36], [100, 50], [40, 30], [40, 40], [62, 18]]) for (const [, serial] of long2) { if (text[0] === 'W' && serial[0] === 'W' && width === 40) continue; const is = await sized(page, width, height, { code, of: `.barcode-card[data-serial="${serial}"]` }); if (!is.whole || is.note !== (height < 22 ? null : text || EN)) bad.push(`${width} x ${height} ${code} ${serial}: ${JSON.stringify(is)}`); if (text[0] === 'G' && width === 62) await page.locator('#barcode-grid').screenshot({ path: `${shots}long-${height}-${code}.png` }); }
    ok(bad.length === 0, `the serial number and the note are whole on every size: ${text || EN}`, bad.join('\n')); }
  for (const [, serial] of long2) await post('seals/wrong-number', { sealId: db('select Id from Seals where UnitId=?', unit(serial))[0].Id });
  await page.goto('/Settings?tab=modules&section=seals'); await field.fill(''); await save(); await page.waitForURL(/success=/); }

// ── A Viewer, and the module off ──
await viewer.goto(SHEET); await settled(viewer); ok((await cards(viewer)).length === 7, 'a Viewer has the labels, as those of everything else');
turn(false, 'seals'); await page.goto(SHEET); await settled(page); ok(await page.locator('.il-chips a').count() === await page.locator('.il-chips a:not([href*=seals])').count() && !(await cards(page)).some(text => /SEAL-\d/.test(text)), 'the module is off: no button, and the address shows the items'); turn(true, 'seals');

// ── Phones and a desktop in German, light and dark ──
const fits = p => p.evaluate(() => [document.documentElement, ...document.querySelectorAll('.modal.show, .modal.show .modal-body')].every(el => el.scrollWidth <= el.clientWidth));
for (const [theme, width] of [['light', 390], ['dark', 390], ['light', 360], ['dark', 360], ['light', 1300], ['dark', 1300]]) { const isPhone = width < 500;
  const p = await as('testadmin', { viewport: { width, height: isPhone ? 780 : 950 }, ...(isPhone ? { isMobile: true, hasTouch: true } : {}), locale: 'de-DE' }); await p.addInitScript(theme => localStorage.setItem('it-theme', theme), theme); await noPrinter(p);
  for (const w of [window_(p), terminal(p)]) { const is = (cond, what, detail) => ok(cond, `${w.name}, ${width} ${theme}: ${what}`, detail), high = await_ => await_.evaluateAll(all => all.every(el => el.getBoundingClientRect().height >= 44));
    await w.open(''); await w.scan('SC-7'); await press(p, act(p, 'put')); const form = its(p).locator('.il-usw-form'); await form.scrollIntoViewIfNeeded(); is(flat(await form.locator('.il-seal-do').innerText()) === 'Versiegeln Nächste Nummer Abbrechen' && await fits(p) && (!isPhone || await high(form.locator('button'))), 'the field in German, and it fits', flat(await form.innerText())); await w.shot(`${width}-${theme}-next`);
    await press(p, form.locator('[data-next]')); is(await until(async () => await link(p).isVisible()) && flat(await link(p).innerText()) === 'Siegeletikett drucken' && await fits(p) && (!isPhone || await high(link(p))), 'and the link', flat(await its(p).innerText())); await its(p).scrollIntoViewIfNeeded(); await w.shot(`${width}-${theme}-sealed`);
    await press(p, act(p, 'wrong')); }
  await p.goto(SHEET); await settled(p); const label = await sized(p, 62, 29); ok(label.note === DE && label.whole && await fits(p) && flat(await p.locator('.il-chips').innerText()).endsWith('Seriennummern Siegel'), `sheet, ${width} ${theme}: German, with the whole note`, JSON.stringify(label)); await p.screenshot({ path: `${shots}sheet-${width}-${theme}.png` });
  await p.goto('/Settings?tab=modules&section=seals'); await settled(p); ok(await fits(p) && flat(await p.locator('form[action*=SaveModule]').innerText()).includes('Hinweis auf dem Etikett'), `settings, ${width} ${theme}: German, and it fits`); await p.screenshot({ path: `${shots}settings-${width}-${theme}.png` }); await p.context().close(); }
ok(errors.length === 0, 'no script errors', errors.join('; '));
await browser.close(); summary();
