// reports.mjs <base URL> <data dir> <base URL> <data dir>: what the Reports page and its files cost on a large site
// (#65 step 9). run.sh runs it last. It fills each database (large-site.mjs) up to 20,000 items (each with an SKU and three of 40 tags,
// 300 locations, 5,000 with an expiry date), 50,000 checkouts (5,000 of them lost or written off) and 50,000 movements on 2,000 jobs, 500
// kits of 5, 2,000 maintenance schedules and 300,000 activity rows, with every module on. The first server is the
// baseline (another build, started with app.sh too), the second must run under loop-node.sh.
//   1. Each report one request after the other, BENCH_REPORTS times (default 20) after 2 that warm up. Limits of the
//      second: p95 at most the baseline's, no answer over 10 s (a file 5 s), the event loop delay p99 under 20 ms and
//      never over 100 ms, Node's memory at most 300 MB above idle, the WAL at most 64 MB larger; the newest activity
//      within 200 ms and with no delay over 20 ms.
//   2. The activity since 2020, all 300,000 rows, 5 times: as above, the memory at most what the baseline takes.
//   3. At once: one of those, the barcode sheet and the file of all checkouts; then three of those (after the mixed
//      ones, as Node gives memory back late); then one whose client goes away and the same again. Every answer within
//      15 s, and a signed-in request every 250 ms beside them within 200 ms (p99); the memory above idle at most the
//      sum of what each took alone.
// With BENCH_MORE_MS (run.sh; both servers under loop-node.sh) p95 may be that many ms, or a tenth, above the baseline's,
// and the event loop and the memory of the baseline count as limits too, where they are above those of 1 and 2.
// Exits 1 when a limit is missed.
import { fork } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { signIn } from '../contract/lib/identities.mjs';
import { FIXTURES, USERS } from '../contract/lib/fixtures.mjs';
import { fillSite } from './large-site.mjs';

const args = process.argv.slice(2);
const count = Number(process.env.BENCH_REPORTS ?? 20);
if (args.length !== 4 || !(count >= 5)) {
    console.error('usage: node tests/bench/reports.mjs <base URL> <data dir> <base URL> <data dir>  (BENCH_REPORTS: 5 or more)');
    process.exit(2);
}
const MORE = Number(process.env.BENCH_MORE_MS ?? 0);
const WARM = 2, WIDE_RUNS = 5, MB = 1024 * 1024;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const WIDE = '?tab=activity&from=2020-01-01', BARCODES = '?tab=barcodes', CHECKOUTS_FILE = '?handler=ExportCheckoutsCsv&show=All&from=';
const TARGETS = ['?tab=stock', '?tab=inventory', '?tab=checkout&show=All&from=', '?handler=ExportCsv', CHECKOUTS_FILE, '?tab=jobs',
    '?handler=ExportJobsCsv&show=All', BARCODES, '?tab=barcodes&show=locations', '?tab=lost', '?handler=ExportLostCsv',
    '?tab=lost&show=writtenoff&from=2020-01-01', '?handler=ExportLostCsv&show=writtenoff&from=2020-01-01', '?tab=expiry',
    '?tab=kits', '?tab=maintenance', '?tab=activity'];

// The process a server runs in (app.sh writes it down); an error when it is gone
function serverPid(dataDir) {
    const pid = Number(readFileSync(join(dirname(dataDir), `pid-${basename(dataDir)}`), 'utf8'));
    let words = [];
    try { words = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0'); } catch { /* it has ended */ }
    if (!words.includes('start')) throw new Error(`no server runs as process ${pid}`);
    return pid;
}
const rss = pid => Number(readFileSync(`/proc/${pid}/status`, 'utf8').match(/VmRSS:\s+(\d+)/)[1]) * 1024;
const wal = s => statSync(join(s.dataDir, 'inventory-dev.db-wal'), { throwIfNoEntry: false })?.size ?? 0;

const loopOf = s => (existsSync(join(s.loop, 'loop.json')) ? readFileSync(join(s.loop, 'loop.json'), 'utf8') : 'null');

async function get(s, query, signal) {
    const started = performance.now();
    const res = await fetch(new URL('/Reports' + query, s.base), { redirect: 'manual', signal, headers: { Cookie: s.cookie, 'Accept-Language': 'en' } });
    const bytes = (await res.arrayBuffer()).byteLength;
    return { status: res.status, bytes, ms: performance.now() - started };
}
const must = async (s, query) => {
    const answer = await get(s, query);
    if (answer.status !== 200) throw new Error(`${s.base}/Reports${query}: ${answer.status} after ${show(answer.ms)} ms, event loop ${loopOf(s)}`);
    return answer;
};

// watched(server, work): the work with the most memory and WAL taken beside it, and the event loop delay of Node
async function watched(s, work) {
    if (existsSync(s.loop)) writeFileSync(join(s.loop, 'reset'), '');
    await sleep(600);
    const before = wal(s);
    let memory = rss(s.pid), log = before;
    const timer = setInterval(() => { memory = Math.max(memory, rss(s.pid)); log = Math.max(log, wal(s)); }, 20);
    const result = await work();
    await sleep(300);
    clearInterval(timer);
    const loop = JSON.parse(loopOf(s));
    return { result, memory, wal: log - before, loop };
}
const rank = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil((p / 100) * values.length) - 1];
const show = (v, digits = 0) => v.toFixed(digits).padStart(6);
let missed = 0;
const limit = (ok, text) => { if (!ok) { missed++; console.log(`  MISSED: ${text}`); } };

const servers = [];
for (const i of [0, 2]) {
    const [base, dataDir] = [args[i], args[i + 1]];
    const pid = serverPid(dataDir); // before the rows are added: none for a server this script cannot measure
    console.log(`${base}: ${JSON.stringify(fillSite(dataDir, 20_000))}`);
    servers.push({ base, dataDir, pid, loop: join(dataDir, 'loop'), cookie: (await signIn(base, USERS.admin.username)).header });
}
const [before, after] = servers;
await must(after, '');
if (!existsSync(join(after.loop, 'loop.json'))) throw new Error(`${after.base} must run under loop-node.sh`);
await sleep(2000);
const idle = rss(after.pid);
console.log(`Node idle: ${show(idle / MB)} MB`);

// 1 and 2
const alone = {};
for (const query of [...TARGETS, WIDE]) {
    const runs = query === WIDE ? WIDE_RUNS : count, answers = [];
    for (const s of servers) {
        for (let i = 0; i < (query === WIDE ? 1 : WARM); i++) await must(s, query);
        const w = await watched(s, async () => {
            const out = [];
            for (let i = 0; i < runs; i++) out.push(await must(s, query));
            return out;
        });
        answers.push({ ...w, p95: rank(w.result.map(a => a.ms), 95), max: Math.max(...w.result.map(a => a.ms)), bytes: w.result[0].bytes });
    }
    const [a, b] = answers;
    alone[query] = { ms: b.max, memory: Math.max(0, b.memory - idle) };
    console.log(`${query.padEnd(48)} p95 ${show(a.p95)} -> ${show(b.p95)} ms   ${show(b.bytes / MB, 1)} MB   loop p99 ${show(b.loop.p99, 1)} max ${show(b.loop.max, 1)} ms`
        + `   memory +${show((b.memory - idle) / MB)} MB (baseline ${show(a.memory / MB)} MB in all)   WAL +${show(b.wal / MB)} MB`);
    limit(b.p95 <= a.p95 + (MORE && Math.max(MORE, a.p95 / 10)), `p95 at most the baseline's${MORE ? ` and ${MORE} ms or a tenth` : ''}`);
    limit(b.max < (query.includes('handler=') ? 5_000 : 10_000), 'the longest answer');
    limit(b.loop.p99 < Math.max(20, MORE && a.loop.p99 + MORE), 'event loop p99 under 20 ms');
    limit(b.loop.max <= Math.max(100, MORE && a.loop.max * 1.1), 'no event loop delay over 100 ms');
    const asBefore = MORE > 0 && b.memory <= a.memory * 1.1;
    if (query === WIDE) limit(asBefore || b.memory <= a.memory, `Node's memory at most the baseline's`);
    else limit(asBefore || b.memory - idle < 300 * MB, 'memory under 300 MB above idle');
    limit(b.wal < 64 * MB, 'the WAL grows by less than 64 MB');
    if (query === '?tab=activity') limit(b.max < 200 && b.loop.max <= 20, 'the newest activity within 200 ms, no delay over 20 ms');
}

// 3: signed-in requests every 250 ms beside the work (checks.mjs)
const STATUS = `/api/inventory/status?sku=${FIXTURES.sku.ties}`;
async function beside(name, work, memoryLimit) {
    const child = fork(join(import.meta.dirname, 'checks.mjs'));
    const answer = () => new Promise((resolve, reject) => {
        child.once('message', resolve);
        child.once('exit', code => reject(new Error(`checks.mjs ended, exit code ${code}`)));
    });
    const ready = answer();
    child.send({ url: new URL(STATUS, after.base).href, cookie: after.cookie });
    await ready;
    const w = await watched(after, work);
    const all = answer();
    child.send('stop');
    const checks = await all;
    const p99 = rank(checks.map(c => c.ms), 99);
    console.log(`${name.padEnd(48)} ${w.result.map(a => `${show(a.ms)} ms`).join(', ')}   sign-in check p99 ${show(p99)} ms (${checks.length})   loop p99 ${show(w.loop.p99, 1)} max ${show(w.loop.max, 1)} ms`
        + `   memory +${show((w.memory - idle) / MB)} MB`);
    limit(w.result.every(a => a.status === 200 && a.ms < 15_000), 'every answer 200 within 15 s');
    limit(checks.every(c => c.status === 200) && p99 < 200, 'the sign-in check within 200 ms at p99');
    if (memoryLimit !== null) limit(w.memory - idle <= memoryLimit, `memory at most ${show(memoryLimit / MB)} MB above idle`);
    return w.result;
}
const mixed = [WIDE, BARCODES, CHECKOUTS_FILE];
await beside('a wide period, the barcodes and a file at once', () => Promise.all(mixed.map(q => get(after, q))), mixed.reduce((n, q) => n + alone[q].memory, 0));
await beside('three wide periods at once', () => Promise.all([WIDE, WIDE, WIDE].map(q => get(after, q))), 3 * alone[WIDE].memory);
const [again] = await beside('a wide period given up, then the same again', async () => {
    const stop = new AbortController();
    const first = get(after, WIDE, stop.signal).catch(() => null);
    await sleep(Math.min(2_000, alone[WIDE].ms / 2));
    stop.abort();
    await first;
    return [await get(after, WIDE)];
}, null);
limit(again.ms < 1.5 * alone[WIDE].ms, 'after one that was given up, the next takes as long as alone');
limit(serverPid(after.dataDir) === after.pid, 'Node was not started again');
process.exit(missed ? 1 : 0);
