// import { open, ok, summary } from './lib.mjs'; const { browser, context, page, base } = await open(port, { browser: 'chromium'|'firefox' });
// open() signs in as a local test admin and creates it first if the database is empty. launch() starts a browser without
// signing in. Both give the browser a dead proxy, so that it cannot reach the internet (see noNet). The sign-in is the cookie
// inv_session, a row of the table Sessions behind it (#65 step 5): session(), ageSession(), apiPost().
import { createRequire } from 'module';
import { homedir, tmpdir } from 'os';
import { basename, dirname, join } from 'path';
import { execFileSync } from 'child_process';
import { existsSync, statSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { createHash } from 'crypto';
import { DatabaseSync } from 'node:sqlite';
const require = createRequire(import.meta.url);
const pw = require('playwright-core');
// The browsers: where PLAYWRIGHT_BROWSERS_PATH points if it is set ("0": inside node_modules, as Playwright has it), else
// Playwright's default folder. DOTNET: the dotnet that builds ticketforge and runs it, else the one in ~/.dotnet.
const P = process.env.PLAYWRIGHT_BROWSERS_PATH;
const C = (P === '0' ? join(dirname(require.resolve('playwright-core/package.json')), '.local-browsers')
  : P || join(homedir(), '.cache/ms-playwright')) + '/';
export const dotnet = process.env.DOTNET ?? join(homedir(), '.dotnet/dotnet');
export const exe = { chromium: C + 'chromium-1228/chrome-linux64/chrome', firefox: C + 'firefox-1532/firefox/firefox' };
export const PASS = 'Local-Test-Only-42!';
// How long a test waits for something that comes: an answer, a window, a row. Longer than any time the computer of the CI
// stood still so far. It passes only when a test fails, so it is no proof of speed.
export const WAIT_MS = 60000;
const user = 'testadmin';

// noNet: every browser the tests start sends all its traffic to a proxy that is not there (nothing listens on port 9),
// so its own background traffic (Chromium's check-ins, time and update requests) goes nowhere. Only loopback and the
// made-up names the tests map to 127.0.0.1 with --host-resolver-rules (*.test, *.example) go direct. Naming localhost
// here also keeps Playwright from sending loopback through the proxy. Firefox would go direct when the proxy refuses
// (its add-on update check, after about 30 s), so that fallback is switched off.
export const noNet = { server: 'http://127.0.0.1:9', bypass: 'localhost,127.0.0.1,[::1],.test,.example' };
const noDirect = { 'network.proxy.failover_direct': false };
// Before a page sends a form it asks /health and gives up after 4 s (js/pwa.js); then nothing is sent, and the test waits
// for it in vain. A computer that stands still for that long is no lost connection, so this one timer runs for WAIT_MS on
// every page of these browsers. A refused or cut connection is seen at once, as before.
const patientForms = context => context.addInitScript(wait => {
  const start = window.setTimeout;
  window.setTimeout = (f, ms, ...rest) => start(f, ms === 4000 && typeof f === 'function' && /\.abort\(/.test(f) ? wait : ms, ...rest);
}, WAIT_MS);
export const launch = async (name = 'chromium', options = {}) => {
  const browser = await pw[name].launch({
    headless: true, executablePath: exe[name], proxy: noNet, ...options,
    ...(name === 'firefox' ? { firefoxUserPrefs: { ...noDirect, ...options.firefoxUserPrefs } } : {}),
  });
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...args) => { const context = await newContext(...args); await patientForms(context); return context; };
  return browser;
};
export const launchPersistent = (dir, options = {}) =>
  pw.chromium.launchPersistentContext(dir, { headless: true, executablePath: exe.chromium, proxy: noNet, ...options });

// out(port): the folder for the screenshots and files of a test run on that port, .data/out-<port>/ (suite.sh writes the
// test's output there too), so that the same test can run on two ports at once.
export function out(port) {
  const d = new URL(`./.data/out-${+port}/`, import.meta.url).pathname; mkdirSync(d, { recursive: true }); return d;
}

// onContext(context), if given, is called with the new browser context before the sign-in page is loaded, for example to
// watch every request of the sign-in too.
export async function open(port, { browser: name = 'chromium', onContext, ...ctx } = {}) {
  const base = `http://localhost:${port}`;
  const browser = await launch(name);
  const context = await browser.newContext({ baseURL: base, ...ctx });
  if (onContext) await onContext(context);
  const page = await context.newPage();
  await page.goto('/Auth/Login');
  if (page.url().includes('/Auth/Setup')) {
    const fields = { FirstName: 'Test', LastName: 'Admin', Username: user, Email: 'admin@example.test', Password: PASS, ConfirmPassword: PASS };
    for (const [f, v] of Object.entries(fields)) await page.fill(`[name="Input.${f}"]`, v);
    await Promise.all([page.waitForNavigation(), page.locator('[name="Input.ConfirmPassword"]').press('Enter')]);
  }
  if (page.url().includes('/Auth/')) {
    await page.goto('/Auth/Login');
    if (page.url().includes('/Auth/Login')) {
      await page.locator('input[type=text],input:not([type])').first().fill(user);
      await page.locator('input[type=password]').first().fill(PASS);
      await Promise.all([page.waitForNavigation(), page.locator('input[type=password]').first().press('Enter')]);
    }
  }
  return { browser, context, page, base };
}

// watchCalls(context): every page the context opens from now on counts its own calls (fetch): from the call until its answer
// has been read and the page's scripts have dealt with it. Counted in the page, so that no call is missed between a
// click and the count, however slow the machine is. Give it to open() as onContext.
export const watchCalls = context => context.addInitScript(() => {
  const open = window.__calls = new Map(), send = window.fetch; let last = 0;
  // Over in a task of its own: what the scripts do with an answer they have waited for comes before it
  const call = url => {
    const id = ++last; open.set(id, url);
    return () => { const { port1, port2 } = new MessageChannel(); port1.onmessage = () => { port1.close(); open.delete(id); }; port2.postMessage(0); };
  };
  window.fetch = function (input) {
    const url = input instanceof Request ? input.url : String(input), over = call(url), answer = send.apply(this, arguments);
    answer.then(r => {
      for (const read of ['json', 'text', 'blob', 'arrayBuffer']) r[read] = function () {
        const done = call(url), body = Response.prototype[read].call(r); body.then(done, done); return body;
      };
      over();
    }, over);
    return answer;
  };
});
// settled(page, { except, text }): waits until no call of the page is open (see watchCalls), so that a check after it sees
// the result and not how fast the machine is. except: a part of the address of calls that may stay open (one the test holds
// back). Returns what the element `text` (a selector) shows in that same moment, '' while it is hidden: a success message
// goes by itself after 2.5 s. A call still open after 30 s is a FAIL of its own, and the test goes on.
export const settled = (page, { except = '', text = '' } = {}) => page.waitForFunction(([except, text]) => {
  if ([...(window.__calls?.values() ?? [])].some(url => !except || !url.includes(except))) return null;
  const el = text && document.querySelector(text); return { shown: el && el.checkVisibility() ? el.innerText.trim() : '' };
}, [except, text], { polling: 20, timeout: 30000 }).then(async found => (await found.jsonValue()).shown,
  e => { ok(false, 'the calls of the page are answered within 30 s', e.message.split('\n')[0]); return ''; });
// until(f, ms): asks every 50 ms until f() is true, for at most ms; returns what it said last. For what has no call of the page:
// a row in the database, a push, a dialog. The limit is generous, as it only passes when the test fails.
export async function until(f, ms = WAIT_MS) {
  for (const end = Date.now() + ms; ; await new Promise(r => setTimeout(r, 50))) { const found = await f(); if (found || Date.now() > end) return found; }
}

// ok(condition, what, detail): prints "  ok" or "FAIL" and the detail on one line. Any FAIL makes the exit code 1.
/** Puts a stand-in for a program at path. In the CI .data is in memory, where nothing can be run, so path is only a link to it. */
export function program(path, script) {
  const folder = mkdtempSync(join(tmpdir(), 'e2e-program-')), real = join(folder, basename(path));
  process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(real, script, { mode: 0o755 });
  rmSync(path, { force: true });
  symlinkSync(real, path);
}

export let failures = 0;
export function ok(c, what, detail = '') {
  const x = detail === '' ? '' : String(typeof detail === 'string' ? detail : JSON.stringify(detail)).replace(/\s+/g, ' ').slice(0, 300);
  console.log(c ? '  ok ' : 'FAIL ', what, x);
  if (!c) { failures++; process.exitCode = 1; }
  return !!c;
}
export const summary = () => console.log(failures ? failures + ' FAILED' : 'all ok');

// addUsers(page, [[username, role], ...]): creates the users through Settings, with the test admin's password, and
// returns the message of each ("success=..." or "error=..."). Role is the name: Admin, Manager, Viewer or Staff.
// The page must be signed in as an admin.
export async function addUsers(page, users) {
  const out = [];
  for (const [name, role] of users) {
    await page.goto('/Settings?tab=users');
    const r = await page.evaluate(async ([name, role, pass]) => {
      const body = new URLSearchParams({ 'add.Username': name, 'add.Password': pass, 'add.Role': role, 'add.FirstName': name,
        __RequestVerificationToken: document.querySelector('input[name=__RequestVerificationToken]').value });
      const r = await fetch('/Settings?handler=AddUser', { method: 'POST', body });
      return decodeURIComponent(new URL(r.url).search);
    }, [name, role, PASS]);
    out.push(r);
  }
  return out;
}

// signIn(port, stay, username): signs a user in (the test admin if none is named) through the sign-in form with fetch, no
// browser. Returns the inv_session token and the cookie of the sign-in page ("name=value", the anonymous token inv_csrf).
// Later pages carry form tokens of the sign-in itself, so that cookie is only needed for anonymous pages.
export async function signIn(port, stay = false, username = user) {
  const base = `http://localhost:${port}`;
  const r = await fetch(base + '/Auth/Login'), html = await r.text();
  const token = html.match(/name="__RequestVerificationToken"[^>]*value="([^"]+)"/)[1];
  const af = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  const body = new URLSearchParams({ username, password: PASS, __RequestVerificationToken: token });
  if (stay) body.set('stay', 'true');
  const s = await fetch(base + '/Auth/Login', { method: 'POST', body, headers: { cookie: af }, redirect: 'manual' });
  const cookie = sessionOf(s.headers.getSetCookie());
  if (!cookie) throw new Error(`sign-in failed: ${s.status}`);
  return { cookie, af };
}

// sessionOf(setCookies): the inv_session value a list of Set-Cookie lines sets ('' for a deletion), undefined without one.
export const sessionOf = list => list.find(c => c.startsWith('inv_session='))?.match(/^inv_session=([^;]*)/)[1];

// The sign-ins are rows of the table Sessions (#65 step 5), found by the hex SHA-256 of the token (server/src/signin/rules.ts
// sessionId). dbFile(port) is the database of the app on that port; session(dbFile, token) reads the row of a token
// (times in unix ms), undefined if there is none.
export const dbFile = port => new URL(`./.data/${+port}/inventory-dev.db`, import.meta.url).pathname;
export const sessionId = token => createHash('sha256').update(token, 'utf8').digest('hex');
export function session(file, token) {
  const d = new DatabaseSync(file, { readOnly: true, timeout: 20000 });
  try { return d.prepare('SELECT * FROM Sessions WHERE Id = ?').get(sessionId(token)); } finally { d.close(); }
}
// ageSession(dbFile, token, ms): moves the last renewal and the expiry of that sign-in back by ms, as if it had been made
// (or last renewed) that long ago. The cookie stays as it is: the server alone decides how long a sign-in counts. Returns
// the number of rows moved (1, or 0 for a token without a row).
export function ageSession(file, token, ms) {
  const d = new DatabaseSync(file, { timeout: 20000 });
  try {
    return Number(d.prepare('UPDATE Sessions SET RenewedAt = RenewedAt - ?, ExpiresAt = ExpiresAt - ? WHERE Id = ?')
      .run(Math.round(ms), Math.round(ms), sessionId(token)).changes);
  } finally { d.close(); }
}

// apiPost(page, url, data, options): page.request.post with the RequestVerificationToken header of the page, as the
// fetch of site.js adds it: a changing request of a signed-in browser needs the token of its sign-in (#65 step 5).
export async function apiPost(page, url, data, options = {}) {
  const token = await page.evaluate(() =>
    (document.getElementById('af-token') || document.querySelector('input[name="__RequestVerificationToken"]'))?.value ?? '');
  return page.request.post(url, { data, ...options, headers: { RequestVerificationToken: token, ...options.headers } });
}

// restoreFile(who, bytes, token): sends a backup to the restore form of Settings, for the tests that do not click it. who is a
// browser context (its cookies count, and a new sign-in goes into it) or { base, cookie } for a sign-in without a browser.
// token: a form token taken before, else one from the page. Returns { status, location, cookies }; the redirect is not followed.
// Only here is the form known to the tests: Node's page takes the file as the plain body (server/src/modules/settings/database.ts).
export async function restoreFile(who, bytes, token) {
  const at = path => (who.base ?? '') + path, headers = who.cookie ? { cookie: `inv_session=${who.cookie}` } : {};
  token ??= (await (who.request ? who.request.get(at('/Settings?tab=account')) : fetch(at('/Settings?tab=account'), { headers })).then(r => r.text()))
    .match(/name="__RequestVerificationToken"[^>]*value="([^"]+)"/)[1];
  const path = at('/Settings?handler=RestoreBackup');
  const type = { 'Content-Type': 'application/octet-stream', RequestVerificationToken: token };
  if (who.request) {
    const r = await who.request.post(path, { maxRedirects: 0, timeout: 150000, headers: type, data: Buffer.from(bytes) });
    return { status: r.status(), location: r.headers().location ?? null, cookies: r.headersArray().filter(h => h.name.toLowerCase() === 'set-cookie').map(h => h.value) };
  }
  const r = await fetch(path, { method: 'POST', body: bytes, headers: { ...headers, ...type }, redirect: 'manual' });
  return { status: r.status, location: r.headers.get('location'), cookies: r.headers.getSetCookie() };
}

// ticketforge(): path of the small tool in ticketforge/ that reads, ages and makes the sign-in cookies from before #65 step 5
// (.AspNetCore.Cookies, with the keys of the data folder), for the tests of the bridge; built on first use and after a change.
// Suites side by side share it: the build runs under a lock and checks again inside it, so only one of them builds.
export function ticketforge() {
  const h = new URL('.', import.meta.url).pathname, dll = h + '.data/ticketforge/ticketforge.dll';
  const src = h + 'ticketforge/Program.cs';
  if (!existsSync(dll) || statSync(src).mtimeMs > statSync(dll).mtimeMs) {
    mkdirSync(h + '.data', { recursive: true });
    execFileSync('flock', [h + '.data/ticketforge.lock', 'sh', '-c', '[ "$1" -nt "$2" ] || "$3" build "$4" -c Release -o "$5" --nologo -v q -nodeReuse:false',
      '-', dll, src, dotnet, h + 'ticketforge', h + '.data/ticketforge'], { stdio: 'ignore',
      env: { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: '1', HTTP_PROXY: noNet.server, HTTPS_PROXY: noNet.server } });
  }
  return dll;
}
