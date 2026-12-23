// notify.mjs <base URL> <data dir> [<base URL> <data dir>]: what the notification queue of #65 step 6c costs. Each
// server gets an item of its own to check out, and for the parts with notifications on ntfy (checkouts and check-ins
// pushed) and one webhook for every event, both sent to a receiver here on 127.0.0.1. Then, as c-admin:
//   off       BENCH_COUNT (default 200) checkouts one at a time over a kept connection, the servers taking turns in
//             rounds of 20 after 20 that warm up, with ntfy and webhooks off (the common install: from 6c each change
//             still queues its rows, which Node then fans out to nothing)
//   checkout  the same with notifications on; each pushes once and sends one webhook
//   burst     per server, BENCH_BURST (default 200) checkouts, 4 at a time, while signed-in API calls
//             (GET /api/inventory/status, each one a sign-in check in Node) go one after the other, until 3 s after
//             the burst, while Node fans out and sends (the baseline sent in the request)
// The burst starts on whatever queue the checkouts left: the sender fans out each tick and claims and writes results
// after every send all through the burst, as at a site where a scan list is still being sent when the next changes
// come. The open rows at its start and end are reported.
// Prints p50 and p95 in ms per server, and the event loop delay of Node during the burst (p99 and max, from
// loop-delay.mjs, when the server runs under loop-node.sh with BENCH_LOOP_DIR=<data dir>/loop, as run.sh starts it).
// With a second server, the first is the baseline: exits 1 when the checkout p95 grew by 1 ms or more, the p95 of the
// sign-in check during the burst by 2 ms or more, or the loop delay p99 of the second is 20 ms or more. The checkout
// limit holds for both "off" and "checkout".
import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { afToken } from '../contract/lib/http.mjs';
import { signIn } from '../contract/lib/identities.mjs';
import { FIXTURES, USERS } from '../contract/lib/fixtures.mjs';

const args = process.argv.slice(2);
const count = Number(process.env.BENCH_COUNT ?? 200), burst = Number(process.env.BENCH_BURST ?? 200);
if (![2, 4].includes(args.length) || !(count >= 20 && count % 20 === 0) || !(burst >= 4)) {
    console.error('usage: node tests/bench/notify.mjs <base URL> <data dir> [<base URL> <data dir>]  (BENCH_COUNT: a multiple of 20)');
    process.exit(2);
}
// BENCH_MORE_MS: what each of the three may take more at p95 instead, when the two servers have different fronts (run.sh)
const MORE = Number(process.env.BENCH_MORE_MS ?? 0);
const LIMITS = { off: MORE || 1, checkout: MORE || 1, check: MORE || 2, loop: 20 };
const ROUND = 20, WARM = 20, PARALLEL = 4, sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const efDate = () => new Date().toISOString().replace('T', ' ').replace('Z', '');

// The receiver: /ntfy/bench-<n> is a push of server n, /hook/<n> a webhook of server n.
const got = [];
const receiver = http.createServer((q, s) => { q.resume(); q.on('end', () => { got.push(q.url); s.end('{}'); }); });
await new Promise(resolve => receiver.listen(0, '127.0.0.1', resolve));
const to = `http://127.0.0.1:${receiver.address().port}`;
const arrived = n => got.filter(u => u === `/ntfy/bench-${n}` || u === `/hook/${n}`).length;

const dbOf = s => new DatabaseSync(join(s.dataDir, 'inventory-dev.db'), { timeout: 5000 });
// ntfy and the webhook endpoint of server s on (on the first call the endpoint is made) or off
function notifications(s, on) {
    const db = dbOf(s), now = efDate();
    for (const [key, value] of [['ntfy.server', `${to}/ntfy`], ['ntfy.topic', on ? `bench-${s.n}` : ''], ['ntfy.notify.checkout', 'true'],
        ['ntfy.notify.checkin', 'true'], ['module.webhooks.enabled', String(on)]])
        db.prepare(`INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, ?) ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value`)
            .run(key, value, now);
    if (!db.prepare('SELECT 1 FROM WebhookEndpoints WHERE Url = ?').get(`${to}/hook/${s.n}`))
        db.prepare(`INSERT INTO WebhookEndpoints (Url, Events, Enabled, CreatedAt) VALUES (?, 'all', 1, ?)`).run(`${to}/hook/${s.n}`, now);
    db.close();
}
// The deliveries still open and the notifications not yet fanned out (the baseline's tables of 6a stay empty)
function open(s) {
    const db = dbOf(s);
    const deliveries = db.prepare(`SELECT count(*) AS n FROM NotificationDeliveries WHERE State IN ('pending', 'sending')`).get().n;
    const above = db.prepare(`SELECT count(*) AS n FROM Notifications WHERE Id > coalesce((SELECT CAST(Value AS INTEGER) FROM NodeState
        WHERE Key = 'notify.expanded-to'), 0)`).get().n;
    db.close();
    return `${deliveries} deliveries open, ${above} notifications not fanned out`;
}

function setUp(dataDir) {
    const db = new DatabaseSync(join(dataDir, 'inventory-dev.db'), { timeout: 5000 });
    const now = efDate();
    const item = db.prepare(`INSERT INTO InventoryItems (Name, Quantity, MinimumQuantity, LocationRequired, IsPublic, IsMetadataMatched,
        CreatedAt, UpdatedAt, CreatedByUserId, ItemType, CheckedOutCount, LostCount, OutForMaintenanceCount)
        VALUES ('Bench tool', 1000000, 0, 0, 0, 0, ?, ?, 1, 1, 0, 0, 0)`).run(now, now).lastInsertRowid;
    db.close();
    return Number(item);
}

const servers = [];
for (let i = 0; i < args.length; i += 2) {
    const [base, dataDir] = [args[i], args[i + 1]], n = i / 2;
    const jar = await signIn(base, USERS.admin.username);
    const page = await fetch(new URL('/', base), { headers: { Cookie: jar.header } }).then(r => r.text());
    servers.push({ n, base, dataDir, loop: join(dataDir, 'loop'), item: setUp(dataDir), cookie: jar.header, token: afToken(page),
        sent: 0, times: { off: [], checkout: [], check: [] }, loopDelay: null });
}

async function timed(s, path, body) {
    const started = performance.now();
    const res = await fetch(new URL(path, s.base), {
        method: body ? 'POST' : 'GET', redirect: 'manual', body: body && JSON.stringify(body),
        headers: { Cookie: s.cookie, 'Accept-Language': 'en', ...(body && { 'Content-Type': 'application/json', RequestVerificationToken: s.token }) },
    });
    await res.arrayBuffer();
    const ms = performance.now() - started;
    if (res.status !== 200) throw new Error(`${s.base}${path}: ${res.status}, not 200`);
    return ms;
}
let on = false;
const checkout = s => { s.sent += on ? 2 : 0; return timed(s, '/api/inventory/checkout', { itemId: s.item, checkedOutBy: 'Bench', quantity: 1 }); };
const check = s => timed(s, `/api/inventory/status?sku=${FIXTURES.sku.ties}`);

// Checkouts one at a time, with notifications off, then on
for (const kind of ['off', 'checkout']) {
    on = kind === 'checkout';
    for (const s of servers) notifications(s, on);
    for (const s of servers) for (let i = 0; i < WARM; i++) await checkout(s);
    for (let round = 0; round < count / ROUND; round++)
        for (const s of round % 2 ? [...servers].reverse() : servers)
            for (let i = 0; i < ROUND; i++) s.times[kind].push(await checkout(s));
}

// The burst, server by server, with the sign-in checks beside it
for (const s of servers) {
    if (existsSync(s.loop)) writeFileSync(join(s.loop, 'reset'), '');
    await sleep(600);
    console.log(`${s.base}: the burst starts with ${open(s)}`);
    let done = false;
    const checks = (async () => { while (!done) s.times.check.push(await check(s)); })();
    let next = 0;
    await Promise.all(Array.from({ length: PARALLEL }, async () => { while (next++ < burst) await checkout(s); }));
    await sleep(3000);
    done = true;
    await checks;
    await sleep(300);
    if (existsSync(join(s.loop, 'loop.json'))) s.loopDelay = JSON.parse(readFileSync(join(s.loop, 'loop.json'), 'utf8'));
    console.log(`${s.base}: 3 s after the burst, ${s.sent - arrived(s.n)} pushes and webhooks not yet arrived; ${open(s)}`);
}
receiver.close();

const rank = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil((p / 100) * values.length) - 1];
const ms = v => v.toFixed(2).padStart(7);
const stats = s => Object.fromEntries(Object.keys(s.times).map(k => [k, { n: s.times[k].length, p50: rank(s.times[k], 50), p95: rank(s.times[k], 95) }]));
const results = servers.map(s => ({ base: s.base, loop: s.loopDelay, ...stats(s) }));
for (const r of results) {
    for (const kind of ['off', 'checkout', 'check'])
        console.log(`${r.base}  ${{ off: 'checkout, notifications off', checkout: 'checkout, notifications on', check: 'sign-in check in the burst' }[kind]}  n=${r[kind].n}  p50 ${ms(r[kind].p50)} ms  p95 ${ms(r[kind].p95)} ms`);
    console.log(`${r.base}  event loop of Node in the burst  ${r.loop ? `p50 ${ms(r.loop.p50)} ms  p99 ${ms(r.loop.p99)} ms  max ${ms(r.loop.max)} ms` : 'not measured (no loop-node.sh)'}`);
}
if (results.length === 2) {
    const [before, after] = results;
    let missed = false;
    for (const kind of ['off', 'checkout', 'check']) {
        const p50 = after[kind].p50 - before[kind].p50, p95 = after[kind].p95 - before[kind].p95, limit = LIMITS[kind];
        if (p95 >= limit) missed = true;
        console.log(`difference  ${kind.padEnd(8)}  p50 ${ms(p50)} ms  p95 ${ms(p95)} ms${p95 >= limit ? `  (limit: less than ${limit} ms)` : ''}`);
    }
    // With different fronts the baseline's Node counts too: a busy disk holds both up
    const loop = Math.max(LIMITS.loop, MORE && before.loop ? before.loop.p99 + MORE : 0);
    if (after.loop && after.loop.p99 >= loop) {
        missed = true;
        console.log(`event loop p99 ${after.loop.p99} ms (limit: less than ${loop} ms)`);
    }
    process.exit(missed ? 1 : 0);
}
