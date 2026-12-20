// valuation.mjs <base URL> <data dir> [<base URL> <data dir>]: what GET /api/cost/valuation costs on a large site
// (#65 step 7e, 18.5). Each database gets items up to 20,000 and 2,000 cost rows (reusables with a purchase date and a
// useful life, consumables, three categories and none), the cost module on. Then, as c-admin, per server:
// BENCH_VALUATIONS (default 30) valuations one after the other, after 5 that warm up, while signed-in API calls
// (GET /api/inventory/status, each one a sign-in check in Node) go one after the other beside them.
// Prints p50 and p95 in ms per server of the valuation and the sign-in check, and the event loop delay of Node during
// the valuations (p99 and max, from loop-delay.mjs, when the server runs under loop-node.sh with
// BENCH_LOOP_DIR=<data dir>/loop, as run.sh starts it). With a second server, the first is the baseline: the two
// answers must be equal byte for byte (the same rows), and the run exits 1 when they differ or the loop delay p99 of the
// second is 20 ms or more.
import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { signIn } from '../contract/lib/identities.mjs';
import { FIXTURES, USERS } from '../contract/lib/fixtures.mjs';

const args = process.argv.slice(2);
const count = Number(process.env.BENCH_VALUATIONS ?? 30);
if (![2, 4].includes(args.length) || !(count >= 5)) {
    console.error('usage: node tests/bench/valuation.mjs <base URL> <data dir> [<base URL> <data dir>]  (BENCH_VALUATIONS: 5 or more)');
    process.exit(2);
}
const ITEMS = 20_000, COSTS = 2_000, WARM = 5, LOOP_LIMIT = 20;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const stamp = '2026-01-01 00:00:00';

// The same rows in every database: a fixed sequence, no random numbers
function seed(dataDir) {
    const db = new DatabaseSync(join(dataDir, 'inventory-dev.db'), { timeout: 5000 });
    const run = (statement, ...values) => db.prepare(statement).run(...values);
    run('BEGIN IMMEDIATE');
    run('INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, ?) ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value',
        'module.cost.enabled', 'true', stamp);
    const categories = ['Bench A', 'Bench B', 'Bench C'].map(name => Number(run('INSERT INTO Categories (Name, LocationRequired) VALUES (?, 0)', name).lastInsertRowid));
    const have = db.prepare('SELECT count(*) AS n FROM InventoryItems').get().n;
    const item = db.prepare(`INSERT INTO InventoryItems (Name, Quantity, MinimumQuantity, LocationRequired, IsPublic, IsMetadataMatched,
        CreatedAt, UpdatedAt, CreatedByUserId, ItemType, CategoryId) VALUES (?, ?, 0, 0, 0, 0, ?, ?, 1, ?, ?)`);
    const ids = [];
    for (let i = 0; i < ITEMS - have; i++)
        ids.push(Number(item.run(`Bench item ${i}`, 1 + (i % 997), stamp, stamp, i % 3 === 0 ? 1 : 0, i % 4 === 3 ? null : categories[i % 3]).lastInsertRowid));
    const cost = db.prepare('INSERT INTO ItemCosts (InventoryItemId, UnitCost, PurchaseDate, UsefulLifeMonths, UpdatedAt) VALUES (?, ?, ?, ?, ?)');
    const step = Math.floor(ids.length / COSTS);
    for (let i = 0; i < COSTS; i++) {
        const dated = i % 5 !== 4;
        cost.run(ids[i * step], `${(i * 7919) % 100000}.${String((i * 31) % 1000).padStart(3, '0')}`,
            dated ? `20${10 + (i % 17)}-${String(1 + (i % 12)).padStart(2, '0')}-01` : null, dated ? 1 + (i % 120) : null, stamp);
    }
    run('COMMIT');
    const total = db.prepare('SELECT count(*) AS n FROM InventoryItems').get().n;
    db.close();
    return total;
}

const servers = [];
for (let i = 0; i < args.length; i += 2) {
    const [base, dataDir] = [args[i], args[i + 1]];
    const items = seed(dataDir);
    const jar = await signIn(base, USERS.admin.username);
    servers.push({ base, loop: join(dataDir, 'loop'), items, cookie: jar.header, valuation: [], check: [], body: null, loopDelay: null });
}

async function timed(s, path) {
    const started = performance.now();
    const res = await fetch(new URL(path, s.base), { redirect: 'manual', headers: { Cookie: s.cookie, 'Accept-Language': 'en' } });
    const text = await res.text();
    const ms = performance.now() - started;
    if (res.status !== 200) throw new Error(`${s.base}${path}: ${res.status}, not 200`);
    return { ms, text };
}

for (const s of servers) {
    for (let i = 0; i < WARM; i++) s.body = (await timed(s, '/api/cost/valuation')).text;
    if (existsSync(s.loop)) writeFileSync(join(s.loop, 'reset'), '');
    await sleep(600);
    let done = false;
    const checks = (async () => { while (!done) s.check.push((await timed(s, `/api/inventory/status?sku=${FIXTURES.sku.ties}`)).ms); })();
    for (let i = 0; i < count; i++) s.valuation.push((await timed(s, '/api/cost/valuation')).ms);
    done = true;
    await checks;
    await sleep(300);
    if (existsSync(join(s.loop, 'loop.json'))) s.loopDelay = JSON.parse(readFileSync(join(s.loop, 'loop.json'), 'utf8'));
}

const rank = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil((p / 100) * values.length) - 1];
const ms = v => v.toFixed(2).padStart(8);
for (const s of servers) {
    console.log(`${s.base}  ${s.items} items, ${JSON.parse(s.body).itemsCosted} costed, answer ${s.body.length} bytes`);
    for (const kind of ['valuation', 'check'])
        console.log(`${s.base}  ${{ valuation: 'valuation', check: 'sign-in check beside it' }[kind]}  n=${s[kind].length}  p50 ${ms(rank(s[kind], 50))} ms  p95 ${ms(rank(s[kind], 95))} ms`);
    const l = s.loopDelay;
    console.log(`${s.base}  event loop of Node in the valuations  ${l ? `p50 ${ms(l.p50)} ms  p99 ${ms(l.p99)} ms  max ${ms(l.max)} ms` : 'not measured (no loop-node.sh)'}`);
}
if (servers.length === 2) {
    const [before, after] = servers;
    let missed = false;
    if (before.body !== after.body) {
        missed = true;
        let at = 0;
        while (before.body[at] === after.body[at]) at++;
        const near = body => body.slice(Math.max(0, at - 150), at + 150);
        console.log(`the two valuations differ at character ${at}:\n  ${near(before.body)}\n  ${near(after.body)}`);
    }
    if (after.loopDelay && after.loopDelay.p99 >= LOOP_LIMIT) {
        missed = true;
        console.log(`event loop p99 ${after.loopDelay.p99} ms (limit: less than ${LOOP_LIMIT} ms)`);
    }
    process.exit(missed ? 1 : 0);
}
