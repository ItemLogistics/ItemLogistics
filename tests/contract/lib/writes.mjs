// Phase B of the contract test: the allowed writes of the unsafe /api routes and of the page posts (writes/page-*.mjs),
// after phase A in the same run. A file writes/<area>.mjs exports a list of write cases; each is sent once, in the
// fixed order of WRITE_AREAS and of its file, on rows of its own (lib/write-fixtures.mjs and lib/page-fixtures.mjs,
// added by `seed-contract.mjs <data dir> writes` before phase B). For each the record keeps the answer (masked like
// phase A) and the database effect: the rows added, changed and removed, per table, masked (lib/db-rows.mjs), with the
// ids of new rows relative to the case (lib/write-ids.mjs). Unlike phase A this includes the sign-ins a write makes
// (Users.LastLoginAt, the Login rows of ActivityLogs). The records are in expected/writes-<area>.json, keyed
// "case|identity|lang".
//
// What a case finds comes from the seed, so its record does not depend on the cases before it: a case that is left out,
// fails or writes something else changes no other record, except those of the cases that name it in `after`. Those
// need what it wrote (an endpoint it created, a list it saved, a number it took); the runner skips them when it did not
// pass (live/writes.test.mjs).
//
// A write case:
//   name        unique within the area, part of the key
//   method      default POST
//   path        the URL sent, with the ids of lib/write-fixtures.mjs, or <case:Table:n> for a row an earlier case
//               added (that case must be in after)
//   route       the path template in routes.json, when it differs from path
//   identity    the one identity it is sent as, default admin (see identities.mjs)
//   lang        default en
//   json, form  the body; json may be a function of { hook } (the address of the webhook receiver, lib/receiver.mjs)
//   moduleOff   a module switched off for this request only (lib/modules.mjs), put back before the rows are read again
//   ntfy        true: ntfy is set up for this request only, with every kind of push on, the receiver as its server and
//               the topic and token of lib/notify-fixtures.mjs (ntfyOn in lib/modules.mjs), put back like moduleOff
//   pointHook   the id of a seeded webhook endpoint (off) pointed at the receiver for this request only, put back the
//               same way
//   webhook     the number of webhook deliveries the request makes the server send to the receiver (0 for none): the
//               run waits for them, and for none after them, and keeps them (deliveries) as well as the status the
//               server writes after each
//   push        the same for ntfy pushes (a request to the receiver on any path but /hook), kept as pushes
//   statusOnly  as in phase A
//   after       the name (or a list of names) of earlier cases of the same area this one needs
//   cleanup     sent even when skipped for its after (not compared then), as it removes what the cases before created
//   idTable     the table an "id" in the answer stands for, when the case adds rows to more than one (lib/write-ids.mjs)
//   verify      a check of CHECKS below, recorded as `checks`: whether what masking hides works (a new API key and its
//               stored hash, a reset password), or whether a sign-in ended or stayed (lib/page-writes.mjs)
// and for the page writes:
//   identity    also a user of lib/page-fixtures.mjs (PAGE_USERS), signed in with a new jar right before the case;
//               anonymous gets a new jar too, which the checks can look at afterwards
//   form, json  values may name a row of an earlier case (<case:Table:n>) like path
//   files       { field: { name, type, content } } sent as a multipart upload with the form (a file named body: as the
//               plain body), or a function of { dataDir } that makes them (the backup of the restore)
//   user        the user of lib/page-fixtures.mjs the case is about (the checks sign in as it)
//   watch       true: a second jar of user is signed in before the request, so the checks can tell whether the write
//               ended its sign-in
//   renew       true: the server renews the sign-in of the case's own jar right before the request (renewSignIn in
//               lib/page-writes.mjs); the checks get a copy of the jar from before that (jarUnrenewed)
//   password    the new password the case sets, for the checks
//   show        a page sent right after with the same jar, whose alerts are kept as `shown`: the message the
//               answer hands to the page. An answer that leads to that page with a query is followed as it is
//   ignore      { Table: [columns] } left out of the db record, as a check records them instead
//   secrets     { setting key: value }: whether each was stored as sent, checked before masking (<secret>), recorded
//               in checks.secretsSaved
// and since #65 step 7c:
//   headers     sent with the request, exactly as given (no value trimmed): an object of texts, or a list of
//               [name, value] pairs, where a name given twice goes as two header lines (fetch would join them into
//               one). Only with identity anonymous, so it never replaces the X-Api-Key of apikey
//   text, type  a raw body, sent as it is with the Content-Type type (default application/json; null: none), for a
//               body that json cannot give: broken JSON, an empty body, no Content-Type
//   setting     { key: value }: AppSettings rows set for this request only, put back like moduleOff (the forecast
//               window)
//   exactNumbers  true: the record keeps the numbers of the JSON answer as the server wrote them (numbers: the number
//               lexemes of the body text, in order), as the parsed body hides "240.00" against "240" and the 16th digit
// and since #65 step 8:
//   fingerprint as in phase A (lib/cases.mjs): a page answered 200 is recorded by its fingerprint (lib/fingerprint.mjs)
//   identity    also a user of lib/data-fixtures.mjs (DATA_USERS), signed in like a page user
//   keepHeaders true: the answer's headers are recorded as headers, as lib/headers.mjs records them in phase A (a page
//               only some areas show, as the forgot page with mail ready); anonymous GET only
//   bytes, maskColumns  as in phase A, since #65 step 9: a download recorded byte for byte
//   times       true: the dates of the fixtures of lib/data-fixtures.mjs (UTC_TIMES) as the page writes them, unmasked,
//               recorded as times (utcTimes in lib/fingerprint.mjs)
//   adds        a table: the case is over once a row was added to it, as the forgot page writes its link after the answer
// An area file may export setUp({ dataDir }): run before its first case, it returns the function run after its last
// one, also when a case failed (writes/pages-data.mjs and the reports areas add their rows and remove them again).
// A case of a phase L area (PHASE_L_AREAS) runs against the fake upstream (lib/upstream.mjs): its record keeps the
// requests the server sent there (upstream, a sorted list).
import { readdirSync } from 'node:fs';
import { closeGaps, openAppDb, tablesOf } from './app-db.mjs';
import { htmlDigest } from './digest.mjs';
import { caseRecord } from './cases.mjs';
import { answerHeaders } from './headers.mjs';
import { utcTimes } from './fingerprint.mjs';
import { DATA_USERS, UTC_TIMES } from './data-fixtures.mjs';
import { dbFile, diffRows, keyHash, maskDiff, readRows, todays } from './db-rows.mjs';
import { WAIT_MS, recordDelivery, recordPush } from './receiver.mjs';
import { ntfyOn, pointHook, putSettings, switchOff } from './modules.mjs';
import { recordUpstream } from './upstream.mjs';
import { sendWithToken, signIn } from './identities.mjs';
import { Jar, send as sendPlain } from './http.mjs';
import { PASSWORD, USERS } from './fixtures.mjs';
import { RunIds, answerTable, newIds, relabelAnswer, relabelDiff } from './write-ids.mjs';
import { W } from './write-fixtures.mjs';
import { PAGE_USERS } from './page-fixtures.mjs';
import { PAGE_CHECKS, copyJar, renewSignIn } from './page-writes.mjs';
import { N } from './notify-fixtures.mjs';

// The run order. pages-data comes first (#65 step 8): the dashboard shows the stock, the checkouts and the activity of
// every row, which every other area changes; its own rows are gone again when it ends. The page writes follow the /api
// writes; the writes that end a sign-in come last, in a fixed order:
// those of page-users (each on a user of its own), the reset of the admin password through the local API (admin), and the
// restore, which ends every sign-in but its own. The notification writes (ntfy, notify) save "Scan several" lists, so
// they come after scan, whose first case removes the lists of the base seed.
// The GET cases that read every row of a table (valuation, forecast, the /api/v1 list, the vendor list) come second, in
// reads, right after pages-data, whose rows and settings are gone again by then: they see the seed and the write
// fixtures only, as the areas after them change rows (#65 step 7c). The reports (#65 step 9: reports-data, reports-csv,
// reports-zones) read every row too, so they come right after reads, which only reads; each removes its own rows again. inventory-data
// (#65 step 10h: the list of every item) does the same right after them. page-items-edge and page-import (step 10h) add
// rows of their own, which stay, when they start, after page-items; units (#10: pieces with a serial number), asset-number
// (#457: their additional number) and machines (#11: parts installed in one) do the same. conditions and write-off (#455), orders (#454: the prepared orders), services (#461: the contracts of the clients), software (#459) and seals (#460) remove their rows again.
// lookups-online is phase L (PHASE_L_AREAS): phase B skips it; run.sh runs it after phase B, on a copy of the data from
// before phase B, against the fake upstream. signin-brake (#65 step 8) sends the failed sign-ins and reset requests that
// reach the brake, on users of its own, right before the last areas.
export const WRITE_AREAS = ['pages-data', 'reads', 'reports-data', 'reports-csv', 'reports-zones', 'inventory-data',
    'stock', 'kits', 'maintenance', 'people', 'modules', 'webhooks', 'apikeys', 'v1', 'scan', 'ntfy', 'notify', 'lookups',
    'lookups-online', 'settings-network', 'page-items', 'page-items-edge', 'page-import', 'units', 'asset-number', 'conditions', 'write-off', 'orders', 'services', 'software', 'seals', 'machines', 'page-stock', 'page-catalog', 'page-config',
    'page-clients', 'page-auth', 'signin-brake', 'page-users', 'admin', 'restore'];
export const PHASE_L_AREAS = ['lookups-online'];
// The areas of the direct run (run-direct.sh, #65 step 11): against an app without the reverse proxy in front, where the
// network tab of Settings has its forms; on a database of its own, so phase B skips them.
export const DIRECT_AREAS = ['settings-network'];

// phaseAreas(areas, only): the areas of one run. Without only: phase B, every area but those of phase L and of the
// direct run; with only (a list of area names, as record.mjs and live/writes.test.mjs get it): those areas. Fails on a name that is no area.
export function phaseAreas(areas, only) {
    if (!only?.length) return areas.filter(a => ![...PHASE_L_AREAS, ...DIRECT_AREAS].includes(a.area));
    const unknown = only.filter(name => !areas.some(a => a.area === name));
    if (unknown.length) throw new Error(`no write area ${unknown[0]} (WRITE_AREAS in lib/writes.mjs)`);
    return areas.filter(a => only.includes(a.area));
}

// The checks that mean a write ends a sign-in: such cases must be in one of the last areas (writes.test.mjs).
export const SESSION_ENDING = new Set(['role-changed', 'password-set', 'own-password', 'locked-out', 'restored', 'password-reset']);
export const LAST_AREAS = ['page-users', 'admin', 'restore'];

export const writesArea = area => `writes-${area}`;

// The unsafe /api routes phase B leaves out, as any request that gets through acts outside the database: phase A sends
// them only to the identities they refuse, or stops them before the effect (`partial` in cases/unsafe-admin.mjs).
export const NO_WRITE_CASE = {
    'POST /Clients': 'without ?handler=ImportCsv it answers 404 and changes nothing (cases/unsafe-pages-stock.mjs)',
    'POST /Clients/Index': 'the same page',
    'POST /Settings': 'without a handler of the page it only shows it (cases/unsafe-pages-settings.mjs)',
    'POST /Settings/Index': 'the same page',
    'POST /api/admin/restart': 'restarts the app (stops it under a service manager)',
};

// The page posts without a write case.
// Phase A records what they answer (cases/unsafe-pages-*.mjs).
Object.assign(NO_WRITE_CASE, {
    'POST /Reports': 'no route takes it, it writes nothing (routes-extra.json; phase A records the refusals)',
});

// The GET routes that write, which phase B must cover too.
export const WRITING_GETS = ['GET /api/scan/move/{requestId}'];

const dir = new URL('../', import.meta.url);

// loadWrites(): [{ area, cases }] in WRITE_AREAS order, each case with its defaults filled in. Fails on a file in
// writes/ that WRITE_AREAS does not name.
export async function loadWrites() {
    const files = readdirSync(new URL('writes/', dir)).filter(f => f.endsWith('.mjs')).map(f => f.slice(0, -4));
    const unknown = files.filter(f => !WRITE_AREAS.includes(f));
    if (unknown.length) throw new Error(`writes/${unknown[0]}.mjs is not in WRITE_AREAS (lib/writes.mjs)`);
    const areas = [];
    for (const area of WRITE_AREAS.filter(a => files.includes(a))) {
        const { default: cases, setUp } = await import(new URL(`writes/${area}.mjs`, dir));
        areas.push({ area, setUp, cases: cases.map(c => ({ method: 'POST', identity: 'admin', lang: 'en', ...c, after: [c.after ?? []].flat() })) });
    }
    return areas;
}

export const writeKey = c => `${c.name}|${c.identity}|${c.lang}`;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const byJson = (a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1);
const parse = text => {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
};
const keyRow = (rows, id) => rows.tables.ApiKeys?.find(r => r.Id === id);
const signsIn = (baseUrl, username, password) => signIn(baseUrl, username, password).then(() => true, () => false);

// The checks a case can ask for (verify), each run after the rows are read again, on the raw answer and rows:
// { res, before, after, baseUrl } -> { name: boolean }.
export const CHECKS = {
    // The new key of the answer is the one whose hash the server stored
    'apikey-new': ({ res, after }) => {
        const body = parse(res.text);
        return { keyHashMatches: !!body?.key && keyRow(after, body.id)?.KeyHash === keyHash(body.key) };
    },
    // The same for a rotated key, and the hash of the old key is kept for the grace time
    'apikey-rotated': ({ res, before, after }) => {
        const body = parse(res.text);
        const was = keyRow(before, body?.id), now = keyRow(after, body?.id);
        return {
            keyHashMatches: !!body?.key && now?.KeyHash === keyHash(body.key),
            previousKeyHashIsOldHash: !!was && now?.PreviousKeyHash === was.KeyHash,
        };
    },
    // The admin signs in with the new password and no longer with the old one
    'password-reset': async ({ baseUrl }) => ({
        newPasswordSignsIn: await signsIn(baseUrl, USERS.admin.username, W.newAdminPassword),
        oldPasswordRefused: !(await signsIn(baseUrl, USERS.admin.username, PASSWORD)),
    }),
    ...PAGE_CHECKS,
};

// One run of phase B: the ids the cases added so far (lib/write-ids.mjs).
export const newRun = () => new RunIds();

// The headers of a case as send takes them ({ name: value or [values] }): a list of [name, value] pairs is grouped by
// name, so a name given twice goes as two lines.
export function caseHeaders(headers) {
    if (!Array.isArray(headers)) return headers;
    const out = {};
    for (const [name, value] of headers) out[name] = name in out ? [out[name], value].flat() : value;
    return out;
}

// The number lexemes of a JSON text, in order, outside of its strings: "240.00" stays "240.00", "1E-05" stays "1E-05".
export function numberLexemes(text) {
    const out = [];
    for (const m of String(text).matchAll(/"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g))
        if (m[0][0] !== '"') out.push(m[0]);
    return out;
}

// The way a case is sent: as a shared identity (identities.mjs), or with a jar of its own, signed in as a user of
// lib/page-fixtures.mjs or new (anonymous), which runWrite keeps for the checks.
async function senderOf(who, c, baseUrl) {
    const user = PAGE_USERS.includes(c.identity) ? c.identity : DATA_USERS[c.identity];
    if (user || c.identity === 'anonymous') {
        const jar = user ? await signIn(baseUrl, user) : new Jar();
        return { jar, send: request => sendWithToken(baseUrl, jar, {}, request) };
    }
    return { jar: null, send: request => who.request(c.identity, request) };
}

// The raw diff without the columns of ignore; a changed row with nothing else left is dropped.
function dropColumns(diff, ignore = {}) {
    for (const [table, columns] of Object.entries(ignore)) {
        const t = diff[table];
        if (!t) continue;
        const strip = row => Object.fromEntries(Object.entries(row).filter(([column]) => !columns.includes(column)));
        for (const part of ['added', 'removed']) if (t[part]) t[part] = t[part].map(strip);
        if (t.changed) t.changed = t.changed.map(strip).filter(row => Object.values(row).some(Array.isArray));
        if (!t.changed?.length) delete t.changed;
        if (!Object.keys(t).length) delete diff[table];
    }
    return diff;
}

const settingOf = (rows, key) => rows.tables.AppSettings?.find(r => r.Key === key)?.Value;

// putBack(restores): runs every restore of a case, the last one set first, also when one of them fails, and then
// throws the first failure, so that one failed restore leaves no other setting of the case in place.
function putBack(restores) {
    const failures = [];
    for (const restore of [...restores].reverse()) {
        try {
            restore();
        } catch (error) {
            failures.push(error);
        }
    }
    if (failures.length) throw failures[0];
}

const sentRecord = ({ deliveries, pushes }) => ({
    deliveries: deliveries.map(d => recordDelivery(d, W.webhookSecret)).sort(byJson),
    pushes: pushes.map(p => recordPush(p, N.ntfy.token)).sort(byJson),
});
const anySent = sent => !!(sent?.deliveries.length || sent?.pushes.length);

// keepSent(record, c, sent, late): adds what the receiver got to the record of case c. The deliveries and pushes taken
// after the request (sent) are kept where the case counts them (webhook, push), and in any case where one came: a case
// that counts none has neither field unless something was sent, so a stray one changes its record. What came before
// the request (late: after the case before was recorded) is kept as late: { deliveries, pushes }.
export function keepSent(record, c, sent, late) {
    const got = sent && sentRecord(sent);
    if (c.webhook !== undefined || sent?.deliveries.length) record.deliveries = got.deliveries;
    if (c.push !== undefined || sent?.pushes.length) record.pushes = got.pushes;
    if (anySent(late)) record.late = sentRecord(late);
    return record;
}

// rowAdded(dataDir, table, before, timeout): waits until the table has a row that is not in the rows of before.
async function rowAdded(dataDir, table, before, timeout = WAIT_MS) {
    const end = Date.now() + timeout, had = new Set((before.tables[table] ?? []).map(row => row.Id));
    while (!(readRows(dbFile(dataDir), { signIns: true }).tables[table] ?? []).some(row => !had.has(row.Id))) {
        if (Date.now() > end) throw new Error(`no row was added to ${table} within ${timeout} ms`);
        await sleep(50);
    }
}

// queueDrained(dataDir, timeout): waits until Node's sender (#65 step 6) has fanned out every queued message (its mark
// notify.expanded-to has reached the newest Notifications row) and no delivery is due or being sent, so that whatever
// a case made the server send has reached the receiver and its status is written (the sender writes the status of a
// webhook delivery with its result). Due as the sender sees it: a row of a target that is paused, or down until a
// later retryAt (NodeState notify.targets), waits for its target; all mail is one target, mail:server. Throws after timeout ms. Without the queue tables
// (an older server) it returns.
export async function queueDrained(dataDir, timeout = WAIT_MS) {
    const end = Date.now() + timeout;
    for (;;) {
        const db = openAppDb(dbFile(dataDir), { readOnly: true });
        let left;
        try {
            if (!tablesOf(db).includes('NotificationDeliveries')) return;
            const now = Date.now();
            const targets = JSON.parse(db.prepare("SELECT Value FROM NodeState WHERE Key = 'notify.targets'").get()?.Value ?? '{}');
            const waits = (t) => t?.state === 'paused' || (t?.state === 'down' && t.retryAt > now);
            left = db.prepare(`SELECT (SELECT coalesce(max(Id), 0) FROM Notifications)
                    > coalesce((SELECT CAST(Value AS INTEGER) FROM NodeState WHERE Key = 'notify.expanded-to'), 0) AS behind,
                (SELECT count(*) FROM NotificationDeliveries WHERE State = 'sending') AS sending`).get();
            left.due = db.prepare("SELECT Channel, Target FROM NotificationDeliveries WHERE State = 'pending' AND NextAt <= ?").all(now)
                .filter((r) => !waits(targets[r.Channel === 'mail' ? 'mail:server' : `${r.Channel}:${r.Target}`])).length;
        } finally {
            db.close();
        }
        if (!left.behind && !left.sending && !left.due) return;
        if (Date.now() > end) throw new Error(`the notification queue did not drain within ${timeout} ms: ${JSON.stringify(left)}`);
        await sleep(50);
    }
}

// leftAfterRun(receiver, upstream): what reaches the receiver, and the fake upstream of phase L when given, after the
// last case of a run, after a quiet time of 1.5 seconds: { deliveries, pushes } as recorded and { upstream } with the
// requests, or null when nothing came. The runners fail on anything.
export async function leftAfterRun(receiver, upstream) {
    receiver.mark();
    await receiver.settle({ quiet: 1500 });
    const left = receiver.take();
    const asked = upstream?.take() ?? [];
    if (!anySent(left) && !asked.length) return null;
    return { ...(anySent(left) ? sentRecord(left) : {}), ...(asked.length ? { upstream: recordUpstream(asked) } : {}) };
}

// runWrite(who, c, { dataDir, receiver, run, baseUrl, upstream, audit }): sends the write case and returns its record
// { answer, db[, numbers][, upstream][, shown][, deliveries][, pushes][, late][, checks] }; upstream (phase L, the fake
// upstream of lib/upstream.mjs) adds the requests the case made the server send there. The rows are read before the
// request and after it (and after the webhooks and pushes it sends, and after a module switched off, ntfy set up or an endpoint pointed for it is
// put back), so the diff holds what the request wrote and nothing else: the harness signs in (the case's own jar,
// watch, the checks) only before the first read or after the second, so no sign-in of its own is in a record. run
// (newRun()) collects the rows each case added, for the relative ids and the cases after it. audit (an AuditCover of
// lib/audit-cover.mjs; not while recording) also compares them with the entries of the audit history: `untold`, [] when nothing is missing.
export async function runWrite(who, c, { dataDir, receiver, run, baseUrl, upstream, audit }) {
    const { method, lang, owner, statusOnly, text, type } = c;
    const headers = caseHeaders(c.headers);
    const path = run.resolve(c.path);
    const json = run.resolveJson(typeof c.json === 'function' ? c.json({ hook: receiver?.url }) : c.json);
    const form = c.form && Object.fromEntries(Object.entries(c.form).map(([k, v]) => [k, typeof v === 'string' ? run.resolve(v) : v]));
    const { jar, send } = await senderOf(who, c, baseUrl);
    const watch = c.watch ? await signIn(baseUrl, c.user) : null;
    // After the sign-ins, so that a backup made here has the database as the request finds it
    const files = typeof c.files === 'function' ? c.files({ dataDir }) : c.files;
    const jarUnrenewed = c.renew ? copyJar(jar) : null;
    if (c.renew) await renewSignIn(baseUrl, dataDir, jar, c.identity);
    const jarBefore = jar && copyJar(jar);
    // The sign-ins above queue the login push: sent (or not) before this case switches anything on
    await queueDrained(dataDir);
    // What reached the receiver after the case before was recorded (a late push or delivery of it): kept as `late`
    const late = receiver?.take();
    // A request that reached the upstream between two cases would be in no record
    const stray = upstream?.take() ?? [];
    if (stray.length) throw new Error(`the upstream got requests before ${c.name}: ${JSON.stringify(recordUpstream(stray))}`);
    const before = readRows(dbFile(dataDir), { signIns: true }), end = audit?.end(dbFile(dataDir));
    const restores = [];
    let res, shown, sent, asked, heads;
    try {
        if (c.moduleOff) restores.push(switchOff(dataDir, c.moduleOff));
        if (c.ntfy) restores.push(ntfyOn(dataDir, { server: receiver.base, ...N.ntfy }));
        if (c.pointHook !== undefined) restores.push(pointHook(dataDir, c.pointHook, receiver.url));
        if (c.setting) restores.push(putSettings(dataDir, c.setting));
        res = await send({ method, path, lang, form, json, files, owner, text, type, bytes: c.bytes, ...(headers ? { headers, raw: true } : {}) });
        if (c.show) {
            const target = res.headers.get('location') ?? '';
            shown = htmlDigest((await send({ path: target.startsWith(`${c.show}?`) ? target : c.show, lang })).text, { dataDir }).alerts;
        }
        if (c.keepHeaders) heads = await answerHeaders(res, h => sendPlain(baseUrl, { path, lang, headers: h, jar: new Jar() }));
        if (c.webhook !== undefined || c.push !== undefined) {
            // Counted from the answer; with nothing expected a full second, so that a late one is still caught
            const webhook = c.webhook ?? 0, push = c.push ?? 0;
            receiver.mark();
            await receiver.settle({ webhook, push, quiet: webhook || push ? 500 : 1500 });
        }
        if (c.adds) await rowAdded(dataDir, c.adds, before);
        // Every case: what it queued is sent (and the status of a delivery written) before its module, ntfy or endpoint
        // is put back, and before the next case can switch one on
        await queueDrained(dataDir);
        // Taken in every case: what a case does not count is kept too (keepSent), so that it shows
        sent = receiver?.take();
        if (upstream) asked = recordUpstream(upstream.take());
    } finally {
        putBack(restores);
    }
    const after = readRows(dbFile(dataDir), { signIns: true });
    closeGaps(dbFile(dataDir), before, after);
    const untold = audit?.look(c, dbFile(dataDir), end, before, after);
    const raw = dropColumns(diffRows(before, after), c.ignore);
    const fresh = newIds(before, raw);
    const label = run.labeler(fresh);
    const tables = new Set(Object.keys(after.tables));
    const record = {
        answer: relabelAnswer(caseRecord(res, c, statusOnly ? { dataDir, statusOnly } : { dataDir }), label, tables,
            c.idTable ?? answerTable(raw)),
        db: relabelDiff(maskDiff(raw, { dataDir, today: todays() }), label, tables),
    };
    run.remember(c.name, fresh);
    if (untold) record.untold = untold;
    if (c.exactNumbers) record.numbers = numberLexemes(res.text);
    if (heads) record.headers = heads;
    if (c.times) record.times = utcTimes(res.text, UTC_TIMES);
    if (asked) record.upstream = asked;
    if (shown) record.shown = shown;
    keepSent(record, c, sent, late);
    if (c.verify || c.secrets) {
        record.checks = c.verify ? await CHECKS[c.verify]({ res, before, after, baseUrl, jar, jarBefore, jarUnrenewed, watch, c, dataDir }) : {};
        if (c.secrets)
            record.checks.secretsSaved = Object.fromEntries(Object.entries(c.secrets).map(([key, v]) => [key, settingOf(after, key) === v]));
    }
    return record;
}
