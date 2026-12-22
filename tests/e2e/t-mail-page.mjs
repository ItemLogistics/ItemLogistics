// t-mail-page.mjs <port>: the card "Email Delivery" (Settings > Modules, #12, wwwroot/js/mail-settings.js, answered by
// Node) with a mail server of its own on 127.0.0.1: the usual ports per encryption, the hint about unsaved changes, a
// save, the test mail that arrives and one that cannot, a refusal's sentence; the stored password is in no page and no
// answer and belongs to its server name. In German, dark and at phone width too. Then the page for a forgotten password,
// reached under a name that is not this computer's (lager.example): no reset link is sent, and the page says why.
import { createServer } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { dbFile, launch, ok, open, out, summary } from './lib.mjs';

const port = +process.argv[2], shots = out(port);
const CARD = '/Settings?tab=modules&section=email', PASSWORD = 'e2e-mail-password-7';
const db = (sql, ...a) => {
  const d = new DatabaseSync(dbFile(port), { timeout: 20000 });
  try { return d.prepare(sql).all(...a); } finally { d.close(); }
};
const stored = key => db('SELECT Value FROM AppSettings WHERE Key = ?', `module.email.${key}`)[0]?.Value ?? null;
db("INSERT OR REPLACE INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.email.enabled', 'true', '2026-01-01 00:00:00')");

// A relay without encryption or login that takes every mail
const mails = [];
const relay = createServer(socket => {
  let buffer = '', body = null, to = '';
  const say = line => socket.write(`${line}\r\n`);
  socket.on('error', () => {});
  socket.on('data', chunk => {
    buffer += chunk;
    for (let i = buffer.indexOf('\r\n'); i >= 0; i = buffer.indexOf('\r\n')) {
      const line = buffer.slice(0, i);
      buffer = buffer.slice(i + 2);
      if (body !== null) {
        if (line !== '.') body.push(line);
        else { mails.push({ to, text: body.join('\n') }); body = null; say('250 taken'); }
      } else if (/^DATA/i.test(line)) { body = []; say('354 go'); }
      else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
      else { if (/^RCPT/i.test(line)) to = line.match(/<(.*?)>/)[1]; say('250 ok'); }
    }
  });
  say('220 e2e ESMTP');
});
await new Promise(done => relay.listen(0, '127.0.0.1', done));
const relayPort = String(relay.address().port);

const errors = [];
// A refused request is logged by the browser as "Failed to load resource"; the refusals here are meant
const watch = page => {
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()); });
};
const { browser, context, page } = await open(port, { locale: 'en-US' });
watch(page);
const card = async p => { await p.goto(CARD); await p.locator('#mail-form').waitFor(); };
const said = async (p, form, kind) => {
  const alert = p.locator(`${form} [role=status] .alert-${kind}`);
  await alert.waitFor({ timeout: 20000 }).catch(() => {});
  return await alert.count() ? (await alert.innerText()).trim() : '';
};
const TEST = '#mail-settings > .card:last-child';

await card(page);
ok(await page.inputValue('#mail-port') === '587' && await page.inputValue('#mail-security') === 'starttls', 'the first view: STARTTLS on port 587');
const ports = [];
for (const kind of ['tls', 'none', 'starttls']) { await page.selectOption('#mail-security', kind); ports.push(await page.inputValue('#mail-port')); }
ok(ports.join() === '465,25,587', 'the encryption brings its usual port', ports);
await page.fill('#mail-port', relayPort);
await page.selectOption('#mail-security', 'none');
ok(await page.inputValue('#mail-port') === relayPort, 'a port of one\'s own stays');
ok(await page.locator('#mail-unsaved').isVisible(), 'changes not saved yet are named beside the test');
ok(await page.locator('#mail-settings a[href="/Settings?tab=general"]').isVisible(), 'the line about the public base URL, with its link');
ok(await page.locator('form[action*="Logout"] input[name=__RequestVerificationToken]').count() > 0, 'the page keeps a form token (sign-out)');

await page.fill('#mail-host', '127.0.0.1');
await page.fill('#mail-from', 'inventory@example.test');
await page.fill('#mail-user', 'someone');
await page.fill('#mail-password', PASSWORD);
await page.click('#mail-save');
const refused = await said(page, '#mail-form', 'danger');
ok(refused === 'A user name needs an encrypted connection. Choose STARTTLS or TLS.' && stored('smtpHost') === null, 'a login without encryption is refused, nothing saved', refused);
await page.fill('#mail-user', '');
await page.fill('#mail-password', '');
await page.click('#mail-save');
ok(await said(page, '#mail-form', 'success') === 'Email settings saved.' && stored('smtpPort') === relayPort, 'a relay without a login is saved');
ok(!await page.locator('#mail-unsaved').isVisible(), 'and the hint is gone');
await page.fill('#mail-to', 'someone@example.test');
await page.click('#mail-test');
const sent = await said(page, TEST, 'success');
ok(sent === 'Test email sent to someone@example.test.' && mails.length === 1 && mails[0].to === 'someone@example.test'
  && mails[0].text.includes('Subject: Inventory Store test email'), 'the test mail arrives', [sent, mails.length]);
await page.screenshot({ path: `${shots}mail-card.png`, fullPage: true });

// With a login: the password goes in and never comes out
relay.close();
await card(page);
await page.selectOption('#mail-security', 'starttls');
await page.fill('#mail-user', 'someone');
ok(await page.locator('#mail-password').evaluate(e => e.required), 'a user name asks for a password');
await page.fill('#mail-password', PASSWORD);
await page.click('#mail-save');
ok(await said(page, '#mail-form', 'success') !== '' && stored('smtpPassword') === PASSWORD, 'a login is saved');
await card(page);
const source = await (await context.request.get(CARD)).text(), answer = await (await context.request.get('/api/mail/settings')).text();
ok(!source.includes(PASSWORD) && !answer.includes(PASSWORD) && !(await page.content()).includes(PASSWORD) && await page.inputValue('#mail-password') === '',
  'the stored password is in no page and no answer', answer);
ok((await page.getAttribute('#mail-password', 'placeholder')).includes('unchanged') && !await page.locator('#mail-password').evaluate(e => e.required),
  'an empty field keeps it');
await page.fill('#mail-host', 'mail.example.test');
ok(await page.locator('#mail-password').evaluate(e => e.required) && await page.getAttribute('#mail-password', 'placeholder') === '',
  'another server name asks for it again');
await page.fill('#mail-host', '127.0.0.1');
await page.fill('#mail-name', 'E2E');
await page.click('#mail-save');
ok(await said(page, '#mail-form', 'success') !== '' && stored('smtpPassword') === PASSWORD && stored('fromName') === 'E2E', 'a save without the password keeps it');
await page.fill('#mail-to', 'someone@example.test');
await page.click('#mail-test');
const failed = await said(page, TEST, 'danger');
ok(failed !== '' && !failed.includes(PASSWORD) && await page.locator('#mail-test').isEnabled(), 'a server that is not there: the card says so', failed);

// German, dark, phone width: the sign-in of the first browser
const phone = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'de-DE', colorScheme: 'dark', viewport: { width: 390, height: 800 },
  storageState: await context.storageState() });
await phone.addInitScript(() => localStorage.setItem('it-theme', 'dark'));
const small = await phone.newPage();
watch(small);
await card(small);
const text = await small.locator('#mail-settings').innerText();
ok(text.includes('Verschlüsselung') && !/\b(Server name|Encryption|Password|Save)\b/.test(text), 'in German', text);
ok(await small.evaluate(() => document.documentElement.getAttribute('data-bs-theme')) === 'dark', 'dark');
const wide = await small.evaluate(() => ({ page: document.documentElement.scrollWidth - innerWidth,
  out: [...document.querySelectorAll('#mail-settings *')].filter(e => e.getBoundingClientRect().right > innerWidth + 0.5).map(e => e.id || e.tagName) }));
ok(wide.page <= 0 && wide.out.length === 0, 'nothing wider than the phone', wide);
await small.fill('#mail-to', 'someone@example.test');
await small.click('#mail-test');
const german = await said(small, TEST, 'danger');
ok(german === `Unter 127.0.0.1, Port ${relayPort} ist kein Mailserver erreichbar.`, 'the failed test in German', german);
await small.screenshot({ path: `${shots}mail-card-phone.png`, fullPage: true });
ok(errors.length === 0, 'no error in the console', errors);
await browser.close();

// The page for a forgotten password under another name
const other = await launch('chromium', { args: ['--host-resolver-rules=MAP lager.example 127.0.0.1'] });
const p = await (await other.newContext({ locale: 'de-DE', viewport: { width: 420, height: 620 } })).newPage();
await p.goto(`http://lager.example:${port}/Auth/ForgotPassword`);
await p.fill('input[name="Input.UsernameOrEmail"]', 'testadmin');
await p.click('button[type=submit]');
const warning = p.locator('.alert-warning');
await warning.waitFor({ timeout: 10000 }).catch(() => {});
ok(await warning.count() === 1, 'no link for lager.example, the page says so', (await p.locator('.alert').first().innerText().catch(() => '')).trim());
await p.screenshot({ path: `${shots}t-mail.png` });
await other.close();
summary();
