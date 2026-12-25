// audit.mjs <base URL> <data dir> [<base URL> <data dir>]: what the audit history costs a booking and the largest import (#236).
// Per server, as c-admin: BENCH_AUDIT_BOOKINGS (default 600) checkouts of one piece over /api/inventory/checkout and
// BENCH_AUDIT_IMPORTS (default 5) imports of 5,000 items with 15,000 tags in total (what one file may have), each a file of new
// names. With one server they take turns with the module off and on (its switch is set in the database, in blocks of 20 bookings),
// so that a busy computer slows both alike, and the run exits 1 when a booking takes 1 ms more at p50, an import 1.5 s more at p50, or
// the history has no entry for each booking and each item, or a fault (server.mjs audit check). With a second server the module stays
// off, the first is the baseline (the build before), and the two take turns: the same limits. BENCH_AUDIT_SEARCH=1 turns on the
// full-text search, whose index is then made too.
// The server must have the accounts of tests/contract/seed-contract.mjs, as run.sh makes them; it runs this last.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { USERS } from '../contract/lib/fixtures.mjs';
import { afToken, send } from '../contract/lib/http.mjs';
import { signIn } from '../contract/lib/identities.mjs';

const args = process.argv.slice(2);
const bookings = Number(process.env.BENCH_AUDIT_BOOKINGS ?? 600), imports = Number(process.env.BENCH_AUDIT_IMPORTS ?? 5);
if (![2, 4].includes(args.length) || !(bookings >= 40) || !(imports >= 1)) {
    console.error('usage: node tests/bench/audit.mjs <base URL> <data dir> [<base URL> <data dir>]  (BENCH_AUDIT_BOOKINGS 40 or more, BENCH_AUDIT_IMPORTS 1 or more)');
    process.exit(2);
}
const ROWS = 5_000, BLOCK = 20, WARM = 20, MORE_BOOKING = 1, MORE_IMPORT = 1_500;

function inDatabase(s, work) {
    const db = new DatabaseSync(s.file, { timeout: 20_000 });
    try { return work(db); } finally { db.close(); }
}
const set = (s, key, value) => inDatabase(s, db => db.prepare(`INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, '2026-01-01 00:00:00')
    ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value`).run(key, value));

const servers = [];
for (let i = 0; i < args.length; i += 2) {
    const s = { base: args[i], file: resolve(args[i + 1], 'inventory-dev.db') };
    const jar = await signIn(s.base, USERS.admin.username);
    s.headers = { Cookie: jar.header, RequestVerificationToken: afToken((await send(s.base, { path: '/', jar })).text) };
    s.item = inDatabase(s, db => Number(db.prepare(`INSERT INTO InventoryItems (Name, Quantity, MinimumQuantity, LocationRequired, IsPublic, IsMetadataMatched, CreatedAt, UpdatedAt,
        CreatedByUserId, ItemType) VALUES ('Bench audit', 1000000, 0, 0, 0, 0, '2026-01-01 00:00:00', '2026-01-01 00:00:00', 1, 1)`).run().lastInsertRowid));
    set(s, 'module.search.enabled', process.env.BENCH_AUDIT_SEARCH === '1' ? 'true' : 'false');
    servers.push(s);
}
// What is compared: the same server without and with the history, or the build before and this one, both without it
const sides = servers.length === 2 ? servers.map((s, i) => ({ name: ['the build before', 'this build'][i], s, on: false }))
    : [false, true].map(on => ({ name: on ? 'with the history' : 'without it', s: servers[0], on }));
for (const side of sides) Object.assign(side, { booking: [], import: [] });

async function timed({ s }, path, body, headers = {}) {
    const started = performance.now();
    const res = await fetch(new URL(path, s.base), { method: 'POST', body, headers: { ...s.headers, ...headers } });
    const text = await res.text(), ms = performance.now() - started;
    if (res.status !== 200) throw new Error(`${s.base}${path}: ${res.status} ${text.slice(0, 200)}`);
    return { ms, text };
}
const book = async side => (await timed(side, '/api/inventory/checkout', JSON.stringify({ itemId: side.s.item, quantity: 1, checkedOutBy: 'Anna' }), { 'Content-Type': 'application/json' })).ms;
const run = `${Date.now()}`;
let files = 0;
async function importOne(side) {
    const n = ++files, rows = ['Type,Name,Quantity,MinimumQuantity,SKU,Location,Category,ExpiryDate,Description,ScanWarning,Tags'];
    for (let i = 0; i < ROWS; i++) rows.push(`Reusable,Bench ${run} ${n} ${i},${1 + (i % 50)},0,B-${run}-${n}-${i},Shelf ${i % 40},Bench,,,,"tag ${i % 30}, tag ${30 + (i % 30)}, tag ${60 + (i % 30)}"`);
    const form = new FormData();
    form.set('csvFile', new Blob([rows.join('\n')]), 'items.csv');
    const { ms, text } = await timed(side, '/api/inventory/import', form);
    const made = inDatabase(side.s, db => db.prepare('SELECT count(*) AS n FROM InventoryItems WHERE Name LIKE ?').get(`Bench ${run} ${n} %`).n);
    if (made !== ROWS) throw new Error(`${made} of ${ROWS} items were imported: ${text.slice(0, 300)}`);
    return ms;
}

const entries = () => inDatabase(servers[0], db => db.prepare('SELECT count(*) AS n FROM AuditEntries').get().n);
const before = servers.length === 1 ? entries() : 0;
for (const side of sides) for (let i = 0; i < WARM; i++) await book(side);
for (let i = 0; i < bookings; i += BLOCK) for (const side of sides) {
    if (servers.length === 1) set(side.s, 'module.audit.enabled', String(side.on));
    for (let k = 0; k < BLOCK; k++) side.booking.push(await book(side));
}
for (let i = 0; i < imports; i++) for (const side of i % 2 ? sides.toReversed() : sides) {
    if (servers.length === 1) set(side.s, 'module.audit.enabled', String(side.on));
    side.import.push(await importOne(side));
}

const rank = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil((p / 100) * values.length) - 1];
let missed = false;
for (const [kind, limit] of [['booking', MORE_BOOKING], ['import', MORE_IMPORT]]) {
    for (const side of sides) console.log(`${kind}, ${side.name}`.padEnd(28) + `n=${side[kind].length}  p50 ${rank(side[kind], 50).toFixed(2)} ms  p95 ${rank(side[kind], 95).toFixed(2)} ms`);
    const more = rank(sides[1][kind], 50) - rank(sides[0][kind], 50);
    console.log(`${kind}: ${more.toFixed(2)} ms more at p50 (limit: ${limit} ms)`);
    if (more > limit) missed = true;
}
if (servers.length === 1) {
    set(servers[0], 'module.audit.enabled', 'false');
    const added = entries() - before, least = sides[1].booking.length + sides[1].import.length * ROWS;
    console.log(`${added} entries for ${sides[1].booking.length} bookings and ${sides[1].import.length * ROWS} imported items`);
    if (added < least) missed = true;
    const server = fileURLToPath(new URL('../../server/dist/server.mjs', import.meta.url));
    const check = spawnSync(process.execPath, [server, 'audit', 'check', '--db', servers[0].file], { encoding: 'utf8' });
    console.log(`the check of the history: exit code ${check.status}${check.status === 0 ? '' : ` ${check.stdout}${check.stderr}`}`);
    if (check.status !== 0) missed = true;
}
process.exit(missed ? 1 : 0);
