// dashboard.mjs <base URL> <data dir> [<base URL> <data dir>]: what GET / costs on a large site (#65 step 8g, 15.6):
// the dashboard reads every item to count what is available and low. run.sh runs it after valuation.mjs and v1.mjs,
// which fill each database up to 20,000 items (it checks the count). As c-admin, per server: BENCH_DASHBOARDS
// (default 60) loads of / one after the other, after 5 that warm up, the whole answer read. Prints p50 and p95 in ms per
// server and the event loop delay of Node during the loads (p99 and max, from loop-delay.mjs, when the server runs
// under loop-node.sh with BENCH_LOOP_DIR=<data dir>/loop, as run.sh starts it). With a second server, the first is the
// baseline (the build whose dashboard is .NET's): the bodies of the two pages must have the same fingerprint (the
// contract test's, times masked), and the run exits 1 when they differ, when the second's p95 is above the first's, or
// when its loop delay p99 is 20 ms or more or was not measured (the second must run under loop-node.sh).
import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { signIn } from '../contract/lib/identities.mjs';
import { USERS } from '../contract/lib/fixtures.mjs';
import { fingerprint } from '../contract/lib/fingerprint.mjs';

const args = process.argv.slice(2);
const count = Number(process.env.BENCH_DASHBOARDS ?? 60);
if (![2, 4].includes(args.length) || !(count >= 20)) {
    console.error('usage: node tests/bench/dashboard.mjs <base URL> <data dir> [<base URL> <data dir>]  (BENCH_DASHBOARDS: 20 or more)');
    process.exit(2);
}
const ITEMS = 20_000, WARM = 5, LOOP_LIMIT = 20;
// What the page may take more at p95 when the two servers have different fronts (run.sh)
const MORE = Number(process.env.BENCH_MORE_MS ?? 0);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function items(dataDir) {
    const db = new DatabaseSync(join(dataDir, 'inventory-dev.db'), { readOnly: true, timeout: 5000 });
    try {
        return db.prepare('SELECT count(*) AS n FROM InventoryItems').get().n;
    } finally {
        db.close();
    }
}

const servers = [];
for (let i = 0; i < args.length; i += 2) {
    const [base, dataDir] = [args[i], args[i + 1]];
    const n = items(dataDir);
    if (n < ITEMS) throw new Error(`${base}: ${n} items, run valuation.mjs first (it fills the database up to ${ITEMS})`);
    const jar = await signIn(base, USERS.admin.username);
    servers.push({ base, loop: join(dataDir, 'loop'), items: n, cookie: jar.header, times: [], body: null, loopDelay: null });
}

async function timed(s) {
    const started = performance.now();
    const res = await fetch(new URL('/', s.base), { redirect: 'manual', headers: { Cookie: s.cookie, 'Accept-Language': 'en' } });
    const text = await res.text();
    const ms = performance.now() - started;
    if (res.status !== 200 || !text.includes('id="avail-results"')) throw new Error(`${s.base}/: ${res.status}, not the dashboard`);
    return { ms, text };
}

for (const s of servers) {
    for (let i = 0; i < WARM; i++) await timed(s);
    if (existsSync(s.loop)) writeFileSync(join(s.loop, 'reset'), '');
    await sleep(600);
    for (let i = 0; i < count; i++) {
        const { ms, text } = await timed(s);
        s.times.push(ms);
        s.body = text;
    }
    await sleep(300);
    if (existsSync(join(s.loop, 'loop.json'))) s.loopDelay = JSON.parse(readFileSync(join(s.loop, 'loop.json'), 'utf8'));
}

const rank = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil((p / 100) * values.length) - 1];
const ms = v => v.toFixed(2).padStart(8);
for (const s of servers) {
    s.p95 = rank(s.times, 95);
    console.log(`${s.base}  ${s.items} items, page ${s.body.length} bytes  n=${count}  p50 ${ms(rank(s.times, 50))} ms  p95 ${ms(s.p95)} ms`);
    const l = s.loopDelay;
    console.log(`${s.base}  event loop of Node in the loads  ${l ? `p50 ${ms(l.p50)} ms  p99 ${ms(l.p99)} ms  max ${ms(l.max)} ms` : 'not measured (no loop-node.sh)'}`);
}
if (servers.length === 2) {
    const [before, after] = servers;
    let missed = false;
    const [a, b] = [before, after].map(s => fingerprint(s.body, { maskTimes: true }).record.body);
    if (a !== b) {
        missed = true;
        console.log(`the two dashboards differ: body ${a} against ${b}`);
    }
    if (after.p95 > before.p95 + MORE) {
        missed = true;
        console.log(`p95 ${after.p95.toFixed(2)} ms (limit: at most the baseline's ${before.p95.toFixed(2)} ms${MORE ? ` and ${MORE} ms` : ''})`);
    }
    if (!after.loopDelay) {
        missed = true;
        console.log(`event loop of ${after.base} not measured (limit: p99 less than ${LOOP_LIMIT} ms; start it under loop-node.sh)`);
    } else if (after.loopDelay.p99 >= LOOP_LIMIT) {
        missed = true;
        console.log(`event loop p99 ${after.loopDelay.p99} ms (limit: less than ${LOOP_LIMIT} ms)`);
    }
    process.exit(missed ? 1 : 0);
}
