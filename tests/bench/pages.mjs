// pages.mjs <base URL> [<base URL>]: what the frame of a Razor page costs since Node writes it (#65 step 8d: one call
// to POST /internal/layout per page). On each server it signs c-admin in (made by tests/contract/first-admin.mjs), then
// loads the two largest pages, /Settings and /Inventory, BENCH_COUNT times each (default 200), one at a time over a
// kept connection, as a browser does. The servers and the two pages take turns in rounds of 20, so a busy moment of the
// machine falls on all of them alike; 50 loads of each warm up first and are not counted. Prints p50 and p95 in ms per
// server and page (nearest rank, the whole answer read). With a second server, the first is the baseline (the build
// before the frame moved): it prints the difference and exits 1 when a p95 grew by more than BENCH_PAGES_LIMIT_MS
// (default 10). tests/bench/run.sh starts two builds on the same data and runs this.
import { signIn } from '../contract/lib/identities.mjs';
import { USERS } from '../contract/lib/fixtures.mjs';

const bases = process.argv.slice(2);
const count = Number(process.env.BENCH_COUNT ?? 200);
const limit = Number(process.env.BENCH_PAGES_LIMIT_MS ?? 10);
if (bases.length < 1 || bases.length > 2 || !(count >= 20 && count % 20 === 0) || !(limit > 0)) {
    console.error('usage: node tests/bench/pages.mjs <base URL> [<base URL>]  (BENCH_COUNT: a multiple of 20)');
    process.exit(2);
}
const PAGES = { settings: '/Settings', inventory: '/Inventory' };
const ROUND = 20, WARM = 50;

// One page with the sign-in's cookies; the time until the last byte of the body, in ms.
async function timed(base, path, cookie) {
    const started = performance.now();
    const res = await fetch(new URL(path, base), { headers: { Cookie: cookie, 'Accept-Language': 'en' }, redirect: 'manual' });
    const text = await res.text();
    const ms = performance.now() - started;
    if (res.status !== 200 || !text.includes('id="af-token"')) throw new Error(`${base}${path}: ${res.status}, not a framed page: is c-admin signed in?`);
    return ms;
}

const servers = [];
for (const base of bases) servers.push({ base, cookie: (await signIn(base, USERS.admin.username)).header, times: { settings: [], inventory: [] } });
for (const s of servers)
    for (const path of Object.values(PAGES)) for (let i = 0; i < WARM; i++) await timed(s.base, path, s.cookie);
for (let round = 0; round < count / ROUND; round++)
    for (const s of round % 2 ? [...servers].reverse() : servers)
        for (const [page, path] of Object.entries(PAGES))
            for (let i = 0; i < ROUND; i++) s.times[page].push(await timed(s.base, path, s.cookie));

const rank = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil((p / 100) * values.length) - 1];
const ms = v => v.toFixed(2).padStart(7);
const results = servers.map(s => ({ base: s.base, ...Object.fromEntries(Object.keys(PAGES).map(k => [k, { p50: rank(s.times[k], 50), p95: rank(s.times[k], 95) }])) }));
for (const r of results)
    for (const page of Object.keys(PAGES))
        console.log(`${r.base}  ${page.padEnd(9)}  n=${count}  p50 ${ms(r[page].p50)} ms  p95 ${ms(r[page].p95)} ms`);
if (results.length === 2) {
    const [before, after] = results;
    let grew = false;
    for (const page of Object.keys(PAGES)) {
        const p50 = after[page].p50 - before[page].p50, p95 = after[page].p95 - before[page].p95;
        if (p95 > limit) grew = true;
        console.log(`difference  ${page.padEnd(9)}  p50 ${ms(p50)} ms  p95 ${ms(p95)} ms${p95 > limit ? `  (limit: at most ${limit} ms)` : ''}`);
    }
    process.exit(grew ? 1 : 0);
}
