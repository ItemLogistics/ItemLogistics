// t-notify.mjs <port>: pushes and webhooks through Node's queue (#65 step 6c), as an admin sees and receives them. A fake
// ntfy server and webhook receivers on 127.0.0.1 (app.sh lets the app reach loopback only, and runs Node's sender ten
// times as fast: a tick every 0.1 s, retries after 6 and 30 s, a target that cannot be reached is tried again after
// 6 s). In order: a checkout gives one push with today's title and text, a "Scan several" list of 20 one push of 20
// lines; a consume below the minimum a low-stock push and two webhooks; a receiver that answers 500 twice gets the
// third attempt with the same delivery key; a receiver that is down marks its target down, and once it is back the
// rows arrive in order; `notify pause` holds the sends and `resume` lets them go; Node killed during a send sends the
// row again once it runs again (lease), with the same key, and a change it had not fanned out yet (written into the
// queue as .NET writes it, to stay within the send's timeout); a restored backup's
// open delivery is dropped (restore) and not sent; the Test buttons of
// ntfy and webhooks show their messages on the Settings page.
import { open, ok, summary, apiPost, dbFile } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite'; import http from 'node:http';
import { execFile, execFileSync } from 'node:child_process'; import { promisify } from 'node:util'; import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
const port = +process.argv[2], H = new URL('.', import.meta.url).pathname, file = dbFile(port);
const WT = readFileSync(H + `.data/wt-${port}`, 'utf8').trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const db = (sql, ...a) => { const d = new DatabaseSync(file, { timeout: 20000 }); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const setting = (k, v) => { db('delete from AppSettings where Key=?', k); if (v !== null) db("insert into AppSettings(Key,Value,UpdatedAt) values(?,?,'2026-01-01 00:00:00')", k, v); };
const bundle = existsSync(WT + '/server/dist/server.mjs') ? WT + '/server/dist/server.mjs' : WT + '/server/src/main.ts';
const notify = cmd => JSON.parse(execFileSync(process.execPath, [bundle, 'notify', cmd, '--db', file], { encoding: 'utf8' }));
const until = async (f, ms = 10000) => { const end = Date.now() + ms; while (Date.now() < end) { if (f()) return true; await sleep(100); } return !!f(); };
// The queue is empty again: every notification fanned out, nothing being sent, nothing due as the sender sees it (a row
// of a target that is paused, or down until a later retryAt, waits for its target). Within 10 s, else a FAIL line
// names the part, so that a later count does not fail for a row of the part before.
const mark = () => +(db("select Value from NodeState where Key='notify.expanded-to'")[0]?.Value ?? 0);
const drained = async part => (await until(() => { const now = Date.now(), t = JSON.parse(db("select Value from NodeState where Key='notify.targets'")[0]?.Value ?? '{}');
  return db('select coalesce(max(Id),0) m from Notifications')[0].m <= mark() && !db("select 1 from NotificationDeliveries where State='sending'").length
    && db("select Channel, Target from NotificationDeliveries where State='pending' and NextAt<=?", now)
      .every(r => { const s = t[`${r.Channel}:${r.Target}`]; return s?.state === 'paused' || (s?.state === 'down' && s.retryAt > now); }); }))
  || ok(false, `the queue drained within 10 s (${part})`, JSON.stringify(db("select Id, Channel, Target, State from NotificationDeliveries where State in ('pending','sending')")));

// The receiver: /ntfy/<topic> is a push, /hook/<name> a webhook. "flaky" answers 500 twice, "hang" holds the answer while
// holding is on (and first runs onHang, at once, while the send is still in flight); everything else is answered 200.
const got = [], held = []; let flaky = 0, holding = false, onHang = null;
const receiver = http.createServer((q, s) => { let b = ''; q.on('data', c => b += c); q.on('end', () => {
  got.push({ path: q.url, title: q.headers.title, key: q.headers['x-itemlogistics-delivery'], event: q.headers['x-inventorystore-event'], body: b });
  if (q.url === '/hook/flaky' && flaky++ < 2) return s.writeHead(500).end();
  if (q.url === '/hook/hang' && holding) { held.push(s); const f = onHang; onHang = null; return f?.(); }
  s.writeHead(200).end('{}'); }); });
await new Promise(r => receiver.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${receiver.address().port}`;
// A port nothing listens on yet: the receiver that is down, started later
const spare = await new Promise(r => { const s = http.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const late = []; const lateReceiver = http.createServer((q, s) => { let b = ''; q.on('data', c => b += c); q.on('end', () => { late.push(JSON.parse(b)); s.end('{}'); }); });
const pushes = () => got.filter(r => r.path.startsWith('/ntfy/')), hooks = name => got.filter(r => r.path === `/hook/${name}`);

setting('ntfy.server', base + '/ntfy'); setting('ntfy.topic', 'tn'); setting('module.webhooks.enabled', 'true');
for (const k of ['checkout', 'checkin', 'lowstock']) setting(`ntfy.notify.${k}`, 'true');
const tools = db('select Id, Name from InventoryItems where ItemType=1 order by Id limit 22');
db(`update InventoryItems set Quantity=Quantity+50 where Id in (${tools.map(t => t.Id).join(',')})`);
const glue = db('select Id, Name from InventoryItems where ItemType=0 order by Id limit 1')[0];
db('update InventoryItems set Quantity=5, MinimumQuantity=4 where Id=?', glue.Id);

const { browser, page } = await open(port, { locale: 'en-US' });
const errs = [], dialogs = []; page.on('pageerror', e => errs.push(e.message)); page.on('dialog', d => { dialogs.push(d.message()); d.accept(); });
const post = async (url, data) => { const r = await apiPost(page, url, data); return { status: r.status(), body: await r.text() }; };
const checkout = (item, who = 'Bob') => post('/api/inventory/checkout', { itemId: item.Id, checkedOutBy: who, quantity: 1 });
const endpoint = async (name, events = 'all', url = `${base}/hook/${name}`) => {
  const r = JSON.parse((await post('/api/webhooks', { url, events, secret: 'tn-secret' })).body); return r.id;
};
// Only the endpoint of the part that runs is on, so that each part counts its own deliveries
const only = id => db('update WebhookEndpoints set Enabled=(Id=?)', id ?? 0);

// 1. A checkout: one push with today's title and text; a list of 20: one push, 20 lines
only(null); await drained('before part 1');
let n = pushes().length;
ok((await checkout(tools[0])).status === 200, 'checkout booked');
await until(() => pushes().length > n);
ok(pushes().length === n + 1 && pushes().at(-1).title === 'Item Checked Out' && pushes().at(-1).body === `Bob checked out ${tools[0].Name}`,
  'a checkout gives one push with the title and text of before', JSON.stringify(pushes().slice(n)));
n = pushes().length;
const list = await post('/api/scan/move', { requestId: crypto.randomUUID(), to: 'Anna', rows: tools.slice(1, 21).map(t => ({ itemId: t.Id, quantity: 1 })) });
ok(list.status === 200, 'list of 20 booked', list.body.slice(0, 200));
await until(() => pushes().length > n); await drained('part 1');
ok(pushes().length === n + 1 && pushes().at(-1).title === '20 Items Checked Out' && pushes().at(-1).body.split('\n').length === 20,
  'a list of 20 gives one push with 20 lines', JSON.stringify(pushes().slice(n)).slice(0, 300));

// 2. A consume below the minimum: the low-stock push and the two webhooks
const all = await endpoint('all'); only(all);
n = pushes().length;
ok((await post('/api/inventory/consume', { itemId: glue.Id, quantity: 2 })).status === 200, 'consume booked');
await until(() => hooks('all').length >= 2 && pushes().length > n); await drained('part 2');
ok(pushes().slice(n).map(p => p.title).join() === 'Low Stock Alert', 'consume below the minimum gives the low-stock push', JSON.stringify(pushes().slice(n)));
ok(hooks('all').map(h => h.event).join() === 'item.consumed,item.lowstock', 'and two webhooks, in order', JSON.stringify(hooks('all').map(h => h.event)));
ok(db('select LastStatus from WebhookEndpoints where Id=?', all)[0].LastStatus === '200', 'the endpoint shows the status 200');

// 3. Two answers 500: the third attempt (after 6 + 30 s) goes through, with the same delivery key
const flakyId = await endpoint('flaky', 'item.checkout'); only(flakyId);
await checkout(tools[0], 'Cem');
await until(() => hooks('flaky').length >= 3, 50000);
const keys = hooks('flaky').map(h => h.key);
ok(keys.length === 3 && keys.every(k => /^[0-9a-f]{32}$/.test(k) && k === keys[0]), 'a receiver that answers 500 twice gets the third attempt with the same key', JSON.stringify(keys));
await drained('part 3');
ok(db("select State, Attempts from NotificationDeliveries where Channel='webhook' and Target=? order by Id desc limit 1", String(flakyId))
  .map(r => `${r.State} ${r.Attempts}`).join() === 'sent 3', 'and is sent on its third attempt');

// 4. A receiver that is down: its target goes down, and when it is back the rows arrive in order
const downId = await endpoint('down', 'item.checkout', `http://127.0.0.1:${spare}/hook/down`); only(downId);
for (const t of tools.slice(1, 4)) await checkout(t, 'Dora');
const target = `webhook:${downId}`;
ok(await until(() => notify('status').targets[target]?.state === 'down'), 'the target that cannot be reached is down', JSON.stringify(notify('status').targets[target]));
await new Promise(r => lateReceiver.listen(spare, '127.0.0.1', r));
ok(await until(() => late.length >= 3, 20000), 'once the receiver is back, the rows arrive', String(late.length));
ok(late.map(b => b.data.item.name).join() === tools.slice(1, 4).map(t => t.Name).join(), 'in the order of the changes', JSON.stringify(late.map(b => b.data.item.name)));
ok(await until(() => (notify('status').targets[target]?.state ?? 'up') === 'up'), 'and the target is up again', JSON.stringify(notify('status').targets[target]));

// 5. The brake: paused, nothing goes out; resumed, the waiting rows do
only(all); await drained('before part 5'); let h = hooks('all').length;
ok(notify('pause').paused === true, 'notify pause');
await checkout(tools[4], 'Eve'); await sleep(2000);
ok(hooks('all').length === h, 'paused: nothing is sent', String(hooks('all').length - h));
ok(notify('resume').paused === false, 'notify resume');
ok(await until(() => hooks('all').length === h + 1), 'resumed: the waiting row is sent');

// 6. Node killed during a send, and a change committed before its fan-out: once it runs again the row in flight is sent
// again once its lease ran out, with the same key, and the change that had not been fanned out is sent too
const hangId = await endpoint('hang', 'item.checkout'); only(hangId); await drained('before part 6');
// The server in front is the process app.sh started (`start`); behind the .NET app it is that one's child (`serve`)
const args = p => { try { return readFileSync(`/proc/${p}/cmdline`, 'utf8').split('\0'); } catch { return []; } };
const main = readFileSync(H + `.data/pid-${port}`, 'utf8').trim(), front = args(main).includes('start');
const nodes = front ? [main] : readdirSync('/proc').filter(p => /^\d+$/.test(p)).filter(p => args(p).includes('serve') && args(p).includes(file));
ok(nodes.length === 1, 'the Node server of the app found', JSON.stringify(nodes));
// Within the send's timeout (1 s here), so in the receiver's handler as the send arrives, with no wait between: paused
// as `notify pause` does it, then a second change written as a stock change writes it, so that it
// is committed and not yet fanned out, then Node is killed
const killed = new Promise(resolve => { onHang = () => {
  db("insert into NodeState(Key,Value) values('notify.paused','1') on conflict(Key) do update set Value='1'");
  db("insert into Notifications (Kind, Name, Payload, Source, CreatedAt) values ('event', 'item.checkout', ?, 'node', ?)", JSON.stringify({
    item: { id: tools[7].Id, name: tools[7].Name, sku: null, quantity: 51 }, actor: 'admin', checkedOutBy: 'Finn', quantity: 1 }), Date.now());
  const inFlight = db("select State from NotificationDeliveries where Channel='webhook' and Target=? order by Id", String(hangId)).map(r => r.State).join();
  const unexpanded = db('select max(Id) m from Notifications')[0].m > mark();
  for (const p of nodes) process.kill(+p, 'SIGKILL');
  resolve({ inFlight, unexpanded });
}; });
holding = true; await checkout(tools[5], 'Finn');
const { inFlight, unexpanded } = await Promise.race([killed, sleep(10000).then(() => ({ inFlight: 'no send within 10 s', unexpanded: false }))]);
ok(inFlight === 'sending' && unexpanded, 'killed while the first row is being sent and the second change is not fanned out', `${inFlight} ${unexpanded}`);
holding = false; held.splice(0).forEach(s => s.destroy());
// In front, systemd starts it again, here app.sh; behind the .NET app that one does. Not waited for with execFileSync: the
// receiver runs in this process
if (front) await promisify(execFile)(H + 'app.sh', ['start', WT, String(port)], { env: { ...process.env, APP_FRONT: 'node' } });
notify('resume');
ok(await until(() => hooks('hang').length >= 3, 30000), 'after Node is back, the row is sent again and the next one too', String(hooks('hang').length));
const hang = hooks('hang').map(x => ({ key: x.key, item: JSON.parse(x.body).data.item.name }));
ok(hang.length === 3 && hang[1].key === hang[0].key && hang[2].key !== hang[0].key && hang.map(x => x.item).join() === [5, 5, 7].map(i => tools[i].Name).join(),
  'the first with the same delivery key, then the change committed before the fan-out', JSON.stringify(hang));

// 7. A restore: what the backup still had open is not sent
const backupDown = await endpoint('restored', 'item.checkout', `http://127.0.0.1:${spare}/hook/restored`);
await new Promise(r => lateReceiver.close(r)); late.length = 0; only(backupDown);
await checkout(tools[6], 'Gus');
await until(() => db("select 1 from NotificationDeliveries where Target=? and State='pending'", String(backupDown)).length === 1);
await page.goto('/Settings?tab=database');
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('a[href*="DownloadBackup"]')]);
const copy = H + `.data/${port}/t-notify-backup.db`; await dl.saveAs(copy);
ok(db("select count(*) n from NotificationDeliveries where State in ('pending','sending')")[0].n >= 1, 'the backup is made while a delivery is open');
await page.setInputFiles('[name=backupFile]', copy);
await Promise.all([page.waitForNavigation({ timeout: 150000 }), page.click('form[action*="RestoreBackup"] button[type=submit]')]); rmSync(copy, { force: true });
const restored = db("select State, LastResult from NotificationDeliveries where Target=?", String(backupDown)).map(r => `${r.State} ${r.LastResult}`).join();
ok(db("select count(*) n from NotificationDeliveries where State in ('pending','sending')")[0].n === 0 && restored === 'dropped restore',
  'after the restore the delivery the backup had open is dropped (restore)', restored);
await new Promise(r => lateReceiver.listen(spare, '127.0.0.1', r)); await sleep(8000);
ok(late.length === 0, 'and the receiver gets nothing of it', String(late.length));

// 8. The Test buttons on the Settings page show today's messages
only(all);
n = pushes().length;
await page.goto('/Settings?tab=notifications'); await page.click('#btn-test-ntfy');
await page.waitForFunction(() => !/…|\.\.\./.test(document.getElementById('ntfy-test-result').textContent) && document.getElementById('ntfy-test-result').textContent !== '');
ok((await page.innerText('#ntfy-test-result')).trim() === '✓ Sent (HTTP 200)', 'the ntfy Test button shows the answer', await page.innerText('#ntfy-test-result'));
ok(pushes().at(-1)?.title === 'Test Notification' && pushes().length === n + 1, 'and the test push arrived', JSON.stringify(pushes().at(-1)));
await page.goto('/Settings?tab=modules&section=webhooks');
await page.waitForSelector(`button[onclick="testWebhook(${all})"]`);
h = hooks('all').length; const d0 = dialogs.length; await page.click(`button[onclick="testWebhook(${all})"]`);
ok(await until(() => dialogs.length > d0) && dialogs.at(-1) === 'Sent: HTTP 200', 'the webhook Test button shows the answer', dialogs.at(-1));
ok(hooks('all').length === h + 1 && hooks('all').at(-1).event === 'test' && JSON.parse(hooks('all').at(-1).body).data.message === 'Test delivery from Inventory Store.',
  'and the test delivery arrived', JSON.stringify(hooks('all').at(-1)));

ok(errs.length === 0, 'no script errors', errs.join(' | '));
await browser.close(); receiver.close(); lateReceiver.close(); summary();
