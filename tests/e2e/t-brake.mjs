// t-brake.mjs <port>: the sign-in brake (#65 step 8h), in Chromium through the sign-in form, on accounts of its own.
// Every request here comes from this machine, so all browsers share one address:
//   - 5 wrong passwords, then the wait text with its minutes, in English and in German; the right password is refused
//     during the wait as well
//   - another account from the same address signs in
//   - a second browser that signed in to the account before (the known-browser cookie) still signs in
//   - the app log names the wait once, without the account
// No check waits for a wait to end: server/test/signin-brake.test.ts does that with its own clock.
import { open, launch, addUsers, ok, summary, PASS } from './lib.mjs';
import { readFileSync } from 'fs';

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

await browser.close();
summary();
