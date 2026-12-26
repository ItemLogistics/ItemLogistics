// t-add-fields.mjs <port>: the two fields of the windows "Add item" and "Edit item" with a script of their own (#336). The tags:
// what is suggested, keys, comma, pasted text, a click, taking one off, names with markup, what is saved. The camera beside the SKU:
// on, off by its button and by "Cancel", a code read, a camera that is refused, and a photo where the page has no live picture.
// The camera is Chromium's fake one, and the browser's reader of codes is replaced: it reads what __codes holds.
import { DatabaseSync } from 'node:sqlite';
import { dbFile, launch, ok, open, summary, toasts, until, watchCalls, watchToasts } from './lib.mjs';
const port = +process.argv[2], first = await open(port), storageState = await first.context.storageState(); await first.browser.close();
const browser = await launch('chromium', { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const context = await browser.newContext({ baseURL: `http://localhost:${port}`, storageState, locale: 'en-US' }); await watchCalls(context); await watchToasts(context);
await context.addInitScript(() => {
  window.__codes = [];
  window.BarcodeDetector = class { static async getSupportedFormats() { return ['ean_13', 'code_128']; }
    async detect() { if (window.__wait) await window.__wait; return window.__codes.map(rawValue => ({ rawValue, format: 'code_128' })); } };
});
const page = await context.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message));
const tagsOf = name => { const db = new DatabaseSync(dbFile(port), { readOnly: true, timeout: 20000 });
  try { return db.prepare('select t.Name n from InventoryItemTags it join Tags t on t.Id=it.TagId join InventoryItems i on i.Id=it.InventoryItemId where i.Name=? order by t.Name').all(name).map(r => r.n).join('|'); } finally { db.close(); } };
const same = (is, want, what) => ok(JSON.stringify(is) === JSON.stringify(want), what, is);

// The field in a window: root is the place it is in
const HOSTILE = '<b title="x">Q\'s</b> & Co';
const field = root => {
  const at = page.locator(root), input = at.locator('.tag-input-text'), list = at.locator('.tag-input-suggest'), rows = list.locator('[data-name]');
  return { at, input, list, rows, pills: () => at.locator('.tag-input-pills > *').allInnerTexts(),
    // The cross takes the cursor out of the field, which closes the list a moment later: before that the field is not used again
    remove: async name => { await at.getByRole('button', { name: 'Remove ' + name, exact: true }).click(); await list.waitFor({ state: 'hidden' }); },
    offered: async () => (await list.isVisible() ? (await rows.allInnerTexts()).map(s => s.trim()) : []) };
};
await page.goto('/Inventory');
const made = await page.evaluate(async hostile => { const r = await apiSend('/api/inventory/create', { name: 'With tags', quantity: 1, minimumQuantity: 0, itemType: 'Consumable',
  tags: ['Zebra', 'zinc', 'Zone', hostile, ...Array.from({ length: 9 }, (_, i) => 'Z-row ' + (i + 1))].join(',') }); return (await r.json()).id; }, HOSTILE);
const openAdd = async () => { await page.goto('/Inventory'); await page.evaluate(() => openAddItemModal()); await page.locator('#addItemModal.show').waitFor();
  await page.waitForFunction(() => document.activeElement.id === 'add-name'); await page.click('#add-more > summary'); };
await openAdd();
const add = field('#add-tags');

same(await add.input.getAttribute('placeholder'), 'Add a tag…', 'the empty field says what to do');
ok(!await add.list.isVisible(), 'nothing is suggested before the field has the cursor');
await add.at.locator('.tag-input-box').click({ position: { x: 5, y: 5 } });
ok(await add.input.evaluate(e => e === document.activeElement) && await add.list.isVisible(), 'a click beside the text puts the cursor in it and shows the tags there are');
same(await add.rows.count(), 8, 'at most eight');
const [box, list] = await Promise.all([add.at.locator('.tag-input-box').boundingBox(), add.list.boundingBox()]);
ok(Math.abs(list.y - box.y - box.height - 2) <= 1 && Math.abs(list.x - box.x) <= 1 && Math.abs(list.width - box.width) <= 1, 'the list is below the field, as wide as it', { box, list });
await page.keyboard.type('ZO');
same(await add.offered(), ['Zone', 'Create "ZO"'], 'by a part of the name, in any case, and last a new one');
await page.keyboard.type('NE');
same(await add.offered(), ['Zone'], 'a tag that is there is not offered as a new one');
await add.rows.first().click();
same([await add.pills(), await add.input.inputValue(), await add.list.isVisible(), await add.input.evaluate(e => e === document.activeElement)], [['Zone'], '', false, true], 'a click takes it: the field is empty and keeps the cursor');
same(await add.at.locator('.tag-input-pills > *').first().evaluate(e => [getComputedStyle(e).backgroundColor, (p => { p.style.color = tagColor('Zone'); return p.style.color; })(document.createElement('p'))]).then(([a, b]) => a === b), true, 'in the colour of the tag');

await page.keyboard.type('zone'); same(await add.offered(), [], 'one that is taken is neither offered nor made anew, so there is no list');
await page.keyboard.press('Enter'); same([await add.pills(), await add.input.inputValue()], [['Zone'], ''], 'nor taken twice');
await page.keyboard.type('  Brand new  '); await page.keyboard.press('Enter'); same([await add.pills(), await add.input.inputValue()], [['Zone', 'Brand new'], ''], 'Enter takes what is typed, without the blanks around it');
ok(await add.list.isVisible(), 'and shows the tags again');
await page.keyboard.type('two,'); same([await add.pills(), await add.input.inputValue()], [['Zone', 'Brand new', 'two'], ''], 'so does a comma');
await page.keyboard.type('   ,'); await page.keyboard.press('Enter'); same((await add.pills()).length, 3, 'blanks are no tag');
await add.input.fill(''); await page.keyboard.insertText('  pasted one '); same(await add.offered(), ['Create "pasted one"'], 'pasted text is offered');
await add.rows.last().click(); same(await add.pills(), ['Zone', 'Brand new', 'two', 'pasted one'], 'and taken with a click');
await page.keyboard.press('Backspace'); same(await add.pills(), ['Zone', 'Brand new', 'two'], 'Backspace in the empty field takes the last one off');
await page.keyboard.type('ab'); await page.keyboard.press('Backspace'); same([(await add.pills()).length, await add.input.inputValue()], [3, 'a'], 'with text in it only a letter'); await page.keyboard.press('Backspace');
await add.remove('Brand new'); same(await add.pills(), ['Zone', 'two'], 'the cross takes its own one off');
await add.remove('Zone'); await add.input.fill('zone'); same(await add.offered(), ['Zone'], 'then it is offered again');
await add.input.evaluate(e => e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))); ok(!await add.list.isVisible(), 'Escape closes the list');
await add.input.fill('q\'s'); same(await add.offered(), [HOSTILE, 'Create "q\'s"'], 'a name with markup is text');
await add.rows.first().click(); same([await add.pills(), await add.at.locator('b').count()], [['two', HOSTILE], 0], 'also once it is taken');
await add.input.fill('<i>new</i>'); same(await add.offered(), ['Create "<i>new</i>"'], 'and in the offer of a new one'); await page.keyboard.press('Enter');
await add.remove(HOSTILE); same(await add.pills(), ['two', '<i>new</i>'], 'the cross of one with markup finds it');
await add.input.fill('z'); ok(await add.list.isVisible(), 'the list is open'); await page.focus('#add-name');
await add.list.waitFor({ state: 'hidden' }); ok(true, 'it closes when the cursor leaves the field'); await add.input.fill('');
await page.fill('#add-name', 'Tagged'); await add.input.fill('Zebra'); await page.keyboard.press('Enter');
await Promise.all([page.waitForEvent('load'), page.click('#add-save-btn')]);
same(tagsOf('Tagged'), '<i>new</i>|two|Zebra'.split('|').sort((a, b) => (a < b ? -1 : 1)).join('|'), 'the item is saved with its tags');
await openAdd(); same(await add.pills(), [], 'the window opened again has none'); await add.input.click(); await page.keyboard.type('two'); same(await add.offered(), ['two'], 'and offers the new one');

// The edit window starts with the tags of the item
const edit = field('#edit-tags');
await page.goto('/Inventory'); await page.evaluate(id => openEditModal(id), made); await page.locator('#edit-form').waitFor({ state: 'visible' }); await page.click('#edit-tab-details-btn');
same([(await edit.pills()).length, (await edit.pills()).includes(HOSTILE)], [13, true], 'the edit window shows the tags of the item');
// Yellow, cyan and teal are light: dark text and a dark cross on them, white ones on all others
const LIGHT = ['rgb(255, 193, 7)', 'rgb(13, 202, 240)', 'rgb(32, 201, 151)'];
const looks = await edit.at.locator('.tag-input-pills > *').evaluateAll(pills => pills.map(p => [p.style.backgroundColor, p.classList.contains('text-dark'), p.querySelector('.btn-close').classList.contains('btn-close-white')]));
ok(looks.some(([colour]) => LIGHT.includes(colour)) && looks.some(([colour]) => !LIGHT.includes(colour)), 'light and dark colours are among them', looks);
same(looks.map(([, dark, white]) => [dark, white]), looks.map(([colour]) => [LIGHT.includes(colour), !LIGHT.includes(colour)]), 'text and cross can be read on each colour');
for (let i = 1; i <= 9; i++) await edit.remove(`Z-row ${i}`);
await edit.remove(HOSTILE); await edit.input.fill('two'); await edit.rows.first().click();
await page.click('#edit-save-btn'); await until(() => tagsOf('With tags').split('|').length === 4);
same(tagsOf('With tags').split('|').sort((a, b) => a.localeCompare(b, 'en')), ['two', 'Zebra', 'zinc', 'Zone'], 'and saves what is left and what came');

// ── The camera beside the SKU ──
await openAdd();
const area = page.locator('#add-sku-scanner-area'), start = page.locator('#add-sku-scan-btn'), hint = page.locator('#add-sku-scan-hint');
const live = () => page.locator('#add-sku-scanner-video').evaluate(v => !!v.srcObject), icon = () => start.locator('i').getAttribute('class');
const look = async () => [await area.isVisible(), await live(), await icon()], OFF = [false, false, 'bi bi-camera'], ON = [true, true, 'bi bi-stop-circle'];
const on = async () => { await start.click(); await until(live); };
await page.evaluate(() => { window.__typed = 0; document.getElementById('add-sku').addEventListener('input', () => window.__typed++); });
same(await look(), OFF, 'the camera is off at first');
await on(); same(await look(), ON, 'its button switches it on'); ok((await hint.innerText()).includes('Point the camera at the barcode'), 'it says what to do');
await page.evaluate(() => { window.__track = document.getElementById('add-sku-scanner-video').srcObject.getTracks()[0]; });
await start.click(); same([await look(), await page.evaluate(() => __track.readyState)], [OFF, 'ended'], 'the same button switches it off');
await on(); await page.click('#add-sku-scan-cancel'); same(await look(), OFF, 'so does "Cancel"');
same([await page.inputValue('#add-sku'), await page.evaluate(() => __typed)], ['', 0], 'the field stays empty');
await on(); await page.evaluate(() => { __codes = ['CAM-1']; }); await until(async () => !await area.isVisible());
same([await look(), await page.inputValue('#add-sku'), await page.evaluate(() => [__typed, document.activeElement.id])], [OFF, 'CAM-1', [1, 'add-sku']], 'a code read is in the field as if typed, with the cursor, and the camera is off');
await page.evaluate(() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Permission denied', 'NotAllowedError'); }; });
// The place under the camera is closed again by then, so the reason is a message in the corner
const said = async () => { let all = []; await until(async () => (all = [...all, ...await toasts(page)]).length > 0); return all; };
await toasts(page); await start.click();
same([await said(), await look(), await page.inputValue('#add-sku')], [['Camera unavailable: Permission denied'], OFF, 'CAM-1'], 'a camera that is refused: off, with the reason, the field stays');

// Over HTTP there is no live picture: the button asks for a photo
await page.evaluate(() => { Object.defineProperty(window, 'isSecureContext', { value: false }); });
const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const photo = async codes => {
  await page.evaluate(codes => { __codes = codes; window.__wait = new Promise(go => { window.__go = go; }); }, codes);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), start.click()]); await chooser.setFiles({ name: 'photo.png', mimeType: 'image/png', buffer: picture });
  const during = [await area.isVisible(), await hint.innerText(), await start.isDisabled()]; await page.evaluate(() => __go()); await until(() => start.isEnabled()); return during;
};
same(await photo(['PIC-1', 'PIC-2']), [true, 'Reading barcode…', true], 'a photo is read, and the button waits for it');
same([await area.isVisible(), await toasts(page), await page.inputValue('#add-sku'), await page.evaluate(() => [__typed, document.activeElement.id])], [false, [], 'PIC-1', [2, 'add-sku']], 'its first code is in the field');
await photo([]); same([await said(), await area.isVisible(), await page.inputValue('#add-sku')], [['Could not read barcode — try again in better light.'], false, 'PIC-1'], 'a photo without a code: the reason, the field stays');
ok((await hint.textContent()).includes('Point the camera at the barcode'), 'and the camera would say again what to do');
same([await photo(['PIC-3']).then(d => d[2]), await page.inputValue('#add-sku')], [true, 'PIC-3'], 'the same photo can be taken again');
ok(!errors.length, 'no script errors', errors.join(' | '));
await browser.close(); summary();
