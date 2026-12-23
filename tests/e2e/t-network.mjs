// t-network.mjs <port>: Settings > Network without a reverse proxy; run by t-network.sh, <port> only names the app's data. With a
// stand-in for cloudflared: a tunnel is started and stopped by the buttons, its address comes with a QR code (also when the
// page is opened while it runs), and a page opened during a start follows it. A new SSH key that cannot be made is an error.
// A certificate that opens is uploaded, served after a restart, and removed after the question. "Restart Service" is there only
// where something would start the app again: the page waits and comes back.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { connect } from 'node:tls';
import { dbFile, open, ok, out, program, summary, until } from './lib.mjs';

const port = +process.argv[2], H = new URL('.', import.meta.url).pathname, dir = `${H}.data/${port}/`, shots = out(port);
const app = (command, env = {}) => execFileSync(H + 'app.sh', command === 'start' ? ['start', H + '../..', String(port)] : ['stop', String(port)],
  { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, ...env } });
const ADDRESS = 'https://demo-test.trycloudflare.com';
// It prints its address after a second, or once the file "go" is there
const go = dir + 'tools/go', cloudflared = (wait = 'sleep 1') => {
  rmSync(go, { force: true });
  program(dir + 'tools/cloudflared', `#!/bin/sh\n${wait}\necho "${ADDRESS}" >&2\nexec sleep 300\n`);
};

const { browser, page } = await open(5051, { locale: 'en-US' });
const errors = [], asked = [];
page.on('pageerror', e => errors.push(e.message));
let accept = true;
page.on('dialog', d => { asked.push(d.message()); return accept ? d.accept() : d.dismiss(); });
// The page asks for the state of the tunnel as soon as it is there, and draws it then
const network = () => Promise.all([page.waitForResponse('**/api/tunnel/status'), page.goto('/Settings?tab=network')]);
const badge = text => page.locator('#tunnel-badge', { hasText: new RegExp(`^${text}$`) }).waitFor({ timeout: 15000 }).then(() => true, () => false);
const quick = page.locator(`button[onclick="startTunnel('quick')"]`), stop = page.locator('button[onclick="stopTunnel()"]');
// Waits until the section is open: while it still opens, its buttons move away under a click
const section = async () => {
  const shown = page.locator('#https-section.show');
  if (!await shown.count()) await page.locator('[data-bs-target="#https-section"]').click();
  await shown.waitFor();
};
// The QR code: one picture that is not empty
const code = () => page.evaluate(() => [...document.querySelectorAll('#qr-container canvas')].map(c => c.width > 100
  && c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 0 && v < 50)).join());

// The app answers a start before the start has begun, and the page stops asking when it then still hears "Stopped". On a busy
// machine that happens, so the answer is held back here until the start has begun.
await page.route('**/api/tunnel/start-quick', async r => {
  const response = await r.fetch();
  for (let i = 0; i < 200 && (await (await page.request.get('/api/tunnel/status')).json()).state === 'Stopped'; i++) await new Promise(done => setTimeout(done, 50));
  await r.fulfill({ response });
});

// Tunnel
cloudflared(); await network();
ok(await badge('Stopped') && await quick.count() === 1 && await stop.count() === 0, 'at first: stopped, with a button to start');
await quick.click(); ok(await page.locator('#tunnel-controls button[disabled]').count() === 1, 'while it starts the button is off');
ok(await badge('Running') && await stop.count() === 1, 'started');
ok(await page.locator('#tunnel-url-link').innerText() === ADDRESS && await code() === 'true', 'its address and QR code are there', await code());
await network(); ok(await badge('Running') && await code() === 'true', 'also when the page is opened while it runs', await code());
await page.screenshot({ path: shots + 'network-running.png' });
await stop.click(); ok(await badge('Stopped') && await quick.count() === 1 && await page.locator('#tunnel-url-section.d-none').count() === 1, 'stopped, the address is gone');
await network(); ok(await badge('Stopped') && await code() === '', 'also after a reload');
cloudflared(`while [ ! -e '${go}' ]; do sleep 0.1; done`); await Promise.all([page.waitForResponse('**/api/tunnel/start-quick'), quick.click()]); await network();
const starting = await badge('Starting'); writeFileSync(go, '');
ok(starting && await badge('Running') && await code() === 'true', 'a page opened during the start follows it');
await stop.click(); await badge('Stopped');

// A new SSH key for Serveo that cannot be made: the page says so, instead of coming back with the old key as if it were the new one
const put = new DatabaseSync(dbFile(port), { timeout: 20000 });
put.prepare('INSERT OR REPLACE INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, ?)').run('serveo.ssh.public', 'ssh-rsa old-key', new Date().toISOString().slice(0, 19).replace('T', ' ')); put.close();
await network();
const renew = page.locator('button[onclick="regenerateServeoKey(this)"]'), FAILED = 'Generation failed. Check that OpenSSH Client is installed.';
await page.route('**/api/tunnel/regenerate-serveo-key', r => r.fulfill({ status: 500, json: { error: FAILED } }), { times: 1 });
await page.evaluate(() => { window.same = true; });
await renew.dispatchEvent('click');
await until(() => asked.length === 2);
ok(asked[1] === FAILED && await renew.isEnabled() && await page.evaluate(() => window.same === true), 'a new SSH key that fails: it says why, the button is on again', asked.join(' | '));
await page.route('**/api/tunnel/regenerate-serveo-key', r => r.fulfill({ json: { publicKey: 'ssh-rsa new-key' } }), { times: 1 });
await renew.dispatchEvent('click');
ok(await page.waitForFunction(() => !window.same && document.getElementById('serveo-pubkey'), null, { timeout: 15000 }).then(() => true, () => false), 'one that is made: the page is loaded again');
asked.length = 0;

// Certificate: made here, with its key and a password
const cert = dir + 'https.pfx', remove = page.locator('button[onclick="clearHttpsCert()"]'), made = dir + 'made/', PASSWORD = 'e2e-cert-password';
mkdirSync(made, { recursive: true });
const openssl = (...args) => execFileSync('openssl', args, { stdio: 'ignore' });
openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=inventory.example.test', '-keyout', made + 'key.pem', '-out', made + 'cert.pem');
openssl('pkcs12', '-export', '-out', made + 'site.pfx', '-inkey', made + 'key.pem', '-in', made + 'cert.pem', '-passout', `pass:${PASSWORD}`);
const form = page.locator('form[action*=SaveHttps]', { has: page.locator('input[name=certFile]') });
await network(); ok(await remove.count() === 0, 'no button to remove a certificate that is not there');
await section();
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
const back = await page.waitForFunction(() => !window.before && document.getElementById('tunnel-badge'), null, { timeout: 60000 }).then(() => true, () => false);
ok(back && refused === 2, 'the page keeps asking and comes back once the app answers again', `${refused} refused`);
ok(!errors.length, 'no script error', errors.join(' | '));
await browser.close(); summary();
