// The rows of the database, for the two checks of a contract run that look at what was written:
//   - db-writes.mjs: phase A must write nothing (every row before and after, compared as lines)
//   - phase B (lib/writes.mjs): what each allowed write added, changed and removed, as a masked diff per table
// The database is always opened read-only, so the server can keep running.
//
// Left out everywhere, as it changes on every run without any case writing data:
//   - ApiKeys.LastUsedAt: a request with the API key sets it once it passed the module check, at most once a minute
//     (Node's key check, server/src/modules/public-api/check.ts)
//   - the tables Sessions and NodeState (the server-side sign-ins of step 5 of #65, empty until step 5c): every sign-in
//     of the harness adds a row and every sign-out ends one, so the checks of the cases (signs in, sign-in ended) stand
//     for them; NodeState holds Node's own facts about them
//   - the table NotificationDeliveries (step 6 of #65): the send state of each push and webhook delivery, which changes
//     with timing; what was sent is recorded from the receiver instead (deliveries, pushes in lib/writes.mjs)
//   - the tables of the audit history, AuditEntries, AuditValues and AuditCuts (#236): a line follows from the rows that are
//     compared here, or tells of an action that changes none, as an export
//   - the tables of the full-text search (#237) and those SQLite keeps behind them: made from the rows that are compared here
//   - Notifications.CreatedAt: the time a message was queued
// Tables that do not exist (an older database) are simply not read.
// Left out by db-writes.mjs only (phase A), as the sign-in of the four users at the start of a run sets and writes them:
//   - Users.LastLoginAt, the ActivityLogs rows with the action "Login" and the Notifications rows of the login push
//     (notice/login, queued with the sign-in from #65 step 6c), and the id counters of both tables (db-writes.mjs)
// Phase B reads them too (signIns), as a write may sign in (the sign-in page, the own new password); its harness signs
// in only before it reads the rows of a case or after it read them again (lib/writes.mjs).
import { createHash } from 'node:crypto';
import { readKeyFile } from '../../../server/src/db/licence-key-file.ts';
import { opened } from '../../../server/src/stock/licence-key.ts';
import { countersOf, dbFile, keyOf, openAppDb, tablesOf } from './app-db.mjs';
import { maskText } from './mask.mjs';
import { API_KEY, SEED_TIME, SEED_TIME_LATER } from './fixtures.mjs';
import { W } from './write-fixtures.mjs';

export const IGNORED = { ApiKeys: ['LastUsedAt'], Notifications: ['CreatedAt'] };
export const IGNORED_TABLES = ['Sessions', 'NodeState', 'NotificationDeliveries', 'AuditEntries', 'AuditValues', 'AuditCuts'];
/** SearchItems, SearchCheckouts, SearchLog, SearchState, SearchQueue and SearchItems_data and so on. */
const SEARCH = /^Search[A-Z]/;
const SIGN_IN_COLUMNS = { Users: ['LastLoginAt'] };
export const signInRow = (table, row) => (table === 'ActivityLogs' && row.Action === 'Login')
    || (table === 'Notifications' && row.Kind === 'notice' && row.Name === 'login');

export { dbFile };

// readRows(file[, { signIns }]): { tables: { name: [row] }, keys: { name: [primary key columns] },
// sequence: { name: seq }, top: { name: highest Id } } with the ignored columns left out, and without signIns: true
// also the sign-in rows and columns (top counts them too). Rows are plain objects in the order of their primary key.
export function readRows(file, { signIns = false } = {}) {
    const db = openAppDb(file, { readOnly: true });
    try {
        const names = tablesOf(db).filter(name => !IGNORED_TABLES.includes(name) && !SEARCH.test(name));
        const tables = {}, keys = {}, sequence = {}, top = {};
        for (const name of names) {
            keys[name] = keyOf(db, name);
            const order = keys[name].length ? ` ORDER BY ${keys[name].map(k => `"${k}"`).join(', ')}` : '';
            const all = db.prepare(`SELECT * FROM "${name}"${order}`).all();
            if (keys[name].join() === 'Id') top[name] = all.at(-1)?.Id ?? 0;
            tables[name] = all
                .filter(row => signIns || !signInRow(name, row))
                .map(row => {
                    const plain = { ...row };
                    const left = [...(IGNORED[name] ?? []), ...(signIns ? [] : SIGN_IN_COLUMNS[name] ?? [])];
                    for (const column of left) delete plain[column];
                    return plain;
                });
        }
        for (const [name, last] of Object.entries(countersOf(db))) if (!IGNORED_TABLES.includes(name) && !SEARCH.test(name)) sequence[name] = last;
        return { tables, keys, sequence, top };
    } finally {
        db.close();
    }
}

const keyText = (row, cols) => JSON.stringify(cols.length ? cols.map(c => row[c]) : row);
const compareKeys = (a, b) => {
    const x = JSON.parse(a), y = JSON.parse(b);
    for (let i = 0; i < Math.min(x.length, y.length); i++)
        if (x[i] !== y[i]) return typeof x[i] === 'number' && typeof y[i] === 'number' ? x[i] - y[i] : String(x[i]) < String(y[i]) ? -1 : 1;
    return 0;
};

// Columns a changed row keeps although they did not change, so that the record says which row it is: a setting is
// known by its key, not by its id.
const CONTEXT = { AppSettings: ['Key'] };

// diffRows(before, after): the raw difference of two readRows results, per table that changed:
// { table: { added: [row], changed: [{ ...key columns, column: [before, after] }], removed: [row] } }, each list in
// the order of the primary key; a changed row also keeps its CONTEXT columns. A table without a primary key compares
// whole rows (added or removed only).
export function diffRows(before, after) {
    const out = {};
    const names = [...new Set([...Object.keys(before.tables), ...Object.keys(after.tables)])].sort();
    for (const name of names) {
        const cols = after.keys[name] ?? before.keys[name] ?? [];
        const was = new Map((before.tables[name] ?? []).map(r => [keyText(r, cols), r]));
        const now = new Map((after.tables[name] ?? []).map(r => [keyText(r, cols), r]));
        const keys = [...new Set([...was.keys(), ...now.keys()])].sort(cols.length ? compareKeys : undefined);
        const added = [], changed = [], removed = [];
        for (const k of keys) {
            const a = was.get(k), b = now.get(k);
            if (!a) { added.push(b); continue; }
            if (!b) { removed.push(a); continue; }
            const columns = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(c => a[c] !== b[c]);
            if (!columns.length) continue;
            const row = Object.fromEntries([...cols, ...(CONTEXT[name] ?? [])].map(c => [c, b[c]]));
            for (const c of columns) row[c] = [a[c] ?? null, b[c] ?? null];
            changed.push(row);
        }
        const table = {};
        if (added.length) table.added = added;
        if (changed.length) table.changed = changed;
        if (removed.length) table.removed = removed;
        if (Object.keys(table).length) out[name] = table;
    }
    return out;
}

// The days a run may call "today": in UTC, in the zone of the machine and in the app's zone (the seed fixes
// Europe/Berlin), as a date of the server may be any of them.
export function todays(now = new Date()) {
    const day = zone => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
        .format(now);
    return new Set([day('UTC'), day(undefined), day('Europe/Berlin')]);
}

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?$/;
const MIDNIGHT = /^\d{4}-\d{2}-\d{2}[ T]00:00(?::00)?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const KEPT_TIMES = new Set([SEED_TIME, SEED_TIME_LATER]);

// Columns whose value is new on every run and is not caught by the rules for text: the password hash (base64 with a
// random salt) and the visible prefix of a generated API key ("inv_" and four random characters); also the time of the
// last sign-in, which is always the server's, even where it looks like a fixed time of the seed (null stays), and the next
// check of software and licences, which is counted from today once one is marked as done; the days the cases send stay. The
// prefixes and the hashes of the seeded keys are fixed, so they stay (the hash as the app stores it: SHA-256 of the
// key, lower-case hex). Whether a new key and its stored hash belong together is checked before masking (checks in
// lib/writes.mjs).
const MASKED_COLUMNS = { Users: { PasswordHash: '<hash>', LastLoginAt: '<ts>' }, ApiKeys: { Prefix: '<prefix>' }, SoftwareEntries: { NextCheckOn: '<next check>' } };
const SEEDED_KEYS = [API_KEY, ...Object.keys(W.apiKey).map(W.apiKeyOf)];
export const keyHash = key => createHash('sha256').update(key, 'utf8').digest('hex');
const SEEDED_HASHES = new Set(SEEDED_KEYS.map(keyHash));
const KEPT = {
    ApiKeys: { Prefix: new Set(SEEDED_KEYS.map(k => k.slice(0, 8))), KeyHash: SEEDED_HASHES, PreviousKeyHash: SEEDED_HASHES },
    SoftwareEntries: { NextCheckOn: new Set(['2099-01-01', '2099-01-31']) },
};

// maskDbValue(table, column, value, { today, dataDir }): a value of a row as it is recorded. Timestamps the server
// writes become "<ts>" (the seed's fixed ones and plain midnight dates stay), a date of today "<today>", other text is
// masked like an answer (GUIDs, long hex such as hashes and security stamps, API keys, the server's address).
// Numbers and null stay, and so do the prefixes and hashes of the seeded API keys. A licence key is another text each time
// it is encrypted: recorded is what comes out again with the licence.key of the data folder, and one that is stored in
// another way stays as it is, so that no record can fit.
export function maskDbValue(table, column, value, { today = todays(), dataDir } = {}) {
    if (typeof value !== 'string' || KEPT[table]?.[column]?.has(value)) return value;
    if (table === 'SoftwareEntries' && column === 'LicenceKey') {
        const file = readKeyFile(dataDir), found = file === null ? {} : opened(value, file);
        return 'key' in found ? `<encrypted ${found.key}>` : value;
    }
    const fixed = MASKED_COLUMNS[table]?.[column];
    if (fixed) return fixed;
    if (TIMESTAMP.test(value)) return KEPT_TIMES.has(value) || MIDNIGHT.test(value) ? value : '<ts>';
    if (DATE.test(value)) return today.has(value) ? '<today>' : value;
    return maskText(value, { dataDir });
}

// The settings that hold a secret (a token, a key, a password): their value is recorded as "<secret>" (null stays).
// Whether the value the form sent was stored is checked before masking (secrets in lib/writes.mjs).
export const SECRET_SETTINGS = new Set(['ntfy.token', 'module.email.smtpPassword', 'https.cert.password']);
const secret = (table, r, column) => table === 'AppSettings' && column === 'Value' && SECRET_SETTINGS.has(r.Key);

// maskDiff(diff, options): a diffRows result with every value masked (maskDbValue). Numbers, and so the ids, stay;
// phase B replaces the ids of new rows afterwards (lib/write-ids.mjs).
export function maskDiff(diff, options = {}) {
    const today = options.today ?? todays();
    const value = (table, r, column, v) => secret(table, r, column) && v !== null ? '<secret>'
        : maskDbValue(table, column, v, { ...options, today });
    const row = (table, r) => Object.fromEntries(Object.entries(r).map(([c, v]) => [c, value(table, r, c, v)]));
    const out = {};
    for (const [table, { added, changed, removed }] of Object.entries(diff)) {
        const t = {};
        if (added) t.added = added.map(r => row(table, r));
        if (changed) t.changed = changed.map(r => Object.fromEntries(Object.entries(r)
            .map(([c, v]) => [c, Array.isArray(v) ? v.map(x => value(table, r, c, x)) : value(table, r, c, v)])));
        if (removed) t.removed = removed.map(r => row(table, r));
        out[table] = t;
    }
    return out;
}
