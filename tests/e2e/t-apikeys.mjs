// t-apikeys.mjs <port>: the keys of the Public API through Settings > Modules > Public API, each used on /api/v1 right
// after: a new key is shown once and works; a rotation with 1 hour of grace gives a new key while the old one keeps
// working; a disabled key gets 403, an enabled one works again, a deleted one gets 401 (#65 step 7c: recorded against
// the .NET handlers, unchanged once Node answers the keys and /api/v1 in step 7h).
import { DatabaseSync } from 'node:sqlite';
import { open, ok, out, summary, WAIT_MS } from './lib.mjs';

const port = +process.argv[2];
const dir = new URL(`./.data/${port}/`, import.meta.url).pathname, shots = out(port);
const db = (sql, ...a) => {
  const d = new DatabaseSync(dir + 'inventory-dev.db', { timeout: 20000 });
  try { return d.prepare(sql).all(...a); } finally { d.close(); }
};
// The module on, as an admin would switch it (the registry reads the setting on every request)
db("INSERT OR REPLACE INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.api.enabled', 'true', '2026-01-01 00:00:00')");

const { browser, page, base } = await open(port);
const errors = [];
page.on('pageerror', e => errors.push(e.message));
const answers = []; // the prompts and confirms of the page: rotate asks for the hours, delete for a yes
page.on('dialog', d => d.accept(answers.shift() ?? undefined));
// GET /api/v1/consumables with a key: its status and error code
const use = async key => {
  const res = await fetch(`${base}/api/v1/consumables`, { headers: { 'X-Api-Key': key } });
  const body = await res.json().catch(() => ({}));
  return `${res.status}${body.error ? ' ' + body.error.code : ''}`;
};
const row = () => page.locator('#ak-tbody tr', { hasText: 'E2E Key' });
const reveal = async () => {
  await page.locator('#ak-reveal:not(.d-none)').waitFor({ timeout: WAIT_MS });
  return page.inputValue('#ak-reveal-key');
};
// shows(selector): whether the list, drawn again after a click, shows it within WAIT_MS (loadApiKeys empties the table
// first and fills it after the answer, so a count right after the click could see the empty table)
const shows = selector => page.locator(selector).first().waitFor({ timeout: WAIT_MS }).then(() => true, () => false);
const click = async (button, answer) => {
  if (answer !== undefined) answers.push(answer);
  const reload = page.waitForResponse(r => r.url().endsWith('/api/apikeys') && r.request().method() === 'GET');
  await row().locator(`button[onclick^="${button}"]`).click();
  await reload;
};

await page.goto('/Settings?tab=modules&section=api');
await page.fill('#ak-name', 'E2E Key');
await page.click('button[onclick="createApiKey()"]');
const first = await reveal();
ok(/^inv_[A-Za-z0-9_-]{43}$/.test(first), 'create: the key is shown', first.slice(0, 8));
await row().waitFor({ timeout: WAIT_MS });
ok((await row().innerText()).includes(first.slice(0, 8)), 'create: the list shows its prefix only');
ok(await use(first) === '200', 'create: the key works', await use(first));
await page.reload();
ok(await page.locator('#ak-reveal.d-none').count() === 1, 'create: the key is not shown again');
// Only now: the screenshot is kept when a run fails, and must not show a key
await row().waitFor({ timeout: WAIT_MS });
await page.screenshot({ path: shots + 'apikeys-created.png' });

await click('rotateApiKey', '1');
const second = await reveal();
ok(second !== first && second.startsWith('inv_'), 'rotate: a new key');
ok(await use(second) === '200' && await use(first) === '200', 'rotate: the new and, for 1 hour, the old key work',
  `${await use(second)} / ${await use(first)}`);
ok(await shows('#ak-tbody tr:has-text("E2E Key") .badge.text-bg-warning'), 'rotate: the grace is shown');
// The answer to the prompt is used: 1 hour, not the page's 24 (seconds, from the stored times)
const secs = text => Date.parse(text.slice(0, 19).replace(' ', 'T') + 'Z') / 1000;
const [kept] = db("SELECT RotatedAt, PreviousKeyExpiresAt FROM ApiKeys WHERE Name = 'E2E Key'");
const grace = kept && kept.RotatedAt && kept.PreviousKeyExpiresAt ? secs(kept.PreviousKeyExpiresAt) - secs(kept.RotatedAt) : NaN;
ok(Math.abs(grace - 3600) <= 60, 'rotate: the old key works for 1 hour', kept);
// The page's language follows the browser: English or German
ok(/keeps working until|funktioniert noch bis/.test(await page.textContent('#ak-reveal-note')), 'rotate: the page says until when',
  await page.textContent('#ak-reveal-note'));

await click('setApiKeyEnabled');
ok(await use(second) === '403 API_KEY_DISABLED' && await use(first) === '403 API_KEY_DISABLED', 'disable: 403',
  `${await use(second)} / ${await use(first)}`);
ok(await shows('#ak-tbody tr:has-text("E2E Key") .badge.text-bg-secondary'), 'disable: shown as disabled');

await click('setApiKeyEnabled');
ok(await use(second) === '200', 'enable: works again', await use(second));
ok(await shows('#ak-tbody tr:has-text("E2E Key") .badge.text-bg-success'), 'enable: shown as active');

await click('deleteApiKey', '');
ok(await use(second) === '401 INVALID_API_KEY' && await use(first) === '401 INVALID_API_KEY', 'delete: 401',
  `${await use(second)} / ${await use(first)}`);
// The list drawn again (rows or the empty text), without the key
const drawn = await page.waitForFunction(() => {
  const body = document.getElementById('ak-tbody'), empty = document.getElementById('ak-empty');
  return (body.rows.length > 0 || !empty.classList.contains('d-none')) && ![...body.rows].some(r => r.textContent.includes('E2E Key'));
}, null, { timeout: WAIT_MS }).then(() => true, () => false);
ok(drawn, 'delete: gone from the list');
ok(db("SELECT count(*) AS n FROM ApiKeys WHERE Name = 'E2E Key'")[0].n === 0, 'delete: the row is gone');
// The rotated key is still in the box until a reload: the kept screenshot must not show it
await page.reload();
await page.locator('#ak-tbody tr, #ak-empty:not(.d-none)').first().waitFor({ timeout: WAIT_MS });
ok(await page.locator('#ak-reveal.d-none').count() === 1 && await page.inputValue('#ak-reveal-key') === '',
  'delete: no key shown before the screenshot');
await page.screenshot({ path: shots + 'apikeys-deleted.png' });

ok(errors.length === 0, 'no script errors', errors);
await browser.close();
summary();
