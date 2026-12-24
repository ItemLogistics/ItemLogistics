// t-inventory.mjs <port>: the list of the Inventory page (#199, U4b). The chips and the orders are addresses: each leads to as many
// rows as its number says, the back button and a reload show the same list, and what stands in the search field goes along. The
// names are reached with the arrow keys and open the item with Enter, and the cursor comes back to them, but not after the mouse. A search without a hit offers
// a new item with that name. The width of the list decides on the columns; on a phone every button is 44 px high and nothing is
// wider than the screen. Paper gets every row with all ten columns. A Viewer gets no button that changes something.
import { open, ok, summary, PASS, until } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2];
const d = new DatabaseSync(new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname, { timeout: 20000 });
const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const some = d.prepare('select Id id, Name name from InventoryItems where ItemType=0 and Quantity>0 order by Id limit 3').all();
some.forEach(({ id }, i) => d.prepare('update InventoryItems set ExpiryDate=? where Id=?').run(day([-900, 9, 900][i]), id));
// More rows than the first page of the list has
for (let i = 1; i <= 12; i++) d.prepare(`insert into InventoryItems (Name,Quantity,LocationRequired,MinimumQuantity,IsPublic,IsMetadataMatched,CreatedAt,UpdatedAt,CreatedByUserId,ItemType)
  values (?,1,0,0,0,0,'2026-01-01 00:00:00','2026-01-01 00:00:00',1,0)`).run(`zz Extra ${i}`);
d.exec("update InventoryItems set Name='Überspannungsschutz', SKU='Ü-7' where Name='zz Extra 12'");
d.exec("insert into Users(Username,FirstName,LastName,Email,PasswordHash,Role,IsActive,CreatedAt) select 'vic','Vic','Test','vic@example.test',PasswordHash,2,1,CreatedAt from Users where Id=1");
const total = d.prepare('select count(*) n from InventoryItems').get().n; d.close();

const { browser, page } = await open(port, { locale: 'en-US', viewport: { width: 1360, height: 900 } });
const errors = []; page.on('pageerror', e => errors.push(e.message));
const rows = page.locator('#inv-tbody tr'), address = () => new URL(page.url()).search;
const chip = name => page.locator('.il-chip').filter({ hasText: new RegExp(`^${name} \\d+$`) });
const names = (visible = '') => page.locator(`#inv-tbody tr${visible} .il-inv-title b`).allInnerTexts();

// ── Chips and orders ──
await page.goto('/Inventory');
ok(await rows.count() === total && await page.locator('#inv-tbody tr:visible').count() === 50, 'every row is there, 50 on the first page of the list', total);
await page.locator('#inv-pg-next').click();
ok(await page.locator('#inv-tbody tr:visible').count() === total - 50, 'the rest on the second');
for (const name of ['Low Stock', 'Expired or expiring soon', 'Lost', 'Checked Out', 'Reusable', 'Consumable', 'Kit']) {
  await page.goto('/Inventory');
  const count = Number((await chip(name).innerText()).match(/\d+$/)[0]), there = await chip(name).getAttribute('href');
  await chip(name).click(); await page.waitForURL(u => u.pathname + u.search === there);
  ok(count > 0 && await rows.count() === count && await chip(name).getAttribute('aria-current') === 'true', `${name}: as many rows as the chip says`, `${count} ${there}`);
}
await page.goto('/Inventory?type=reusable'); await chip('Checked Out').click(); await page.waitForURL(/state=out/);
await page.locator('th.il-c-av a').click(); await page.waitForURL(/sort=av/);
const sorted = await names(), numbers = (await page.locator('#inv-tbody .il-c-av b').allInnerTexts()).map(Number);
ok(address() === '?state=out&type=reusable&sort=av' && numbers.length > 2 && numbers.every((n, i) => i === 0 || numbers[i - 1] <= n), 'the chips and the order add up in the address', numbers.join());
ok(await page.locator('th.il-c-av').getAttribute('aria-sort') === 'ascending' && await page.inputValue('#inv-sort') === 'av', 'the head and the field name the order');
await page.reload(); ok((await names()).join() === sorted.join(), 'the same list after a reload');
await page.getByRole('link', { name: 'Reverse order' }).click(); await page.waitForURL(/sort=-av/);
ok(Number(await page.locator('#inv-tbody .il-c-av b').first().innerText()) === numbers.at(-1), 'the other way round');
await page.goBack(); await page.waitForURL(/sort=av/);
ok((await names()).join() === sorted.join(), 'the back button leads to the list before');
await page.selectOption('#inv-sort', 'exp'); await page.waitForURL(/sort=exp/);
ok(address() === '?state=out&type=reusable&sort=exp', 'the field orders too, and an empty search is left out of the address', address());
await page.goto('/Inventory?sort=exp'); const dated = await names(); ok(dated[0] === some[0].name && dated.indexOf(some[1].name) < dated.indexOf(some[2].name), 'the item that expired first comes first', dated[0]);
// What is typed goes along, sent or not
await page.goto('/Inventory'); await page.fill('#desk-q', 'cable'); await until(async () => await page.locator('#inv-tbody tr:visible').count() < 50);
{ const n = await page.locator('#inv-tbody tr:visible').count(), said = (await page.innerText('.il-inv-count > span')).trim(); ok(said === `${n} items`, 'the number above the list is that of the rows', [n, said]); }
await page.locator('th.il-c-name a').click(); await page.waitForURL(/sort=-name/);
ok(address() === '?sort=-name&q=cable' && await page.inputValue('#desk-q') === 'cable', 'the search goes along with a link', address());
await page.goto('/Inventory?state=out&type=reusable&sort=-name'); const lent = await names(); await page.fill('#desk-q', lent[0]);
await until(async () => await page.locator('#inv-tbody tr:visible').count() === 1); await page.selectOption('#inv-sort', 'sku'); await page.waitForURL(u => u.searchParams.has('q'));
ok(['state=out', 'type=reusable', 'sort=sku', new URLSearchParams({ q: lent[0] }).toString()].every(part => address().slice(1).split('&').includes(part)) && (await names()).includes(lent[0]), 'and with the field for the order, and the chips go along', address());
// The server finds what the field showed: small letters for an Ü, and a text that ends in the next column
for (const typed of ['überspannung', 'schutz ü-7']) {
  await page.goto('/Inventory'); await page.fill('#desk-q', typed); await until(async () => await page.locator('#inv-tbody tr:visible').count() === 1);
  await page.locator('th.il-c-name a').click(); await page.waitForURL(/sort=-name/);
  ok((await names()).join() === 'Überspannungsschutz', `"${typed}" keeps its row when the order changes`, (await names()).join());
}

// ── Keys ──
await page.goto('/Inventory?type=reusable'); const first = page.locator('#inv-tbody .il-inv-name').first(), focused = () => page.evaluate(() => document.activeElement.closest('.il-inv-name')?.querySelector('b').textContent);
const list = await names(); await first.focus();
await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); ok(await focused() === list[2], 'down', await focused());
await page.keyboard.press('ArrowUp'); ok(await focused() === list[1], 'up');
await page.keyboard.press('End'); ok(await focused() === list.at(-1), 'to the last'); await page.keyboard.press('ArrowDown'); ok(await focused() === list.at(-1), 'and no further');
await page.keyboard.press('Home'); ok(await focused() === list[0], 'to the first'); await page.keyboard.press('ArrowDown');
const title = page.locator('#item-panel #modal-item-name'), inside = id => until(() => page.evaluate(id => !!document.activeElement.closest(id), id));
// Escape counts only once the window has the cursor. Gone is a window when the page can scroll again: then the cursor is back too
const closed = async () => { await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.body.classList.contains('modal-open') && !document.querySelector('.modal.show')); };
const opened = async name => await until(async () => await title.count() === 1 && await title.innerText() === name && await page.locator('#item-panel #modal-content').isVisible());
ok(await opened(list[1]), 'the item is shown beside the list');
await page.locator('#btn-switch-edit').waitFor(); await page.locator('#btn-switch-edit').focus(); await page.keyboard.press('Enter'); await inside('#editItemModal');
await closed(); ok(await until(() => page.evaluate(() => document.activeElement.id === 'btn-switch-edit')), 'its edit window closed, the cursor is on the button that opened it');
await page.keyboard.press('Escape'); ok(await focused() === list[1], 'and Escape leads to the name in the list', await focused());
// Else the Enter of the next scan would open the item again
await page.locator('main').getByRole('button', { name: 'Add Item' }).click(); await inside('#addItemModal');
await closed(); ok(await focused() === undefined, 'another window opened with the mouse leaves the names alone', await focused());
await page.locator('#btn-switch-edit').click(); await inside('#editItemModal'); await closed(); ok(await focused() === undefined, 'so does the edit window', await focused());

// ── Nothing found ──
await page.goto('/Inventory'); const none = page.locator('.no-match');
await page.fill('#desk-q', 'Brand new thing'); await none.waitFor();
ok(await page.locator('.il-inv-table').isHidden() && /No items found\./.test(await none.innerText()), 'no hit while typing', await none.innerText());
const adds = async what => {
  await none.getByRole('button', { name: 'Add Item' }).click(); await page.locator('#addItemModal.show').waitFor();
  ok(await until(async () => await page.inputValue('#add-name') === 'Brand new thing'), what, await page.inputValue('#add-name'));
};
await adds('a new item gets the name that was searched for');
await page.goto('/Inventory?q=Brand+new+thing'); await adds('also when the server found nothing');
await page.goto('/Inventory?state=out&q=zzz-nothing'); await none.getByRole('link', { name: 'Clear filters' }).click(); await page.waitForURL(u => u.search === '');
ok(await rows.count() === total, 'its link shows everything');

// ── Widths ──
const heads = () => page.locator('.il-inv-table th').evaluateAll(all => all.filter(th => th.offsetParent).map(th => th.innerText.trim()).join());
const wide = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
for (const [width, want] of [[1920, 'Name,Location,Available,Min,Expiry,Status'], [1440, 'Name,Location,Available,Status'], [1024, ''], [768, 'Name,Location,Available,Status'], [390, ''], [360, '']]) {
  await page.setViewportSize({ width, height: 800 }); await page.goto('/Inventory');
  ok(await heads() === want && await wide() <= 0, `${width} px: the columns that fit`, await heads());
  if (width > 899) continue;
  const small = await page.locator('main :is(a, button, select, input):visible').evaluateAll(all => all.filter(el => { const r = el.getBoundingClientRect(); return r.height < 43.9 || (el.matches('.il-btn-sq') && r.width < 43.9); }).map(el => `${el.className}|${el.textContent.trim().slice(0, 20)}|${el.getBoundingClientRect().height}`));
  ok(small.length === 0, `${width} px: everything can be hit with a finger`, small.slice(0, 5).join(' ; '));
}
const shown = (await page.locator('#inv-tbody tr').first().innerText()).replace(/\s+/g, ' ');
ok(await page.locator('#inv-tbody tr').first().locator('.il-inv-short').isVisible() && await page.locator('#inv-tbody tr').first().locator('.il-inv-wide').isHidden(), 'on a phone the place and the number stand below the name', shown);
await page.goto('/Inventory?type=kit'); ok(await chip('Kit').evaluate(el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }), 'the chosen chip is in sight');

// ── Paper ──
await page.setViewportSize({ width: 390, height: 800 }); await page.goto('/Inventory');
await page.emulateMedia({ media: 'print' }); await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
ok(await heads() === 'Name,Type,Category,SKU,Location,Qty,Available,Min,Expiry,Status' && await page.locator('#inv-tbody tr:visible').count() === total, 'paper: every row, all ten columns', await heads());
ok(await page.locator('.il-chips, #inv-filters, #inv-pg-bar, .il-inv-short, .il-inv-wide, #item-panel').filter({ visible: true }).count() === 0, 'paper: no chip, no field, no button, no line of the phone');
await page.evaluate(() => window.dispatchEvent(new Event('afterprint'))); await page.emulateMedia({ media: null });
ok(await page.locator('#inv-tbody tr:visible').count() === 50, 'after printing the pages are back');

// ── Roles ──
const viewer = await (await browser.newContext({ baseURL: 'http://localhost:' + port, locale: 'en-US' })).newPage(); viewer.on('pageerror', e => errors.push(e.message));
await viewer.goto('/Auth/Login'); await viewer.locator('input[type=text],input:not([type])').first().fill('vic'); await viewer.locator('input[type=password]').first().fill(PASS);
await Promise.all([viewer.waitForNavigation(), viewer.locator('input[type=password]').first().press('Enter')]);
for (const path of ['/Inventory', '/Inventory?q=zzz-nothing']) {
  await viewer.goto(path);
  ok(await viewer.getByRole('button', { name: /Add Item|Import|Metadata|Delete/ }).count() === 0 && await viewer.locator('.il-chip').count() === 9, 'a Viewer: the chips, no button that changes something', path);
}
ok(errors.length === 0, 'no script error', errors.join(' | '));
await browser.close(); summary();
