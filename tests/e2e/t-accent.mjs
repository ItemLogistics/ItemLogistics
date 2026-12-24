// t-accent.mjs <port>: the accent colour of an account (#199). "My Account" of each role has the seven colours; a choice shows at
// once and is gone after a reload without "Save"; saved, it is in the first tag of every page with the icon of the tab, on a
// second device, in the dark theme, on the phone bar and at the Terminal; what is printed, another account and the pages
// after signing out stay petrol.
import { open, ok, openMenu, summary, addUsers, launch, out, PASS, WAIT_MS } from './lib.mjs';
const port = +process.argv[2], O = out(port), base = `http://localhost:${port}`;
const errs = [], watch = page => page.on('pageerror', e => errs.push(`${page.url()}: ${e.message}`));
// As css/accents.css has them: the main button in the light and in the dark theme, and links and the crate on dark ground
const COLOURS = {
  petrol: ['#0f5561', '#1f7a8a', '#7dbbc6'], blue: ['#234b85', '#396ebc', '#85b1f1'], violet: ['#553d7a', '#7d5eb0', '#b9a1e4'], berry: ['#733153', '#a8507d', '#df95b8'],
  copper: ['#723a1a', '#a55a30', '#de9e7e'], green: ['#245832', '#3a7e4b', '#8abe94'], slate: ['#434c59', '#626f7f', '#a6b0be'],
};
const rgb = hex => `rgb(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
const look = page => page.evaluate(() => {
  const style = (selector, name) => { const e = document.querySelector(selector); return e && getComputedStyle(e)[name]; };
  return {
    accent: document.documentElement.dataset.accent ?? null, icon: new URL(document.querySelector('link[rel=icon]').href).pathname,
    button: style('main .btn-primary, .btn-primary', 'backgroundColor'), crate: style('#topnav .brand-mark path', 'fill'), scan: style('.phone-bar-scan', 'backgroundColor'),
    link: getComputedStyle(document.documentElement).getPropertyValue('--il-accent').trim(),
  };
});
const theme = (page, name) => page.evaluate(name => { document.documentElement.setAttribute('data-bs-theme', name); }, name);
// A button has a transition of its colour: its end
const buttonIs = (page, hex) => page.waitForFunction(want => getComputedStyle(document.querySelector('main .btn-primary')).backgroundColor === want, rgb(hex), { timeout: WAIT_MS }).then(() => true, () => false);
const save = page => Promise.all([page.waitForURL('**/Account?success=saved', { timeout: WAIT_MS }), page.locator('#account-accent button[type=submit]').click()]);
const signInAs = async (name, options = {}) => {
  const browser = await launch('chromium'), context = await browser.newContext({ baseURL: base, locale: 'en-US', ...options }), page = await context.newPage(); watch(page);
  await page.goto('/Auth/Login'); await page.fill('[name=username]', name); await page.fill('[name=password]', PASS);
  await Promise.all([page.waitForNavigation(), page.locator('[name=password]').press('Enter')]);
  return { browser, page };
};
const { browser, page } = await open(port, { locale: 'en-US', viewport: { width: 1360, height: 900 } }); watch(page);
await addUsers(page, [['mia', 'Manager'], ['vic', 'Viewer'], ['sue', 'Staff']]);

await page.goto('/Account');
const card = await page.evaluate(() => [...document.querySelectorAll('#account-accent .il-swatch')].map(e => ({ name: e.innerText.trim(), value: e.querySelector('input').value, checked: e.querySelector('input').checked, colour: getComputedStyle(e.querySelector('span')).backgroundColor })));
ok(card.map(c => c.name).join() === 'Petrol,Blue,Violet,Berry,Copper,Green,Slate' && card.every(c => c.colour === rgb(COLOURS[c.value][0]) && c.checked === (c.value === 'petrol')),
  'the seven colours with their swatches, petrol chosen', card);
await theme(page, 'dark');
const dark = await page.evaluate(() => [...document.querySelectorAll('#account-accent .il-swatch > span')].map(e => getComputedStyle(e).backgroundColor).join());
ok(dark === Object.values(COLOURS).map(c => rgb(c[1])).join(), 'the swatches in the dark theme', dark);
await theme(page, 'light');
const before = await look(page);
ok(before.accent === null && before.icon === '/favicon.svg' && before.crate === rgb(COLOURS.petrol[2]), 'without a choice: petrol, also the crate on the desk', before);

// Each colour, shown by the choice alone
const wrong = [];
for (const [key, [light, darker, accent]] of Object.entries(COLOURS)) {
  await page.locator(`#account-accent input[value=${key}]`).check();
  if (!await buttonIs(page, light)) wrong.push(`${key} light`);
  const seen = await look(page); if (seen.crate !== rgb(accent) || seen.link !== light) wrong.push(`${key} ${JSON.stringify(seen)}`);
  await theme(page, 'dark'); if (!await buttonIs(page, darker)) wrong.push(`${key} dark`);
  if ((await look(page)).link !== accent) wrong.push(`${key} dark link`);
  await theme(page, 'light');
}
ok(!wrong.length, 'a choice shows at once, in both themes, with the crate on the desk', wrong.join(' | '));
await page.reload();
ok((await look(page)).accent === null && await page.locator('#account-accent input[value=petrol]').isChecked(), 'not saved: petrol again after a reload, and ticked');
// With the keyboard: the arrow chooses, Enter saves
await page.locator('#account-accent input[value=petrol]').focus();
for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
await Promise.all([page.waitForURL('**/Account?success=saved', { timeout: WAIT_MS }), page.keyboard.press('Enter')]);
let now = await look(page);
ok(now.accent === 'berry' && now.icon === '/favicon-berry.svg' && await page.locator('.alert-success').isVisible() && await page.locator('#account-accent input[value=berry]').isChecked(), 'saved with the keyboard: the page and the icon of the tab are berry', now);
ok((await page.request.get('/favicon-berry.svg')).headers()['content-type'] === 'image/svg+xml', 'the icon is served');

for (const url of ['/', '/Inventory', '/Clients', '/Reports', '/Settings?tab=account', '/UserGuide', '/Terminal', '/no-such-page']) {
  // In the answer itself, so that the first paint has it
  const r = await page.request.get(url, { headers: { Accept: 'text/html' } }), html = await r.text();
  if (!/<html lang="en" data-accent="berry">/.test(html) || !/favicon-berry\.svg\?v=/.test(html)) wrong.push(`${url} ${r.status()}`);
}
ok(!wrong.length, 'every page has it in its first tag, the Terminal and "not found" too', wrong.join(' | '));
await page.goto('/Terminal');
now = await look(page);
ok(now.accent === 'berry' && now.button === rgb(COLOURS.berry[0]), 'the Terminal is berry', now);
await page.goto('/Account'); await page.emulateMedia({ media: 'print' });
now = await look(page);
ok(now.link === COLOURS.petrol[0], 'on paper it is petrol', now);
await page.emulateMedia({ media: 'screen' });

{ // A second device of the same account: a phone in the dark theme
  const second = await open(port, { locale: 'de-DE', colorScheme: 'dark', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); watch(second.page);
  await second.page.evaluate(() => localStorage.setItem('it-theme', 'dark')); await second.page.goto('/Account');
  now = await look(second.page);
  ok(now.accent === 'berry' && now.button === rgb(COLOURS.berry[1]) && now.scan === rgb(COLOURS.berry[1]) && now.crate === rgb(COLOURS.berry[2]), 'a second device has it, with the scan button of the phone bar', now);
  const narrow = await second.page.evaluate(() => ({ low: [...document.querySelectorAll('.il-swatch')].filter(e => e.offsetHeight < 44).length, wide: document.getElementById('content-wrapper').scrollWidth > innerWidth }));
  ok(!narrow.low && !narrow.wide, 'phone: each colour is at least 44 px high and the page fits', narrow);
  await second.page.screenshot({ path: `${O}/accent-phone.png` });
  await second.browser.close();
}
for (const [name, accent] of [['mia', 'copper'], ['vic', 'blue'], ['sue', 'green']]) {
  const other = await signInAs(name);
  await other.page.goto('/Clients'); // staff begin at the Terminal, which has no menu
  await openMenu(other.page); await Promise.all([other.page.waitForURL('**/Account'), other.page.locator('#user-menu a[href="/Account"]').click()]);
  const own = (await look(other.page)).accent;
  await other.page.locator(`#account-accent input[value=${accent}]`).check(); await save(other.page);
  ok(own === null && (await look(other.page)).accent === accent, `${name}: has petrol until the own choice, which is kept`, own);
  await other.browser.close();
}
await page.goto('/Account');
ok((await look(page)).accent === 'berry', 'the choice of the others changed nothing here');
await openMenu(page);
await Promise.all([page.waitForURL('**/Auth/Login*', { timeout: WAIT_MS }), page.locator('#user-menu form[action="/Auth/Logout"] button').click()]);
now = await page.evaluate(() => ({ accent: document.documentElement.dataset.accent ?? null, icon: new URL(document.querySelector('link[rel=icon]').href).pathname }));
ok(now.accent === null && now.icon === '/favicon.svg', 'signed out: the sign-in page is petrol', now);
await browser.close();
ok(!errs.length, 'no script errors', errs.join(' | ')); summary();
