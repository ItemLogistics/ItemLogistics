// t-mail-notify.mjs <port>: the card "Email notifications" (Settings > Modules > Email Delivery, #13, /js/mail-notify.js)
// and My Account, with a mail server of its own (relay.mjs): the way from Settings > Notifications to the module, on or off,
// the card before a mail server is saved above it and right after, a wrong address named, a role ticked and saved, the
// summary once a minute, and the mails about two checkouts and a lost item once the collecting time is over (a minute, here
// 6 s: app.sh): one mail to each who gets it, without what the person switched off. Staff open My Account and find the
// form of the own password. In German, dark and at phone width too. The push form on Notifications (save, Clear token) too; Send Test
// is in t-notify.mjs.
import { openDb } from './db.mjs';
import { addUsers, apiPost, dbFile, ok, open, out, PASS, settled, summary, WAIT_MS, watchCalls } from './lib.mjs';
import { relay } from './relay.mjs';

const port = +process.argv[2], shots = out(port), PAGE = '/Settings?tab=modules&section=email', PUSH = '/Settings?tab=notifications';
const db = (sql, ...a) => {
  const d = openDb(dbFile(port));
  try { return d.prepare(sql).all(...a); } finally { d.close(); }
};
const set = (key, value) => db("INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, '2026-01-01 00:00:00') ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value", key, value);
const stored = key => db('SELECT Value FROM AppSettings WHERE Key = ?', key)[0]?.Value ?? null;
const until = async (f, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await new Promise(r => setTimeout(r, 200)); } return false; };
const server = await relay(), { mails } = server;
// The plain text of a mail: quoted-printable undone, up to the HTML part
const textOf = m => Buffer.from(m.text.replace(/=\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8').split('Content-Type: text/html')[0];

const errors = [];
const watch = page => {
  page.on('pageerror', e => errors.push(e.message));
  // A refused request is logged by the browser as "Failed to load resource"; the refusals here are meant
  page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()); });
};
const { browser, context, page } = await open(port, { locale: 'en-US', onContext: watchCalls });
watch(page);
await addUsers(page, [['mona', 'Manager'], ['stan', 'Staff']]);
for (const name of ['mona', 'stan']) db('UPDATE Users SET Email = ? WHERE Username = ?', `${name}@example.test`, name);
const card = async (p, form = '#mail-notify-form') => { await p.goto(PAGE); await p.locator(`#mail-notify ${form}`).waitFor(); await p.locator('#mail-form').waitFor(); };
const said = async (p, kind) => {
  const alert = p.locator(`#mail-notify-form [role=status] .alert-${kind}`);
  await alert.waitFor({ timeout: WAIT_MS }).catch(() => {});
  return await alert.count() ? (await alert.innerText()).trim() : '';
};

for (const on of ['false', 'true']) { // the module off, then on without a mail server
  set('module.email.enabled', on);
  await page.goto(PUSH);
  const way = page.locator('.page-content p a', { hasText: 'Email Delivery' }), to = on === 'true' ? PAGE : '/Settings?tab=modules';
  ok(await page.locator('#mail-notify').count() === 0 && await way.count() === 1 && await way.getAttribute('href') === to,
    `email module ${on === 'true' ? 'on: Notifications has only the way to its screen' : 'off: only the way to the list of the modules'}`);
  await Promise.all([page.waitForURL(`**${to}`), way.click()]);
}
await page.locator('#mail-notify p').waitFor();
ok((await page.innerText('#mail-notify p')).trim() === 'Email is not set up yet.' && await page.locator('#mail-notify-form').count() === 0, 'no mail server: the card says so', await page.innerText('#mail-notify'));
// The mail server is saved above it: the form is there without a reload
const saveServer = async (name) => {
  await page.fill('#mail-name', name);
  await page.click('#mail-save');
  await page.locator('#mail-form [role=status] .alert-success').waitFor();
  await settled(page);
  ok(stored('module.email.fromName') === name, `the mail server is saved (${name})`);
};
await page.locator('#mail-form').waitFor();
await page.fill('#mail-host', '127.0.0.1');
await page.selectOption('#mail-security', 'none');
await page.fill('#mail-port', server.port);
await page.fill('#mail-from', 'inventory@example.test');
await saveServer('One');
ok(await page.locator('#mail-notify-form').count() === 1, 'and the card has its form at once');
await page.check('#mail-notify-login');
await saveServer('Two');
ok(await page.isChecked('#mail-notify-login') && await page.isVisible('#mail-notify-unsaved') && stored('email.notify.login') === null, 'a change of the card that is not saved yet stays when the mail server is saved again');
// The mail server was down: a test mail that gets through takes the error off the card too, also next to an unsaved change
for (const unsaved of [false, true]) {
  const now = Date.now(), down = { 'mail:server': { state: 'down', reason: 'no-server', since: now, retryAt: now + 600000, step: 5, fingerprint: null } };
  db("INSERT INTO NodeState (Key, Value) VALUES ('notify.targets', ?) ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value", JSON.stringify(down));
  await card(page);
  const before = await page.innerText('#mail-notify-last');
  if (unsaved) await page.check('#mail-notify-login');
  await page.fill('#mail-to', 'ops@example.test');
  await page.click('#mail-test');
  await page.locator('.alert-success', { hasText: 'Test email sent to ops@example.test.' }).waitFor();
  await settled(page);
  ok(/^No mail server can be reached/.test(before) && await page.locator('#mail-notify-last').count() === 0 && await page.isChecked('#mail-notify-login') === unsaved,
    `the mail server was down: a test mail that got through takes the error off the card${unsaved ? ', an unsaved change stays' : ''}`, before);
}
mails.length = 0;

// What the summary lists: software and licences (#459) only while their module is on
for (const on of ['true', 'false']) {
  set('module.software.enabled', on);
  await card(page);
  const hint = await page.innerText('#mail-notify-form'), names = hint.includes('Lists low stock, due maintenance, expiring items, and software and licences. Without anything to report no email is sent.');
  ok(names === (on === 'true') && hint.includes('Lists low stock, due maintenance and expiring items. Without anything to report no email is sent.') === (on === 'false'), `the summary names software and licences while their module is ${on === 'true' ? 'on' : 'off'}: ${on === 'true'}`, hint);
}
const roles = await page.locator('#mail-notify fieldset').first().innerText();
ok(/Manager\s+1 of 1 have an email address/.test(roles) && !roles.includes('@'), 'the roles say how many people have an address, not which', roles);
ok(await page.isDisabled('#mail-notify-now') === false && !await page.isVisible('#mail-notify-unsaved'), 'nothing unsaved at first');
await page.check('#mail-notify-role-Manager');
await page.check('#mail-notify-checkout');
ok(await page.isDisabled('#mail-notify-now') && await page.isVisible('#mail-notify-unsaved'), 'the summary uses the saved settings, so a change has to be saved first');
await page.fill('#mail-notify-recipients', 'ops@example.test, nobody');
await page.click('#mail-notify-save');
const refused = await said(page, 'danger');
ok(refused === 'nobody is not a valid email address.' && stored('email.roles') === null, 'a wrong address is named and nothing saved', refused);
await page.fill('#mail-notify-recipients', 'ops@example.test');
await page.click('#mail-notify-save');
ok(await said(page, 'success') === 'Notification settings saved.' && stored('email.roles') === 'Manager' && stored('email.recipients') === 'ops@example.test', 'saved');
await card(page);
ok(await page.isChecked('#mail-notify-role-Manager') && await page.isChecked('#mail-notify-lost') && await page.inputValue('#mail-notify-recipients') === 'ops@example.test', 'and shown again');

await page.click('#mail-notify-now');
// The server's minute starts while it answers, so the wait for its end below counts from the answer
const queued = await said(page, 'success'), at = Date.now();
ok(queued === 'Summary queued for 2 addresses.' && await until(() => mails.length === 2, WAIT_MS), 'the summary now: a mail to each', [queued, mails.map(m => m.to)]);
ok(mails.map(m => m.to).sort().join() === 'mona@example.test,ops@example.test' && textOf(mails[0]).includes('Fiber Patch LC-LC OS2 5 m'), 'with what is low on stock');
await page.click('#mail-notify-now');
const soon = await said(page, 'danger');
ok(soon === 'The summary can be sent once a minute.', 'and a second one within the minute is refused', soon);
await page.screenshot({ path: `${shots}mail-notify.png`, fullPage: true });

// Each person's own switches, reached through the user menu
const signedIn = async (name, options = {}) => {
  const own = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US', ...options }), p = await own.newPage();
  watch(p);
  await p.goto('/Auth/Login');
  await p.fill('#username', name).catch(() => p.locator('input[type=text]').first().fill(name));
  await p.locator('input[type=password]').first().fill(PASS);
  await Promise.all([p.waitForNavigation(), p.locator('input[type=password]').first().press('Enter')]);
  return p;
};
const mona = await signedIn('mona');
await mona.goto('/');
await mona.locator('a.dropdown-item[href="/Account"]').evaluate(a => a.click());
await mona.waitForURL('**/Account');
ok(await mona.isChecked('#mail-checkout') && await mona.isChecked('#mail-lost') && await mona.locator('#mail-login').count() === 0, 'a manager finds the events the admin switched on, all on');
await mona.uncheck('#mail-lost');
await Promise.all([mona.waitForNavigation(), mona.click('#account-mails button[type=submit]')]);
ok(mona.url().endsWith('/Account?success=saved') && !await mona.isChecked('#mail-lost') && await mona.isChecked('#mail-checkout') && (await mona.innerText('.alert-success')).trim() === 'Changes saved.', 'one switched off and saved', mona.url());
ok(await mona.locator('form[action="/Account?handler=ChangePassword"]').isVisible() && await mona.locator('main a[href^="/Settings"]').count() === 0, 'with the form of the own password');
const stan = await signedIn('stan', { locale: 'de-DE' });
await stan.goto('/Account');
const own = await stan.locator('main, .main-content, body').first().innerText();
ok(own.includes('Dieses Konto erhält zurzeit keine E-Mails.') && await stan.locator('form[action="/Account?handler=ChangePassword"]').isVisible() && await stan.locator('main a[href^="/Settings"]').count() === 0,
  'staff open the page too: no mails for the role, and the form of the own password');

// Two checkouts and one of them lost: once the collecting time is over one mail to each, without the lost one for mona.
// The time starts with the first notification that is not planned yet, so those of the sign-ins above have to be planned
const marks = () => db("SELECT (SELECT CAST(Value AS INTEGER) FROM NodeState WHERE Key = 'mail.planned-to') AS mark, (SELECT max(Id) FROM Notifications) AS newest")[0];
const allPlanned = () => until(() => { const { mark, newest } = marks(); return mark !== null && mark >= newest; }, WAIT_MS);
const noneOpen = () => until(() => !db("SELECT 1 FROM NotificationDeliveries WHERE Channel = 'mail' AND State IN ('pending', 'sending')").length, WAIT_MS);
ok(await allPlanned(), 'everything before is planned');
// The collecting time is 6 s here. When it ran out between the first checkout and the lost item, as on a computer that
// stood still, more than one mail to each is right: then the round is made again with other items, at most 5 times
const free = db('SELECT Id, Name FROM InventoryItems WHERE ItemType = 1 AND Quantity - CheckedOutCount - LostCount > 2 ORDER BY Id LIMIT 10');
let items, together = false;
while (!together && free.length >= 2) {
  items = free.splice(0, 2);
  mails.length = 0;
  const before = marks().newest, took = [];
  for (const item of items) took.push((await apiPost(page, '/api/inventory/checkout', { itemId: item.Id, checkedOutBy: 'Bob', quantity: 1 })).status());
  ok(took.every(status => status === 200), 'two checkouts booked', took);
  const record = db('SELECT Id FROM CheckoutRecords WHERE InventoryItemId = ? ORDER BY Id DESC LIMIT 1', items[0].Id)[0].Id;
  const lost = (await apiPost(page, '/api/inventory/lost', { recordId: record, notes: '' })).status();
  ok(lost === 200 && db('SELECT IsLost FROM CheckoutRecords WHERE Id = ?', record)[0].IsLost === 1, 'one marked lost', lost);
  // All three are booked and none is planned yet, so one plan holds them all
  together = marks().mark <= before;
  if (!together) { await allPlanned(); await noneOpen(); }
}
ok(together, 'the checkouts and the lost item came within one collecting time');
await until(() => mails.length >= 2, 100000);
await new Promise(r => setTimeout(r, 6000)); // a second plan, which would send the same again
const [forMona, forOps] = ['mona', 'ops'].map(name => mails.filter(m => m.to === `${name}@example.test`));
ok(mails.length === 2 && forMona.length === 1 && forOps.length === 1, 'one mail to each, none to the role that is not ticked', mails.map(m => m.to));
ok(forOps[0] && items.every(i => textOf(forOps[0]).includes(i.Name)) && /lost/i.test(textOf(forOps[0])), 'the other address gets everything', forOps[0] && textOf(forOps[0]).slice(-300));
ok(forMona[0] && items.every(i => textOf(forMona[0]).includes(i.Name)) && !/lost/i.test(textOf(forMona[0])), 'the manager gets no line about what was lost', forMona[0] && textOf(forMona[0]).slice(-300));
await card(page);
ok(/^Last email sent .*\d (AM|PM)\.$/.test((await page.innerText('#mail-notify-last')).trim()), 'the card says when the last mail was sent', await page.innerText('#mail-notify-last'));

// The push form on its own tab
await page.goto(PUSH);
await page.fill('[name=ntfyTopic]', 'e2e-topic');
await page.fill('[name=ntfyToken]', 'e2e-token');
await Promise.all([page.waitForNavigation(), page.click('form[action*="SaveNotifications"] button[type=submit]')]);
ok(stored('ntfy.token') === 'e2e-token' && stored('ntfy.topic') === 'e2e-topic' && stored('email.roles') === 'Manager', 'the push settings are saved, the mail settings stay');
page.once('dialog', d => d.accept());
await Promise.all([page.waitForNavigation(), page.click('[onclick="clearToken()"]')]);
ok(!stored('ntfy.token') && stored('ntfy.topic') === 'e2e-topic', 'Clear token still works');

// German, dark, phone width
const phone = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'de-DE', colorScheme: 'dark', viewport: { width: 390, height: 800 }, storageState: await context.storageState() });
await phone.addInitScript(() => localStorage.setItem('it-theme', 'dark'));
const small = await phone.newPage();
watch(small);
const fits = async (what, box) => {
  const wide = await small.evaluate(sel => ({ dark: document.documentElement.getAttribute('data-bs-theme'), page: Math.max(...[document.documentElement, document.getElementById('content-wrapper')].filter(e => e).map(e => e.scrollWidth - e.clientWidth)),
    out: [...document.querySelectorAll(sel)].filter(e => e.getBoundingClientRect().right > innerWidth + 0.5).map(e => e.id || e.tagName) }), box);
  ok(wide.dark === 'dark' && wide.page <= 0 && wide.out.length === 0, `${what}: dark, and nothing wider than the phone`, wide);
};
await card(small);
const german = await small.locator('#mail-notify').innerText();
ok(german.includes('E-Mail-Benachrichtigungen') && german.includes('Montags um 07:00') && !/\b(Send|Summary|Events|Save|More)\b/.test(german), 'the card in German', german);
await fits('the card', '#mail-notify *');
await small.screenshot({ path: `${shots}mail-notify-phone.png`, fullPage: true });
await new Promise(r => setTimeout(r, Math.max(0, at + 61000 - Date.now()))); // the minute since the first one
await small.click('#mail-notify-now');
ok(await said(small, 'success') === 'Zusammenfassung wird an 2 Adressen gesendet.', 'the summary in German');
set('email.roles', 'Admin');
await small.goto('/Account');
ok((await small.locator('#account-mails').innerText()).includes('Artikel ') && (await small.innerText('h1')).trim() === 'Mein Konto', 'My Account in German', await small.innerText('body'));
await fits('My Account', '#account-mails *');
await small.screenshot({ path: `${shots}account-phone.png`, fullPage: true });
await small.goto(PUSH);
const line = small.locator('.page-content p', { has: small.locator('a[href="/Settings?tab=modules&section=email"]') });
ok((await line.innerText()).trim() === 'Wer worüber E-Mails erhält, wird im Modul E-Mail-Versand festgelegt.', 'the way from Notifications in German', await line.innerText());
await fits('Notifications', '.page-content *');
await small.screenshot({ path: `${shots}notifications-phone.png`, fullPage: true });
ok(errors.length === 0, 'no error in the console', errors);
await browser.close();
server.close();
summary();
