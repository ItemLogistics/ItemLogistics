// The check of AUDIT=1 (lib/audit-cover.mjs, #236) itself: it finds each kind of gap between the rows and the history, and lets
// through only the changes that need no entry. node --test tests/contract/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AUDIT_ROUTES, AuditCover, TOLD_ELSEWHERE, asRecorded, authorOf, uncovered } from './lib/audit-cover.mjs';
import { API_KEY } from './lib/fixtures.mjs';
import { keyHash } from './lib/db-rows.mjs';
import { loadWrites } from './lib/writes.mjs';

const KEYS = { InventoryItemTags: ['InventoryItemId', 'TagId'] };
const keys = new Proxy(KEYS, { get: (known, table) => known[table] ?? ['Id'] });
const ADMIN = { UserId: 1, Username: 'c-admin', Origin: 'page', ApiKeyId: null };
/** An entry of the admin with these rows */
const entry = (rows, { data = {}, ...more } = {}) => ({ Id: 5, ...ADMIN, EntityType: 'InventoryItem', EntityId: 7, Action: 'Updated', data: { rows, ...data }, ...more });
const look = (diff, ...entries) => uncovered({ diff, keys, entries, author: ADMIN });
const HELD = 'is told, but must be held back';
const item = (columns) => ({ InventoryItems: { changed: [{ Id: 7, ...columns }] } });
const itemRow = (old, now) => ({ table: 'InventoryItems', id: 7, old, new: now });

test('a changed row that is told is covered; without an entry, by somebody else, or in part it is not', () => {
    const diff = item({ Name: ['Drill', 'Saw'], Quantity: [2, 3], UpdatedAt: ['a', 'b'] });
    const row = itemRow({ Name: 'Drill', Quantity: 2 }, { Name: 'Saw', Quantity: 3 });
    assert.deepEqual(look(diff, entry([row])), []);
    assert.deepEqual(look(diff), ['InventoryItems [7] changed: no entry']);
    assert.deepEqual(look(diff, entry([{ ...row, id: 8 }])), ['InventoryItems [7] changed: no entry']);
    assert.deepEqual(look(diff, entry([{ ...row, table: 'Tags' }])), ['InventoryItems [7] changed: no entry']);
    assert.deepEqual(look(diff, entry([row], { UserId: 2, Username: 'c-mgr' })),
        ['InventoryItems [7] changed: entry 5 has UserId 2, not 1', 'InventoryItems [7] changed: entry 5 has Username c-mgr, not c-admin']);
    assert.deepEqual(look(diff, entry([row], { Origin: 'server' })), ['InventoryItems [7] changed: entry 5 has Origin server, not page']);
    assert.deepEqual(look(diff, entry([itemRow({ Name: 'Drill' }, { Name: 'Saw' })])), ['InventoryItems [7] changed: Quantity is not told']);
    assert.deepEqual(look(diff, entry([itemRow({ Name: 'Drill', Quantity: 1 }, { Name: 'Axe', Quantity: 3 })])),
        ['InventoryItems [7] changed: Name has another new value', 'InventoryItems [7] changed: Quantity has another old value']);
    // Two transactions of one request: from the first to the last
    assert.deepEqual(look(item({ Quantity: [2, 5] }), entry([itemRow({ Quantity: 2 }, { Quantity: 3 })]), entry([itemRow({ Quantity: 3 }, { Quantity: 5 })])), []);
});

test('an added and a deleted row are not covered by an entry about a change, and a name beside an Id or a cut text is the same value', () => {
    const tag = { InventoryItemId: 7, TagId: 3 }, told = { table: 'InventoryItemTags', id: [7, 3], new: { TagId: { id: 3, name: 'red' } } };
    assert.deepEqual(look({ InventoryItemTags: { added: [tag] } }, entry([told])), []);
    assert.deepEqual(look({ InventoryItemTags: { removed: [tag] } }, entry([told])), ['InventoryItemTags [7,3] removed: no entry']);
    assert.deepEqual(look({ Tags: { added: [{ Id: 3, Name: 'red' }] } }, entry([{ table: 'Tags', id: 3, old: { Name: 'x' }, new: { Name: 'red' } }])), ['Tags [3] added: no entry']);
    const long = 'x'.repeat(5000), cut = { cut: 'x'.repeat(4000), length: 5000, sha256: '' };
    assert.deepEqual(look(item({ Description: [null, long] }), entry([itemRow({ Description: null }, { Description: cut })])), []);
    assert.deepEqual(look({ InventoryItemTags: { added: [tag] } }, entry([{ ...told, new: { TagId: { id: 4, name: 'red' } } }])), ['InventoryItemTags [7,3] added: TagId has another new value']);
});

test('only a column that is left out, and a table that is, need no entry; one nobody decided on is found', () => {
    assert.deepEqual(look(item({ UpdatedAt: ['a', 'b'], CheckedOutCount: [0, 1] })), []);
    assert.deepEqual(look({ ActivityLogs: { added: [{ Id: 1 }] } }), []);
    assert.deepEqual(look({ Unheard: { added: [{ Id: 1 }] } }), ['Unheard: not in server/src/audit/tables.ts']);
    assert.deepEqual(look(item({ Unheard: [1, 2] })), ['InventoryItems [7] changed: no entry']);
});

test('a secret is only said to have changed', () => {
    const diff = { Users: { changed: [{ Id: 2, PasswordHash: ['a', 'b'] }] } };
    const row = { table: 'Users', id: 2, old: {}, new: {} };
    assert.deepEqual(look(diff, entry([{ ...row, hidden: { PasswordHash: 'changed' } }])), []);
    assert.deepEqual(look(diff, entry([row])), ['Users [2] changed: PasswordHash is not told']);
    // With the right word: whether it was empty before, and is now
    const held = (pair, ...words) => look({ WebhookEndpoints: { changed: [{ Id: 2, Secret: pair }] } },
        ...words.map(word => entry([{ table: 'WebhookEndpoints', id: 2, old: {}, new: {}, hidden: { Secret: word } }])));
    const pairs = { set: [null, 'a'], changed: ['a', 'b'], removed: ['a', ''] };
    for (const [right, pair] of Object.entries(pairs)) for (const word of ['set', 'changed', 'removed', 'gone'])
        assert.deepEqual(held(pair, word), word === right ? [] : [`WebhookEndpoints [2] changed: Secret is said to be "${word}", but was ${right}`], `${right} ${word}`);
    // In several entries: from the first to the last
    assert.deepEqual([held(pairs.set, 'set', 'changed'), held(pairs.changed, 'removed', 'set'), held(pairs.removed, 'changed', 'removed')], [[], [], []]);
    assert.deepEqual(held(pairs.changed, 'set', 'changed'), ['WebhookEndpoints [2] changed: Secret is said to be "set, changed", but was changed']);
    assert.deepEqual(look(diff, entry([{ ...row, new: { PasswordHash: 'b' } }])), ['Users [2] changed: PasswordHash is told, but must be held back']);
    assert.deepEqual(look(item({ Name: ['a', 'b'] }), entry([{ ...itemRow({}, {}), hidden: { Name: 'changed' } }])), ['InventoryItems [7] changed: Name is held back']);
});

test('a value that was empty before or is empty now is compared too', () => {
    const at = 'InventoryItems [7] changed: Description';
    const told = (pair, old, now) => look(item({ Description: pair }), entry([itemRow(old, now)]));
    assert.deepEqual(told(['a', null], { Description: 'a' }, { Description: null }), []);
    assert.deepEqual(told(['a', null], { Description: 'a' }, { Description: 'zzz' }), [`${at} has another new value`]);
    assert.deepEqual(told(['a', null], { Description: 'a' }, {}), [`${at} has another new value`]);
    assert.deepEqual(told([null, 'b'], { Description: null }, { Description: 'b' }), []);
    assert.deepEqual(told([null, 'b'], { Description: 'zzz' }, { Description: 'b' }), [`${at} has another old value`]);
    assert.deepEqual(told([null, 'b'], {}, { Description: 'b' }), [`${at} has another old value`]);
    // Added and changed again in one request: the last value counts, and nothing was there before
    const tag = { Tags: { added: [{ Id: 3, Name: 'red' }] } }, added = { table: 'Tags', id: 3, new: { Name: 'blue' } };
    assert.deepEqual(look(tag, entry([added]), entry([{ table: 'Tags', id: 3, old: { Name: 'blue' }, new: { Name: 'red' } }])), []);
    assert.deepEqual(look(tag, entry([added])), ['Tags [3] added: Name has another new value']);
});

test('of an address scheme, host and port are told, and nothing behind them', () => {
    const at = 'WebhookEndpoints [2] changed: Url', diff = (...pair) => ({ WebhookEndpoints: { changed: [{ Id: 2, Url: pair }] } });
    const told = (old, now, more) => entry([{ table: 'WebhookEndpoints', id: 2, old: old ? { Url: old } : {}, new: now ? { Url: now } : {}, ...more }]);
    const hidden = { hidden: { Url: 'changed' } }, moved = diff('https://a.example/x?token=S', 'http://u:p@b.example:8443/y?token=T');
    assert.deepEqual(look(moved, told('https://a.example', 'http://b.example:8443')), []);
    assert.deepEqual(look(moved, told('https://a.example', 'http://u:p@b.example:8443/y?token=T')), [`${at} has another new value`]);
    assert.deepEqual(look(moved, told('https://z.example', 'http://b.example:8443')), [`${at} has another old value`]);
    assert.deepEqual(look(moved, told('', '', hidden)), [`${at} is held back`]);
    // Only what is behind the host changed, or it is no address
    for (const pair of [['https://a.example/x', 'https://a.example/y'], ['https://a.example', 'token']]) {
        assert.deepEqual(look(diff(...pair), told('', '', hidden)), []);
        assert.deepEqual(look(diff(...pair), told(...pair)), [`${at} ${HELD}`]);
        assert.deepEqual(look(diff(...pair), told()), [`${at} is not told`]);
    }
});

test('a setting known to be harmless is told with its value, of any other one only that it changed', () => {
    const at = 'AppSettings [4] changed: Value', diff = (Key, ...pair) => ({ AppSettings: { changed: [{ Id: 4, Key, Value: pair }] } });
    const told = (old, now) => entry([{ table: 'AppSettings', id: 4, old: { Value: old }, new: { Value: now } }]);
    const held = entry([{ table: 'AppSettings', id: 4, old: {}, new: {}, hidden: { Value: 'changed' } }]);
    const zone = diff('general.timezone', 'UTC', 'Europe/Berlin');
    assert.deepEqual([look(zone, told('UTC', 'Europe/Berlin')), look(zone, held), look(zone, told('UTC', 'UTC'))], [[], [`${at} is held back`], [`${at} has another new value`]]);
    for (const key of ['email.password', 'ntfy.token', 'unheard.key'])
        assert.deepEqual([look(diff(key, 'a', 'b'), held), look(diff(key, 'a', 'b'), told('a', 'b'))], [[], [`${at} ${HELD}`]], key);
    const server = diff('ntfy.server', 'https://a.example/t', 'https://b.example/t');
    assert.deepEqual([look(server, told('https://a.example', 'https://b.example')), look(server, told('https://a.example/t', 'https://b.example/t'))], [[], [`${at} has another old value`]]);
});

test('a note is held back only when it names the client of its row', () => {
    const movement = more => ({ Id: 6, Notes: 'Taken by Ann', UsedBy: null, ClientId: null, ...more });
    const added = (row, told) => look({ StockMovements: { added: [row] } }, entry([{ table: 'StockMovements', id: 6, new: { ClientId: row.ClientId }, ...told }]));
    const held = { hidden: { Notes: 'set' } }, open = ClientId => ({ new: { ClientId, Notes: 'Taken by Ann' } }), at = 'StockMovements [6] added: Notes';
    assert.deepEqual(added(movement(), open(null)), []);
    assert.deepEqual(added(movement(), held), [`${at} is held back`]);
    assert.deepEqual(added(movement({ ClientId: 9, UsedBy: 'Bob' }), held), [`${at} is held back`]);
    assert.deepEqual(added(movement({ ClientId: 9, UsedBy: 'Ann' }), held), []);
    assert.deepEqual(added(movement({ ClientId: 9, UsedBy: 'Ann' }), open(9)), [`${at} ${HELD}`]);
    // Of a changed row the diff has only the note; the client is in the row itself
    const changed = { StockMovements: { changed: [{ Id: 6, Notes: ['x', 'Taken by Ann'] }] } }, tables = { StockMovements: [movement({ ClientId: 9, UsedBy: 'Ann' })] };
    const entries = [entry([{ table: 'StockMovements', id: 6, old: {}, new: {}, hidden: { Notes: 'changed' } }])];
    assert.deepEqual(uncovered({ diff: changed, keys, entries, author: ADMIN, tables }), []);
    assert.deepEqual(look(changed, ...entries), ['StockMovements [6] changed: Notes is held back']);
});

test('the next number needs no entry beside a number that was given, and else it does', () => {
    const template = { NumberTemplates: { changed: [{ Id: 1, NextNumber: [5, 6] }] } };
    assert.deepEqual(look(template), ['NumberTemplates [1] changed: no entry']);
    const typed = more => entry([{ table: 'NumberTemplates', id: 1, old: {}, new: {}, ...more }]);
    assert.deepEqual(look(template, typed({ old: { NextNumber: 5 }, new: { NextNumber: 6 } })), []);
    assert.deepEqual(look(template, typed({ hidden: { NextNumber: 'changed' } })), ['NumberTemplates [1] changed: NextNumber is held back']);
    const given = item({ SKU: [null, 'K-0005'] }), told = entry([itemRow({ SKU: null }, { SKU: 'K-0005' })]);
    assert.deepEqual(look({ ...template, ...given }, told), []);
    // Its other columns do, and a number that was taken away gives none
    assert.deepEqual(look({ NumberTemplates: { changed: [{ Id: 1, NextNumber: [5, 6], Digits: [4, 5] }] }, ...given }, told), ['NumberTemplates [1] changed: no entry']);
    assert.deepEqual(look({ ...template, ...item({ SKU: ['K-1', null] }) }, entry([itemRow({ SKU: 'K-1' }, { SKU: null })])), ['NumberTemplates [1] changed: no entry']);
});

test('the links of a deleted client or machine must be counted in its entry; a link taken away otherwise is a change', () => {
    const unlinked = { changed: [{ Id: 1, ClientId: [9, null] }, { Id: 2, ClientId: [9, null] }] };
    const diff = { CheckoutRecords: unlinked, Clients: { removed: [{ Id: 9, Number: 'K-9', LastName: 'Secret' }] } };
    const deleted = (count) => entry([{ table: 'Clients', id: 9, old: { Number: 'K-9' } }], { EntityType: 'Client', EntityId: 9, data: { unlinked: count } });
    assert.deepEqual(look(diff, deleted(2)), []);
    assert.deepEqual(look(diff, deleted(1)), ['Clients [9] removed: its entry counts 1 checkouts that lost it, not 2']);
    assert.deepEqual(look(diff), ['Clients [9] removed: no entry']);
    assert.deepEqual(look({ CheckoutRecords: unlinked }), ['CheckoutRecords [1] changed: no entry', 'CheckoutRecords [2] changed: no entry']);
    const machine = { CheckoutRecords: { changed: [{ Id: 1, InstalledInClientMachineId: [4, null] }] }, ClientMachines: { removed: [{ Id: 4, Name: 'Secret' }] } };
    assert.deepEqual(look(machine, entry([{ table: 'ClientMachines', id: 4, old: {} }], { EntityType: 'ClientMachine', EntityId: 4 })),
        ['ClientMachines [4] removed: its entry counts undefined checkouts that lost it, not 1']);
});

test('a data sheet that was fetched again and says the same needs no entry, another one does', () => {
    const sheet = (Id, more) => ({ Id, InventoryItemId: 7, Source: 'PubChem', ChemicalName: 'Acetone', FetchedAt: String(Id), ...more });
    assert.deepEqual(look({ SafetyDataSheets: { added: [sheet(2)], removed: [sheet(1)] } }), []);
    assert.deepEqual(look({ SafetyDataSheets: { added: [sheet(2, { ChemicalName: 'Ethanol' })], removed: [sheet(1)] } }),
        ['SafetyDataSheets [2] added: no entry', 'SafetyDataSheets [1] removed: no entry']);
});

test('who must be named: the account, the key in any form it is sent in, the command line, nobody', () => {
    const rows = { tables: { Users: [{ Id: 1, Username: 'c-admin' }, { Id: 9, Username: 'p-own' }], ApiKeys: [{ Id: 3, KeyHash: keyHash(API_KEY), PreviousKeyHash: keyHash('inv_old') }] } };
    const of = (identity, headers) => authorOf({ name: 'x', identity, headers }, rows), key = { UserId: null, Username: null, Origin: 'api', ApiKeyId: 3 };
    assert.deepEqual([of('admin'), of('p-own').UserId, of('tray').Origin], [ADMIN, 9, 'cli']);
    assert.deepEqual([of('apikey'), of('anonymous', { Authorization: `bearer ${API_KEY}` }), of('anonymous', [['X-Api-Key', '  inv_old ']])], [key, key, key]);
    assert.deepEqual(of('anonymous'), { UserId: null, Username: null, Origin: 'page', ApiKeyId: null });
    assert.throws(() => of('p-gone'), /no user p-gone/);
});

test('the list of routes: "none" adds nothing, "event" no changed row, "rows" and "event" must have been seen', t => {
    const dir = mkdtempSync(join(tmpdir(), 'audit-cover-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'a.db'), db = new DatabaseSync(file);
    t.after(() => db.close());
    db.exec('CREATE TABLE AuditEntries (Id INTEGER PRIMARY KEY, UserId, Username, Origin, ApiKeyId, Action, EntityType, EntityId); CREATE TABLE AuditValues (EntryId INTEGER PRIMARY KEY, Data)');
    const add = (Action, rows, Origin = 'page') => {
        const { lastInsertRowid } = db.prepare("INSERT INTO AuditEntries (UserId, Username, Origin, Action) VALUES (1, 'c-admin', ?, ?)").run(Origin, Action);
        db.prepare('INSERT INTO AuditValues VALUES (?, ?)').run(lastInsertRowid, JSON.stringify({ rows }));
    };
    const state = { tables: { Users: [{ Id: 1, Username: 'c-admin', SecurityStamp: 'old' }] }, keys: { Users: ['Id'] } }, audit = new AuditCover();
    const send = (method, path, work = () => {}, after = state, identity = 'admin') => {
        const end = audit.end(file);
        work();
        return audit.look({ name: 'x', identity, method, path }, file, end, state, after);
    };
    const check = 'POST /api/updates/check: listed as "none", but added Exported';
    assert.deepEqual(send('POST', '/api/updates/check', () => add('Exported', [])), [check]);
    assert.deepEqual(send('POST', '/api/updates/check', () => add('CertificateChanged', [], 'server')), []);
    assert.deepEqual(send('GET', '/Inventory', () => add('Exported', [])), ['GET /Inventory: listed as "none", but added Exported']);
    send('POST', '/api/clients');
    assert.deepEqual(send('POST', '/api/lookup/cache/clear', () => add('Updated', [{ table: 'Tags', id: 1 }])),
        ['POST /api/lookup/cache/clear: listed as "event", but added changed rows with Updated']);
    const [clients, cache] = ['POST /api/clients: listed as "rows", but no case added one', 'POST /api/lookup/cache/clear: listed as "event", but no case added one'];
    assert.deepEqual(audit.routesWrong(), [clients, cache]);
    // The run with every area is asked about all routes but those another run sends
    const all = audit.routesWrong([{ method: 'POST', path: '/api/clients' }]);
    assert.ok(all.includes(cache) && all.includes('POST /api/vendors: listed as "rows", but no case sends it') && !all.includes(clients));
    send('POST', '/api/clients', () => add('Created', [{ table: 'Clients', id: 1 }]));
    send('POST', '/api/lookup/cache/clear', () => add('LookupCacheCleared', []));
    // A restore: one entry of whoever sent it when the data was replaced, which gives the accounts new stamps, and else none
    const restore = 'POST /Settings?handler=RestoreBackup', done = { tables: { Users: [{ Id: 1, Username: 'c-admin', SecurityStamp: 'new' }] }, keys: state.keys };
    const sent = (after, actions, ...who) => send('POST', '/Settings?handler=RestoreBackup', () => actions.forEach(action => add(action, [])), after, ...who);
    const [none, one, two] = [[], ['BackupRestored'], ['BackupRestored', 'BackupRestored']];
    assert.deepEqual([sent(state, none), sent(done, one)], [[], []]);
    assert.deepEqual(sent(done, none), [`${restore}: restored a backup, but added 0 entries`]);
    assert.deepEqual(sent(done, two), [`${restore}: restored a backup, but added 2 entries`]);
    assert.deepEqual(sent(state, one), [`${restore}: restored nothing, but added 1 entries`]);
    assert.deepEqual(sent(done, ['Updated']), [`${restore}: added Updated`]);
    assert.match(sent(done, one, 'anonymous').join(), /entry \d+ has UserId 1, not null.*has Username c-admin, not null/);
    assert.deepEqual(audit.routesWrong(), []);
});

test('a page is compared with the records, which are made with the history off: its key in the page values is turned, and its report is not in the lists', () => {
    const page = (on, more = '') => `<p>"audit":true</p><script type="application/json" id="app-config">{"tz":"","modules":{"api":true,"audit":${on}${more}},"currency":"\\u003C"}</script><b>"audit":true</b>`;
    assert.equal(asRecorded(page(true)), page(false));
    assert.equal(asRecorded(page(true, ',"later":true')), page(false, ',"later":true'));
    for (const text of [page(false), '{"modules":{"audit":true}}', '']) assert.equal(asRecorded(text), text);
    const lists = (options, links) => `<select>${options}\n</select>\n<nav>${links}\n</nav>`;
    const option = (tab, more = '') => `\n    <option value="/Reports?tab=${tab}"${more}>Name</option>`;
    const link = (tab, more = '') => `\n    <a href="/Reports?tab=${tab}" class="nav-link il-line${more}"><i class="bi bi-shield-check" aria-hidden="true"></i><span>Name</span></a>`;
    assert.equal(asRecorded(lists(option('stock') + option('audit'), link('audit') + link('jobs'))), lists(option('stock'), link('jobs')));
    // The report itself, or a link anywhere else, stays a difference
    for (const text of [lists(option('audit', ' selected="selected"'), link('audit', ' active')), '<a href="/Reports?tab=audit">x</a>']) assert.equal(asRecorded(text), text);
});

test('every route with "rows" or "event" has a write case, or is proved elsewhere', async () => {
    assert.deepEqual(new AuditCover().routesWrong((await loadWrites()).flatMap(area => area.cases)), []);
});

test('the routes that are proved elsewhere are in the list, each with a test that sends it', () => {
    for (const [route, reason] of Object.entries(TOLD_ELSEWHERE)) {
        assert.match(AUDIT_ROUTES[route] ?? '', /^(rows|event)$/, route);
        assert.ok(readFileSync(new URL(`../../${reason.split(': ')[1]}`, import.meta.url), 'utf8').includes(route.split(' ')[1]), `${route}: ${reason}`);
    }
});
