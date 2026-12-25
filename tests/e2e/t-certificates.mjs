// t-certificates.mjs <port>: Settings > Certificates (#103) without a reverse proxy; run by t-certificates.sh, <port> only names
// the app's data. The certificate comes from an authority made here. The QR code is read from its picture and leads to port 80,
// where the app gives the authority's certificate to a device that is not signed in: the one whose fingerprint the page shows.
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, X509Certificate } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { networkInterfaces } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { ipAddress } from '../../server/src/tls/names.ts';
import { pkcs12 } from '../../server/src/tls/pkcs12.ts';
import { caCertificate, issuerOf, newSerial, serverTbs, signCertificate } from '../../server/src/tls/x509.ts';
import { dbFile, holds, ok, open, out, summary } from './lib.mjs';

const port = +process.argv[2], H = new URL('.', import.meta.url).pathname, dir = `${H}.data/${port}/`, O = out(port);
const start = () => execFileSync(H + 'app.sh', ['start', H + '../..', String(port)], { stdio: ['ignore', 'ignore', 'inherit'] });
const ADDRESS = '10.249.0.1', errors = [], asked = [];
const { browser, page } = await open(5051, { locale: 'en-US' }); await holds(page.context());
page.on('pageerror', e => errors.push(e.message));
page.on('dialog', d => { asked.push(d.message()); return d.dismiss(); });

// Without HTTPS
await page.goto('/Settings?tab=network');
await Promise.all([page.waitForURL(/tab=certificates/), page.locator('a.il-line[href$="tab=certificates"]').click()]);
const text = () => page.locator('#content-wrapper').innerText();
ok((await text()).includes('HTTPS is off.') && await page.locator('#ca-code').count() === 0, 'without HTTPS the tab says so, and has no code');
const without = await page.context().request.get('/ca.crt');
ok(without.status() === 404, 'no /ca.crt then', String(without.status()));

// The server's own authority, as itemlogistics-cert makes it. The app reads the HTTPS settings from inventory.db, but in development
// it keeps its data in inventory-dev.db, so there is a copy for the start (as in t-network.mjs)
const now = new Date(), key = () => generateKeyPairSync('ec', { namedCurve: 'P-256' });
const ca = key(), caCert = caCertificate({ key: ca.privateKey, site: 'E2E', now, domains: ['example.lan'], critical: true, serial: newSerial() });
const own = key(), plan = serverTbs({ issuer: issuerOf(caCert), publicKey: own.publicKey, dns: ['stock.example.lan'], ips: [ipAddress(ADDRESS)], days: 397, now, serial: newSerial() });
const cert = signCertificate(plan.tbs, ca.privateKey), print = der => new X509Certificate(der).fingerprint256;
writeFileSync(dir + 'https.pfx', pkcs12({ key: own.privateKey, cert, chain: [caCert] }), { mode: 0o600 });
writeFileSync(dir + 'ca.crt', caCert);
const db = new DatabaseSync(dbFile(port));
for (const [name, value] of [['enabled', 'true'], ['mode', 'manual'], ['port', '8443']])
  db.prepare(`INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, '2026-01-01 00:00:00') ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value`).run('https.' + name, value);
db.prepare('VACUUM INTO ?').run(dir + 'inventory.db'); db.close();
start();
const rows = (sql, ...values) => { const db = new DatabaseSync(dbFile(port), { timeout: 5000 }); try { return db.prepare(sql).all(...values); } finally { db.close(); } };
await page.goto('/Settings?tab=certificates');

// The code, read by the scanner's own engine
const read = target => target.evaluate(async () => {
  await new Promise((done, failed) => { const s = document.createElement('script'); s.src = '/lib/zbar-wasm/index.js'; s.onload = done; s.onerror = failed; document.head.append(s); });
  const code = document.getElementById('ca-code');
  return (await window.zbarWasm.scanImageData(code.getContext('2d').getImageData(0, 0, code.width, code.height))).map(s => s.decode());
});
const shown = await page.locator('#ca-address').innerText(), codes = await read(page);
ok(codes.length === 1 && codes[0] === shown, 'the code holds the address that stands below it', `${codes} / ${shown}`);
const address = new URL(shown);
ok(shown === `http://${ADDRESS}/ca.crt` && address.port === '', 'the address: plain HTTP without a port, and an address of the certificate', shown);

// A device takes that address, without a sign-in. Where the test has no network of its own the address is this machine's loopback
const here = Object.values(networkInterfaces()).flat().some(i => i.address === ADDRESS) ? ADDRESS : '127.0.0.1';
const fetched = path => new Promise((done, failed) => get({ host: here, port: 80, path, headers: { Host: address.host } }, answer => {
  const parts = []; answer.on('data', part => parts.push(part)).on('end', () => done({ status: answer.statusCode, type: answer.headers['content-type'], to: answer.headers.location, body: Buffer.concat(parts) }));
}).on('error', failed));
const file = await fetched(address.pathname), pinned = await page.locator('#ca-fingerprint').innerText();
ok(file.status === 200 && file.type === 'application/x-x509-ca-cert' && file.body.equals(caCert), 'port 80 gives the certificate of the authority', `${file.status} ${file.type}`);
ok(print(file.body) === pinned && pinned !== print(cert) && (await text()).includes(print(cert)), 'its fingerprint is the one on the page, beside that of the served certificate', pinned);
const other = await fetched('/Settings?tab=certificates');
ok(other.status === 302 && other.to === `https://${ADDRESS}:8443/Settings?tab=certificates`, 'any other address there leads to HTTPS', `${other.status} ${other.to}`);

// The files for a computer
for (const [name, type] of [['ca.crt', 'der'], ['ca.pem', 'pem']]) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator(`a[href="/${name}"]`).click()]);
  const saved = readFileSync(await download.path());
  ok(download.suggestedFilename() === name && print(saved) === pinned && saved.includes('BEGIN CERTIFICATE') === (type === 'pem'), `${name} saved from the page`, download.suggestedFilename());
}

// The steps are folded, one kind of device each
const kinds = page.locator('details.il-more');
ok((await kinds.locator('summary').allInnerTexts()).map(s => s.trim()).join() === 'iPhone, iPad,Android,Windows,macOS,Linux' && await kinds.locator('li:visible').count() === 0, 'the steps of five kinds of devices, folded');
await kinds.first().locator('summary').click();
ok(await kinds.first().locator('li:visible').count() === 3, 'the steps for the iPhone open');

// Every language, theme and width
for (const locale of ['en-US', 'de-DE']) for (const width of [1300, 390]) {
  const phone = width < 600, o = await open(5051, { locale, viewport: { width, height: 900 }, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  o.page.on('pageerror', e => errors.push(e.message));
  await o.page.goto('/Settings?tab=certificates');
  for (const theme of ['light', 'dark']) {
    await o.page.evaluate(theme => {
      document.documentElement.setAttribute('data-bs-theme', theme);
      return Promise.all(document.getAnimations().map(a => a.finished.catch(() => {})));
    }, theme);
    await o.page.locator('#ca-code').scrollIntoViewIfNeeded(); await o.page.screenshot({ path: `${O}certificates-${locale}-${width}-${theme}.png` });
    if (theme === 'light') for (const more of await o.page.locator('details.il-more summary').all()) await more.click();
    const over = await o.page.evaluate(() => {
      const edge = document.querySelector('.il-sheet').getBoundingClientRect().right;
      return [document.documentElement.scrollWidth - innerWidth, Math.ceil(Math.max(...[...document.querySelectorAll('.il-sheet *')].map(e => e.getBoundingClientRect().right)) - edge)];
    });
    ok(over.every(n => n <= 0), `${locale}, ${width} px, ${theme}: nothing wider than the page`, String(over));
    ok((await read(o.page)).join() === shown, `${locale}, ${width} px, ${theme}: the code can be read`);
    // t-settings runs behind a proxy, where this tab has no buttons (#103)
    if (phone) {
      const buttons = await o.page.locator('.page-content .il-btn:visible').evaluateAll(all => all.map(e => [e.innerText.trim(), e.getBoundingClientRect().height]));
      ok(buttons.length >= 2 && buttons.every(([text, height]) => text && height >= 43.5), `${locale}, ${theme}: buttons for a finger, none without a text`, JSON.stringify(buttons));
    }
    await o.page.screenshot({ path: `${O}certificates-steps-${locale}-${width}-${theme}.png` });
  }
  const said = await o.page.locator('#content-wrapper').innerText();
  ok(said.includes(locale === 'de-DE' ? 'Zertifikat für die Geräte' : 'Certificate for the devices') && said.includes(locale === 'de-DE' ? 'eigene Zertifizierungsstelle des Servers' : "the server's own certificate authority"), `${locale}, ${width} px: in its language`);
  await o.browser.close();
}

// The tab "Network" says what goes with this certificate, and asks before it is replaced, removed or switched off. After each Cancel
// nothing may go to the server: went holds for each submit whether the page let it through (pwa.js, which sends it, comes after)
const NOTE = "This certificate comes from the server's own certificate authority. Without it, devices that only trust this authority warn about the app.";
const manual = page.locator('form[action*=SaveHttps]', { has: page.locator('input[name=certFile]') }), lets = page.locator('form[action*=SaveLetsEncrypt]');
const saved = () => JSON.stringify(rows("SELECT Key, Value FROM AppSettings WHERE Key LIKE 'https.%' AND Value IS NOT NULL ORDER BY Key"));
const pfx = readFileSync(dir + 'https.pfx'), before = saved();
const network = async () => {
  await page.goto('/Settings?tab=network'); await page.locator('#https-section').waitFor();
  await page.evaluate(() => {
    window.went = [];
    document.addEventListener('submit', e => window.went.push(e.defaultPrevented ? 'kept' : 'sent'));
    HTMLFormElement.prototype.submit = () => window.went.push('sent');
  });
};
const asks = async (what, question, went, act) => {
  asked.length = 0; await act();
  const got = await page.evaluate(() => window.went.splice(0).join());
  ok(asked.join('|') === `${NOTE}\n\n${question}` && got === went, `${what} asks first, and Cancel sends nothing`, `${asked.join('|')} / ${got}`);
};
const save = form => form.locator('button[type=submit]').click();
await network();
ok(await page.locator('#local-ca').innerText() === NOTE, 'the tab Network says where the certificate comes from');
await asks('removing it', 'Remove the uploaded certificate? HTTPS will be disabled.', '', () => page.locator('button[onclick="clearHttpsCert()"]').click());
await page.setInputFiles('input[name=certFile]', { name: 'other.pfx', mimeType: 'application/x-pkcs12', buffer: Buffer.from('other') });
await asks('another file', 'Replace the certificate?', 'kept', () => save(manual));
await page.setInputFiles('input[name=certFile]', []);
await manual.locator('[name=httpsEnabled]').uncheck();
await asks('switching HTTPS off', 'Switch off HTTPS?', 'kept', () => save(manual));
await lets.locator('[name=leEmail]').fill('admin@example.test');
await asks("Let's Encrypt with its switch off", 'Switch off HTTPS?', 'kept', () => save(lets));
await lets.locator('[name=leEnabled]').check(); await lets.locator('[name=leDomain]').fill('stock.example.test'); await lets.locator('[name=leAcceptTos]').check();
await asks("Let's Encrypt", 'Replace the certificate?', 'kept', () => save(lets));
await network(); asked.length = 0;
await Promise.all([page.waitForURL(/success=/), save(manual)]);
ok(asked.length === 0 && await page.locator('#local-ca').count() === 1, 'the port alone is saved without a question');
ok(saved() === before && readFileSync(dir + 'https.pfx').equals(pfx), 'the settings and the certificate are as before', saved());
// Switched off as saved, the file stays as the way back: only what replaces or removes it asks
const set = value => rows("UPDATE AppSettings SET Value = ? WHERE Key = 'https.enabled'", value);
set('false'); await network(); asked.length = 0;
await Promise.all([page.waitForURL(/success=/), save(manual)]);
ok(asked.length === 0 && await page.locator('#local-ca').count() === 1, 'while HTTPS is off as saved, the note stays and saving asks nothing');
await network();
await asks('removing it while HTTPS is off', 'Remove the uploaded certificate? HTTPS will be disabled.', '', () => page.locator('button[onclick="clearHttpsCert()"]').click());
set('true');
await Promise.all([page.waitForURL(/tab=certificates/), page.locator('.il-note a[href$="tab=certificates"]').click()]);
ok(await page.locator('#ca-code').count() === 1, 'the note leads to the tab Certificates');
ok(!errors.length, 'no script error', errors.join(' | '));
await browser.close(); summary();
