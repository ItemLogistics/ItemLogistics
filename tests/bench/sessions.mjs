// sessions.mjs <base URL> [<base URL>]: what a signed-in request costs (#65 step 5c: a call to Node checks the sign-in
// of every request). On each server it signs c-admin in (made by tests/contract/first-admin.mjs), then sends
// BENCH_COUNT (default 200) signed-in API calls (GET /api/inventory/status of a seeded SKU) and as many page loads
// (GET /Inventory: a page both builds must render the same way, here Node, or the difference between two renderings hides
// what the check costs; BENCH_PAGE names another one), one at a time over a kept connection, as a browser does. The servers and the two kinds take
// turns in rounds of 20, so a busy moment of the machine falls on all of them alike; 50 requests of each kind warm up
// first and are not counted. Prints p50 and p95 in ms per server and kind (nearest rank, the whole answer read). With a
// second server, the first is the baseline: it prints the difference and exits 1 when a p95 grew by BENCH_LIMIT_MS
// (default 2) or more. tests/bench/run.sh starts two builds on the same data and runs this.
import { signIn } from '../contract/lib/identities.mjs';
import { FIXTURES, USERS } from '../contract/lib/fixtures.mjs';

const bases = process.argv.slice(2);
const count = Number(process.env.BENCH_COUNT ?? 200);
const limit = Number(process.env.BENCH_LIMIT_MS ?? 2);
if (bases.length < 1 || bases.length > 2 || !(count >= 20 && count % 20 === 0) || !(limit > 0)) {
    console.error('usage: node tests/bench/sessions.mjs <base URL> [<base URL>]  (BENCH_COUNT: a multiple of 20)');
    process.exit(2);
}
const KINDS = { api: `/api/inventory/status?sku=${FIXTURES.sku.ties}`, page: process.env.BENCH_PAGE ?? '/Inventory' };
const ROUND = 20, WARM = 50;

// One request with the sign-in's cookies; the time until the last byte of the body, in ms.
async function timed(base, path, cookie) {
    const started = performance.now();
    const res = await fetch(new URL(path, base), { headers: { Cookie: cookie, 'Accept-Language': 'en' }, redirect: 'manual' });
    await res.arrayBuffer();
    const ms = performance.now() - started;
    if (res.status !== 200) throw new Error(`${base}${path}: ${res.status}, not 200: is c-admin signed in?`);
    return ms;
}

const servers = [];
for (const base of bases) servers.push({ base, cookie: (await signIn(base, USERS.admin.username)).header, times: { api: [], page: [] } });
for (const s of servers)
    for (const path of Object.values(KINDS)) for (let i = 0; i < WARM; i++) await timed(s.base, path, s.cookie);
for (let round = 0; round < count / ROUND; round++)
    for (const s of round % 2 ? [...servers].reverse() : servers)
        for (const [kind, path] of Object.entries(KINDS))
            for (let i = 0; i < ROUND; i++) s.times[kind].push(await timed(s.base, path, s.cookie));

const rank = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil((p / 100) * values.length) - 1];
const ms = v => v.toFixed(2).padStart(7);
const stats = s => Object.fromEntries(Object.keys(KINDS).map(k => [k, { p50: rank(s.times[k], 50), p95: rank(s.times[k], 95) }]));
const results = servers.map(s => ({ base: s.base, ...stats(s) }));
for (const r of results)
    for (const kind of Object.keys(KINDS))
        console.log(`${r.base}  ${kind.padEnd(4)}  n=${count}  p50 ${ms(r[kind].p50)} ms  p95 ${ms(r[kind].p95)} ms`);
if (results.length === 2) {
    const [before, after] = results;
    let grew = false;
    for (const kind of Object.keys(KINDS)) {
        const p50 = after[kind].p50 - before[kind].p50, p95 = after[kind].p95 - before[kind].p95;
        if (p95 >= limit) grew = true;
        console.log(`difference  ${kind.padEnd(4)}  p50 ${ms(p50)} ms  p95 ${ms(p95)} ms${p95 >= limit ? `  (limit: less than ${limit} ms)` : ''}`);
    }
    process.exit(grew ? 1 : 0);
}
