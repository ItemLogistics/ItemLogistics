// rv-regression-term.mjs <port>: Staff signs in at the Terminal (with "Stay signed in") and out again (#56): the sign-in
// page comes back to the Terminal, signing out deletes the cookie and offers the Terminal again. Makes its user rv-staff.
import { open, ok, summary, addUsers, PASS } from './lib.mjs';
const port = +process.argv[2];
const { browser, page: setup } = await open(port);
const made = await addUsers(setup, [['rv-staff', 'Staff']]); ok(made[0].includes('success='), 'user rv-staff made', made[0]);
await setup.context().close();
const ctx = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'de-DE' }); const page = await ctx.newPage();
const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => m.type() === 'error' && errs.push(m.text()));
const where = () => new URL(page.url()).pathname + new URL(page.url()).search;
await page.goto('/Terminal'); ok(where() === '/Auth/Login?ReturnUrl=%2FTerminal', 'not signed in: the Terminal sends to sign in', where());
await page.fill('#username', 'rv-staff'); await page.fill('#password', PASS); await page.check('#stay');
await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/Auth/')), page.click('#login-btn')]);
ok(new URL(page.url()).pathname === '/Terminal', 'signed in: back on the Terminal', where());
await page.waitForTimeout(800);
const lo = page.locator('form[action*="Logout"] button, form[action*="Logout"] [type=submit]').first();
if (ok(await lo.count() > 0, 'the Terminal has a sign-out button')) {
  await Promise.all([page.waitForURL(/Auth\/Login/), lo.click({ force: true })]);
  ok(where().toLowerCase() === '/auth/login?returnurl=%2fterminal', 'signed out: the sign-in page, back to the Terminal after', where());
  ok(!(await ctx.cookies()).some(c => c.name === '.AspNetCore.Cookies'), 'the sign-in cookie is gone');
}
ok(!errs.length, 'no script or console errors', errs.join(' | '));
await browser.close(); summary();
