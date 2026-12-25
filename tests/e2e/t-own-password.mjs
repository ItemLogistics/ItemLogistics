// t-own-password.mjs <port>: Staff change their own password on "My Account" (#200), on a phone: the way there, what is refused, the
// change, the sign-out and the sign-in with the new password. Another device of the account is signed out, the Settings stay closed,
// and a form without the token of this sign-in, or with that of another account, changes nothing.
import { DatabaseSync } from 'node:sqlite';
import { open, ok, summary, addUsers, signIn, openMenu, dbFile, out, PASS, WAIT_MS } from './lib.mjs';
const port = +process.argv[2], base = `http://localhost:${port}`, NEW = 'E2e-Staff-Only-43!', shots = out(port);
const db = (sql, ...a) => { const d = new DatabaseSync(dbFile(port), { readOnly: true, timeout: 20000 }); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const hash = name => db('select PasswordHash h from Users where Username=?', name)[0].h;

const { browser, page } = await open(port, { locale: 'en-US' });
await addUsers(page, [['e2e-staff', 'Staff'], ['e2e-other', 'Staff']]);
const other = await signIn(port, false, 'e2e-staff'), stranger = await signIn(port, false, 'e2e-other'), adminHash = hash('testadmin'), strangerHash = hash('e2e-other');

const errors = [], phone = await browser.newContext({ baseURL: base, locale: 'en-US', viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true });
const me = await phone.newPage(); me.on('pageerror', e => errors.push(`${me.url()} ${e.message}`));
const enter = async password => {
  await me.goto('/Auth/Login'); await me.fill('#username', 'e2e-staff'); await me.fill('#password', password);
  await Promise.all([me.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/Auth/Login'), { timeout: WAIT_MS }), me.press('#password', 'Enter')]);
};
const signedIn = async cookie => (await fetch(base + '/Account', { headers: { cookie: `inv_session=${cookie}` }, redirect: 'manual' })).status === 200;
const form = me.locator('form[action="/Account?handler=ChangePassword"]');
const change = async (current, next, again = next) => {
  for (const [name, value] of Object.entries({ CurrentPassword: current, NewPassword: next, ConfirmPassword: again })) await form.locator(`[name=${name}]`).fill(value);
  await Promise.all([me.waitForNavigation({ timeout: WAIT_MS }), form.locator('button[type=submit]').click()]);
  return `${new URL(me.url()).search} ${(await me.locator('main .alert').innerText()).trim()}`;
};

await enter(PASS); await me.waitForURL(url => !url.pathname.startsWith('/Auth/'), { timeout: WAIT_MS });
await openMenu(me); await Promise.all([me.waitForURL('**/Account', { timeout: WAIT_MS }), me.locator('#menuModal a[href="/Account"]').click()]);
ok(await form.isVisible() && await me.locator('main a[href^="/Settings"]').count() === 0, 'the menu of the phone leads to the form, and nothing there to the Settings');
const wide = await me.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(wide <= 0, 'the page is not wider than the phone', wide); await me.screenshot({ path: `${shots}form.png`, fullPage: true });

ok(await change('Not-The-Password-1', NEW) === '?error=wrong Current password is incorrect.', 'the present password must be right', me.url());
ok(await change(PASS, NEW, NEW + 'x') === '?error=different Passwords do not match.', 'both new ones must be equal', me.url());
await me.screenshot({ path: `${shots}refused.png` });
const was = hash('e2e-staff');
await form.locator('[name=CurrentPassword]').fill(PASS); await form.locator('[name=NewPassword]').pressSequentially('short'); await form.locator('[name=ConfirmPassword]').fill('short');
await form.locator('button[type=submit]').click();
ok(await form.locator('[name=NewPassword]').evaluate(f => f.validity.tooShort), 'one that is too short is not sent');

// As another site's page would send it: without a token, with the token of another account, and with a token but no sign-in
const send = async (cookie, token) => (await fetch(base + '/Account?handler=ChangePassword', { method: 'POST', redirect: 'manual', headers: { cookie: `inv_session=${cookie}` },
  body: new URLSearchParams({ CurrentPassword: PASS, NewPassword: NEW, ConfirmPassword: NEW, ...(token ? { __RequestVerificationToken: token } : {}) }) })).status;
const tokenOf = async cookie => (await (await fetch(base + '/Account', { headers: { cookie: `inv_session=${cookie}` } })).text()).match(/name="__RequestVerificationToken"[^>]*value="([^"]+)"/)[1];
const refused = [await send(other.cookie), await send(other.cookie, await tokenOf(stranger.cookie)), await send('', await tokenOf(other.cookie))];
ok(refused[0] === 400 && refused[1] === 400 && refused[2] !== 200 && hash('e2e-staff') === was, 'a form without the token of this sign-in changes nothing', refused);

ok(await signedIn(other.cookie), 'another device is signed in');
await me.goto('/Account');
ok(await change(PASS, NEW) === '?success=password Password updated successfully.', 'then it is changed', me.url());
await me.screenshot({ path: `${shots}changed.png` });
ok(!await signedIn(other.cookie) && (await me.goto('/Account')).status() === 200 && await form.isVisible(), 'the other device is signed out, this one goes on');
ok(hash('testadmin') === adminHash && hash('e2e-other') === strangerHash && await signedIn(stranger.cookie), 'no other account has changed');
await me.goto('/Settings?tab=account');
ok(await me.locator('form[action*="/Settings"]').count() === 0, 'the Settings stay closed', me.url());

await me.goto('/'); await openMenu(me);
await Promise.all([me.waitForURL('**/Auth/Login*', { timeout: WAIT_MS }), me.locator('#menuModal form[action$="/Auth/Logout"] button').click()]);
await enter(PASS); await me.goto('/Account');
ok(new URL(me.url()).pathname === '/Auth/Login', 'signed out, the old password does not sign in any more', me.url());
await enter(NEW); await me.waitForURL(url => !url.pathname.startsWith('/Auth/'), { timeout: WAIT_MS });
ok((await me.goto('/Account')).status() === 200 && await form.isVisible(), 'the new one does', me.url());

// In German, on the narrowest phone
const narrow = await browser.newContext({ baseURL: base, locale: 'de-DE', viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true });
await narrow.addCookies((await phone.cookies()).filter(c => c.name === 'inv_session')); const de = await narrow.newPage(); await de.goto('/Account?error=wait-15');
const german = await de.locator('main').innerText(), over = await de.evaluate(() => document.documentElement.scrollWidth - innerWidth);
ok(german.includes('Aktuelles Passwort') && german.includes('15 Minuten') && over <= 0, 'in German, and on a narrow phone', `${over} ${german}`); await de.screenshot({ path: `${shots}german.png`, fullPage: true });
ok(!errors.length, 'no script errors', errors.join(' | '));
await browser.close(); summary();
