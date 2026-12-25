// t-cert-names.mjs <port> <folder>: a certificate with other names, asked for in Settings > Certificates (#103), on the server
// t-cert-names.sh has started; <port> only names the app's data. The part of root is played here: the request in the inbox, the new
// certificate, the restart and the answers (web.json, status.json), as the updater writes them; tests/linux-update/web-cert.sh has the
// real one. Every certificate is a real one of an authority made here, and the browser takes only those it is told about: when
// the address of the page goes, it refuses the server as a device does.
import { execFile } from 'node:child_process';
import { createHash, generateKeyPairSync, X509Certificate } from 'node:crypto';
import { existsSync, readFileSync, renameSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { connect } from 'node:tls';
import { promisify } from 'node:util';
import { ipAddress } from '../../server/src/tls/names.ts';
import { pkcs12 } from '../../server/src/tls/pkcs12.ts';
import { caCertificate, issuerOf, newSerial, pem, serverTbs, signCertificate } from '../../server/src/tls/x509.ts';
import { CERT_CODES } from '../../server/src/update/web-files.ts';
import { addUsers, dbFile, holds, launch, ok, out, PASS, summary, until, WAIT_MS } from './lib.mjs';

const port = +process.argv[2], HERE = new URL('.', import.meta.url).pathname, at = `${HERE}.data/certs-${port}`, dir = `${HERE}.data/${port}/`, shots = out(port), run = promisify(execFile);
const updateDir = join(at, 'root/var/lib/itemlogistics-update'), request = join(updateDir, 'inbox/request');
const OLD = 'old.stock.example', NEW = 'new.stock.example', SHOP = 'shop.stock.example', IP6 = 'fd00::10', TAB = '/Settings?tab=certificates', MINUTE = 60000;
const STATUS = 'sudo itemlogistics-cert status', START = 'sudo systemctl start itemlogistics-update.path';
const app = what => run(`${HERE}app.sh`, what === 'stop' ? ['stop', String(port)] : ['start', join(HERE, '../..'), String(port)]);

// ── The authorities, the certificates and root ───────────────────────
const now = new Date(), ec = () => generateKeyPairSync('ec', { namedCurve: 'P-256' });
const authority = site => { const key = ec(); return { key, cert: caCertificate({ key: key.privateKey, site, now, domains: ['stock.example'], critical: true, serial: newSerial() }) }; };
const ca = authority('E2E'), next = authority('E2E 2');
const issue = (dns, ips = []) => {
  const key = ec(), plan = serverTbs({ issuer: issuerOf(ca.cert), publicKey: key.publicKey, dns, ips: ips.map(ipAddress), days: 397, now, serial: newSerial() });
  return { pfx: pkcs12({ key: key.privateKey, cert: signCertificate(plan.tbs, ca.key.privateKey), chain: [ca.cert] }), dns, ips,
    spki: createHash('sha256').update(key.publicKey.export({ type: 'spki', format: 'der' })).digest('base64') };
};
const first = issue([OLD, NEW]), second = issue([OLD, NEW, SHOP]), third = issue([NEW], [IP6]);
const replace = (name, value) => { const file = join(updateDir, name); writeFileSync(`${file}.new`, JSON.stringify(value) + '\n'); renameSync(`${file}.new`, file); };
const put = ({ pfx }) => writeFileSync(dir + 'https.pfx', pfx, { mode: 0o600 });
const known = ({ dns = [OLD, NEW, SHOP], ips = [IP6], ...more } = {}) => replace('status.json', { certificates: { checked: now.toISOString(), served: 'x', warnings: [], details: {
  issuer: 'local', ca: { name: 'x', fingerprint: 'x', notAfter: new Date(Date.now() + 80 * 24 * 60 * MINUTE).toISOString() }, next: null, names: { dns, ips }, codes: [], ...more } } });
const asked = () => until(() => { try { return JSON.parse(readFileSync(request, 'utf8')); } catch { return null; } });
function answer(id, fields = {}) {
  if (existsSync(request)) unlinkSync(request);
  const at = new Date().toISOString(), done = (fields.state ?? 'done') === 'done';
  replace('web.json', { format: 1, id, kind: 'cert', state: 'done', stopped: false, result: null, code: null, from: null, to: null, needMb: null, freeMb: null, next: null, message: null, started: at, finished: done ? at : null, ...fields });
}
/** The app away, with another certificate and the answer when it is back. */
const change = async (id, cert) => { await app('stop'); put(cert); answer(id, { result: 'changed' }); await app('start'); };

// HTTPS as in t-certificates.mjs: the settings are read from inventory.db, the data of a development run is in inventory-dev.db
put(first); writeFileSync(dir + 'ca.crt', ca.cert); known();
const db = new DatabaseSync(dbFile(port));
for (const [name, value] of [['enabled', 'true'], ['mode', 'manual'], ['port', '8443']])
  db.prepare(`INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, '2026-01-01 00:00:00') ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value`).run('https.' + name, value);
db.prepare('VACUUM INTO ?').run(dir + 'inventory.db'); db.close();
await app('start');

// ── The browsers ─────────────────────────────────────────────────────
const errors = [], posts = [];
const trusting = (...certs) => launch('chromium', { args: ['--host-resolver-rules=MAP *.stock.example 127.0.0.1', `--ignore-certificate-errors-spki-list=${certs.map(c => c.spki).join()}`] });
async function as(browser, host, username = 'testadmin', options = {}) {
  const context = await browser.newContext({ baseURL: `https://${host}:8443`, locale: 'en-US', viewport: { width: 1280, height: 900 }, ...options }); await holds(context);
  if (options.locale === 'de-DE') await context.addCookies([{ name: '.AspNetCore.Culture', value: encodeURIComponent('c=de|uic=de'), url: `https://${host}:8443` }]);
  const page = await context.newPage(); page.on('pageerror', e => errors.push(`${username}: ${e.message}`));
  page.on('request', r => { if (r.method() === 'POST' && r.url().includes('/api/certificates/')) posts.push(username); });
  await page.goto('/Auth/Login'); await page.fill('#username', username); await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(url => !url.pathname.startsWith('/Auth/'), { timeout: WAIT_MS }), page.press('#password', 'Enter')]);
  return page;
}
const text = async el => (await el.innerText()).replace(/\s+/g, ' ').trim(), say = p => p.locator('#cert-say'), form = p => p.locator('#cert-form');
const says = async (p, want, what) => { await say(p).filter({ hasText: want }).waitFor({ timeout: WAIT_MS }).catch(() => {}); const is = await text(say(p)); return ok(is.includes(want), what, is); };
const offers = async (p, there, what) => ok(await until(async () => await form(p).isVisible() === there), what);
const chosen = p => p.evaluate(() => [...document.querySelectorAll('#cert-form input:checked')].map(box => box.value).join());
const choose = async (p, ...names) => { await form(p).waitFor({ timeout: WAIT_MS }); for (const box of await p.locator('#cert-form input').all()) await box.setChecked(names.includes(await box.getAttribute('value'))); };
const question = async p => { await form(p).locator('button').click(); await p.locator('#certModal.show').waitFor({ timeout: WAIT_MS }); };
const go = p => p.locator('#cert-ask button[type=submit]').click();
const WORKING = 'The certificate is being changed. This page can stay open.', DONE = 'The new certificate is in use. The devices need nothing new.';

const browser = await trusting(first, second), page = await as(browser, OLD);
await addUsers(page, [['e2e-manager', 'Manager'], ['e2e-second', 'Admin']]);

// 1. The choice, and what is not one
await page.goto(TAB); await offers(page, true, 'an admin can choose');
ok(await chosen(page) === `${OLD},${NEW}` && await page.locator('#cert-form input').count() === 4, 'the names of the certificate in use are chosen, and every one root has named is there', await chosen(page));
await choose(page); await form(page).locator('button').click(); await says(page, 'Choose at least one name or address.', 'none chosen'); ok(!await page.locator('#certModal').isVisible(), 'and no question');
const manager = await as(browser, OLD, 'e2e-manager'); await manager.goto(TAB); ok(await manager.locator('#cert-form, #certModal, #ca-code').count() === 0, 'a manager has nothing of it');

// 2. One more name: the question says nothing of an address that goes; a double click sends once; a second page and a page loaded again go on there
await choose(page, OLD, NEW, SHOP); await question(page);
ok(await text(page.locator('#certModal .modal-body')) === 'Issue a new certificate now? The app restarts and is away for a moment.', 'the question', await text(page.locator('#certModal .modal-body')));
await page.locator('#certModal .btn-close').click(); await page.locator('#certModal').waitFor({ state: 'hidden' }); ok(posts.length === 0 && !existsSync(request), 'closed, it sends nothing');
await question(page); await page.locator('#cert-ask button[type=submit]').dblclick(); const one = await asked();
ok(one.kind === 'cert' && one.dns.join() === [OLD, NEW, SHOP].join() && one.ips.length === 0, 'root gets the names', JSON.stringify(one));
await says(page, WORKING, 'under way'); await offers(page, false, 'without the form'); ok(posts.length === 1, 'sent once', posts);
const watcher = await as(browser, OLD, 'e2e-second'); await watcher.goto(TAB); await says(watcher, WORKING, 'another admin sees it, too');
await watcher.goto('/Settings?tab=info'); await watcher.setInputFiles('#update-signature', { name: 'a.sig.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
await watcher.locator('#update-say').filter({ hasText: 'Another update or restore is under way.' }).waitFor({ timeout: WAIT_MS }).then(() => ok(true, 'and cannot install an update meanwhile'), () => ok(false, 'and cannot install an update meanwhile')); await watcher.goto(TAB);
answer(one.id, { state: 'running', stopped: true }); await page.reload(); await says(page, WORKING, 'loaded again the page goes on there');
await app('stop'); await says(page, 'The server is restarting.', 'while the server is away');
put(second); answer(one.id, { result: 'changed' }); await app('start');
await says(page, DONE, 'the result, after the page has loaded itself again'); await offers(page, true, 'with the form for the next one'); ok(await chosen(page) === [OLD, NEW, SHOP].join(), 'which has the new names', await chosen(page));
ok((await text(page.locator('#content-wrapper'))).includes(`${OLD}, ${NEW}, ${SHOP}`), 'and so has the certificate shown above it'); await says(watcher, DONE, 'the other admin, too');
ok(posts.length === 1, 'all that time it was sent once', posts);

// 3. Every reason root can have for a refusal
await page.reload(); await choose(page, OLD);
const reasons = new Set(), commands = { name: 'sudo itemlogistics-cert issue --dns <name>', open: 'sudo itemlogistics-update status' };
for (const code of CERT_CODES) {
  await question(page); await go(page); const { id } = await asked(); answer(id, { result: 'refused', code, message: `<b>${code}</b>`, next: new Date(Date.now() + 5 * MINUTE).toISOString() });
  await say(page).locator('details').waitFor({ state: 'attached', timeout: WAIT_MS });
  const is = await text(say(page)), reason = await say(page).locator('p').nth(1).innerText(), command = await say(page).locator('code').allInnerTexts();
  ok(is.startsWith('The certificate was not changed. The one from before is in use.') && reason.length > 10 && await say(page).locator('b').count() === 0 && await say(page).locator('details').evaluate(d => d.textContent).then(t => t.includes(`<b>${code}</b>`)), `refused: ${code}`, is);
  if (commands[code] ?? /At the server:$/.test(reason)) ok(command.join() === (commands[code] ?? STATUS), `${code}: the command`, command.join());
  if (code === 'name') await page.screenshot({ path: `${shots}refused.png` });
  reasons.add(reason); await offers(page, true, `${code}: the form is back`);
  // The pause of root ends at once here
  answer(id, { result: 'refused', code });
}
ok(reasons.size >= CERT_CODES.length - 5, 'each with a sentence of its own', reasons.size);

// 4. A request that gets lost, one whose answer gets lost, and what the server refuses itself: the names of root have changed since the page was loaded
const ROUTE = '**/api/certificates/names';
await page.route(ROUTE, route => route.abort()); await question(page); await go(page); await says(page, 'The request did not reach the server. Nothing was started.', 'a request that got lost'); await offers(page, true, 'the form is back'); await page.unroute(ROUTE);
known({ dns: [NEW], ips: [] }); await question(page); await go(page); await says(page, 'One of these names is not approved at the server.', 'a name that is no longer approved'); await offers(page, true, 'and the form'); ok(!existsSync(request), 'root is not asked'); known();
posts.length = 0; await page.evaluate(() => { const real = window.fetch; window.fetch = async (...of) => { const answer = await real(...of); if (!String(of[0]).endsWith('/names')) return answer; window.fetch = real; throw new TypeError('cut'); }; });
await question(page); await go(page); const lost = await asked();
await says(page, WORKING, 'only the answer got lost: the page goes on'); answer(lost.id, { result: 'refused', code: 'same' }); await says(page, 'The certificate already has exactly these names.', 'to its end'); ok(posts.length === 1, 'sent once', posts);

// 5. Root does not begin: the server takes the age of the file
const aged = async minutes => { await app('stop'); const then = Date.now() / 1000 - minutes * 60; utimesSync(request, then, then); await app('start'); };
await question(page); await go(page); await asked(); await aged(5); await says(page, 'The server has not begun yet.', 'root does not begin'); ok((await text(say(page))).includes(START), 'what to do');
await aged(10); await says(page, 'the request was taken back. Nothing was changed.', 'it was taken back'); await offers(page, true, 'with the form'); ok(!existsSync(request), 'nothing can begin any more');

// 6. An authority that waits: its certificate over plain HTTP, read from its code; and what the overview says
known({ next: { name: 'x', fingerprint: 'x', notAfter: 'x', pem: pem('CERTIFICATE', next.cert) }, codes: ['ca-due', 'renew-failed'] });
await page.goto(TAB); const address = await page.locator('#ca-new-address').innerText();
const codes = await page.evaluate(async () => {
  await new Promise((done, failed) => { const s = document.createElement('script'); s.src = '/lib/zbar-wasm/index.js'; s.onload = done; s.onerror = failed; document.head.append(s); });
  const read = async id => { const code = document.getElementById(id); return (await window.zbarWasm.scanImageData(code.getContext('2d').getImageData(0, 0, code.width, code.height))).map(s => s.decode()).join(); };
  return [await read('ca-code'), await read('ca-new-code')];
});
ok(codes.join() === `http://${OLD}/ca.crt,http://${OLD}/ca-new.crt` && codes[1] === address, 'a code for each of the two certificates', codes.join());
const fetched = await new Promise((done, failed) => get({ host: '127.0.0.1', port: 80, path: new URL(address).pathname, headers: { Host: OLD } }, answer => { const parts = []; answer.on('data', part => parts.push(part)).on('end', () => done({ status: answer.statusCode, body: Buffer.concat(parts) })); }).on('error', failed));
ok(fetched.status === 200 && fetched.body.equals(next.cert) && new X509Certificate(fetched.body).fingerprint256 === await page.locator('#ca-new-fingerprint').innerText(), 'a device gets that certificate without a sign-in', fetched.status);
await page.goto('/'); const notice = page.locator('#certificate-notice'), told = await text(notice);
ok(/The certificate authority ends on .+\. Plan the change\. The certificate could not be renewed\./.test(told) && await notice.locator('.btn-close').count() === 0, 'the overview says what is wrong, and cannot be told not to', told);
await page.screenshot({ path: `${shots}overview.png` });
await manager.goto('/'); ok(await manager.locator('#certificate-notice').count() === 0, 'a manager does not read it'); await manager.context().close();
await Promise.all([page.waitForURL(/tab=certificates/), notice.locator('a').click()]); ok((await text(page.locator('#content-wrapper'))).includes('Plan the change.'), 'the notice leads to the tab, which says the same');
known({ codes: ['ca-soon'] }); await page.goto('/'); await page.locator('.il-today, #content-wrapper').first().waitFor(); ok(await notice.count() === 0, 'what has time for years is not on the overview');
await page.goto(TAB); ok((await text(page.locator('#content-wrapper'))).includes('Plan the change.') && await page.locator('#ca-new-code').count() === 0, 'but on the tab');

// 7. How it looks: every language, theme and width, with the authority that waits, and the question when the own address goes
known({ next: { name: 'x', fingerprint: 'x', notAfter: 'x', pem: pem('CERTIFICATE', next.cert) }, codes: ['ca-due'] });
for (const locale of ['en-US', 'de-DE']) for (const width of [1300, 390]) {
  const phone = width < 600, p = await as(browser, OLD, 'e2e-second', { locale, viewport: { width, height: 844 }, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  await p.goto(TAB); await choose(p, NEW, IP6);
  for (const theme of ['light', 'dark']) {
    await p.evaluate(theme => { document.documentElement.setAttribute('data-bs-theme', theme); return Promise.all(document.getAnimations().map(a => a.finished.catch(() => {}))); }, theme);
    const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), low = await p.evaluate(() => [...document.querySelectorAll('#content-wrapper .il-set-go .il-btn, .il-cert-names .form-check')].map(b => b.offsetHeight).filter(h => h < 44).length);
    ok(over <= 0 && (!phone || low === 0), `${locale}, ${width} px, ${theme}: not wider than the page, and high enough for a finger`, `${over} ${low}`);
    await p.screenshot({ path: `${shots}names-${locale}-${width}-${theme}.png`, fullPage: true });
    await p.locator('#ca-new-code').scrollIntoViewIfNeeded(); await p.screenshot({ path: `${shots}next-${locale}-${width}-${theme}.png` });
    await question(p); await until(() => p.evaluate(() => document.getAnimations().length === 0)); await p.screenshot({ path: `${shots}question-${locale}-${width}-${theme}.png` });
    if (theme === 'light') ok((await text(p.locator('#cert-leaving'))).includes(locale === 'de-DE' ? `Diese Seite wurde über ${OLD} geöffnet.` : `This page was opened with ${OLD}.`), `${locale}: the question warns`);
    await p.locator('#certModal .btn-close').click(); await p.locator('#certModal').waitFor({ state: 'hidden' });
  }
  await p.context().close();
}

// 8. The address of this page goes: the way on stands there before the server is away, and the page asks no more
known(); await page.reload(); await choose(page, NEW, IP6); await question(page);
const links = [`https://${NEW}:8443${TAB}`, `https://[${IP6}]:8443${TAB}`], hrefs = place => page.locator(`${place} a`).evaluateAll(all => all.map(a => a.href));
ok((await hrefs('#cert-leaving')).join() === links.join(), 'the question has the addresses of the new certificate', (await hrefs('#cert-leaving')).join());
// The network is away, so neither the request nor a question arrives: the page does not say that anything was asked for, and goes on when it is back
const STATUS_ROUTE = '**/api/updates/status', cut = route => route.abort(); await page.route(ROUTE, cut); await page.route(STATUS_ROUTE, cut); await go(page);
await says(page, 'it is not known yet whether the request arrived.', 'without a network the page says what it does not know'); ok((await hrefs('#cert-say')).join() === links.join(), 'with the addresses, should it have arrived', (await hrefs('#cert-say')).join());
await page.screenshot({ path: `${shots}unsure.png` }); for (let i = 0; i < 2; i++) await page.waitForRequest(STATUS_ROUTE, { timeout: WAIT_MS }); ok((await text(say(page))).includes('it is not known yet'), 'and goes on asking');
await page.unroute(STATUS_ROUTE); await says(page, 'The request did not reach the server. Nothing was started.', 'the network is back: nothing was started'); await page.unroute(ROUTE); await offers(page, true, 'and the form is back'); ok(!existsSync(request), 'root was not asked');
// Without an answer for longer than the page asks: the addresses stay, as they are the only way on
const long = await page.context().newPage(); await long.clock.install(); await long.goto(page.url()); await choose(long, NEW, IP6); await question(long);
await long.route(ROUTE, cut); await long.route(STATUS_ROUTE, cut); await go(long); await says(long, 'it is not known yet whether the request arrived.', 'a second tab without a network');
let rounds = 0; long.on('requestfailed', r => { if (r.url().endsWith('/api/updates/status')) rounds++; });
for (let i = 0; i < 175; i++) { const before = rounds; await long.clock.runFor(15000); if (!await until(() => rounds > before, 1000).catch(() => false)) break; }
ok(rounds >= 155 && (await text(say(long))).includes('it is not known yet') && await long.locator('#cert-say a').count() === 2, 'after 40 minutes it still shows the addresses', `${rounds} ${await text(say(long))}`); await long.close();
await question(page); await go(page); const last = await asked(); await says(page, `This page can no longer reach the server under ${OLD}.`, 'right after the request'); ok((await hrefs('#cert-say')).join() === links.join(), 'the links stand there while the server is still there', (await hrefs('#cert-say')).join());
answer(last.id, { state: 'running', stopped: true }); let questions = 0; const refused = []; page.on('request', r => { if (r.url().endsWith('/api/updates/status')) questions++; }); page.on('requestfailed', r => refused.push(r.failure().errorText));
await change(last.id, third); await until(() => refused.length > 0); questions = 0;
const names = servername => new Promise(done => { const socket = connect({ host: '127.0.0.1', port: 8443, servername, ca: pem('CERTIFICATE', ca.cert) }, () => { done('taken'); socket.destroy(); }).on('error', e => done(e.code)); });
ok(await names(OLD) === 'ERR_TLS_CERT_ALTNAME_INVALID' && await names(NEW) === 'taken', 'the server has a certificate without the old name', `${await names(OLD)} ${await names(NEW)}`);
ok(await page.waitForRequest('**/api/updates/status', { timeout: 5000 }).then(() => false, () => true) && questions === 0, 'the page asks no more', questions);
await says(page, 'The result is shown under Settings > Certificates at one of these addresses:', 'and still says where to go on'); await page.screenshot({ path: `${shots}left.png` });
const there = await trusting(third), fresh = await as(there, NEW); await fresh.goto(links[0]); await says(fresh, DONE, 'the tab at the new address shows the result');
ok(await chosen(fresh) === `${NEW},${IP6}`, 'with the names in use', await chosen(fresh)); ok(await fresh.evaluate(() => fetch('/ca-new.crt').then(r => r.status)) === 404, 'no other authority waits any more');

ok(errors.length === 0, 'no script errors', errors.join(' | '));
await browser.close(); await there.close(); summary();
