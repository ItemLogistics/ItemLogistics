// t-update.mjs <port> <folder>: an update from files in Settings > App Info (#103), on the server t-update.sh has started. The
// answers of root are written here (web.json), as its updater writes them; tests/linux-update/web.sh has the real one.
// The server runs behind a proxy: HTTPS is what the header of the proxy says, and a browser without it is on plain HTTP.
import { execFile } from 'node:child_process';
import { createHash, createPrivateKey, randomBytes, sign } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { assetName, manifestText } from '../../server/src/update/rules.ts';
import { open, ok, summary, until, addUsers, out, holds, PASS, WAIT_MS } from './lib.mjs';
const port = +process.argv[2], at = process.argv[3], base = `http://localhost:${port}`, shots = out(port), run = promisify(execFile);
const HERE = new URL('.', import.meta.url).pathname, STATUS = 'sudo itemlogistics-update status', START = 'sudo systemctl start itemlogistics-update.path';
const V1 = '1.9.0', V2 = '1.10.0', V3 = '1.11.0', MINUTE = 60000;
const updateDir = join(at, 'root/var/lib/itemlogistics-update'), inbox = join(updateDir, 'inbox'), request = join(inbox, 'request');

// ── The files of an update, the server and root ──────────────────────
const key = createPrivateKey(readFileSync(join(at, 'key.pem')));
let made = 0;
// A package is given to the browser as a file: 32 MB through the line of the test tool take longer than it waits on a busy computer
function packed(name, buffer) {
  const folder = join(at, 'files', String(++made)); mkdirSync(folder, { recursive: true }); writeFileSync(join(folder, name), buffer); return join(folder, name);
}
function files(version, { notes = { en: 'Better.', de: 'Besser.' }, mb = 1, tamper = false } = {}) {
  const buffer = randomBytes(mb * 1048576), name = assetName(version);
  const manifest = manifestText({ version, commit: 'c'.repeat(40), minFromVersion: '1.0.0', name, size: buffer.length,
    sha256: createHash('sha256').update(buffer).digest('hex'), unpackedSize: buffer.length * 2, notes });
  const sig = sign(null, Buffer.from(manifest), key).toString('base64');
  const text = JSON.stringify({ manifest: tamper ? manifest.replace('Better', 'Worse') : manifest, keyId: 'test-e2e', sig });
  return { sig: { name: `${name}.sig.json`, mimeType: 'application/json', buffer: Buffer.from(text) }, pkg: packed(name, buffer), name, size: buffer.length };
}
const app = (what, version = V1) => run(`${HERE}app.sh`, what === 'stop' ? ['stop', String(port)] : ['start', join(HERE, '../..'), String(port)],
  { env: { ...process.env, ITEMLOGISTICS_NODE_SERVER: join(at, `root/opt/itemlogistics/releases/${version}/node/server.mjs`) } });
const asked = () => until(() => { try { return JSON.parse(readFileSync(request, 'utf8')).id; } catch { return null; } });
// What the updater does with the inbox and its answer; the update itself is the server started again
function root(id, fields = {}) {
  for (const name of readdirSync(inbox).filter(f => f === 'request' || f.includes(id))) unlinkSync(join(inbox, name));
  const now = new Date().toISOString(), done = (fields.state ?? 'done') === 'done';
  const answer = { format: 1, id, kind: 'update', state: 'done', stopped: false, result: null, code: null, from: V1, to: V2, needMb: null, freeMb: null,
    next: null, message: null, started: now, finished: done ? now : null, ...fields };
  writeFileSync(join(updateDir, 'web.json.new'), JSON.stringify(answer) + '\n'); renameSync(join(updateDir, 'web.json.new'), join(updateDir, 'web.json'));
}
// A run at the terminal, as the updater leaves it in status.json; ago: so long after the last answer of root it ended
function terminal(ago, fields) {
  const { finished } = JSON.parse(readFileSync(join(updateDir, 'web.json'), 'utf8')), ended = new Date(Date.parse(finished) + ago).toISOString();
  writeFileSync(join(updateDir, 'status.json'), JSON.stringify({ command: 'apply', result: 'updated', message: 'done', from: V1, to: V2, started: ended, finished: ended, log: null, ...fields }));
}

// ── The page ─────────────────────────────────────────────────────────
const errors = [], posts = [], packages = [];
const watch = who => page => {
  page.on('pageerror', e => errors.push(`${who}: ${e.message}`));
  page.on('request', r => { if (r.method() === 'POST' && r.url().includes('/install')) posts.push(who); if (r.url().includes('/package/')) packages.push(who); });
};
const secure = { locale: 'en-US', extraHTTPHeaders: { 'X-Forwarded-Proto': 'https' } };
// Without a service worker: a tab loading itself again while a new worker takes over can hang for good in Chromium, but only with a debugger on the worker, as Playwright has
const { browser, context, page } = await open(port, { ...secure, serviceWorkers: 'block', viewport: { width: 1280, height: 900 }, onContext: async c => { c.on('page', watch('first')); await holds(c); } });
await addUsers(page, [['e2e-second', 'Admin'], ['e2e-manager', 'Manager'], ['e2e-viewer', 'Viewer']]);
async function as(username, options = {}) {
  const own = await browser.newContext({ baseURL: base, ...secure, ...options }); own.on('page', watch(username)); await holds(own);
  const p = await own.newPage(); await p.goto('/Auth/Login'); await p.fill('#username', username); await p.fill('#password', PASS);
  await Promise.all([p.waitForURL(url => !url.pathname.startsWith('/Auth/'), { timeout: WAIT_MS }), p.press('#password', 'Enter')]);
  return p;
}
const INFO = '/Settings?tab=info', say = p => p.locator('#update-say'), text = async el => (await el.innerText()).replace(/\s+/g, ' ').trim();
// What a tab shows that has no place for a message: another page, or one that is still being loaded
const instead = p => Promise.race([p.evaluate(() => `${document.readyState}, ${document.body?.innerText.slice(0, 300)}`).catch(e => e.message),
  new Promise(done => setTimeout(done, 5000, 'the tab does not answer'))]).then(is => `no #update-say at ${p.url()}: ${is}`);
const says = async (p, want, what) => { await say(p).filter({ hasText: want }).waitFor({ timeout: WAIT_MS }).catch(() => {}); const is = await text(say(p)).catch(() => instead(p)); return ok(is.includes(want), what, is); };
const shown = p => p.evaluate(() => ['form', 'blocked', 'about', 'sending', 'go'].filter(id => document.getElementById(`update-${id}`)?.checkVisibility()).join());
const shows = async (p, want, what) => ok(await until(async () => await shown(p) === want), what, await shown(p));
const choose = (p, { sig, pkg }) => p.setInputFiles('#update-signature', sig).then(async () => {
  if (!pkg) return;
  await p.waitForFunction(() => !document.getElementById('update-package').disabled, null, { timeout: WAIT_MS });
  await p.setInputFiles('#update-package', pkg);
});
const COMPLETE = 'The package is complete and genuine.', INSTALLING = 'The update is being installed. This page can stay open.', RESTARTING = 'The server is restarting.';
const install = async p => { await p.click('#update-go [data-bs-target="#updateModal"]'); await p.locator('#updateModal.show').waitFor(); await p.locator('#update-ask button[type=submit]').click(); };
const fresh = async (p, f) => { await p.goto(INFO); await choose(p, f); await says(p, COMPLETE, 'both files are sent again'); };

// 1. Who sees it
await page.goto(INFO); await shows(page, 'form', 'an admin has the form');
ok(await page.locator('#update-package').isDisabled(), 'the package waits for the signature file');
for (const who of ['e2e-manager', 'e2e-viewer']) {
  const p = await as(who); await p.goto(INFO); await p.locator('main .il-kv').first().waitFor();
  ok(await p.locator('[id^=update-]').count() === 0 && !/install/i.test(await p.locator('main').innerText()), `${who} reads nothing of it`);
  await p.context().close();
}
const plain = await as('e2e-second', { extraHTTPHeaders: {} }); await plain.goto(INFO); await shows(plain, 'blocked', 'over plain HTTP there is no form');
ok((await text(plain.locator('#update-blocked'))).includes('only be installed over HTTPS') && await plain.locator('#update-blocked code').innerText() === 'sudo itemlogistics-update apply <file>', 'but the way at the server');
await plain.context().close();

// 2. Files that are not taken
const good = files(V2), large = files(V2, { notes: { en: 'First line\n<script>window.bad = 1</script><img src=x onerror="window.bad = 2">\nlast line', de: 'Erste Zeile\nletzte Zeile' }, mb: 32 });
const wrong = async (sig, want, what) => { await choose(page, { sig }); await says(page, want, what); ok(await page.locator('#update-package').isDisabled(), `${what}: the package stays closed`); };
await wrong({ ...good.sig, buffer: Buffer.from('{"hello":1}') }, 'This is not a signature file of an ItemLogistics release', 'another file');
await wrong(good.pkg, 'This is not a signature file of an ItemLogistics release', 'the package in the place of the signature file');
await wrong(files(V2, { tamper: true }).sig, 'The signature does not fit.', 'a signature file that was changed');
await wrong(files('1.8.0').sig, `Version 1.8.0 is not newer than the installed one, ${V1}.`, 'an older version');

// 3. The summary, then the package: not the right one, cut in the middle, and sent again
await choose(page, { sig: large.sig }); await shows(page, 'form,about', 'the signature file fills the summary');
ok(await text(page.locator('#update-from')) === V1 && await text(page.locator('#update-to')) === V2 && await text(page.locator('#update-size')) === '32.0 MB', 'the versions and the size');
ok((await page.locator('#update-notes').innerText()) === 'First line\n<script>window.bad = 1</script><img src=x onerror="window.bad = 2">\nlast line'
  && await page.locator('#update-notes *').count() === 0 && await page.evaluate(() => window.bad === undefined), 'what is new is text, with its lines, and never markup');
await page.screenshot({ path: `${shots}summary.png`, fullPage: true });
const OTHER = 'The package does not belong to this signature file.';
await page.setInputFiles('#update-package', packed(large.name, randomBytes(large.size - 1))); await says(page, OTHER, 'a package of another size'); ok(packages.length === 0, 'is not even sent', packages);
await page.setInputFiles('#update-package', packed(large.name, randomBytes(large.size))); ok(await until(() => packages.length === 1), 'another package of that size is sent', packages);
await shows(page, 'form,about', 'and the form is back'); await says(page, OTHER, 'as the server refuses it');
// A line that stands still after 4 MB, so that the package is cut in the middle: more than the buffers of the system take on the way
const gate = {}, line = createServer(client => {
  const server = connect(port, '127.0.0.1'); let left = 4 << 20; gate.open = () => client.resume();
  client.on('data', bytes => { server.write(bytes); if ((left -= bytes.length) < 0 && left > -bytes.length) client.pause(); }).on('close', () => server.destroy()).on('error', () => {});
  server.on('error', () => {}).pipe(client);
});
await new Promise(done => line.listen(0, '127.0.0.1', done));
await page.route('**/package/*', route => route.continue({ url: route.request().url().replace(`:${port}/`, `:${line.address().port}/`) }));
await page.setInputFiles('#update-package', large.pkg);
ok(await until(() => page.evaluate(() => { const bar = document.getElementById('update-sent'); return bar.value > 0 && bar.value < 100; })), 'the page says how much was sent', await text(page.locator('#update-sent-text')));
await shows(page, 'about,sending', 'with a button that ends it');
const watcher = await as('e2e-second'); await watcher.goto(INFO); await says(watcher, `testadmin is uploading version ${V2}.`, 'another admin reads who is uploading'); await shows(watcher, '', 'and has no form');
await page.screenshot({ path: `${shots}upload.png` });
await page.click('#update-cancel'); gate.open(); await says(page, 'The upload was not complete. Nothing was changed.', 'cancelled'); await shows(page, 'form,about', 'the signature file still counts');
await page.unroute('**/package/*'); line.close();
await shows(watcher, 'form', 'the other admin has the form then');
await page.setInputFiles('#update-package', large.pkg); await says(page, COMPLETE, 'the same package is sent again, and taken'); await shows(page, 'about,go', 'it can be installed or discarded');

// 4. Loaded again, a second admin who discards it, an install without its package
await page.reload(); await shows(page, 'about,go', 'loaded again the page goes on there');
await watcher.goto(INFO); await shows(watcher, 'about,go', 'a second admin sees it, too'); ok(/^testadmin uploaded version 1\.10\.0 on .+\.$/.test(await text(watcher.locator('#update-by'))), 'and who uploaded it', await text(watcher.locator('#update-by')));
await watcher.click('#update-discard'); await shows(watcher, 'form', 'discarded, the form is back'); ok(readdirSync(inbox).length === 0, 'and the files are gone');
await install(page); await says(page, 'This upload is no longer there. Choose the files again.', 'the first admin reads that when installing it'); await shows(page, 'form', 'and has the form');

// 5. A proxy that lets no file of this size through. Then the request to install gets lost on its way there: nothing begins, and
// the button is back; so it is when a proxy gets no answer, and when the server fails, which is said as what it is
const answers = (p, address, status) => p.route(address, route => route.fulfill({ status, contentType: 'text/html', body: '<h1>No</h1>' }));
await page.goto(INFO); await answers(page, '**/package/*', 413); await choose(page, good); await says(page, 'The file is too large for the proxy in front of the app.', 'a proxy with a limit'); await shows(page, 'form,about', 'the signature file still counts then');
await page.unroute('**/package/*'); await fresh(page, good);
for (const [status, want] of [[500, 'Something went wrong (500).'], [502, 'The request did not reach the server. Nothing was started.']]) {
  await answers(page, '**/install', status); await install(page); await says(page, want, `${status} for the install`); await shows(page, 'about,go', `${status}: the button is back`); await page.unroute('**/install');
}
posts.length = 0;
await page.route('**/install', route => route.abort()); await install(page);
await says(page, 'The request did not reach the server. Nothing was started.', 'a request that got lost'); await shows(page, 'about,go', 'the button is back'); ok(posts.length === 1 && !existsSync(request), 'it was sent once', posts);
await page.unroute('**/install');

// 6. Only its answer gets lost: the page goes on without sending it again. A second tab, a page loaded again, one that slept, one
// signed out, and one that still offers the same package
const ANY = '**/api/updates/status', late = await context.newPage(); await late.goto(INFO); await shows(late, 'about,go', 'a tab that offers the package');
// Two questions after the answer got lost: by then the page has noticed it, and dealt with what the server says
let asks = 0; const count = r => { if (r.url().endsWith('/api/updates/status')) asks++; };
await page.route('**/install', async route => { await route.fetch(); page.on('request', count); await route.abort(); }); posts.length = 0; await install(page);
const first = await asked(); ok(await until(() => asks >= 2), 'only the answer got lost: the page asks', asks); await says(page, INSTALLING, 'the update is under way'); ok(posts.length === 1, 'sent once', posts); await page.unroute('**/install'); page.off('request', count);
// Root has begun: from here the text has no end. Without an answer of root it is another one after thirty seconds, see 10
root(first, { state: 'running', stopped: true });
const tab = await context.newPage(); await tab.clock.install(); await tab.goto(INFO); await says(tab, INSTALLING, 'a second tab goes on there'); await shows(tab, '', 'without the form');
await page.reload(); await says(page, INSTALLING, 'and so does the page loaded again');
// Answers of the status that end the waiting: no right any more, a version without this question, and a server that knows nothing of the update
for (const [status, want] of [[403, 'You do not have permission to do that.'], [404, 'The result could not be read. At the server:']]) {
  await answers(page, ANY, status); await says(page, want, `${status} while the page waits`); await page.unroute(ANY); await page.reload(); await says(page, INSTALLING, `${status}: loaded again it goes on`);
}
const lost = await context.newPage(); await lost.clock.install(); await lost.goto(INFO); await says(lost, INSTALLING, 'one more tab');
await lost.route(ANY, route => route.fulfill({ json: { version: V1, here: { state: 'ready', secure: true }, upload: null, waiting: false, until: null, last: null, run: null } }));
await until(async () => { await lost.clock.runFor(5000); return !(await text(say(lost))).includes(INSTALLING); }); await says(lost, 'The result could not be read. At the server:', 'a server that knows nothing of it for half a minute'); await shows(lost, 'form', 'then the form is back'); await lost.close();
await tab.clock.fastForward(120 * MINUTE); const later = tab.waitForResponse('**/api/updates/status', { timeout: WAIT_MS }); await tab.clock.runFor(5000); await later; await says(tab, INSTALLING, 'a computer that slept for two hours still asks');
await watcher.goto(INFO); await says(watcher, INSTALLING, 'the other admin sees it, too'); await watcher.context().clearCookies();
await says(watcher, 'The sign-in has ended. The result is shown here after signing in again.', 'signed out in the middle'); ok((await say(watcher).locator('a').getAttribute('href')).startsWith('/Auth/Login?ReturnUrl='), 'with the way back'); await watcher.context().close();
await page.screenshot({ path: `${shots}progress.png` });
await app('stop'); await says(page, RESTARTING, 'while the server is away');
root(first, { result: 'updated', message: `updated from ${V1} to ${V2}` }); await app('start', V2);
await says(page, `Version ${V2} is installed.`, 'the result, after the page has loaded itself again'); await page.locator('dd', { hasText: `v${V2}` }).waitFor(); await shows(page, 'form', 'with the form for the next one');
await tab.clock.runFor(10000); await says(tab, `Version ${V2} is installed.`, 'the second tab, too'); await tab.close();
ok(posts.length === 1, 'all that time the request was sent once', posts);
await shows(late, 'about,go', 'the tab with the package still offers it'); await install(late); await says(late, `Version ${V2} is installed.`, 'installed there, it says that this is done'); await late.locator('dd', { hasText: `v${V2}` }).waitFor({ timeout: WAIT_MS }).then(() => ok(true, 'and is the page of the new version'), () => ok(false, 'and is the page of the new version')); await late.close();
ok((await text(page.locator('#update-last'))).includes(`${V1} → ${V2}`), 'the last update is there', await text(page.locator('#update-last'))); await page.screenshot({ path: `${shots}updated.png`, fullPage: true });
await page.reload(); await shows(page, 'form', 'loaded once more'); ok(await text(say(page)) === '' && await page.locator('#update-last').isVisible(), 'only the last update says it then');

// 7. The line on the overview, until it is closed on this device
await page.goto('/'); const note = page.locator('#update-notice'); ok((await text(note)).startsWith(`Version ${V2} is installed.`), 'the overview says it', await text(note)); await page.screenshot({ path: `${shots}overview.png` });
await note.locator('.btn-close').click(); await page.reload(); ok(await note.isHidden(), 'closed, it does not come back');
const again = await as('e2e-second'); await again.goto('/'); ok(await again.locator('#update-notice').isVisible(), 'another admin reads it on another device');
// "Last update" is the younger one of the browser and the terminal; the overview says nothing of a version that may be gone
const lastSays = async (want, what) => { await page.goto(INFO); await page.locator('#update-last').waitFor({ timeout: WAIT_MS }); const is = await text(page.locator('#update-last')); ok(is.includes(want), what, is); };
terminal(-1000, { result: 'refused', from: null, to: null }); await lastSays(`Version ${V2} is installed.`, 'an older run at the terminal changes nothing'); await again.reload(); ok(await again.locator('#update-notice').isVisible(), 'nor on the overview');
terminal(1000, { command: 'rollback', result: 'reverted', from: V2, to: V1 }); await lastSays(`Version ${V1} was put back at the server; version ${V2} ran before.`, 'a later rollback at the terminal is the last update'); ok((await text(page.locator('#update-last'))).includes(`${V2} → ${V1}`), 'with its versions');
await again.reload(); ok(await again.locator('#update-notice').count() === 0, 'and the overview says nothing any more'); unlinkSync(join(updateDir, 'status.json'));
const manager = await as('e2e-manager'); await manager.goto('/'); ok(await manager.locator('#update-notice').count() === 0, 'a manager does not'); await manager.context().close();

// 8. A version that does not start, on a phone in German
const phone = await as('e2e-second', { locale: 'de-DE', viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true }), next = files(V3);
await phone.context().addCookies([{ name: '.AspNetCore.Culture', value: encodeURIComponent('c=de|uic=de'), url: base }]);
await phone.goto(INFO); ok((await text(phone.locator('#update-form'))).includes('Zuerst die Signaturdatei auswählen.'), 'German on a phone', await text(phone.locator('#update-form')));
await choose(phone, next); await says(phone, 'Das Paket ist vollständig und echt.', 'both files from a phone'); ok(await phone.locator('#update-notes').innerText() === 'Besser.', 'what is new in German');
const fits = async what => ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('#update-sheet .il-btn')].filter(b => b.checkVisibility()).every(b => b.offsetHeight >= 44)), `${what}: not wider than the phone, and buttons of 44 px`);
await fits('the summary'); await phone.screenshot({ path: `${shots}phone.png`, fullPage: true });
await install(phone); await says(phone, 'Das Update wird eingespielt. Diese Seite kann offen bleiben.', 'under way');
const goBack = { result: 'rolled-back', code: 'start', from: V2, to: V3, message: `<b>${V3}</b> did not answer` };
root(await asked(), goBack);
await says(phone, `Version ${V3} ist nicht gestartet. Version ${V2} läuft wieder, mit den Daten von vor dem Update.`, 'the way back');
await say(phone).locator('summary').click(); ok((await say(phone).locator('details').innerText()).includes(goBack.message) && await say(phone).locator('b').count() === 0, 'the sentence of root is text, in the details'); await fits('the result'); await phone.screenshot({ path: `${shots}rolled-back.png`, fullPage: true });
await phone.goto(INFO); await choose(phone, next); await says(phone, 'Das Paket ist vollständig und echt.', 'both files again'); await install(phone); root(await asked(), { ...goBack, code: 'kept' });
await says(phone, `Version ${V3} ist nicht gestartet. Version ${V2} läuft wieder.`, 'the way back with PostgreSQL'); await says(phone, 'Die Daten in der PostgreSQL-Datenbank bleiben, wie sie sind.', 'and the data stays');

// 9. Refused by root, and an answer nobody can read
await fresh(again, next); await install(again); root(await asked(), { result: 'refused', code: 'space', needMb: 900, freeMb: 100, from: V2, to: V3 });
await says(again, 'The update was refused. Nothing was changed.', 'refused'); await says(again, '100 MB are free, 900 MB are needed.', 'with the reason'); await shows(again, 'form', 'and the form');
await fresh(again, next); await install(again); const unread = await asked(); root(unread); writeFileSync(join(updateDir, 'web.json'), '{"format":2}');
await says(again, 'The result could not be read.', 'an answer that cannot be read'); ok((await text(say(again))).includes(STATUS), 'the command for the server');
root(unread, { result: 'interrupted', from: V2, to: V3 }); await says(again, `The update was interrupted. The app runs version ${V2}.`, 'until it can be read');

// 10. Root does not begin: how to help, and the request is taken back. The server takes the age of the file: five minutes, then ten
const aged = async minutes => { await app('stop'); const then = Date.now() / 1000 - minutes * 60; utimesSync(request, then, then); await app('start', V2); };
await fresh(page, next); await install(page); await asked(); await aged(5);
await says(page, 'The server has not begun yet.', 'root does not begin'); ok((await text(say(page))).includes(START) && /This helps until \d+:\d\d [AP]M\./.test(await text(say(page))), 'what to do, and until when', await text(say(page)));
await page.screenshot({ path: `${shots}waiting.png` }); await aged(10);
await says(page, 'the request was taken back. Nothing was changed.', 'it was taken back'); await shows(page, 'form', 'with the form'); ok(!existsSync(request), 'no update can begin any more');
const quiet = page.waitForRequest('**/api/updates/status', { timeout: 5000 }).then(() => false, () => true); ok(await quiet, 'the page asks no more');

// 11. Under way for more than forty minutes
await fresh(page, next); await install(page); const slow = await asked(); root(slow, { state: 'running', from: V2, to: V3, started: new Date(Date.now() - 41 * MINUTE).toISOString() });
await says(page, 'The update takes unusually long.', 'after forty minutes'); ok((await text(say(page))).includes(STATUS), 'the command for the server'); root(slow, { result: 'failed', code: 'other', from: V2, to: V3 });
await page.reload(); await page.locator('#update-last').filter({ hasText: 'The update failed.' }).waitFor({ timeout: WAIT_MS }); ok(true, 'loaded again it says how it ended');

ok(errors.length === 0, 'no script errors', errors);
await browser.close(); summary();
