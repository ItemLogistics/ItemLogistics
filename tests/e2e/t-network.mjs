// t-network.mjs <port>: Settings > Network without a reverse proxy; run by t-network.sh, <port> only names the app's data.
// A certificate that opens is uploaded, served after a restart, and removed after the question. "Restart Service" is there only
// where something would start the app again: the page waits and comes back.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { connect } from 'node:tls';
import { dbFile, open, ok, summary, holds } from './lib.mjs';

const port = +process.argv[2], H = new URL('.', import.meta.url).pathname, dir = `${H}.data/${port}/`;
const app = (command, env = {}) => execFileSync(H + 'app.sh', command === 'start' ? ['start', H + '../..', String(port)] : ['stop', String(port)],
  { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, ...env } });

const { browser, page } = await open(5051, { locale: 'en-US' }); await holds(page.context());
const errors = [], asked = [];
page.on('pageerror', e => errors.push(e.message));
let accept = true;
page.on('dialog', d => { asked.push(d.message()); return accept ? d.accept() : d.dismiss(); });
const network = () => page.goto('/Settings?tab=network');
const section = () => page.locator('#https-section').waitFor();

// Certificate: made here, with its key and a password
const cert = dir + 'https.pfx', remove = page.locator('button[onclick="clearHttpsCert()"]'), made = dir + 'made/', PASSWORD = 'e2e-cert-password';
mkdirSync(made, { recursive: true });
const openssl = (...args) => execFileSync('openssl', args, { stdio: 'ignore' });
openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=inventory.example.test', '-keyout', made + 'key.pem', '-out', made + 'cert.pem');
openssl('pkcs12', '-export', '-out', made + 'site.pfx', '-inkey', made + 'key.pem', '-in', made + 'cert.pem', '-passout', `pass:${PASSWORD}`);
const form = page.locator('form[action*=SaveHttps]', { has: page.locator('input[name=certFile]') });
await network(); ok(await remove.count() === 0, 'no button to remove a certificate that is not there');
await section();
// The automatic certificate on: the form for one's own has no tick, and neither with one nor without does it end it without a file.
// Nothing is started again before the upload below, so no certificate is asked for
const lets = page.locator('form[action*=SaveLetsEncrypt]'), own = form.locator('[name=httpsEnabled]'), said = page.locator('.alert-danger');
const send = f => Promise.all([page.waitForNavigation(), f.locator('button[type=submit]').click()]);
await lets.locator('[name=leEnabled]').check(); await lets.locator('[name=leDomain]').fill('inventory.example.test');
await lets.locator('[name=leEmail]').fill('admin@example.test'); await lets.locator('[name=leAcceptTos]').check(); await send(lets);
const automatic = async () => await lets.locator('[name=leEnabled]').isChecked() && !await own.isChecked();
ok(await automatic(), 'automatic HTTPS on: the form for an own certificate has no tick');
await send(form); ok((await said.innerText()).includes('The automatic certificate is in use.') && await automatic(), 'that form saved as it is: refused, the automatic one stays');
await own.check(); await send(form); ok((await said.innerText()).includes('There is no certificate yet.') && await automatic(), 'with the tick but no file: refused, the automatic one stays');
await page.setInputFiles('input[name=certFile]', made + 'site.pfx');
await form.locator('[name=httpsEnabled]').check(); await form.locator('[name=httpsPort]').fill('8443'); await form.locator('[name=httpsCertPassword]').fill(PASSWORD);
await Promise.all([page.waitForNavigation(), form.locator('button[type=submit]').click()]);
ok(existsSync(cert) && await remove.count() === 1, 'certificate uploaded');
ok(!(await page.content()).includes(PASSWORD), 'its password is not in the page');

// After a restart it is served. The app reads these settings from inventory.db, but in development it keeps its data in
// inventory-dev.db, so there is a copy for the start
const copy = dir + 'inventory.db', db = new DatabaseSync(dbFile(port));
rmSync(copy, { force: true }); db.prepare('VACUUM INTO ?').run(copy); db.close();
app('start');
const served = await new Promise(done => {
  const socket = connect({ host: '127.0.0.1', port: 8443, servername: 'inventory.example.test', ca: readFileSync(made + 'cert.pem') },
    () => { done(socket.authorized ? socket.getPeerCertificate().subject.CN : String(socket.authorizationError)); socket.end(); });
  socket.on('error', e => done(e.message));
});
ok(served === 'inventory.example.test', 'after a restart the server answers with it', served);
for (const end of ['', '-wal', '-shm']) rmSync(copy + end, { force: true });
app('start'); await network(); await section();
accept = false; await remove.click(); await page.waitForTimeout(500);
ok(asked.join() === 'Remove the uploaded certificate? HTTPS will be disabled.' && existsSync(cert), 'removing it asks first, and Cancel keeps it', asked.join());
accept = true; await Promise.all([page.waitForNavigation(), remove.click()]);
ok(!existsSync(cert) && await remove.count() === 0 && page.url().includes('tab=network'), 'OK removes it');

// Restart
const restart = page.locator('button[onclick="restartService()"]'), label = page.locator('#restart-status');
ok(await restart.count() === 0, 'no restart button where nothing would start the app again');
app('start', { SUPERVISED: '1' }); await network(); await section();
await page.route('**/api/admin/restart', r => r.fulfill({ status: 409 }), { times: 1 });
await restart.click(); await label.filter({ hasText: 'Nothing would start the program again.' }).waitFor({ timeout: 30000 });
ok(await restart.isEnabled(), 'refused: it says why, and the button is on again');
// The page asks for a minute after the answer whether the app is there again. Building and starting it can take longer than that
// on a busy machine, so the answer is held back until the app has stopped and runs again, and the page's first two questions
// fail as if it were still away.
const down = async () => { for (let i = 0; i < 300; i++) { if (!await fetch('http://127.0.0.1:5051/health').then(() => true, () => false)) return true; await new Promise(done => setTimeout(done, 100)); } return false; };
let stopped = false, refused = 0;
await page.route('**/api/admin/restart', async r => {
  const response = await r.fetch(); stopped = response.ok() && await down();
  app('start', { SUPERVISED: '1' }); await r.fulfill({ response });
}, { times: 1 });
await page.route('**/health', r => { refused++; return r.abort('connectionrefused'); }, { times: 2 });
await page.evaluate(() => { window.before = true; });
await restart.click(); await label.filter({ hasText: 'Service stopping' }).waitFor({ timeout: 300000 });
ok(stopped, 'the app stops');
const back = await page.waitForFunction(() => !window.before && document.getElementById('https-section'), null, { timeout: 60000 }).then(() => true, () => false);
ok(back && refused === 2, 'the page keeps asking and comes back once the app answers again', `${refused} refused`);
ok(!errors.length, 'no script error', errors.join(' | '));
await browser.close(); summary();
