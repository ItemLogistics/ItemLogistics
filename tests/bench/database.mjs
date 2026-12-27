// database.mjs [pages] [reports] [writes] [move]: how long the same server takes with SQLite, with PostgreSQL on this computer, and with a
// PostgreSQL that is 0.5 ms away in each direction, as over a network (#50). Without a word all four parts. By hand, not in the CI:
//   cd server && npm ci && npm run build && cd .. && tests/postgres/run.sh --usual node tests/bench/database.mjs
//
// The site has 5,000 items with 15,000 tags and 15,000 numbers, 50,000 checkouts, 50,000 movements, 300,000 lines of activity and 50,000
// entries of the audit history (large-site.mjs).
//   pages    the dashboard, the inventory with every item, a search with a list of 50, a scan and some more, BENCH_ROUNDS times each (default 30)
//   reports  every report and file, a third as often
//   writes   a check-out as often as the pages, and the largest import: 5,000 items with 15,000 tags and 15,000 numbers, BENCH_IMPORTS times (default 5)
//   move     `database move` of that file, with BENCH_ENTRIES entries of history more (default 300,000), and a migration with the copy before it
// The three take turns, so that a busy moment of the computer falls on all alike. For each: the median, in brackets the fastest and what nine
// of ten stay under, in ms, and how many statements the server ran for it (count-statements.mjs).
//
// The data is in memory for all of them (BENCH_DATA, by default the folder for temporary files): a disk adds the same to every save.
// It measures only while the computer is quiet: each line waits for a load below BENCH_LOAD (default 16), and is measured again, at most three times,
// when the load was above it at its end; "busy" stands behind one that still was.
//
// It exits 1 when a page or a write is over a limit of the app: 14 s for a statement, 12 s for a write.
// - BENCH_PORT: the first of three ports (default 7191)
// - BENCH_SERVER: the bundle of another build, whose postgres.mjs lies beside it. It gets the same data
// - A program called node can run behind everything else (run.sh): then start this with a copy of node under another name
import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { cpus, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { connectTo, openDb } from '../../server/src/db/open.ts';
import { MIGRATIONS } from '../../server/src/db/migrations.ts';
import { migrate } from '../../server/src/db/migrator.ts';
import { DATABASE, readPlace } from '../../server/src/db/place.ts';
import { migratePlace } from '../../server/src/db/postgres/migrate.ts';
import { putBackAt } from '../../server/src/db/postgres/put-back.ts';
import { companies } from '../../server/test/db-next-cases.ts';
import { USERS } from '../contract/lib/fixtures.mjs';
import { afToken, send } from '../contract/lib/http.mjs';
import { signIn } from '../contract/lib/identities.mjs';
import { addHistory, addNumbers, fillSite, importFile } from './large-site.mjs';

const PARTS = ['pages', 'reports', 'writes', 'move'], parts = process.argv.length > 2 ? process.argv.slice(2) : PARTS;
const number = (name, or) => Number(process.env[name] ?? or), given = process.env.TEST_POSTGRES;
const rounds = number('BENCH_ROUNDS', 30), imports = number('BENCH_IMPORTS', 5), entries = number('BENCH_ENTRIES', 300_000), most = number('BENCH_LOAD', 16), port = number('BENCH_PORT', 7191);
if (parts.some(part => !PARTS.includes(part)) || !given || !(rounds >= 3) || !(imports >= 1) || !(entries >= 0) || !(most > 0) || !(port > 1024)) {
    console.error('usage: tests/postgres/run.sh --usual node tests/bench/database.mjs [pages] [reports] [writes] [move]  (BENCH_ROUNDS: 3 or more)');
    process.exit(2);
}
const ITEMS = 5_000, HISTORY = 50_000, AWAY_MS = 0.5, WARM = 8, WRITE_LIMIT = 12_000, STATEMENT_LIMIT = 14_000, FILE = 'inventory-dev.db';
const PAGES = { 'the dashboard': '/', 'the inventory, every item': '/Inventory', 'a search that finds every item': '/api/inventory/search?q=report&limit=50', 'a search that finds a few': '/api/inventory/search?q=RPT-70&limit=50', 'a scan': '/api/scan?code=RPT-700', 'an item': '/api/inventory/item/700',
    'the clients': '/Clients', 'the desk': '/Terminal', 'the settings': '/Settings' };
const REPORTS = ['?tab=stock', '?tab=inventory', '?tab=checkout&show=All&from=', '?handler=ExportCsv', '?handler=ExportCheckoutsCsv&show=All&from=', '?tab=jobs', '?handler=ExportJobsCsv&show=All',
    '?tab=barcodes', '?tab=barcodes&show=locations', '?tab=lost', '?tab=lost&show=writtenoff&from=2020-01-01', '?tab=expiry', '?tab=kits', '?tab=maintenance', '?tab=activity', '?tab=activity&from=2020-01-01', '?tab=audit', '?tab=audit&user=2'];

const root = fileURLToPath(new URL('../../', import.meta.url)), bundle = process.env.BENCH_SERVER ?? join(root, 'server/dist/server.mjs');
const dir = mkdtempSync(join(process.env.BENCH_DATA ?? tmpdir(), 'il-bench-')), running = new Set();
const quiet = level => (kind, event, fields) => { if (kind !== 'info') console.error(level, event, JSON.stringify(fields)); };
const placeOf = address => readPlace({ [DATABASE]: address }, '');

/** Runs one statement of the superuser. */
function asAdmin(sql) {
    const server = connectTo(placeOf(given), null), db = server.open({ limits: 'command' });
    try { db.own(sql).run(); } finally { db.close(); server.close(); }
}
let line;
/** The address of a database: on the socket of this computer, or at the end of the slow line. */
async function addressOf(name, away) {
    if (!away) return given.replace(/^(postgres:\/\/[^/]*\/)[^?]*/, `$1${name}`);
    if (line === undefined) {
        const place = placeOf(given), worker = new Worker(new URL('./slow-line.mjs', import.meta.url), { workerData: { path: join(place.host, `.s.PGSQL.${place.port}`), ms: AWAY_MS } });
        worker.unref();
        line = await new Promise((go, end) => worker.once('message', go).once('error', end));
    }
    return `postgres://postgres@127.0.0.1:${line}/${name}?tls=off`;
}
function fresh(name) {
    asAdmin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    asAdmin(`CREATE DATABASE ${name} ENCODING 'UTF8' TEMPLATE template0`);
}

const settings = (data, address = '') => ({
    PATH: process.env.PATH, HOME: dir, ITEMLOGISTICS_DATA: data, [DATABASE]: address, ITEMLOGISTICS_LOG_DIR: join(data, 'logs'), ITEMLOGISTICS_ENVIRONMENT: 'Development',
    ITEMLOGISTICS_NODE_OUTBOUND: 'loopback', ITEMLOGISTICS_NODE_NOTIFY_MS: '1000', HTTP_PROXY: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://127.0.0.1:9', NO_PROXY: '127.0.0.1',
});
/** Starts a server as its unit does, and waits until it answers. */
async function start(data, at, address) {
    if (await fetch(`http://127.0.0.1:${at}/health`).then(() => true, () => false)) throw new Error(`another server listens on ${at}: choose other ports with BENCH_PORT`);
    const child = spawn(process.execPath, ['--disable-sigusr1', '--use-system-ca', '--openssl-legacy-provider', '--import', join(root, 'tests/bench/count-statements.mjs'), bundle, 'start'],
        { env: { ...settings(data, address), ITEMLOGISTICS_PROXY_PORT: String(at) }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] }), base = `http://127.0.0.1:${at}`;
    running.add(child);
    const ended = new Promise(go => child.once('exit', code => { running.delete(child); go(code); }));
    for (let i = 0; ; i++) {
        if (child.exitCode !== null || i === 600) throw new Error(`the server on ${at} did not start: exit code ${child.exitCode}, log in ${data}/logs`);
        if (await fetch(`${base}/health`).then(res => res.ok, () => false)) break;
        await new Promise(go => setTimeout(go, 100));
    }
    return {
        base,
        /** The statements since it was asked last. */
        counted: () => new Promise(go => { child.once('message', go); child.send(''); }),
        stop: () => { child.kill(); return ended; },
    };
}
/** Runs a program to its end; its lines. An exit code other than 0 is an error. */
const program = (args, env) => new Promise((go, end) => {
    const child = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'inherit'] });
    let said = '';
    running.add(child);
    child.stdout.on('data', part => (said += part));
    child.on('error', end).on('close', code => { running.delete(child); if (code === 0) go(said); else end(new Error(`${args.slice(1).join(' ')}: exit code ${code}\n${said}`)); });
});

/** The data folder everything is copied from, with the site of large-site.mjs. */
async function site() {
    const data = join(dir, 'site');
    mkdirSync(data);
    let server = await start(data, port);
    await program([join(root, 'tests/contract/first-admin.mjs')], { ...process.env, BASE_URL: server.base });
    await server.stop();
    await program([join(root, 'tests/contract/seed-contract.mjs'), data], { ...process.env, DB: '' });
    const { firstReusable, ...rows } = { ...fillSite(data, ITEMS), ...addNumbers(data), AuditEntries: addHistory(data, HISTORY) };
    console.log(JSON.stringify(rows));
    // The index of the search is made while the server runs
    server = await start(data, port);
    const file = new DatabaseSync(join(data, FILE), { readOnly: true, timeout: 5000 });
    while (file.prepare('SELECT count(*) AS n FROM SearchItems').get().n < ITEMS) await new Promise(go => setTimeout(go, 200));
    file.close();
    await server.stop();
    return { data, firstReusable };
}

const failed = [];
const show = ms => (ms < 9.95 ? ms.toFixed(1) : ms.toFixed(0));
/** The median, and in brackets the fastest and the one nine of ten are not above. */
function summary(times) {
    const sorted = [...times].sort((a, b) => a - b), at = p => sorted[Math.ceil(p * sorted.length) - 1];
    return `${show(at(0.5))} (${show(sorted[0])} - ${show(at(0.9))})`;
}
const row = (name, cells) => console.log(`${name.padEnd(50)}${cells.map(cell => cell.padStart(34)).join('')}`);
/** Runs work while the load of the computer is below the limit, again when it was not at the end; gives what to say when it never was. */
async function whileQuiet(work) {
    for (let i = 1; ; i++) {
        while (loadavg()[0] >= most) await new Promise(go => setTimeout(go, 5_000));
        await work();
        if (loadavg()[0] < most) return [];
        if (i === 3) return ['busy'];
    }
}
/** Runs work(side, round) for each side in turns and prints a line; what is above the limit fails the run. count: work may be done three times more to count its statements. */
async function measure(sides, name, times, work, { limit = STATEMENT_LIMIT, warm = WARM, count = true } = {}) {
    let took;
    const busy = await whileQuiet(async () => {
        took = sides.map(() => []);
        for (const side of sides) for (let i = 0; i < warm; i++) await work(side);
        for (let round = 0; round < times; round++)
            for (let k = 0; k < sides.length; k++) {
                const i = (round + k) % sides.length;
                took[i].push(await work(sides[i]));
            }
    });
    const statements = [];
    for (const side of sides) {
        let least = Infinity;
        // The least of three, as the server does something by itself now and then
        for (let i = 0; count && i < 3; i++) { await side.server.counted(); await work(side); least = Math.min(least, await side.server.counted()); }
        statements.push(least);
    }
    row(name, [...took.map((list, i) => `${summary(list)}${count ? ` ${String(statements[i]).padStart(4)} st.` : ''}`), ...busy]);
    took.forEach((list, i) => { if (Math.max(...list) > limit) failed.push(`${name}, ${sides[i].name}: ${show(Math.max(...list))} ms, the limit is ${limit}`); });
}

async function request(side, path, options = {}) {
    const began = performance.now();
    const res = await fetch(new URL(path, side.server.base), { redirect: 'manual', ...options, headers: { ...side.headers, ...options.headers } });
    const text = await res.text(), ms = performance.now() - began;
    if (res.status !== 200) throw new Error(`${side.name} ${path}: ${res.status} ${text.slice(0, 200)}`);
    return { ms, text };
}
const load = path => async side => (await request(side, path)).ms;

async function served({ data, firstReusable }) {
    const sides = [{ name: 'SQLite' }, { name: 'PostgreSQL here' }, { name: `PostgreSQL ${AWAY_MS} ms away`, away: true }];
    for (const [i, side] of sides.entries()) {
        const folder = join(dir, `side${i}`), file = join(folder, FILE);
        mkdirSync(folder);
        copyFileSync(join(data, FILE), file);
        copyFileSync(join(data, 'local-api.key'), join(folder, 'local-api.key'));
        let address;
        if (i > 0) {
            fresh(`bench_${i}`);
            address = await addressOf(`bench_${i}`, side.away);
            if (putBackAt(placeOf(await addressOf(`bench_${i}`, false)), null, { from: file, how: 'as-it-is', log: quiet(side.name) }) !== 0) throw new Error('the file was not read into PostgreSQL');
            rmSync(file);
            const server = connectTo(placeOf(address), null), db = server.open({ limits: 'command' });
            // PostgreSQL does it by itself, minutes after so many rows
            try { db.own('ANALYZE').run(); } finally { db.close(); server.close(); }
        }
        side.server = await start(folder, port + i, address);
        const jar = await signIn(side.server.base, USERS.admin.username);
        side.headers = { Cookie: jar.header, 'Accept-Language': 'en', RequestVerificationToken: afToken((await send(side.server.base, { path: '/', jar })).text) };
        await side.server.counted();
    }
    row('', sides.map(side => side.name));
    if (parts.includes('pages')) for (const [name, path] of Object.entries(PAGES)) await measure(sides, name, rounds, load(path));
    if (parts.includes('reports')) for (const query of REPORTS) await measure(sides, `/Reports${query}`, Math.ceil(rounds / 3), load(`/Reports${query}`));
    if (parts.includes('writes')) {
        const booking = JSON.stringify({ itemId: firstReusable, quantity: 1, checkedOutBy: 'Anna' }), options = { method: 'POST', body: booking, headers: { 'Content-Type': 'application/json' } };
        await measure(sides, 'a check-out', rounds, async side => (await request(side, '/api/inventory/checkout', options)).ms, { limit: WRITE_LIMIT });
        let files = 0;
        await measure(sides, 'the largest import', imports, async side => {
            const form = new FormData();
            form.set('csvFile', new Blob([importFile(++files)]), 'items.csv');
            const { ms, text } = await request(side, '/api/inventory/import', { method: 'POST', body: form });
            if (!text.includes(`ok:5000 items`)) throw new Error(`${side.name}: ${text.slice(0, 300)}`);
            return ms;
        }, { limit: WRITE_LIMIT, warm: 0, count: imports > 1 });
    }
    for (const side of sides) await side.server.stop();
    for (const i of [1, 2]) asAdmin(`DROP DATABASE bench_${i} WITH (FORCE)`);
}

/** Moves a file with a long history to PostgreSQL, and changes the tables of both, with the copy before that. */
async function moved({ data }) {
    const from = join(data, FILE), said = addHistory(data, entries), seconds = ms => `${(ms / 1000).toFixed(1)} s`, later = [...MIGRATIONS, companies];
    console.log(`\nA file of ${Math.round(statSync(from).size / 1e6)} MB with ${said} entries of history:`);
    const timed = async work => {
        while (loadavg()[0] >= most) await new Promise(go => setTimeout(go, 5_000));
        const began = performance.now();
        await work();
        return seconds(performance.now() - began) + (loadavg()[0] < most ? '' : ', busy');
    };
    for (const away of [false, true]) {
        const where = away ? `PostgreSQL ${AWAY_MS} ms away` : 'PostgreSQL here', file = join(dir, 'move', 'inventory.db'), folder = join(dir, 'copies');
        for (const made of [join(dir, 'move'), folder]) mkdirSync(made, { recursive: true });
        // The move puts a mark into its file
        copyFileSync(from, file);
        fresh('bench_move');
        const address = await addressOf('bench_move', away);
        console.log(`database move, ${where}: ${await timed(() => program([bundle, 'database', 'move', '--from', file], settings(join(dir, 'move'), address)))}`);
        console.log(`a migration with the copy before it, ${where}: ${await timed(() => {
            if (migratePlace(placeOf(address), null, { mode: 'start', migrations: later, copyTo: folder, log: quiet(where) }) !== 0) throw new Error('the migration failed');
        })}`);
        for (const made of [join(dir, 'move'), folder]) rmSync(made, { recursive: true });
        asAdmin('DROP DATABASE bench_move WITH (FORCE)');
    }
    console.log(`the same migration with its copy, SQLite: ${await timed(() => { if (migrate(from, { mode: 'start', migrations: later, log: quiet('SQLite') }) !== 0) throw new Error('the migration failed'); })}`);
}

for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
    for (const child of running) child.kill('SIGKILL');
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    process.exit(130);
});
const load1 = () => `load ${loadavg()[0].toFixed(1)}`;
try {
    const server = connectTo(placeOf(given), null), db = openDb(placeOf(given), { readOnly: true });
    console.log(`${cpus().length} x ${cpus()[0].model}, Node ${process.versions.node}, SQLite ${process.versions.sqlite}, PostgreSQL ${db.postgres.own("SELECT current_setting('server_version') AS v").get().v}, ${load1()}`);
    db.close();
    server.close();
    const made = await site();
    if (parts.some(part => part !== 'move')) await served(made);
    if (parts.includes('move')) await moved(made);
    console.log(`\n${load1()} at the end${failed.length > 0 ? `\nover a limit:\n${failed.join('\n')}` : '; nothing is over a limit of the app'}`);
    if (failed.length > 0) process.exitCode = 1;
} finally {
    await Promise.all([...running].map(child => new Promise(go => { child.once('close', go); child.kill('SIGKILL'); })));
    rmSync(dir, { recursive: true, force: true });
}
