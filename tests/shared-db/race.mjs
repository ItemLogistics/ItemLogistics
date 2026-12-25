// race.mjs: several writers book the same item at the same time, on one database file (#65, step 2). See server/README.md, "One database file".
//   node race.mjs seed <data dir>              adds an API key and the item; the app must be stopped
//   node race.mjs run <data dir> <base url>    the race, against the running app; ROUNDS (5), BOOKINGS (60), WORKERS (10),
//                                              SIGNINS (0)
// In each round the app consumes 1 piece BOOKINGS times through /api/v1 (its Node server since step 10a, one change of
// server/src/stock/change.ts each), while WORKERS worker threads here restock 2 pieces BOOKINGS times together, each with
// its own connection: BEGIN IMMEDIATE, read the quantity, write it and a StockMovements row, COMMIT, with a short busy
// timeout and retries. The different amounts show which side lost a change. With UNSAFE=1 the workers read before
// BEGIN, so the check must find lost changes (to see that it can). Then a second process saves an item while the app checks it out over
// HTTP, books lists of scanned items that are sent twice (step 10c) and kits (race-kits.mjs, step 10e), ten people want the same piece (#10) and install one (#11), and after the rounds a backup is restored under
// load (race-http.mjs, step 10a).
// Notifications are on all the while (#65 step 6c): ntfy and one webhook for every event, both a receiver on 127.0.0.1
// here. Each consume of the app queues one notification (item.consumed) with its change; per round the check wants as many
// new rows as bookings, one webhook per row with a delivery key of its own, each within 10 s after the last booking,
// and no push (the item never runs low, and a consume pushes nothing else). The sender runs at the installed pace
// (run.sh sets ITEMLOGISTICS_NODE_NOTIFY_MS=1000): a target that stays up sends its
// rows one after the other, so the last webhook follows the last booking within about a tick and the 60 answers.
// The audit history is on (#236): after the rounds it must have an entry for each consume of the app.
// With SIGNINS=n (#65 step 8h) each round also signs in through the sign-in page while the bookings run: n sign-ins one
// after the other and 10 at once, spread over the 5 accounts seed adds, 2 each at once (every request comes from
// 127.0.0.1, and tries in flight count toward the 5 of the sign-in brake per address and account). Node writes each
// sign-in in one transaction; every one must answer 200 within 10 s, with its login row queued.
// With SIGNINS (#65 step 8i) each round also resets the password of an account of its own through the reset page while
// the bookings run: a link written into the database as the forgot page writes one, the form sent twice at once with
// it, of which exactly one sets the password (302 to the sign-in page, within 10 s, one PasswordResetCompleted row);
// the new password then signs in. With APP_LOG set, no line of the app's log may hold one of the links' codes.
// On a file without accounts (run.sh with SIGNINS makes no admin, #65 step 8j) run first makes the first admin through
// the setup page while the Node workers book back to back: 302 to / within 10 s, one account; then it adds the accounts
// of SIGNINS (seed adds them only when the first admin exists) and the rounds begin.
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
import http from 'node:http';
import { join } from 'node:path';
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';
import { PASSWORD, USERS } from '../contract/lib/fixtures.mjs';
import { httpRound, partRound, pieceRound, restoreUnderLoad, scanRound, seedDrill } from './race-http.mjs';
import { kitRound, seedKit } from './race-kits.mjs';
import { LIMIT_MS, WAIT_MS, clock, repeatedRequests, request } from './standstill.mjs';

export const API_KEY = 'inv_sharedDbRaceKey' + '0'.repeat(24);
const ITEM = 'Shared stock race';
const START = 100_000;
// Short, so that a long write (a restore) does not hold a worker; the retries cover a busy moment.
const BUSY_MS = 2000, RETRIES = 10;

// The way the app writes a date: UTC, without "Z", up to seven digits after the second.
const efDate = (d = new Date()) => d.toISOString().replace('T', ' ').replace('Z', '').replace(/\.?0+$/, '');
const dbFile = dir => join(dir, 'inventory-dev.db');
const run = (db, sql) => db.prepare(sql).run();
// The accounts of SIGNINS, and their password hashed as server/src/signin/password.ts does
const SIGNIN_USERS = [1, 2, 3, 4, 5].map(n => `race-signin-${n}`);
const SIGNIN_PASSWORD = 'Race-Signin-Only-42!';
const RESET_USER = 'race-reset';
const codes = [];
const hashPassword = password => {
    const salt = randomBytes(16);
    return `${salt.toString('base64')}:${pbkdf2Sync(password, salt, 100_000, 32, 'sha256').toString('base64')}`;
};

if (!isMainThread) {
    // A worker: its bookings one after the other, on its own connection.
    const { file, id, count, unsafe, start, gap } = workerData;
    const db = new DatabaseSync(file, { timeout: BUSY_MS });
    const read = db.prepare('SELECT Quantity FROM InventoryItems WHERE Id = ?');
    const write = db.prepare('UPDATE InventoryItems SET Quantity = ?, UpdatedAt = ? WHERE Id = ?');
    const move = db.prepare(`INSERT INTO StockMovements (InventoryItemId, ChangeType, Quantity, Timestamp, Username, Notes)
        VALUES (?, 'Restock', 2, ?, 'node', 'race')`);
    const results = [];
    parentPort.postMessage({ ready: true });
    Atomics.wait(start, 0, 0);
    const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    for (let n = 0; n < count; n++) {
        // Spread over the time the app needs, as requests arrive at a server. The second half waits for the app's first
        // answer: beside many sign-ins the app needs longer for it than all of these take, and nothing would overlap.
        const late = n >= count / 2;
        if (late) Atomics.wait(start, 1, 0, 10_000);
        pause(Math.random() * (late ? gap / 5 : gap));
        const t0 = performance.now();
        let tries = 0, error = null;
        for (;;) {
            try {
                const before = unsafe ? read.get(id).Quantity : null;
                run(db, 'BEGIN IMMEDIATE');
                try {
                    const quantity = unsafe ? before : read.get(id).Quantity;
                    write.run(quantity + 2, efDate(), id);
                    move.run(id, efDate());
                    run(db, 'COMMIT');
                } catch (e) { run(db, 'ROLLBACK'); throw e; }
                break;
            } catch (e) {
                if (/SQLITE_BUSY|database is locked/i.test(`${e.code} ${e.errstr} ${e.message}`) && ++tries <= RETRIES) {
                    pause(20 * tries);
                    continue;
                }
                error = e.message;
                break;
            }
        }
        results.push({ ok: !error, error, tries, ms: performance.now() - t0 });
    }
    db.close();
    parentPort.postMessage({ results });
}

function seed(dir) {
    const db = new DatabaseSync(dbFile(dir), { timeout: 5000 });
    const now = efDate();
    const admin = db.prepare('SELECT Id FROM Users ORDER BY Id LIMIT 1').get();
    run(db, 'BEGIN');
    db.prepare(`INSERT INTO ApiKeys (Name, KeyHash, Prefix, Enabled, CreatedAt) VALUES ('race', ?, ?, 1, ?)`)
        .run(createHash('sha256').update(API_KEY).digest('hex'), API_KEY.slice(0, 8), now);
    for (const key of ['module.api.enabled', 'module.audit.enabled']) db.prepare(`INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, 'true', ?)
        ON CONFLICT (Key) DO UPDATE SET Value = 'true'`).run(key, now);
    db.prepare(`INSERT INTO InventoryItems (Name, Quantity, MinimumQuantity, LocationRequired, IsPublic, IsMetadataMatched,
        CreatedAt, UpdatedAt, CreatedByUserId, ItemType) VALUES (?, ?, 0, 0, 0, 0, ?, ?, ?, 0)`).run(ITEM, START, now, now, admin?.Id ?? 1);
    seedDrill(db, now, admin?.Id ?? 1);
    seedKit(db, now, admin?.Id ?? 1);
    if (admin) addAccounts(db, now);
    run(db, 'COMMIT');
    console.log(`seeded ${dbFile(dir)}: API key and "${ITEM}" with ${START} pieces${admin ? '' : ', no accounts yet'}, `
        + `journal mode ${db.prepare('PRAGMA journal_mode').get().journal_mode}`);
    db.close();
}

// The accounts of SIGNINS and of the reset, their password hashed as server/src/signin/password.ts does
function addAccounts(db, now) {
    for (const name of [...SIGNIN_USERS, RESET_USER])
        db.prepare(`INSERT INTO Users (Username, FirstName, LastName, PasswordHash, Role, IsActive, CreatedAt, SecurityStamp)
            VALUES (?, 'Race', ?, ?, 2, 1, ?, ?)`).run(name, name, hashPassword(SIGNIN_PASSWORD), now, randomBytes(16).toString('hex'));
}

// Node's workers, each with its own connection, ready to book count times once start is set; done gives their results.
async function nodeWorkers(file, id, workers, count, start) {
    const threads = Array.from({ length: workers }, (_, w) => new Worker(new URL(import.meta.url), {
        workerData: { file, id, count: count(w), unsafe: !!process.env.UNSAFE, start, gap: 50 },
    }));
    await Promise.all(threads.map(t => new Promise((resolve, reject) => {
        t.once('message', resolve); t.once('error', reject);
    })));
    return threads.map(t => new Promise((resolve, reject) => {
        t.on('message', m => m.results && resolve(m.results)); t.once('error', reject);
    }));
}
// start: [0] the workers begin, [1] the app has answered its first booking (or none is waited for)
const set = (start, i) => {
    Atomics.store(start, i, 1);
    Atomics.notify(start, i);
};

// The first admin through the setup page (its form after its token and cookie) while every worker books `bookings`
// times; false with the reasons printed when it did not answer 302 to / within 10 s or the file holds other than one account
async function setupDuringBookings(file, baseUrl, id, bookings, workers) {
    const start = new Int32Array(new SharedArrayBuffer(8));
    const done = await nodeWorkers(file, id, workers, () => bookings, start);
    const page = await fetch(`${baseUrl}/Auth/Setup`);
    const csrf = page.headers.getSetCookie().find(c => c.startsWith('inv_csrf='))?.split(';')[0];
    const token = (await page.text()).match(/name="__RequestVerificationToken" type="hidden" value="([^"]+)"/)?.[1];
    set(start, 1);
    set(start, 0);
    await sleep(100); // the bookings are under way
    const res = await request(`${baseUrl}/Auth/Setup`, {
        method: 'POST', redirect: 'manual', headers: { Cookie: csrf ?? '', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ 'Input.Username': 'race-admin', 'Input.Password': SIGNIN_PASSWORD, 'Input.ConfirmPassword': SIGNIN_PASSWORD,
            __RequestVerificationToken: token ?? '' }).toString(),
    });
    const { ms: took, text } = res;
    const node = (await Promise.all(done)).flat();
    const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
    const users = db.prepare('SELECT count(*) AS n FROM Users').get().n;
    db.close();
    const problems = [];
    if (res.status !== 302 || res.headers.get('location') !== '/' || took >= LIMIT_MS)
        problems.push(`the setup answered ${res.status} ${res.headers.get('location') ?? ''} after ${took.toFixed(0)} ms: ${text.slice(0, 200)}`);
    if (users !== 1) problems.push(`${users} accounts after the setup`);
    const okNode = node.filter(r => r.ok).length;
    if (okNode !== node.length) problems.push(`Node booked ${okNode} of ${node.length} during the setup`);
    console.log(`setup: ${res.status} after ${took.toFixed(0)} ms while Node booked ${okNode} times (${ms(node.map(r => r.ms))})`
        + (problems.length ? `\n  FAIL ${problems.join('\n  FAIL ')}` : ' ok'));
    return problems.length === 0;
}

// The audit history (#236) has one entry for each consume of the app, and some of the checkouts of the app and of the second process,
// which the counts of the rounds have already compared; run.sh checks its chain after the restores
function historyComplete(file) {
    const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
    const count = (sql, ...values) => db.prepare(`SELECT count(*) AS n FROM ${sql}`).get(...values).n;
    const consumed = count("StockMovements WHERE Username = 'api:race'"), entries = count("AuditEntries WHERE ApiKeyName = 'race' AND Action = 'Consume'");
    const others = ['page', 'server'].map(origin => count('AuditEntries WHERE Origin = ?', origin));
    db.close();
    const ok = consumed > 0 && consumed === entries && others.every(n => n > 0);
    console.log(`history: ${entries} entries for ${consumed} consumes of the app, ${others[0]} of the pages, ${others[1]} of the second process${ok ? ' ok' : '\n  FAIL changes without an entry'}`);
    return ok;
}

const quantile = (list, q) => list.length ? [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(q * list.length))] : 0;
const ms = list => `median ${quantile(list, 0.5).toFixed(0)} ms, max ${Math.max(0, ...list).toFixed(0)} ms`;

// The receiver of the pushes (/ntfy/race) and the webhook (/hook), and the settings and endpoint that send to it.
async function receiver(file) {
    const got = [];
    const server = http.createServer((q, s) => {
        q.resume();
        q.on('end', () => { got.push({ path: q.url, key: q.headers['x-itemlogistics-delivery'], at: clock.now() }); s.end('{}'); });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`, now = efDate();
    const db = new DatabaseSync(file, { timeout: 5000 });
    for (const [key, value] of [['ntfy.server', `${base}/ntfy`], ['ntfy.topic', 'race'], ['ntfy.notify.checkout', 'true'],
        ['ntfy.notify.checkin', 'true'], ['ntfy.notify.lost', 'true'], ['ntfy.notify.lowstock', 'true'], ['module.webhooks.enabled', 'true']])
        db.prepare(`INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, ?) ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value`)
            .run(key, value, now);
    db.prepare(`INSERT INTO WebhookEndpoints (Url, Events, Enabled, CreatedAt) VALUES (?, 'all', 1, ?)`).run(`${base}/hook`, now);
    db.close();
    return { got, close: () => server.close() };
}
const lastId = db => db.prepare('SELECT coalesce(max(Id), 0) AS id FROM Notifications').get().id;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// One sign-in through the page: its token and cookie first, then the POST; ok when it answers 200 within 10 s
async function signIn(baseUrl, username, password = SIGNIN_PASSWORD) {
    const took = clock.watch();
    try {
        const page = await fetch(`${baseUrl}/Auth/Login`);
        const csrf = page.headers.getSetCookie().find(c => c.startsWith('inv_csrf='))?.split(';')[0];
        const token = (await page.text()).match(/id="af-token" name="__RequestVerificationToken" value="([^"]+)"/)?.[1];
        const res = await request(`${baseUrl}/Auth/Login`, {
            method: 'POST', headers: { Cookie: csrf ?? '', 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ username, password, __RequestVerificationToken: token ?? '' }).toString(),
        });
        const ms = took().steady;
        const ok = res.status === 200 && ms < LIMIT_MS;
        return { ok, error: ok ? null : `sign-in ${res.status} after ${ms.toFixed(0)} ms: ${res.text.slice(0, 200)}`, ms };
    } catch (e) { return { ok: false, error: `sign-in: ${e.message}`, ms: took().steady }; }
}

// SIGNINS one after the other and 10 at once, two per account, while the bookings run
async function signIns(baseUrl, count) {
    if (count === 0) return [];
    const together = Promise.all(Array.from({ length: 10 }, (_, i) => signIn(baseUrl, SIGNIN_USERS[i % SIGNIN_USERS.length])));
    const sequential = [];
    for (let i = 0; i < count; i++) sequential.push(await signIn(baseUrl, SIGNIN_USERS[i % SIGNIN_USERS.length]));
    return [...sequential, ...await together];
}

// One reset of RESET_USER's password: a link of 30 minutes written as reset-tokens.ts writes it, the form sent twice
// at once; then a sign-in with the new password (its result, as signIn's, joins the sign-ins)
async function resetOnce(file, baseUrl, n) {
    const took = clock.watch();
    const fail = error => ({ ok: false, error: `reset: ${error}`, ms: took().steady });
    try {
        const raw = randomBytes(32).toString('base64url');
        codes.push(raw);
        const db = new DatabaseSync(file, { timeout: 5000 });
        const user = db.prepare('SELECT Id FROM Users WHERE Username = ?').get(RESET_USER);
        const before = db.prepare("SELECT count(*) AS n FROM ActivityLogs WHERE Action = 'PasswordResetCompleted'").get().n;
        db.prepare('INSERT INTO PasswordResetTokens (UserId, TokenHash, ExpiresAt, CreatedAt, UsedAt) VALUES (?, ?, ?, ?, NULL)')
            .run(user.Id, createHash('sha256').update(raw).digest('hex').toUpperCase(), efDate(new Date(Date.now() + 30 * 60_000)), efDate());
        db.close();
        const page = await fetch(`${baseUrl}/Auth/ResetPassword?token=${raw}`);
        const csrf = page.headers.getSetCookie().find(c => c.startsWith('inv_csrf='))?.split(';')[0];
        const token = (await page.text()).match(/name="__RequestVerificationToken" type="hidden" value="([^"]+)"/)?.[1];
        const password = `Race-Reset-${n}-42!`;
        const body = new URLSearchParams({ 'Input.Token': raw, 'Input.NewPassword': password, 'Input.ConfirmPassword': password,
            __RequestVerificationToken: token ?? '' }).toString();
        const post = () => request(`${baseUrl}/Auth/ResetPassword`, { method: 'POST', redirect: 'manual', body,
            headers: { Cookie: csrf ?? '', 'Content-Type': 'application/x-www-form-urlencoded' } });
        const answers = await Promise.all([post(), post()]);
        const ms = took().steady;
        const statuses = answers.map(r => r.status).sort().join(' ');
        const set = answers.find(r => r.status === 302)?.headers.get('location') ?? '';
        const shown = answers.map(r => r.text);
        if (statuses !== '200 302' || !set.startsWith('/Auth/Login?success=') || ms >= LIMIT_MS)
            return fail(`${statuses} after ${ms.toFixed(0)} ms ${set} ${shown.join(' ').slice(0, 200)}`);
        const check = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
        const rows = check.prepare("SELECT count(*) AS n FROM ActivityLogs WHERE Action = 'PasswordResetCompleted'").get().n - before;
        check.close();
        if (rows !== 1) return fail(`${rows} PasswordResetCompleted rows`);
        const signedIn = await signIn(baseUrl, RESET_USER, password);
        return signedIn.ok ? { ok: true, error: null, ms: took().steady } : fail(`the new password: ${signedIn.error}`);
    } catch (e) { return fail(e.message); }
}

async function round(file, baseUrl, id, n, bookings, workers, got, signinCount) {
    const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
    const state = () => ({
        quantity: db.prepare('SELECT Quantity FROM InventoryItems WHERE Id = ?').get(id).Quantity,
        consumes: db.prepare(`SELECT count(*) AS n FROM StockMovements WHERE InventoryItemId = ? AND ChangeType = 'Consume'`).get(id).n,
        restocks: db.prepare(`SELECT count(*) AS n FROM StockMovements WHERE InventoryItemId = ? AND ChangeType = 'Restock'`).get(id).n,
    });
    const before = state(), mark = lastId(db), seen = got.length;

    // The workers open their connections first and wait; then both sides start at the same moment.
    const start = new Int32Array(new SharedArrayBuffer(8));
    const per = Math.ceil(bookings / workers);
    const done = await nodeWorkers(file, id, workers, w => Math.max(0, Math.min(per, bookings - w * per)), start);
    const t0 = performance.now();
    set(start, 0);
    const signedIn = signIns(baseUrl, signinCount);
    const reset = signinCount ? resetOnce(file, baseUrl, n) : null;
    const app = await Promise.all(Array.from({ length: bookings }, async () => {
        const took = clock.watch();
        try {
            const res = await request(`${baseUrl}/api/v1/consumables/${id}/consume`, {
                method: 'POST', headers: { 'X-Api-Key': API_KEY, 'Content-Type': 'application/json' },
                body: JSON.stringify({ quantity: 1, notes: 'race' }),
            });
            set(start, 1);
            return { ok: res.status === 200, error: res.status === 200 ? null : `${res.status} ${res.text.slice(0, 200)}`, ms: res.ms };
        } catch (e) { return { ok: false, error: e.message, ms: took().steady }; }
    }));
    const lastBooking = clock.now(), booked = performance.now();
    const node = (await Promise.all(done)).flat();
    const logins = await signedIn;
    const resetResult = await reset;
    if (resetResult) logins.push(resetResult);
    const took = performance.now() - t0;
    const after = state();
    const rows = db.prepare("SELECT Name FROM Notifications WHERE Id > ? AND Name <> 'login'").all(mark).map(r => r.Name);
    const loginRows = db.prepare("SELECT count(*) AS n FROM Notifications WHERE Id > ? AND Name = 'login'").get(mark).n;
    const hooks = () => got.slice(seen).filter(r => r.path === '/hook');
    while (new Set(hooks().map(r => r.key)).size < rows.length && performance.now() - booked < WAIT_MS) await sleep(50);
    await sleep(300); // a delivery sent twice would come now
    const delivered = hooks(), keys = new Set(delivered.map(r => r.key));
    const latest = Math.max(0, ...delivered.map(r => r.at - lastBooking));
    // How often the order of the bookings changes from one side to the other: 1 would mean they did not overlap.
    const sides = db.prepare('SELECT ChangeType AS t FROM StockMovements WHERE InventoryItemId = ? ORDER BY Id DESC LIMIT ?')
        .all(id, 2 * bookings).map(r => r.t);
    const turns = sides.filter((t, i) => i > 0 && t !== sides[i - 1]).length;
    db.close();

    const okApp = app.filter(r => r.ok).length, okNode = node.filter(r => r.ok).length;
    const errors = [...app, ...node, ...logins].filter(r => r.error).map(r => r.error);
    const expected = before.quantity - okApp + 2 * okNode;
    const problems = [];
    if (okApp !== bookings) problems.push(`the app booked ${okApp} of ${bookings}`);
    if (okNode !== bookings) problems.push(`the workers booked ${okNode} of ${bookings}`);
    if (after.quantity !== expected) problems.push(`quantity ${after.quantity}, expected ${expected} (${before.quantity} - ${okApp} + 2 x ${okNode}): lost changes`);
    if (after.consumes - before.consumes !== okApp) problems.push(`${after.consumes - before.consumes} Consume movements for ${okApp} bookings`);
    if (after.restocks - before.restocks !== okNode) problems.push(`${after.restocks - before.restocks} Restock movements for ${okNode} bookings`);
    if (errors.some(e => /locked|busy/i.test(e))) problems.push('"database is locked" seen');
    if (rows.length !== okApp || rows.some(r => r !== 'item.consumed')) problems.push(`${rows.length} notifications queued for ${okApp} bookings`);
    if (keys.size !== rows.length || delivered.length !== rows.length || delivered.some(r => !/^[0-9a-f]{32}$/.test(r.key ?? '')))
        problems.push(`${delivered.length} webhooks with ${keys.size} delivery keys for ${rows.length} notifications`);
    if (latest > LIMIT_MS) problems.push(`the last webhook ${latest.toFixed(0)} ms after the last booking`);
    if (got.slice(seen).some(r => r.path !== '/hook')) problems.push('a push was sent');
    const okLogins = logins.filter(r => r.ok).length;
    if (okLogins !== logins.length) problems.push(`${okLogins} of ${logins.length} sign-ins answered 200 within 10 s`);
    if (loginRows !== okLogins) problems.push(`${loginRows} login rows queued for ${okLogins} sign-ins`);
    for (const e of [...new Set(errors)].slice(0, 5)) problems.push(`error: ${e}`);
    const retries = node.reduce((s, r) => s + r.tries, 0);
    console.log(`round ${n}: ${took.toFixed(0)} ms for ${bookings} + ${bookings} bookings; the app ${ms(app.map(r => r.ms))}; ` +
        `the workers ${ms(node.map(r => r.ms))}, ${retries} retries; ${turns} turns between the sides; quantity ${before.quantity} -> ${after.quantity}; ` +
        `${keys.size} webhooks, the last ${latest.toFixed(0)} ms after the last booking` +
        (logins.length ? `; ${logins.length} sign-ins, ${ms(logins.map(r => r.ms))}` : '') +
        (problems.length ? `\n  FAIL ${problems.join('\n  FAIL ')}` : ' ok'));
    return { ok: problems.length === 0, turns };
}

async function race(dir, baseUrl) {
    const rounds = +(process.env.ROUNDS ?? 5), bookings = +(process.env.BOOKINGS ?? 60), workers = +(process.env.WORKERS ?? 10);
    const signinCount = +(process.env.SIGNINS ?? 0);
    const file = dbFile(dir);
    const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
    const item = db.prepare('SELECT Id FROM InventoryItems WHERE Name = ?').get(ITEM);
    const mode = db.prepare('PRAGMA journal_mode').get().journal_mode;
    db.close();
    if (!item) { console.error(`no item "${ITEM}" in ${file}: run "race.mjs seed" first`); return 1; }
    const fresh = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
    const noAccounts = fresh.prepare('SELECT count(*) AS n FROM Users').get().n === 0;
    fresh.close();
    const admin = noAccounts ? { username: 'race-admin', password: SIGNIN_PASSWORD } : { username: USERS.admin.username, password: PASSWORD };
    let setupFailed = false;
    if (noAccounts) {
        setupFailed = !await setupDuringBookings(file, baseUrl, item.Id, bookings, workers);
        const db = new DatabaseSync(file, { timeout: 5000 });
        addAccounts(db, efDate());
        db.close();
    }
    console.log(`${file}: journal mode ${mode}; ${rounds} rounds, ${bookings} bookings per side, ${workers} Node connections`
        + (signinCount ? `, ${signinCount} + 10 sign-ins` : ''));
    const deliveries = await receiver(file);
    // The first bookings of a fresh app are slow; without these, the app would still be starting while the workers write. They are
    // counted in the quantity a round starts with.
    for (let i = 0; i < 5; i++) await fetch(`${baseUrl}/api/v1/consumables/${item.Id}/consume`, {
        method: 'POST', headers: { 'X-Api-Key': API_KEY, 'Content-Type': 'application/json' }, body: '{"quantity":1}',
    }).then(r => r.text());
    // and their webhooks, before the first round counts
    const warm = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
    const warmed = warm.prepare(`SELECT count(*) AS n FROM Notifications WHERE Name = 'item.consumed'`).get().n;
    warm.close();
    for (const end = performance.now() + WAIT_MS; performance.now() < end && deliveries.got.filter(r => r.path === '/hook').length < warmed;) await sleep(100);
    let failed = setupFailed;
    if (mode !== 'wal') { console.log('FAIL the database is not in WAL mode'); failed = true; }
    // A round in which one side happens to finish before the other starts proves nothing, but is no error either: on a
    // busy runner that can happen. The run fails when the sides never really took turns.
    let mostTurns = 0, mostSaves = 0, mostScanSaves = 0, mostKitSaves = 0;
    for (let n = 1; n <= rounds; n++) {
        const r = await round(file, baseUrl, item.Id, n, bookings, workers, deliveries.got, signinCount);
        if (!r.ok) failed = true;
        mostTurns = Math.max(mostTurns, r.turns);
        const h = await httpRound(file, baseUrl, admin, n, bookings, deliveries.got);
        if (!h.ok) failed = true;
        mostSaves = Math.max(mostSaves, h.during);
        const s = await scanRound(file, baseUrl, admin, n, deliveries.got);
        if (!s.ok) failed = true;
        mostScanSaves = Math.max(mostScanSaves, s.during);
        const k = await kitRound(file, baseUrl, admin, n, deliveries.got);
        if (!k.ok) failed = true;
        mostKitSaves = Math.max(mostKitSaves, k.during);
        if (!await pieceRound(file, baseUrl, admin, n, deliveries.got)) failed = true;
        if (!await partRound(file, baseUrl, admin, n, deliveries.got)) failed = true;
    }
    if (mostSaves < 10) { console.log(`FAIL the second process hardly saved during the checkouts (at most ${mostSaves} saves in a round)`); failed = true; }
    if (mostScanSaves < 10) { console.log(`FAIL the second process hardly saved during the scanned lists (at most ${mostScanSaves} saves in a round)`); failed = true; }
    if (mostKitSaves < 10) { console.log(`FAIL the second process hardly saved during the kits (at most ${mostKitSaves} saves in a round)`); failed = true; }
    if (mostTurns < 4) { console.log(`FAIL the two sides never overlapped (at most ${mostTurns} turns in a round)`); failed = true; }
    if (!historyComplete(file)) failed = true;
    for (let n = 1; n <= 3; n++) if (!await restoreUnderLoad(file, baseUrl, admin, n)) failed = true;
    deliveries.close();
    if (repeatedRequests()) console.log(`the computer stood still: ${repeatedRequests()} requests or saves refused as too late were sent again`);
    if (process.env.APP_LOG && codes.length) {
        const log = readFileSync(process.env.APP_LOG, 'utf8');
        const leaked = codes.filter(code => log.includes(code)).length;
        console.log(leaked ? `FAIL ${leaked} of ${codes.length} reset codes in the app log` : `no reset code in the app log (${codes.length} codes)`);
        if (leaked) failed = true;
    }
    return failed ? 1 : 0;
}

if (isMainThread) {
    const [mode, dir, baseUrl] = process.argv.slice(2);
    if (mode === 'seed' && dir) seed(dir);
    else if (mode === 'run' && dir && baseUrl) process.exitCode = await race(dir, baseUrl);
    else { console.error('usage: node race.mjs seed <data dir> | run <data dir> <base url>'); process.exitCode = 2; }
}
