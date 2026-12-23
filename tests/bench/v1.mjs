// v1.mjs <base URL> <data dir> [<base URL> <data dir>]: what the Public API costs on a large site (#65 step 7h, 18.5).
// Each database gets consumables up to 20,000 items (the same rows in each; at least the one the consumes book on), the
// api module on and one key. Then per
// server, after 5 that warm up: BENCH_V1_LISTS (default 20) GET /api/v1/consumables one after the other (every second
// one with q=consumable 1, which most items hold, so the filter is measured too), and then
// BENCH_V1_POSTS (default 100) POST .../consume of one, each one a key check and a booking (both in Node
// since step 10a). Prints p50 and p95 in ms per server of the list and the consume, and the event loop
// delay of Node during the lists (p99 and max, from loop-delay.mjs, when the server runs under loop-node.sh with
// BENCH_LOOP_DIR=<data dir>/loop, as run.sh starts it). With a second server, the first is the baseline: the two lists
// must be equal byte for byte but for the item ids, and the run exits 1 when they differ, the loop delay p99 of the
// second is 20 ms or more, or its consume p95 is more than 3 ms above the baseline's. The counts stay inside a key's
// rate limit (600 at once).
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const lists = Number(process.env.BENCH_V1_LISTS ?? 20), posts = Number(process.env.BENCH_V1_POSTS ?? 100);
if (![2, 4].includes(args.length) || !(lists >= 5) || !(posts >= 20) || lists + posts > 500) {
    console.error('usage: node tests/bench/v1.mjs <base URL> <data dir> [<base URL> <data dir>]  (BENCH_V1_LISTS 5 or more, '
        + 'BENCH_V1_POSTS 20 or more, together at most 500)');
    process.exit(2);
}
const ITEMS = 20_000, WARM = 5, LOOP_LIMIT = 20, POST_MARGIN = Number(process.env.BENCH_MORE_MS ?? 3);
const KEY = `inv_${'benchmark'.padEnd(43, 'b')}`;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const stamp = '2026-01-01 00:00:00';

// The same rows in every database: a fixed sequence, no random numbers. Returns the item count and the item the
// consumes book on.
function seed(dataDir) {
    const db = new DatabaseSync(join(dataDir, 'inventory-dev.db'), { timeout: 5000 });
    const run = (statement, ...values) => db.prepare(statement).run(...values);
    run('BEGIN IMMEDIATE');
    run('INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, ?) ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value',
        'module.api.enabled', 'true', stamp);
    run('INSERT INTO ApiKeys (Name, KeyHash, Prefix, Enabled, CreatedAt) VALUES (?, ?, ?, 1, ?)', 'bench',
        createHash('sha256').update(KEY).digest('hex'), KEY.slice(0, 8), stamp);
    const category = Number(run('INSERT INTO Categories (Name, LocationRequired) VALUES (?, 0)', 'Bench V1').lastInsertRowid);
    const have = db.prepare('SELECT count(*) AS n FROM InventoryItems').get().n;
    const item = db.prepare(`INSERT INTO InventoryItems (Name, SKU, Location, Quantity, MinimumQuantity, LocationRequired, IsPublic,
        IsMetadataMatched, CreatedAt, UpdatedAt, CreatedByUserId, ItemType, CategoryId) VALUES (?, ?, ?, ?, ?, 0, 0, 0, ?, ?, 1, 0, ?)`);
    // The item the consumes book on, then consumables up to ITEMS (valuation.mjs may have filled the database already)
    const target = Number(item.run('Bench consumable target', 'BV-TARGET', 'Shelf 0', 1_000_000, 0, stamp, stamp, category).lastInsertRowid);
    for (let i = 0; i < ITEMS - have - 1; i++)
        item.run(`Bench consumable ${(i * 7919) % ITEMS}`, `BV-${i}`, `Shelf ${i % 40}`, 1 + (i % 997), i % 50, stamp, stamp, i % 4 === 3 ? null : category);
    run('COMMIT');
    const total = db.prepare('SELECT count(*) AS n FROM InventoryItems').get().n;
    db.close();
    return { total, target };
}

const servers = [];
for (let i = 0; i < args.length; i += 2) {
    const [base, dataDir] = [args[i], args[i + 1]];
    const { total, target } = seed(dataDir);
    servers.push({ base, loop: join(dataDir, 'loop'), items: total, target, list: [], post: [], body: null, loopDelay: null });
}

async function timed(s, path, method = 'GET') {
    const started = performance.now();
    const res = await fetch(new URL(path, s.base), {
        method, redirect: 'manual',
        headers: { 'X-Api-Key': KEY, ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}) },
        body: method === 'POST' ? '{"quantity":1}' : undefined,
    });
    const text = await res.text();
    const ms = performance.now() - started;
    if (res.status !== 200) throw new Error(`${method} ${s.base}${path}: ${res.status}, not 200: ${text.slice(0, 200)}`);
    return { ms, text };
}

for (const s of servers) {
    for (let i = 0; i < WARM; i++) s.body = (await timed(s, '/api/v1/consumables')).text;
    if (existsSync(s.loop)) writeFileSync(join(s.loop, 'reset'), '');
    await sleep(600);
    for (let i = 0; i < lists; i++) s.list.push((await timed(s, `/api/v1/consumables${i % 2 ? '?q=consumable%201' : ''}`)).ms);
    await sleep(300);
    if (existsSync(join(s.loop, 'loop.json'))) s.loopDelay = JSON.parse(readFileSync(join(s.loop, 'loop.json'), 'utf8'));
    for (let i = 0; i < WARM; i++) await timed(s, `/api/v1/consumables/${s.target}/consume`, 'POST');
    for (let i = 0; i < posts; i++) s.post.push((await timed(s, `/api/v1/consumables/${s.target}/consume`, 'POST')).ms);
}

const rank = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil((p / 100) * values.length) - 1];
const ms = v => v.toFixed(2).padStart(8);
for (const s of servers) {
    console.log(`${s.base}  ${s.items} items, ${JSON.parse(s.body).count} consumables listed, answer ${s.body.length} bytes`);
    for (const kind of ['list', 'post'])
        console.log(`${s.base}  ${{ list: 'v1 list', post: 'v1 consume' }[kind]}  n=${s[kind].length}  p50 ${ms(rank(s[kind], 50))} ms  p95 ${ms(rank(s[kind], 95))} ms`);
    const l = s.loopDelay;
    console.log(`${s.base}  event loop of Node in the lists  ${l ? `p50 ${ms(l.p50)} ms  p99 ${ms(l.p99)} ms  max ${ms(l.max)} ms` : 'not measured (no loop-node.sh)'}`);
}
if (servers.length === 2) {
    const [before, after] = servers;
    let missed = false;
    if (before.body.replace(/"id":\d+/g, '') !== after.body.replace(/"id":\d+/g, '')) {
        missed = true;
        let at = 0;
        while (before.body[at] === after.body[at]) at++;
        const near = body => body.slice(Math.max(0, at - 150), at + 150);
        console.log(`the two lists differ at character ${at}:\n  ${near(before.body)}\n  ${near(after.body)}`);
    }
    if (after.loopDelay && after.loopDelay.p99 >= LOOP_LIMIT) {
        missed = true;
        console.log(`event loop p99 ${after.loopDelay.p99} ms (limit: less than ${LOOP_LIMIT} ms)`);
    }
    const [p95Before, p95After] = [rank(before.post, 95), rank(after.post, 95)];
    if (p95After > p95Before + POST_MARGIN) {
        missed = true;
        console.log(`v1 consume p95 ${p95After.toFixed(2)} ms against ${p95Before.toFixed(2)} ms (limit: ${POST_MARGIN} ms more)`);
    }
    process.exit(missed ? 1 : 0);
}
