// The proof that no route writes past the audit history (#236), run by AUDIT=1 tests/contract/run.sh with the history switched
// on: for each write case every row that changed in a recorded table (server/src/audit/tables.ts) must be in an entry of that
// request, with the table, its key, every changed column with its value, and whoever sent the request. The rows are compared
// from outside (lib/db-rows.mjs), so a write that slips past the recorder shows whatever way it took.
//
// No entry is asked for these changes, and for no other:
//   - a column the list leaves out (skip), and a row in which only such columns changed
//   - the next number of a template, when the request gave an item, a client or a client's machine a number
//   - the link of a checkout to a client or a client's machine that the request deleted; the entry of the deleted one must count it
//   - a safety data sheet that was fetched again and says the same
// Not compared are only the name of a borrower or user (PERSON) and the values of a deleted client, client's machine or account
// (ERASED), as they may be left out; the row must be there. What must not be stored must not be told: a secret, a setting not known
// to be harmless (server/src/audit/setting-values.ts), a note with the name of a client, and of an address all behind the host.
//
// Also checked is audit-routes.json, which says of each route that writes or hands out data what the history has of it: a route
// with "rows" must have told a changed row (it may add events too), one with "event" an event and never a changed row, and one
// with "none" or that is not in the list must not have added anything. A route with "rows" or "event" that no case sends is a
// fault, unless TOLD_ELSEWHERE names the test that proves it.
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { shownAs } from '../../../server/src/audit/setting-values.ts';
import { TABLES } from '../../../server/src/audit/tables.ts';
import { loadRoutes, matchCase, routeIndex } from './cases.mjs';
import { DATA_USERS } from './data-fixtures.mjs';
import { diffRows, keyHash } from './db-rows.mjs';
import { API_KEY, USERS } from './fixtures.mjs';

/** The routes and what the history has of them; server/test/audit-routes.test.ts keeps the list complete. */
export const AUDIT_ROUTES = JSON.parse(readFileSync(new URL('../audit-routes.json', import.meta.url), 'utf8'));

/** The routes that no case of this run brings as far as an entry, and the test that does. */
export const TOLD_ELSEWHERE = {
    'GET /Reports?handler=ExportAuditCsv': 'only phase A sends it, while the history is off: server/test/audit-events.test.ts',
    'GET /Settings?handler=DownloadBackup': 'only phase A sends it, which this run leaves out: server/test/audit-events.test.ts',
    'POST /Auth/Setup': 'refused once there is an account: server/test/audit-events-signin.test.ts',
    'POST /api/admin/restart': 'restarts the app: server/test/audit-events.test.ts',
    'POST /api/mail/test': 'needs a mail server that answers: server/test/audit-events.test.ts',
};
const RESTORE = 'POST /Settings?handler=RestoreBackup';

const PERSON = new Set(['without-client', 'own-booking']);
/** Rows of which only that they were deleted must be told: the values of a deleted person go (server/src/audit/erase.ts). */
const ERASED = new Set(['Clients', 'ClientMachines', 'Users']);
const NUMBERED = { InventoryItems: 'SKU', Clients: 'Number', ClientMachines: 'Number' };
const LINKS = { ClientId: ['Clients', 'Client'], InstalledInClientMachineId: ['ClientMachines', 'ClientMachine'] };
const SHEETS = 'SafetyDataSheets';

const query = (file, sql, ...values) => {
    const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
    try {
        return db.prepare(sql).all(...values);
    } finally {
        db.close();
    }
};

/**
 * A page of this run as the records have it, which are made with the history off: its key in the values of the page
 * (window.modules) is turned, the way to its report is taken out of the two lists of the reports, and the tab "History" with its
 * script out of the item window. Whatever else the module changes shows as a difference.
 */
export const asRecorded = text => text.replace(/(<script\b[^>]* id="app-config"[^>]*>[^<]*"modules":\{[^{}<]*"audit":)true(?=[,}])/, '$1false')
    .replace(/\n {4}<option value="\/Reports\?tab=audit">[^<]*<\/option>/, '')
    .replace(/\n {4}<a href="\/Reports\?tab=audit" class="nav-link il-line"><i class="bi bi-shield-check" aria-hidden="true"><\/i><span>[^<]*<\/span><\/a>/, '')
    .replace(/\n {16}<li class="nav-item" role="presentation">\n {18}<button class="nav-link" id="view-tab-audit-btn"[^>]*>[^<]*<\/button>\n {16}<\/li>/, '')
    .replace(/\n\n {16}<div class="tab-pane fade" id="view-pane-audit"[^>]*>[\s\S]*?\n {16}<\/div>/, '')
    .replace(/<script src="\/js\/item-audit\.js(?:\?v=[\w-]+)?"><\/script>\n {4}/, '');

// historyEnd(file): the number of the last entry, 0 for an empty history. entriesSince(file, end): the entries after it, their values read.
export const historyEnd = file => query(file, 'SELECT coalesce(max(Id), 0) AS id FROM AuditEntries')[0].id;
export const entriesSince = (file, end) => query(file, `SELECT e.*, v.Data FROM AuditEntries AS e LEFT JOIN AuditValues AS v ON v.EntryId = e.Id
    WHERE e.Id > ? ORDER BY e.Id`, end).map(({ Data, ...entry }) => ({ ...entry, data: Data === null ? null : JSON.parse(Data) }));

// authorOf(c, rows): whom the entries of a write case must name, from the rows before it: { UserId, Username, Origin, ApiKeyId }.
export function authorOf(c, rows) {
    const nobody = { UserId: null, Username: null, Origin: 'page', ApiKeyId: null };
    const sent = Object.fromEntries(Array.isArray(c.headers) ? c.headers : Object.entries(c.headers ?? {}));
    const key = c.identity === 'apikey' ? API_KEY : sent['X-Api-Key'] ?? sent.Authorization?.replace(/^bearer /i, '');
    if (key !== undefined) {
        const hash = keyHash(key.trim()), row = rows.tables.ApiKeys?.find(r => r.KeyHash === hash || r.PreviousKeyHash === hash);
        return { ...nobody, Origin: 'api', ApiKeyId: row?.Id ?? null };
    }
    if (c.identity === 'tray') return { ...nobody, Origin: 'cli' };
    if (c.identity === 'anonymous') return nobody;
    const user = rows.tables.Users.find(r => r.Username === (USERS[c.identity]?.username ?? DATA_USERS[c.identity] ?? c.identity));
    if (!user) throw new Error(`${c.name}: no user ${c.identity}`);
    return { ...nobody, UserId: user.Id, Username: user.Username };
}

const isEmpty = value => value === null || value === undefined || value === '';

/** The rows of sheets that were replaced by one that differs only in its Id and the time it was fetched. */
function renewedSheets({ [SHEETS]: sheets = {} }) {
    const says = ({ Id, FetchedAt, ...rest }) => JSON.stringify(rest);
    const removed = [...(sheets.removed ?? [])], renewed = new Set();
    for (const row of sheets.added ?? []) {
        const at = removed.findIndex(old => says(old) === says(row));
        if (at >= 0) renewed.add(row).add(removed.splice(at, 1)[0]);
    }
    return renewed;
}

/** A number was given to an item, a client or a client's machine. */
const gaveNumber = diff => Object.entries(NUMBERED).some(([table, column]) => [
    ...(diff[table]?.added ?? []).map(row => row[column]), ...(diff[table]?.changed ?? []).map(row => row[column]?.[1]),
].some(value => !isEmpty(value)));

/** Whether an entry's value is this one of the database. A long text is cut, the Id of another row has its name beside it. */
function says(told, value) {
    if (told === null || typeof told !== 'object') return told === value;
    if ('cut' in told) return typeof value === 'string' && value.length === told.length && value.startsWith(told.cut);
    return told.id === value;
}

/** Whether a row tells this value for one side of a change. Only a row that came or went has no other side: it was empty there. */
const tells = (row, side, column, value) => (row[side] ? column in row[side] && says(row[side][column], value) : value === null);

/** Scheme, host and port; null when it is no address */
function addressOf(value) {
    const url = typeof value === 'string' ? URL.parse(value) : null;
    return url?.host ? `${url.protocol}//${url.host}` : null;
}

/** Whether the note of a row with a client holds the name of whoever used it. */
const namesClient = (notes, { ClientId, UsedBy }) => [ClientId].flat().some(id => !isEmpty(id))
    && [UsedBy].flat().some(name => !isEmpty(name) && notes.some(note => String(note ?? '').includes(name)));

/** The old and the new value an entry must have for a column of this row; null when it must only say that it changed. */
function mustTell(how, values, row) {
    const shown = how === 'secret' ? 'hidden' : how.only === 'address' ? 'address' : how.only === 'known-key' ? shownAs(row.Key) : 'value';
    if (shown === 'hidden' || (how.only === 'without-name' && namesClient(values, row))) return null;
    if (shown === 'value') return values;
    const hosts = values.map(addressOf);
    // Only the rest of the address changed, or it is none
    return hosts[0] === hosts[1] || values.some((value, i) => !isEmpty(value) && hosts[i] === null) ? null : hosts;
}

/** Which word stands for a value that is not told: 'set', 'changed' or 'removed'. */
const wordFor = (empty, emptied) => (empty === emptied ? 'changed' : empty ? 'set' : 'removed');

/** What is wrong with what the entries (their rows about this one) tell of a changed column; null when nothing is. */
function wrongColumn(column, how, pair, row, about) {
    if (PERSON.has(how.only)) return null;
    const hidden = about.map(one => one.hidden?.[column]).filter(word => word !== undefined);
    const told = about.filter(one => [one.old, one.new].some(side => side && column in side)), values = mustTell(how, pair, row);
    if (values === null) {
        if (told.length) return 'is told, but must be held back';
        if (!hidden.length) return 'is not told';
        // Of several entries the first says whether it was empty before, the last whether it is now
        const word = wordFor(hidden[0] === 'set', hidden.at(-1) === 'removed'), right = wordFor(...pair.map(isEmpty));
        return word === right && hidden.every(one => ['set', 'changed', 'removed'].includes(one)) ? null : `is said to be "${hidden.join(', ')}", but was ${right}`;
    }
    if (hidden.length) return 'is held back';
    if (!told.length) return 'is not told';
    if (!tells(told[0], 'old', column, values[0])) return 'has another old value';
    return tells(told.at(-1), 'new', column, values[1]) ? null : 'has another new value';
}

// uncovered({ diff, keys, entries, author, tables }): what of a raw diff (diffRows) the entries of the request do not tell, a line for each;
// [] when the history has all of it. keys and tables: the key columns and the rows after the request (readRows).
export function uncovered({ diff, keys, entries, author, tables = {} }) {
    const told = new Map(), out = [];
    for (const entry of entries) for (const row of entry.data?.rows ?? []) {
        const at = `${row.table} ${JSON.stringify([row.id].flat())}`;
        told.set(at, [...(told.get(at) ?? []), { ...row, entry }]);
    }
    const renewed = renewedSheets(diff), numbered = gaveNumber(diff);
    const gone = Object.fromEntries(Object.values(LINKS).map(([table]) => [table, new Map((diff[table]?.removed ?? []).map(row => [row.Id, 0]))]));
    /** The columns of a row whose change must be told: { name: [before, after] } */
    const toTell = (table, kind, row, columns) => {
        const pairs = Object.entries(row).filter(([, value]) => kind !== 'changed' || Array.isArray(value))
            .map(([column, value]) => [column, kind === 'changed' ? value : kind === 'added' ? [null, value] : [value, null]]);
        return Object.fromEntries(pairs.filter(([column, [was, is]]) => {
            const how = columns[column];
            if (how === 'skip' || (kind !== 'changed' && (how === 'key' || (was ?? is) === null))) return false;
            if (how?.only === 'typed' && kind === 'changed' && numbered) return false;
            const links = table === 'CheckoutRecords' && kind === 'changed' && is === null ? gone[LINKS[column]?.[0]] : undefined;
            if (!links?.has(was)) return true;
            links.set(was, links.get(was) + 1);
            return false;
        }));
    };
    for (const [table, kinds] of Object.entries(diff)) {
        const listed = TABLES[table];
        if (listed === undefined) out.push(`${table}: not in server/src/audit/tables.ts`);
        if (!listed?.columns) continue;
        for (const [kind, rows] of Object.entries(kinds)) for (const row of rows) {
            const key = JSON.stringify(keys[table].map(column => row[column])), at = `${table} ${key} ${kind}`;
            const columns = toTell(table, kind, row, listed.columns);
            if (renewed.has(row) || (kind === 'changed' && !Object.keys(columns).length)) continue;
            const about = told.get(`${table} ${key}`) ?? [];
            if (!about.some(({ old, new: now }) => (kind === 'changed' ? old && now : kind === 'added' ? !old : !now))) {
                out.push(`${at}: no entry`);
                continue;
            }
            for (const { entry } of about) for (const [column, value] of Object.entries(author))
                if (entry[column] !== value) out.push(`${at}: entry ${entry.Id} has ${column} ${entry[column]}, not ${value}`);
            if (kind === 'removed' && ERASED.has(table)) continue;
            // A changed row of the diff has only its changed columns
            const whole = kind === 'changed' ? { ...tables[table]?.find(one => keys[table].every(column => one[column] === row[column])), ...row } : row;
            for (const [column, values] of Object.entries(columns)) {
                const how = listed.columns[column], wrong = how === undefined ? 'is not in server/src/audit/tables.ts' : wrongColumn(column, how, values, whole, about);
                if (wrong) out.push(`${at}: ${column} ${wrong}`);
            }
        }
    }
    for (const [table, thing] of Object.values(LINKS)) for (const [id, links] of gone[table]) {
        const entry = entries.find(e => e.EntityType === thing && e.EntityId === id && e.data?.rows.some(row => row.table === table && !row.new));
        if (entry && (entry.data.unlinked ?? 0) !== links) out.push(`${table} [${id}] removed: its entry counts ${entry.data.unlinked} checkouts that lost it, not ${links}`);
    }
    return out;
}

/** The check of one run: every write case as it is sent (look), and at its end the list of routes (routesWrong). */
export class AuditCover {
    #index = routeIndex(loadRoutes());
    #seen = new Map(); // route -> { rows, events }: how many entries of each its cases added

    #routeOf = c => matchCase(this.#index, { ...c, path: c.path.replace(/<[^>]+>/g, '1') }).route;

    // end(file): asked before a case is sent, for look.
    end = historyEnd;

    // look(c, file, end, before, after): what the entries after `end` do not tell of a case, a line for each. before and after:
    // the rows (readRows).
    look(c, file, end, before, after) {
        const route = this.#routeOf(c), entries = entriesSince(file, end), byRequest = entries.filter(entry => entry.Origin !== 'server');
        const count = this.#seen.get(route) ?? { rows: 0, events: 0 };
        for (const { data } of byRequest) count[data?.rows.length ? 'rows' : 'events']++;
        this.#seen.set(route, count);
        const author = authorOf(c, before);
        // The data of the backup takes the place of all rows: only its own entry is looked at, behind those from before. A restore
        // that was done gives every account a new stamp, and only such a one has an entry
        const restored = route === RESTORE && !!diffRows(before, after).Users?.changed?.some(row => row.SecurityStamp);
        if (route === RESTORE) return (byRequest.length === Number(restored) ? []
            : [`${route}: ${restored ? 'restored a backup' : 'restored nothing'}, but added ${byRequest.length} entries`]).concat(byRequest.flatMap(entry => [
            ...(entry.Action === 'BackupRestored' ? [] : [`${route}: added ${entry.Action}`]),
            ...Object.entries(author).filter(([column, value]) => entry[column] !== value).map(([column, value]) => `${route}: entry ${entry.Id} has ${column} ${entry[column]}, not ${value}`),
        ]));
        const wrong = uncovered({ diff: diffRows(before, after), keys: after.keys, tables: after.tables, entries, author });
        // A route that is not in the list only reads. One with "event" has no changed row; one with "rows" may have an event too
        const has = AUDIT_ROUTES[route] ?? 'none', extra = has.startsWith('none') ? byRequest : has === 'event' ? byRequest.filter(e => e.data?.rows.length) : [];
        if (extra.length) wrong.push(`${route}: listed as "${has.split(':')[0]}", but added ${has === 'event' ? 'changed rows with ' : ''}${extra.map(e => e.Action).join(', ')}`);
        return wrong;
    }

    // routesWrong(others): the routes whose cases never added what audit-routes.json says, or that no case sends. others: the cases
    // another run sends (phase L, the direct run); a route that has one of those is left to that run. Such a run, which sends a
    // part of the cases, gives none and is asked only about the routes it sent.
    routesWrong(others) {
        const left = new Set([...Object.keys(TOLD_ELSEWHERE), ...(others ?? []).map(c => this.#routeOf(c))]);
        return (others ? Object.keys(AUDIT_ROUTES) : [...this.#seen.keys()]).filter(route => !left.has(route)).flatMap(route => {
            const has = AUDIT_ROUTES[route], seen = this.#seen.get(route);
            if ((has !== 'rows' && has !== 'event') || seen?.[has === 'rows' ? 'rows' : 'events']) return [];
            return [`${route}: listed as "${has}", but ${seen ? 'no case added one' : 'no case sends it'}`];
        });
    }
}
