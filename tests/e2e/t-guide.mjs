// t-guide.mjs <port>: the user guide (#200). A link to a section, opened cold, shows it at the top, in both languages; the other language
// opens at the same section and leaves the app as it is; the contents and the select mark the section in view, on a phone on its side
// too, where another box scrolls, and at the end of the text; the select of a phone goes to a section and lets go of the cursor, so that a
// scan goes into the desk field; the buttons copy and print, one section alone on at most 3 pages; nothing scrolls sideways at 390, 820
// and 1360 px, light and dark; its pictures are there, in the language of the guide and the colours of the theme, light on paper; without a script everything can be read. No request leaves the app nor asks for /guide/.
// PDFs and a picture of each size in .data/out-<port>/.
import { writeFileSync } from 'node:fs';
import { open, ok, until, out as outDir, summary, toasts, watchToasts, WAIT_MS } from './lib.mjs';

const port = +process.argv[2], out = outDir(port), errors = [], asked = [];
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
async function start(options) {
  const all = await open(port, options);
  // What it prints is for paper only: the window of the browser for it never opens
  await all.context.addInitScript(() => { window.print = () => { window.__printed = (window.__printed ?? 0) + 1; }; });
  await watchToasts(all.context);
  all.page.on('pageerror', e => errors.push(e.message));
  all.page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  all.page.on('request', r => asked.push(r.url()));
  return all;
}
// How far a section stands below the desk, or below the select of a phone, which stays in view; and what is marked
// Right after a click on a link the page may not be there yet: then it stands nowhere
const look = (page, id) => page.evaluate(id => {
  if (!['guide-select', 'guide-language', 'guide-text', id].every(part => document.getElementById(part))) return { y: -1 };
  const shown = [...document.querySelectorAll('#topnav, #guide-select')].filter(e => e.checkVisibility()).map(e => e.getBoundingClientRect().bottom);
  return { y: Math.round(document.getElementById(id).getBoundingClientRect().top - Math.max(0, ...shown)),
    marked: document.querySelector('.guide-list [aria-current]')?.hash, chosen: document.getElementById('guide-select').value,
    other: (a => a.pathname + a.search + a.hash)(document.getElementById('guide-language')),
    app: document.documentElement.lang, guide: document.getElementById('guide-text').lang };
}, id);
/** Waits until the section stands at the top and is marked. */
async function atTop(page, id, what, more = () => true) {
  let is; const good = await until(async () => { is = await look(page, id); return is.y >= 0 && is.y <= 40 && is.marked === `#${id}` && is.chosen === id && more(is); });
  ok(good, what, good ? '' : is);
}

for (const [locale, app, other] of [['en-US', 'en', 'de'], ['de-DE', 'de', 'en']]) {
  const { browser, page } = await start({ locale, viewport: { width: 1360, height: 900 } });
  await page.goto('/UserGuide#phone-app');
  await atTop(page, 'phone-app', `${app}: a link to a section shows it at the top, marked in the contents`, is => is.app === app && is.guide === app && is.other === `/UserGuide?lang=${other}#phone-app`);
  // Its link is at the top of the guide: the way up to it marks the first section and must not lose the one the address names
  await page.evaluate(() => document.getElementById('guide-language').scrollIntoView({ block: 'center' }));
  const up = await until(async () => (await look(page, 'first-login')).marked === '#first-login');
  ok(up && (await look(page, 'first-login')).other === `/UserGuide?lang=${other}#phone-app`, `${app}: scrolled up to the link of the other language: it keeps the section`, await look(page, 'first-login'));
  await page.click('#guide-language'); await page.waitForURL(url => url.searchParams.get('lang') === other);
  await atTop(page, 'phone-app', `${app}: the other language opens at the same section, the app keeps its own`, is => is.app === app && is.guide === other && is.other === '/UserGuide#phone-app');
  // A part of a section keeps its address, and the link of the app's own language comes back without ?lang=
  await page.goto(`/UserGuide?lang=${other}#check-places`);
  ok(await until(async () => (await look(page, 'check-places')).other === '/UserGuide#check-places'), `${app}: the address of a part goes to the other language too`);
  const back = await page.locator(`a[href^="/language/${other}"]`).first().getAttribute('href');
  ok(back === `/language/${other}?returnUrl=%2FUserGuide`, `${app}: the language of the app comes back to the plain guide`, back);

  // The contents mark what is scrolled to, and scroll with it
  await page.goto('/UserGuide');
  await until(async () => (await look(page, 'first-login')).marked === '#first-login');
  ok((await look(page, 'first-login')).other === `/UserGuide?lang=${other}`, `${app}: at the top the other language opens at the top`);
  for (const id of ['csv', 'dark-mode']) {
    await page.evaluate(id => document.getElementById(id).scrollIntoView(), id);
    await atTop(page, id, `${app}: scrolled to ${id}: marked`, is => is.other === `/UserGuide?lang=${other}#${id}`);
    ok(await page.evaluate(() => { const a = document.querySelector('.guide-list [aria-current]').getBoundingClientRect(), l = document.querySelector('.guide-list').getBoundingClientRect(); return a.top >= l.top && a.bottom <= l.bottom; }), `${app}: its entry is in view in the contents`);
  }
  // The last sections are too short to get to the top: the one asked for is marked, at the end without a wish the last one
  const last = await page.locator('.guide-list a').evaluateAll(all => all.slice(-2).map(a => a.hash));
  await page.evaluate(() => document.querySelector('.guide-end').scrollIntoView());
  ok(await until(async () => { const is = await look(page, last[1].slice(1)); return is.y > 40 && is.marked === last[1] && is.other === `/UserGuide?lang=${other}${last[1]}`; }), `${app}: scrolled to the end: the last section is marked, though it is not at the top`, await look(page, last[1].slice(1)));
  for (const hash of last) { await page.click(`.guide-list a[href="${hash}"]`); ok(await until(async () => (await look(page, hash.slice(1))).marked === hash), `${app}: ${hash} at the end of the guide is marked once chosen`); }
  await browser.close();
}

{ // On a computer: copy, print, dark, every address
  const { browser, context, page } = await start({ locale: 'en-US', viewport: { width: 1360, height: 900 } });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/UserGuide#database');
  const code = page.locator('#database .guide-code').first();
  // Every text the button had is kept, as "Copied" goes by itself after 2 s
  await code.locator('button').evaluate(b => { window.__said = []; new MutationObserver(() => window.__said.push(b.textContent)).observe(b, { childList: true, characterData: true, subtree: true }); });
  await code.locator('button').click();
  const said = await until(() => page.evaluate(() => window.__said.includes('Copied')));
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  ok(said && copied === await code.locator('code').innerText(), 'the button copies the command and says so', copied);
  await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: undefined }); });
  await until(async () => await code.locator('button').innerText() === 'Copy'); await code.locator('button').click();
  ok(await page.evaluate(() => getSelection().toString()) === copied, 'without a clipboard (plain http) the text is selected', copied);
  await until(async () => await code.locator('button').innerText() === 'Copy'); await page.evaluate(() => { getSelection().removeAllRanges(); document.execCommand = () => false; }); await code.locator('button').click();
  ok(await until(async () => (await toasts(page)).some(said => said.includes('It is selected and can be copied with the keyboard.'))) && await page.evaluate(() => getSelection().toString()) === copied && await code.locator('button').innerText() === 'Copy', 'and when it cannot be copied at all a message says so');

  const paper = () => page.evaluate(() => { const seen = s => [...document.querySelectorAll(s)].filter(e => e.checkVisibility()); return {
    sections: seen('#guide-text section').map(e => e.id), h2: seen('h2').length, title: seen('.print-title').map(e => e.textContent).join(),
    cut: [...document.querySelectorAll('.table-responsive')].filter(e => e.checkVisibility() && e.scrollWidth > e.clientWidth + 1).map(e => e.closest('section').id),
    other: seen('#topnav, #guide-contents, .guide-copy, .guide-print, #guide-language, #guide-print, footer').map(e => e.id || e.className), wide: document.documentElement.scrollWidth - innerWidth }; });
  const pages = async name => { const file = await page.pdf({ format: 'A4' }); writeFileSync(`${out}guide-${name}.pdf`, file); return (file.toString('latin1').match(/\/Type \/Page\b(?!s)/g) ?? []).length; };
  const all = await page.locator('#guide-text section').count(), chapters = await page.locator('.guide-chapter').count();
  await page.click('#guide-print'); await page.setViewportSize({ width: 718, height: 1000 }); await page.emulateMedia({ media: 'print' });
  const whole = await paper(), sheets = await pages('all');
  ok(await page.evaluate(() => window.__printed) === 1 && whole.sections.length === all && whole.h2 === all && /^ItemLogistics - User Guide - v\S+$/.test(whole.title) && !whole.other.length && !whole.cut.length && whole.wide <= 0 && sheets >= chapters && sheets < 90,
    'the whole guide on paper: every section, name and version, no button, no table cut off', { ...whole, sections: whole.sections.length, all, sheets });
  // Every chapter but the first asks for a new sheet, and gets it: without that the same text needs fewer
  const breaks = await page.locator('.guide-chapter').evaluateAll(all => all.map(e => getComputedStyle(e).breakBefore));
  const unbroken = await page.addStyleTag({ content: '.guide-chapter.guide-chapter.guide-chapter { break-before: auto !important; }' }), run = await pages('unbroken');
  await unbroken.evaluate(e => e.remove());
  ok(chapters === await page.locator('#guide-select optgroup').count() && breaks.join() === ['auto', ...Array(chapters - 1).fill('page')].join() && run < sheets, 'on paper every chapter starts on a new sheet', { chapters, breaks, sheets, run });
  await page.emulateMedia({ media: 'screen' }); await page.setViewportSize({ width: 1360, height: 900 });
  await page.click('#csv .guide-print'); await page.emulateMedia({ media: 'print' });
  const one = await paper(), few = await pages('one');
  ok(await page.evaluate(() => window.__printed) === 2 && one.sections.join() === 'csv' && one.h2 === 1 && one.title === whole.title && few >= 1 && few <= 3, 'one section on paper: nothing else, at most 3 pages', { ...one, few });
  // Still as on paper: on the screen no section is ever left out
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  const after = await paper();
  ok(after.sections.length === all && after.h2 === all, 'after printing one section the next print has all of them', after.sections.length);
  await page.emulateMedia({ media: 'screen' });

  // A scan while nothing has the cursor
  await page.goto('/UserGuide'); await page.keyboard.type('NO-SUCH-CODE-1');
  ok(await until(async () => await page.inputValue('#desk-q') === 'NO-SUCH-CODE-1'), 'what is typed with the cursor nowhere goes into the desk field');
  await browser.close();
}

for (const [name, options] of [['390', phone], ['820', { ...phone, viewport: { width: 820, height: 1180 } }], ['1360', { viewport: { width: 1360, height: 900 } }]]) for (const colorScheme of ['light', 'dark']) {
  const { browser, page } = await start({ locale: 'de-DE', ...options, colorScheme });
  await page.evaluate(theme => localStorage.setItem('it-theme', theme), colorScheme); await page.goto('/UserGuide#barcode-scanning');
  await atTop(page, 'barcode-scanning', `${name} px, ${colorScheme}: the section at the top`);
  const r = await page.evaluate(() => ({
    theme: document.documentElement.dataset.bsTheme ?? 'light',
    wide: [document.documentElement, document.getElementById('content-wrapper'), document.getElementById('app-wrapper')].filter(e => e.scrollWidth > e.clientWidth).map(e => e.id || e.tagName),
    // What is used with a finger, without the links in the text
    small: matchMedia('(pointer: coarse)').matches ? [...document.querySelectorAll('main :is(.btn, select)')].filter(e => e.checkVisibility() && e.getBoundingClientRect().height < 43.5).map(e => e.className) : [],
    tiny: [...document.querySelectorAll('main *')].filter(e => e.checkVisibility() && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 12.5).map(e => e.outerHTML.slice(0, 60)),
    // What is set as code is on one line in a table, a date with its hyphens too; a table wider than its box has the shade that says so, under cells that let it through
    broken: [...document.querySelectorAll('.guide-body td code')].filter(e => e.getClientRects().length > 1).map(e => e.textContent),
    scrolled: [...document.querySelectorAll('.guide-body .table-responsive')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.closest('section').id),
    unsaid: [...document.querySelectorAll('.guide-body .table-responsive')].filter(e => !/local.*scroll/.test(getComputedStyle(e).backgroundAttachment) || getComputedStyle(e.querySelector('tbody td')).backgroundColor !== 'rgba(0, 0, 0, 0)').length,
    select: document.getElementById('guide-select').checkVisibility(), list: document.querySelector('.guide-list').checkVisibility() }));
  ok(!r.wide.length && !r.small.length && !r.tiny.length && r.theme === colorScheme && r.select === (name !== '1360') && r.list === (name === '1360'), `${name} px, ${colorScheme}: as wide as the screen, 44 px for a finger, no tiny letters`, r);
  ok(!r.broken.length && !r.unsaid && (name !== '390' || ['roles', 'modules', 'csv'].every(id => r.scrolled.includes(id))), `${name} px, ${colorScheme}: no word of a table is broken, a wide one says that it scrolls`, { broken: r.broken, scrolled: r.scrolled, unsaid: r.unsaid });
  await page.screenshot({ path: `${out}guide-${name}-${colorScheme}.png` });
  // The pictures. The dark ones load when they come near: each is looked at once
  const pictures = () => page.locator('.guide-picture img').evaluateAll(all => all.map(e => ({ file: new URL(e.src).pathname.split('/').pop(), theme: e.src.includes('-dark.') ? 'dark' : 'light', seen: e.checkVisibility(),
    loaded: e.complete && e.naturalWidth === +e.getAttribute('width') && e.naturalHeight === +e.getAttribute('height'), wide: e.clientWidth, box: e.parentElement.clientWidth, scrolls: getComputedStyle(e.parentElement).overflowX === 'auto' })));
  for (const picture of await page.locator('.guide-picture').all()) {
    await picture.evaluate(e => e.scrollIntoView({ block: 'center' }));
    await until(() => picture.evaluate(e => [...e.children].filter(img => img.checkVisibility()).every(img => img.complete && img.naturalWidth)));
  }
  await page.screenshot({ path: `${out}guide-pictures-${name}-${colorScheme}.png` });
  const seen = (await pictures()).filter(p => p.seen), broken = seen.filter(p => !p.loaded || p.theme !== colorScheme || !p.file.endsWith(`-de-${colorScheme}.png`));
  ok(seen.length === 8 && !broken.length, `${name} px, ${colorScheme}: eight pictures in German, each in the colours of the theme`, broken.length ? broken : seen.length);
  const unloaded = (await pictures()).filter(p => p.theme === 'dark' && p.loaded).length;
  ok(colorScheme === 'dark' || !unloaded, `${name} px, ${colorScheme}: the light theme loads no dark picture`, unloaded);
  // On a phone exactly the wide ones are wider than their box
  const scrolling = seen.filter(p => p.wide > p.box), names = scrolling.map(p => p.file.split('-')[0]).sort().join();
  ok(names === (name === '390' ? 'client,desk,inventory,labels,overview' : '') && scrolling.every(p => p.wide >= 700 && p.scrolls), `${name} px, ${colorScheme}: ${name === '390' ? 'the five wide pictures stay readable and scroll in their box, the three tall ones fit' : 'every picture fits its column'}`, seen.map(p => [p.file, p.wide, p.box]));
  // As the browser prints it from this theme, before site.js has a say
  await page.emulateMedia({ media: 'print' });
  const paper = (await pictures()).filter(p => p.seen);
  ok(paper.length === 8 && paper.every(p => p.theme === 'light' && p.loaded), `${name} px, ${colorScheme}: paper has the light pictures`, paper.filter(p => p.theme !== 'light' || !p.loaded));
  await browser.close();
}

{ // The select of a phone, and a phone on its side, where the desk scrolls away
  const { browser, page } = await start({ locale: 'de-DE', ...phone }); await page.goto('/UserGuide');
  await page.locator('#guide-select').focus(); await page.selectOption('#guide-select', 'kits');
  await atTop(page, 'kits', 'the select goes to the section', is => is.other === '/UserGuide?lang=en#kits');
  ok(new URL(page.url()).hash === '#kits' && await page.evaluate(() => document.activeElement === document.body), 'its address is that of the page, and the cursor has left the select', page.url());
  await page.evaluate(() => document.getElementById('csv').scrollIntoView()); await atTop(page, 'csv', 'scrolled on: the select shows that section');
  await page.selectOption('#guide-select', 'kits');
  await atTop(page, 'kits', 'the select goes back to the section the address still names');
  await page.keyboard.type('NO-SUCH-CODE-2');
  ok(await until(async () => await page.inputValue('#desk-q') === 'NO-SUCH-CODE-2'), 'a scan after it goes into the desk field');
  await page.goto('/Inventory');
  ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.body.scrollHeight <= innerHeight), 'the list of the inventory has one scroll area');
  await page.setViewportSize({ width: 844, height: 390 }); await page.goto('/UserGuide#kits');
  await atTop(page, 'kits', 'on its side: the section at the top');
  await page.evaluate(() => document.getElementById('csv').scrollIntoView());
  await atTop(page, 'csv', 'on its side: scrolled to another section: marked');
  await browser.close();
}

{ // Without a script: the text, the contents and its links
  const { browser, context } = await start({ locale: 'de-DE' }), state = await context.storageState();
  const plain = await browser.newContext({ baseURL: `http://localhost:${port}`, storageState: state, javaScriptEnabled: false, viewport: { width: 1360, height: 900 } }), page = await plain.newPage();
  await page.goto('/UserGuide'); await page.click('.guide-list a[href="#kits"]');
  const box = await page.locator('#kits').boundingBox({ timeout: WAIT_MS }), desk = await page.locator('#topnav').boundingBox();
  ok(box.y >= desk.height && box.y < desk.height + 40, 'without a script the contents lead to the section', { box, desk });
  await browser.close();
}
const away = asked.filter(u => !/^(data|blob):/.test(u) && (!u.startsWith(`http://localhost:${port}/`) || new URL(u).pathname.startsWith('/guide')));
ok(asked.length > 20 && !away.length, 'nothing is asked of another server nor of /guide/', away.slice(0, 5));
ok(!errors.length, 'no script error', errors.slice(0, 5));
summary();
