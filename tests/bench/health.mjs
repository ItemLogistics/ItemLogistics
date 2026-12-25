// health.mjs <base URL> <data dir>: whether the server still answers at once while it does much (#65 step 13b). A process of its own
// (checks.mjs) asks /health every 250 ms, while
//   1. 20 pages are loaded at once, ten times: the dashboard, the lists, the reports
//   2. a backup of at least BENCH_BACKUP_MB (default 100) of its own database is made, sent to the restore of Settings, checked and
//      put in place
// Exits 1 when an answer of /health was not 200 or took longer than 1 s, or when a page or the restore failed. Afterwards the
// server has the restored database, and every sign-in of before has ended: in run.sh only audit.mjs comes after it, which signs in anew.
import { DatabaseSync } from 'node:sqlite';
import { fork } from 'node:child_process';
import { readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { signIn } from '../contract/lib/identities.mjs';
import { USERS } from '../contract/lib/fixtures.mjs';
import { restoreFile } from '../e2e/lib.mjs';

const [base, dataDir] = process.argv.slice(2);
const size = Number(process.env.BENCH_BACKUP_MB ?? 100) * 1024 * 1024;
if (!base || !dataDir || !(size > 0)) {
    console.error('usage: node tests/bench/health.mjs <base URL> <data dir>  (BENCH_BACKUP_MB: at least that many MB)');
    process.exit(2);
}
const LIMIT = 1000;
let failed = false;

/** The work with /health asked beside it: { result, ms } and a line about the answers */
async function beside(name, work) {
    const child = fork(join(import.meta.dirname, 'checks.mjs'));
    const message = () => new Promise((resolve, reject) => {
        child.once('message', resolve);
        child.once('exit', code => reject(new Error(`checks.mjs ended, exit code ${code}`)));
    });
    child.send({ url: new URL('/health', base).href, cookie: '' });
    await message();
    const started = performance.now();
    const result = await work();
    const ms = performance.now() - started, all = message();
    child.send('done');
    const checks = await all, slowest = Math.max(...checks.map(c => c.ms)), bad = checks.filter(c => c.status !== 200).length;
    const ok = bad === 0 && slowest <= LIMIT;
    failed ||= !ok;
    console.log(`${base}  ${name.padEnd(46)} ${(ms / 1000).toFixed(1).padStart(5)} s   /health: ${checks.length} answers, the slowest ${slowest.toFixed(0)} ms`
        + (ok ? '' : `   FAIL: ${bad} not 200, limit ${LIMIT} ms`));
    return result;
}

const jar = await signIn(base, USERS.admin.username);
const PAGES = ['/', '/Inventory', '/Clients', '/Terminal', '/Reports'];
await beside('20 pages at once, ten times', async () => {
    for (let round = 0; round < 10; round++) {
        const all = await Promise.all(Array.from({ length: 20 }, async (_, i) => {
            const path = PAGES[i % PAGES.length];
            const res = await fetch(new URL(path, base), { redirect: 'manual', headers: { Cookie: jar.header, 'Accept-Language': 'en' } });
            await res.arrayBuffer();
            return res.status === 200 ? '' : `${path}: ${res.status}`;
        }));
        const wrong = all.filter(Boolean);
        if (wrong.length > 0) throw new Error(wrong.join(', '));
    }
});

// The backup: the live database as SQLite copies it, filled up with activity rows
const file = join(dataDir, 'health-backup.db');
rmSync(file, { force: true });
let db = new DatabaseSync(join(dataDir, 'inventory-dev.db'), { timeout: 20_000 });
db.prepare('VACUUM INTO ?').run(file);
db.close();
db = new DatabaseSync(file);
while (statSync(file).size < size)
    db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100000) INSERT INTO ActivityLogs (UserId, Username, Action, EntityType,
        EntityId, Details, Timestamp) SELECT 1, 'user' || (i % 12), 'ItemUpdated', 'Item', i, 'Changed quantity of an item, row ' || i, datetime('2020-01-02', i || ' minutes') FROM n`);
const rows = db.prepare('SELECT count(*) AS n FROM ActivityLogs').get().n;
db.close();
const bytes = readFileSync(file);
rmSync(file);
const token = /inv_session=([^;]+)/.exec(jar.header)[1];
const answer = await beside(`a backup of ${(bytes.length / 1024 / 1024).toFixed(0)} MB restored`, () => restoreFile({ base, cookie: token }, bytes));
db = new DatabaseSync(join(dataDir, 'inventory-dev.db'), { readOnly: true, timeout: 20_000 });
const restored = db.prepare('SELECT count(*) AS n FROM ActivityLogs').get().n;
db.close();
if (answer.status !== 302 || !/success=/.test(answer.location ?? '') || restored < rows) {
    failed = true;
    console.log(`FAIL: the restore answered ${answer.status} ${answer.location}, ${restored} activity rows, the backup has ${rows}`);
}
process.exit(failed ? 1 : 0);
