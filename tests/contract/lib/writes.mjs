// Phase B of the contract test: the allowed writes of the unsafe /api routes, after phase A in the same run. A file
// writes/<area>.mjs exports a list of write cases; each is sent once, in the fixed order of WRITE_AREAS and of its file,
// on rows of its own (lib/write-fixtures.mjs, added by `seed-contract.mjs <data dir> writes` before phase B). For each
// the record keeps the answer (masked like phase A) and the database effect: the rows added, changed and removed, per
// table, masked (lib/db-rows.mjs), with the ids of new rows relative to the case (lib/write-ids.mjs). The records are in
// expected/writes-<area>.json, keyed "case|identity|lang".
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
//   webhook     the number of webhook deliveries the request makes the server send to the receiver (0 for none): the
//               run waits for them, and for none after them, and keeps them (deliveries) as well as the status the
//               server writes after each
//   statusOnly  as in phase A
//   after       the name (or a list of names) of earlier cases of the same area this one needs
//   cleanup     sent even when skipped for its after (not compared then), as it removes what the cases before created
//   idTable     the table an "id" in the answer stands for, when the case adds rows to more than one (lib/write-ids.mjs)
//   verify      a check of CHECKS below, recorded as `checks`: whether what masking hides works (a new API key and its
//               stored hash, a reset password)
import { readdirSync } from 'node:fs';
import { answerDigest } from './digest.mjs';
import { dbFile, diffRows, keyHash, maskDiff, readRows, todays } from './db-rows.mjs';
import { recordDelivery } from './receiver.mjs';
import { switchOff } from './modules.mjs';
import { signIn } from './identities.mjs';
import { PASSWORD, USERS } from './fixtures.mjs';
import { RunIds, answerTable, newIds, relabelAnswer, relabelDiff } from './write-ids.mjs';
import { W } from './write-fixtures.mjs';

// The run order. Cases that end a sign-in (the reset of the admin password) are in the last area.
export const WRITE_AREAS = ['stock', 'kits', 'maintenance', 'people', 'modules', 'webhooks', 'apikeys', 'v1', 'scan',
    'lookups', 'admin'];

export const writesArea = area => `writes-${area}`;

// The unsafe /api routes phase B leaves out, as any request that gets through acts outside the database: phase A sends
// them only to the identities they refuse, or stops them before the effect (`partial` in cases/unsafe-admin.mjs).
export const NO_WRITE_CASE = {
    'POST /api/admin/restart': 'restarts the app (stops it under a service manager)',
    'POST /api/ntfy/test': 'sends a test push to the ntfy server',
    'POST /api/updates/check': 'asks the update server online',
    'POST /api/usage/report': 'sends the usage report',
    'POST /api/tunnel/start-quick': 'starts a tunnel',
    'POST /api/tunnel/start-named': 'starts a tunnel',
    'POST /api/tunnel/start-localtunnel': 'starts a tunnel',
    'POST /api/tunnel/start-serveo': 'starts a tunnel',
    'POST /api/tunnel/stop': 'stops the tunnel process',
    'POST /api/tunnel/generate-serveo-key': 'makes an SSH key in the data folder',
    'POST /api/tunnel/regenerate-serveo-key': 'replaces the SSH key in the data folder',
};

// The GET routes that write, which phase B must cover too.
export const WRITING_GETS = ['GET /api/barcode-lookup', 'GET /api/sds/lookup', 'GET /api/scan/move/{requestId}'];

const dir = new URL('../', import.meta.url);

// loadWrites(): [{ area, cases }] in WRITE_AREAS order, each case with its defaults filled in. Fails on a file in
// writes/ that WRITE_AREAS does not name.
export async function loadWrites() {
    const files = readdirSync(new URL('writes/', dir)).filter(f => f.endsWith('.mjs')).map(f => f.slice(0, -4));
    const unknown = files.filter(f => !WRITE_AREAS.includes(f));
    if (unknown.length) throw new Error(`writes/${unknown[0]}.mjs is not in WRITE_AREAS (lib/writes.mjs)`);
    const areas = [];
    for (const area of WRITE_AREAS.filter(a => files.includes(a))) {
        const cases = (await import(new URL(`writes/${area}.mjs`, dir))).default;
        areas.push({ area, cases: cases.map(c => ({ method: 'POST', identity: 'admin', lang: 'en', ...c, after: [c.after ?? []].flat() })) });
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
};

// One run of phase B: the ids the cases added so far (lib/write-ids.mjs).
export const newRun = () => new RunIds();

// runWrite(who, c, { dataDir, receiver, run, baseUrl }): sends the write case and returns its record
// { answer, db[, deliveries][, checks] }. The rows are read before the request and after it (and after the webhooks
// it sends, and after a module switched off for it is back on), so the diff holds what the request wrote and nothing
// else. run (newRun()) collects the rows each case added, for the relative ids and the cases after it.
export async function runWrite(who, c, { dataDir, receiver, run, baseUrl }) {
    const { method, identity, lang, form, owner, statusOnly } = c;
    const path = run.resolve(c.path);
    const json = typeof c.json === 'function' ? c.json({ hook: receiver?.url }) : c.json;
    receiver?.take();
    const before = readRows(dbFile(dataDir));
    const restore = c.moduleOff ? switchOff(dataDir, c.moduleOff) : null;
    let res;
    try {
        res = await who.request(identity, { method, path, lang, form, json, owner });
        if (c.webhook !== undefined) {
            // Counted from the answer; with no delivery expected a full second, so that a late one is still caught
            receiver.mark();
            await receiver.settle({ min: c.webhook, quiet: c.webhook ? 500 : 1500, timeout: 8000 });
            // The status of each delivery is written after the receiver answered
            await sleep(500);
        }
    } finally {
        restore?.();
    }
    const after = readRows(dbFile(dataDir));
    const raw = diffRows(before, after);
    const fresh = newIds(before, raw);
    const label = run.labeler(fresh);
    const tables = new Set(Object.keys(after.tables));
    const record = {
        answer: relabelAnswer(answerDigest(res, statusOnly ? { dataDir, statusOnly } : { dataDir }), label, tables,
            c.idTable ?? answerTable(raw)),
        db: relabelDiff(maskDiff(raw, { dataDir, today: todays() }), label, tables),
    };
    run.remember(c.name, fresh);
    if (c.webhook !== undefined) record.deliveries = receiver.take().map(d => recordDelivery(d, W.webhookSecret)).sort(byJson);
    if (c.verify) record.checks = await CHECKS[c.verify]({ res, before, after, baseUrl });
    return record;
}
