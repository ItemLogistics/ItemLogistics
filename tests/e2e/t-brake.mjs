// t-brake.mjs <port>: the sign-in brake (#65 step 8h) and the brake on reset requests (8i), in Chromium through the
// sign-in and forgot forms, on accounts of its own. Every request here comes from this machine, so all browsers share
// one address:
//   - 5 wrong passwords, then the wait text with its minutes, in English and in German; the right password is refused
//     during the wait as well
//   - another account from the same address signs in
//   - a second browser that signed in to the account before (the known-browser cookie) still signs in
//   - the app log names the wait once, without the account
//   - with mail set up (a server nobody runs, as t-mail.sh; put back at the end): 5 reset requests for the account,
//     then the forgot page's wait text in English and German; the known browser's request still gets the confirmation
// No check waits for a wait to end: server/test/signin-brake.test.ts and signin-forgot.test.ts do that with their own
// clocks.
import { open, launch, addUsers, ok, summary, PASS } from './lib.mjs';
import { readFileSync } from 'fs';
import { DatabaseSync } from 'node:sqlite';

const port = +process.argv[2];
const base = `http://localhost:${port}`;
const log = new URL(`./.data/log-${port}`, import.meta.url).pathname;
const run = Date.now().toString(36);
const [held, other] = [`brake-held-${run}`, `brake-other-${run}`];

const admin = await open(port);
const added = await addUsers(admin.page, [[held, 'Viewer'], [other, 'Viewer']]);
ok(added.every(r => r.includes('success')), 'two accounts of its own', added);
await admin.browser.close();

const browser = await launch();
// One sign-in through the form; the answer's status and the message the page shows, if any
async function signIn(context, username, password) {
  const page = await context.newPage();
  await page.goto('/Auth/Login');
  await page.fill('#username', username);
  await page.fill('#password', password);
  const answer = page.waitForResponse(r => r.url().endsWith('/Auth/Login') && r.request().method() === 'POST');
  await page.click('#login-btn');
  const res = await answer;
  let message = '';
  if (res.ok()) await page.waitForURL(u => !u.pathname.startsWith('/Auth/'));
  else message = (await page.locator('#login-error:not(.d-none)').textContent()).trim();
  const result = { status: res.status(), message, retryAfter: res.headers()['retry-after'] ?? null };
  await page.close();
  return result;
}
const signOut = context => context.clearCookies({ name: 'inv_session' });

// The known browser: signs in to the account first, then signs out (the sign-in ends, its cookie of the account stays)
const known = await browser.newContext({ baseURL: base, locale: 'en-US' });
ok((await signIn(known, held, PASS)).status === 200, 'the known browser signs in first');
ok((await known.cookies()).some(c => c.name === 'inv_known' && c.path === '/Auth' && c.httpOnly), 'and keeps the known-browser cookie');
await signOut(known);

const lines = () => readFileSync(log, 'utf8').split('\n').filter(l => l.includes('sign-in brake:'));
const before = lines().length;
const stranger = await browser.newContext({ baseURL: base, locale: 'en-US' });
const wrong = [];
for (let i = 0; i < 5; i++) wrong.push(await signIn(stranger, held, `wrong-${i}`));
ok(wrong.every(r => r.status === 400 && r.message === 'Invalid username or password.'), '5 wrong passwords: refused one by one', wrong);
const waits = await signIn(stranger, held, 'wrong-5');
ok(waits.status === 429 && waits.message === 'Too many failed sign-ins. Try again in 15 minutes.', 'then the wait text', waits);
ok(Number(waits.retryAfter) > 840 && Number(waits.retryAfter) <= 900, 'Retry-After: the rest of the wait in seconds', waits.retryAfter);
const right = await signIn(stranger, held, PASS);
ok(right.status === 429 && /15 minutes\.$/.test(right.message), 'the right password is refused during the wait', right);
const german = await browser.newContext({ baseURL: base, locale: 'de-DE' });
const inGerman = await signIn(german, held, PASS);
ok(inGerman.status === 429 && inGerman.message === 'Zu viele fehlgeschlagene Anmeldungen. In 15 Minuten noch einmal versuchen.',
  'in German too', inGerman);
await german.close();

ok((await signIn(stranger, other, PASS)).status === 200, 'another account from the same address signs in');
ok((await signIn(known, held, PASS)).status === 200, 'the known browser still signs in to the held account');

const logged = lines().slice(before);
ok(logged.length === 1 && /sign-in brake: login from (127\.0\.0\.1|::1) waits 15 min"/.test(logged[0]) && !logged[0].includes(held),
  'the app log names the wait once, without the account', logged);

// The forgot page, with mail set up for the length of this part
const db = new DatabaseSync(new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname, { timeout: 20000 });
const MAIL = [['module.email.enabled', 'true'], ['module.email.smtpHost', '127.0.0.1'], ['module.email.smtpPort', '9'],
  ['module.email.smtpSecurity', 'none'], ['module.email.fromAddress', 'app@example.test']];
const kept = MAIL.map(([key]) => db.prepare('SELECT Key, Value, UpdatedAt FROM AppSettings WHERE Key = ?').get(key));
for (const kv of MAIL) db.prepare("INSERT OR REPLACE INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, '2026-01-01 00:00:00')").run(...kv);
// One request through the forgot form; the answer's status and the text of the page's alert
async function forgot(context, input) {
  const page = await context.newPage();
  await page.goto('/Auth/ForgotPassword');
  await page.fill('input[name="Input.UsernameOrEmail"]', input);
  const answer = page.waitForResponse(r => r.url().endsWith('/Auth/ForgotPassword') && r.request().method() === 'POST');
  await page.click('.card-body button[type=submit]');
  const res = await answer;
  await page.waitForLoadState();
  const result = { status: res.status(), alert: (await page.locator('.card-body .alert').first().innerText()).trim(), retryAfter: res.headers()['retry-after'] ?? null };
  await page.close();
  return result;
}
// Signed out: a new browser, and the known one without its sign-in
const asker = await browser.newContext({ baseURL: base, locale: 'en-US' });
await signOut(known);
try {
  const asked = [];
  for (let i = 0; i < 5; i++) asked.push(await forgot(asker, held));
  ok(asked.every(r => r.status === 200 && r.alert.startsWith('If that account exists')), '5 reset requests: the confirmation each time', asked);
  const held6 = await forgot(asker, held);
  ok(held6.status === 429 && held6.alert === 'Too many reset requests. Try again in 15 minutes.', 'then the forgot page\'s wait text', held6);
  ok(Number(held6.retryAfter) > 840 && Number(held6.retryAfter) <= 900, 'Retry-After on the forgot page too', held6.retryAfter);
  const germanForgot = await browser.newContext({ baseURL: base, locale: 'de-DE' });
  const forgotDe = await forgot(germanForgot, held);
  ok(forgotDe.status === 429 && forgotDe.alert === 'Zu viele Anfragen zum Zurücksetzen. In 15 Minuten noch einmal versuchen.', 'in German too', forgotDe);
  await germanForgot.close();
  const knownForgot = await forgot(known, held);
  ok(knownForgot.status === 200 && knownForgot.alert.startsWith('If that account exists'), 'the known browser\'s request still answers', knownForgot);
  ok(lines().slice(before).some(l => /sign-in brake: forgot from (127\.0\.0\.1|::1) waits 15 min"/.test(l) && !l.includes(held)),
    'the app log names the forgot wait, without the account');
} finally {
  for (const [i, [key]] of MAIL.entries()) {
    if (kept[i]) db.prepare('INSERT OR REPLACE INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, ?)').run(kept[i].Key, kept[i].Value, kept[i].UpdatedAt);
    else db.prepare('DELETE FROM AppSettings WHERE Key = ?').run(key);
  }
  db.close();
}

await browser.close();
summary();
