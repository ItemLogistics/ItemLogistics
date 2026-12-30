// t-scan-views-sides.mjs <port>: what the scan view Parts (#462) offers with Installed Parts or Software off, in the scan window and on the Terminal: both, each alone, and none
// of them, with nothing and with something still installed. The software on the device, which is booked at once and never a row, also when its answer
// is lost. No more requests for a scan than in "Scan several". A Viewer. A phone in German with a camera, light and dark. The bookings: t-scan-views-parts.mjs.
import { launch, ok, summary, until, settled } from './lib.mjs';
import { asCamera, begin, flat, keep } from './scan-view-pages.mjs';
import { partsData } from './scan-parts-data.mjs';
const all = await begin(+process.argv[2]), { errors, sent, db, turn, browser, as, window_, terminal } = all;
turn(true); turn(true, 'machines');
const { unit, inside, install, clean, ask, ram, ssd } = await partsData(all);
const software = sn => db('select e.Name n, e.Version v from DeviceSoftware d join SoftwareEntries e on e.Id=d.SoftwareId where d.UnitId=? order by e.Name', unit(sn)).map(r => [r.n, r.v].filter(Boolean).join(' ')).join(', ');
const modules = (machines, soft) => { turn(machines, 'machines'); turn(soft, 'software'); };
const putOn = [], watchPut = p => p.on('request', r => { if (r.method() === 'POST' && r.url().includes('/api/software/')) putOn.push([r.url().split('/api/software/')[1], r.postDataJSON().requestId]); });

const staff = await as('viewstaff'); watchPut(staff);
const views = [window_(staff), terminal(staff)], tiles = async p => (await p.locator('#scan-tiles [data-view]').evaluateAll(els => els.filter(el => el.checkVisibility()).map(el => el.textContent.replace(/\s+/g, ' ').trim()))).join();
const parts = w => ({ box: w.l.locator('.scan-device'), side: which => w.l.locator(`[data-side=${which}]`), device: async () => await w.l.locator('.scan-device-name').isVisible() ? flat(await w.l.locator('.scan-device-name').innerText()) : '' });
/** The page with no view remembered: the tiles, once the page knows whether something is installed */
const fresh = async w => { await w.p.goto('/Inventory'); await keep(w.p, null); await w.open(); await settled(w.p); };

for (const w of views) {
  const { p, name } = w, inWindow = name === 'window', is = (cond, what, detail) => ok(cond, `${name}: ${what}`, detail), { box, side, device } = parts(w), says = async () => flat(await w.send.innerText());
  const sides = async () => (await w.l.locator('[data-side]').evaluateAll(els => els.filter(el => el.checkVisibility()).map(el => el.textContent.trim()))).join();
  modules(true, false); await clean();

  // ── Installed Parts alone ──
  await fresh(w); is(await tiles(p) === 'Check Out,Check In,Review,Parts,Everything', 'Installed Parts alone: Parts', await tiles(p)); await w.tile('parts').click(); await w.scan('PL-1');
  is(await w.l.locator('[data-act=into]').count() === 1 && await sides() === 'Install parts,Take Out', 'with both sides', await sides()); await w.l.locator('[data-act=into]').click(); await settled(p); is(await device() === 'Laptop (S/N PL-1)' && !await box.locator('[data-act=add]').count(), 'and nothing about software'); await w.empty();

  // ── Both: the software on the device, beside the rows ──
  modules(true, true); await fresh(w); await w.tile('parts').click(); await w.scan('PS-1', 'PR-1');
  if (inWindow) {
    const form = box.locator('.il-usw-form'), add = box.locator('[data-act=add]'); await add.click(); await form.waitFor(); await form.locator('[data-field=name]').fill('Debian'); await w.shot('sides-form');
    await w.scan('PV-SSD'); is(await form.locator('[data-field=name]').inputValue() === 'Debian' && (await w.rows()).length === 2, 'a scan does not take what was typed', await form.count() ? await form.locator('[data-field=name]').inputValue() : 'no form');
    await p.route('**/api/software/put', async route => { await route.fetch(); await route.abort(); }, { times: 1 }); await form.locator('[data-go]').click(); await settled(p); is(software('PS-1') === 'Debian' && await form.count() === 1, 'without an answer the form stays', software('PS-1'));
    await until(async () => { if (await box.locator('[data-entry]', { hasText: 'Debian' }).count()) return true; await form.locator('[data-go]').click({ timeout: 2000 }).catch(() => {}); await settled(p); return false; });
    is(putOn.filter(([way]) => way === 'put').length === 2 && new Set(putOn.map(([, id]) => id)).size === 1 && db("select count(*) n from SoftwareEntries where Name='Debian'")[0].n === 1 && (await w.rows()).length === 2 && await says() === 'Install 2 in Server (S/N PS-1)', 'sent again it is on the device once, and the rows wait as before', `${JSON.stringify(putOn)} ${await says()}`); await w.shot('sides-both');
    await w.scan('PL-1'); is(!sent.some(body => body.rows.some(r => r.itemId === undefined)), 'no row is software');
  } else is(flat(await box.innerText()).includes('Debian') && !await box.locator('[data-act]').count(), 'the Terminal only shows it', flat(await box.innerText()));
  await w.shot('sides-rows'); await w.empty();

  // ── Software alone: the device, and no list ──
  modules(false, true); await clean(); await fresh(w);
  if (inWindow) {
    is(await tiles(p) === 'Check Out,Check In,Review,Software,Everything', 'Software alone: Software', await tiles(p)); await w.tile('parts').click(); await settled(p);
    is(await w.view() === 'install' && !await sides() && !await w.send.isVisible() && !await w.job.isVisible() && flat(await box.innerText()) === 'Scan the device', 'one side, and no list', flat(await w.l.innerText())); await w.shot('sides-software-start');
    await w.scan('PS-1'); is(await device() === 'Server (S/N PS-1)' && flat(await box.innerText()).includes('Debian') && !await w.send.isVisible(), 'a piece with a number is the device', flat(await box.innerText())); await w.shot('sides-software');
    await w.scan('PL-2'); is(await device() === 'Laptop (S/N PL-2)' && flat(await box.innerText()).includes('Laptop has no category, so it cannot have software.'), 'each one takes the place of the last, and one that cannot have software says why', flat(await box.innerText()));
    await w.scan('PV-SSD', 'CM-9', 'V-100'); is(!(await w.rows()).length && (await w.lines()).length === 2 && (await w.lines()).join().includes('Only a piece with a serial number can have software.') && (await w.lines()).join().includes("This is a client's machine.") && await device() === 'Laptop (S/N PL-2)', 'nothing else is one, and nothing is ever a row', (await w.lines()).join(' | ')); await w.shot('sides-software-lines');
    await w.bar('out').click(); await w.scan('PR-1'); is((await w.rows()).length === 1 && await w.send.isVisible(), 'in the other views the list is there', await says()); await w.empty();
  } else is(await tiles(p) === 'Check Out,Check In,Review,Everything', 'Software alone: the Terminal has nothing of it', await tiles(p));

  // ── Something is still installed ──
  turn(true, 'machines'); await install('PL-1', [ram, 'PR-1'], [ssd, 2]); turn(false, 'machines'); await fresh(w);
  is(await tiles(p) === `Check Out,Check In,Review,${inWindow ? 'Parts and software' : 'Parts'},Everything`, 'Software alone, with something still installed: it can come out', await tiles(p)); await w.tile('parts').click(); await settled(p);
  if (inWindow) { is(await sides() === 'Software,Take Out', 'as the second side', await sides()); await side('takeout').click(); } else is(await w.view() === 'takeout' && !await sides(), 'the Terminal has only that side', await sides());
  await w.scan('PL-1'); await box.locator('[data-part]').first().waitFor(); await box.locator('[data-part]').first().click(); await settled(p); await w.l.locator('[data-in=stock]').click(); await w.shot('sides-left'); await w.send.click(); await settled(p); is(inside('PL-1') === 'SSD 2', 'it is out', inside('PL-1'));

  // ── Both off ──
  modules(false, false); await fresh(w); is(await tiles(p) === 'Check Out,Check In,Review,Parts,Everything', 'both off, with something still installed: Parts', await tiles(p)); await w.tile('parts').click(); await settled(p);
  is(await w.view() === 'takeout' && !await sides() && await w.l.locator('.scan-in').isVisible(), 'which only takes out', `${await w.view()} ${await sides()}`); await w.shot('sides-none');
  await w.scan('PV-SSD'); await w.l.locator('[data-in=stock]').click(); is((await w.rows()).length === 1 && await says() === '1 back in stock', 'also by a scan', await says()); await w.empty();
  await w.open(); is(await until(async () => await w.view() === 'takeout'), 'opened again it is that view, once the page knows that something is installed', await w.view());
  await clean(); await fresh(w); is(await tiles(p) === 'Check Out,Check In,Review,Everything', 'both off and nothing installed: nothing of it', await tiles(p));
  await keep(p, 'parts'); await w.open(); await settled(p); is(await w.view() === 'tiles', 'and a view that is no longer there is asked for', await w.view());

  // ── A scan asks the server no more than in "Scan several" ──
  modules(true, true); const calls = async scan => { const asked = [], hear = r => { if (/\/api\//.test(r.url()) && !r.url().includes('always-on')) asked.push(r.url().split('/api/')[1].split('?')[0]); }; await settled(p); p.on('request', hear); await scan(); await settled(p); p.off('request', hear); return asked; };
  turn(false); await w.open(); if (!inWindow) await p.evaluate(() => scans.on() || scans.toggle()); const today = await calls(() => w.scan('PR-1', 'PV-SSD')); await w.empty(); turn(true);
  await p.goto('/Inventory'); await keep(p, 'parts'); await w.open(); await w.scan('PS-1'); const now = await calls(() => w.scan('PR-1', 'PV-SSD')); is(now.length > 0 && now.length <= today.length, 'a scan asks no more than in "Scan several"', `${now} / ${today}`); await w.empty();
}
const viewer = await as('viewviewer'); await viewer.goto('/Inventory'); ok(!await viewer.locator('#scan-views, .scan-device').count(), 'a Viewer has nothing of it');
await viewer.context().close(); await staff.context().close();

// ── A phone in German, with a camera ──
const eye = await launch('chromium', { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
for (const [theme, width] of [['light', 390], ['dark', 360]]) {
  const cam = await as('viewstaff', { viewport: { width, height: 740 }, isMobile: true, hasTouch: true, locale: 'de-DE' }, eye); await cam.addInitScript(theme => localStorage.setItem('it-theme', theme), theme); await asCamera(cam.context());
  const show = (...codes) => cam.evaluate(codes => { window.__show = () => codes; window.__seen = 0; }, codes), looked = n => until(() => cam.evaluate(n => __seen >= n, n)), reads = () => cam.evaluate(() => [...document.querySelectorAll('video')].some(v => v.srcObject));
  for (const w of [window_(cam), terminal(cam)]) {
    const { name } = w, inWindow = name === 'window', is = (cond, what, detail) => ok(cond, `${name}, phone ${theme}: ${what}`, detail), says = async () => flat(await w.send.innerText()), { box, side, device } = parts(w);
    // Nothing is wider than the page, no button is cut off, and what is pressed is big enough
    const fits = async what => is(await cam.evaluate(() => document.documentElement.scrollWidth) === width && await cam.locator('#scan-bar button, #scan-tiles button, #scan-list button, #term-list button').evaluateAll(all => all.filter(el => el.checkVisibility()).every(el => el.getBoundingClientRect().height >= 36 && el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth)), `${what} fits`);
    modules(true, true); await clean(); ask(true); await cam.goto('/Inventory'); await keep(cam, null); await w.open('tap');
    is(await tiles(cam) === `Ausleihen,Zurückgeben,Prüfen,${inWindow ? 'Teile und Software' : 'Teile'},Alles`, 'the tiles', await tiles(cam)); await w.shot(`sides-phone-${theme}-tiles`); await fits('a tile'); await w.tile('parts').tap(); is(await until(reads), 'the tap on the tile starts the camera'); await fits('the start'); await w.shot(`sides-phone-${theme}-start`);
    await show('PS-1'); await until(async () => await device() === 'Server (S/N PS-1)'); await looked(12); is(!(await w.lines()).length && !(await w.rows()).length, 'the camera held on the device sees it once', (await w.lines()).join());
    // A box with both labels is one part, in either order
    for (const codes of [['PV-RAM', 'PR-1'], ['PR-1', 'PV-RAM']]) { await show(codes[0]); await looked(6); await show(...codes); await looked(20); await settled(cam); await until(async () => (await w.l.innerText()).includes('PR-1')); is((await w.l.locator('[data-i]').count()) === 1 && !(await w.lines()).length, `a box with two labels is one part, ${codes[0]} first`, `${await w.l.locator('[data-i]').count()} ${(await w.lines()).join()}`); await show(); await looked(30); if (codes[0] === 'PV-RAM') await w.l.locator('[data-act=remove]').tap(); }
    await show('PV-SSD'); await until(async () => (await w.rows()).length === 2); await show(); is(await says() === '2 in Server (S/N PS-1) einbauen', 'the button in German', await says()); await fits('the list'); await w.shot(`sides-phone-${theme}-rows`);
    await w.send.tap(); await settled(cam); is(inside('PS-1') === 'RAM PR-1, SSD 1', 'they are in it', inside('PS-1'));
    await show('PL-3'); await w.l.locator('[data-act=into]').waitFor(); await show(); await fits('the question about the next device'); await w.shot(`sides-phone-${theme}-next`); await w.l.locator('[data-act=into]').tap(); await settled(cam); is(await device() === 'Laptop (S/N PL-3)', 'the next device', await device());
    await side('takeout').tap(); await settled(cam); await show('PS-1'); await box.locator('[data-part]').first().waitFor(); await show(); await fits('what is in it'); await box.scrollIntoViewIfNeeded(); await w.shot(`sides-phone-${theme}-inside`);
    // A part that is held in front of the camera: once a row, then quiet
    await show('PR-1'); await until(async () => (await w.rows()).length === 1); await looked(12); is((await w.rows()).length === 1 && !(await w.lines()).length && flat(await w.l.locator('[data-i]').innerText()).includes('Aus Server (S/N PS-1) ausbauen'), 'a part by its label', flat(await w.l.locator('[data-i]').innerText())); await show();
    await w.l.locator('[data-in=check]').tap(); is(await says() === '1 in Prüfung: View Check', 'into check', await says()); await w.send.scrollIntoViewIfNeeded(); await fits('its row'); await w.shot(`sides-phone-${theme}-out`); await w.send.tap(); await settled(cam); is(inside('PS-1') === 'SSD 1', 'and it is out', inside('PS-1'));
    if (inWindow) { modules(false, true); await w.open(); await settled(cam); await side('install').tap(); is(!await w.send.isVisible(), 'Software alone has no list'); await w.scan('PS-1'); await until(async () => await device() !== ''); await fits('the software'); await w.shot(`sides-phone-${theme}-software`); }
  }
  await cam.context().close();
}
await eye.close();
// On a desk the bar has all names beside each other, also the long German ones
modules(true, true); const desk = await as('viewstaff', { locale: 'de-DE' });
for (const w of [window_(desk), terminal(desk)]) { await desk.goto('/Inventory'); await keep(desk, null); await w.open(); await w.tile('parts').click(); await w.scan('PS-1'); const bar = await desk.locator('#scan-bar .scan-all button').evaluateAll(all => all.map(el => { const [out, name] = [el, el.querySelector('span')].map(x => x.getBoundingClientRect()); return [Math.round(out.top), name.left >= out.left + 4 && name.right <= out.right - 4]; }));
  ok(bar.length === 5 && bar.every(([top, isIn]) => top === bar[0][0] && isIn), `${w.name}, German desk: the bar in one line, no name cut off`, JSON.stringify(bar)); await w.shot('sides-desk-de'); }
await desk.context().close();
ok(errors.length === 0, 'no script errors', errors.join(' | ')); summary(); await browser.close();
