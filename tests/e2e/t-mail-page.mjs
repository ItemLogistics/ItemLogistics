// t-mail-page.mjs <port> [png]: the page for a forgotten password, reached under a name that is not this computer's (lager.example):
// no reset link is sent, and the page says why. Turns mail on with a dummy Mailjet account first, as t-mail.sh does.
import { DatabaseSync } from 'node:sqlite';
{ const d = new DatabaseSync(new URL(`./.data/${+process.argv[2]}/inventory-dev.db`, import.meta.url).pathname, { timeout: 20000 });
  for (const kv of [['module.email.enabled', 'true'], ['module.email.mailjetApiKey', 'dummy'], ['module.email.mailjetSecretKey', 'dummy'], ['module.email.fromAddress', 'app@example.test']])
    d.prepare("insert or replace into AppSettings(Key,Value,UpdatedAt) values(?,?,'2026-01-01 00:00:00')").run(...kv); d.close(); }
import { launch, out } from './lib.mjs';
const b = await launch('chromium', { args: ['--host-resolver-rules=MAP lager.example 127.0.0.1'] });
const p = await (await b.newContext({ locale: 'de-DE', viewport: { width: 420, height: 620 } })).newPage();
await p.goto(`http://lager.example:${process.argv[2]}/Auth/ForgotPassword`); await p.fill('input[name="Input.UsernameOrEmail"]', 'testadmin'); await p.click('button[type=submit]'); await p.waitForTimeout(500);
const warn = await p.locator('.alert-warning').count(), text = (await p.locator('.alert').first().innerText().catch(() => '')).trim();
console.log(warn ? '  ok  no link for lager.example, the page says so:' : 'FAIL  no warning for lager.example:', text);
await p.screenshot({ path: process.argv[3] || out(process.argv[2]) + 't-mail.png' }); await b.close(); process.exitCode = warn ? 0 : 1;
