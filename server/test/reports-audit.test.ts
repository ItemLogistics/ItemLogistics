// Reports > Audit history (#236, src/modules/audit/read.ts, describe.ts, report.ts, modules/reports/view/audit.ts): which entries a
// page has, by each filter alone and together, page after page while others write; what an entry says, in both languages. How long a
// page takes is in reports-audit-speed.test.ts. Who may open it is in pages-reports.test.ts, that it shows no secret in audit-secrets.test.ts.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { Addition } from '../src/audit/chain.ts';
import { SERVER_REQUEST } from '../src/audit/setting-values.ts';
import { SERVER } from '../src/audit/who.ts';
import { SENTENCES } from '../src/activity/sentences.ts';
import type { ShownEntry } from '../src/modules/audit/describe.ts';
import { KINDS, kindOf, type Kind } from '../src/modules/audit/kinds.ts';
import { FOLD, FROM_THE_NEWEST, FROMS, PAGE, type HistoryFilter, type Start } from '../src/modules/audit/read.ts';
import { email } from '../src/modules/email/module.ts';
import { kits } from '../src/modules/kits/module.ts';
import { CHECKOUT_STATES, JOB_LINES, REPORT_VIEWS } from '../src/modules/reports/query.ts';
import { STORED_TEXTS } from '../src/modules/texts/stored.ts';
import { kindChoices, shownChoices } from '../src/modules/software/filter.ts';
import { dayRange } from '../src/lib/zone.ts';
import { accessTo, execute, onPrepare, triggersOff } from './any-db.ts';
import { about, add, ALEX, changed, CLI, ids, KEY, MINUTE, NO_QUERY, NOBODY, page, queryOf, read, report, SAM, T0, take, within } from './audit-report-helpers.ts';
import { reportDb, reusable, type Seed } from './report-helpers.ts';

/** What the triggers of the history refuse: the values of an entry erased or changed. */
const withoutTriggers = (seed: Seed, statement: string): void => within(seed, (db) => {
    triggersOff(db, 'AuditValues');
    execute(db, statement);
});

/** Every page from the newest on, and its way back. */
async function walked(seed: Seed, filter: Partial<HistoryFilter> = {}): Promise<number[]> {
    const found: number[] = [];
    let start = FROM_THE_NEWEST, before: number[] | null = null;
    for (;;) {
        const page = await read(seed, filter, start);
        if (before !== null) assert.deepEqual(ids(await read(seed, filter, { before: null, after: page.newer!.id })), before, 'the way back');
        found.push(...ids(page));
        if (page.older === null) return found;
        [start, before] = [{ before: page.older.id, after: null }, ids(page)];
    }
}
const lines = async (seed: Seed, options: Parameters<typeof report>[2] = {}): Promise<readonly string[]> => (await report(seed, {}, options)).rows[0]!.changes;

/** A history with every kind, user and origin, on two days around midnight in Berlin (22:00 UTC). */
function mixed(t: TestContext): Seed {
    const seed = reportDb(t);
    seed.add('InventoryItems', reusable('Drill', { SKU: 'D-1' }));
    seed.add('InventoryItems', reusable('Hammer'));
    const midnight = Date.UTC(2026, 5, 1, 22), whos = [ALEX, SAM, KEY, CLI, SERVER, NOBODY];
    const things = [about('InventoryItem', 1, 'CheckOut'), about('InventoryItem', 1), about('InventoryItem', 2, 'Restock'), about('Location', 1), about('Client', 1), about('User', 1, 'SignInFailed'),
        about('User', 2, 'Login'), about('AppSetting', 1), about(null, null, 'Exported'), about('Server', null, 'HistoryStarted'), about('Kaputt', 4)];
    // 300 of them, two in each transaction and two transactions at a time
    for (let i = 0; i < 150; i++) add(seed, whos[i % whos.length]!, midnight + (Math.floor(i / 2) - 40) * MINUTE, things[i % things.length]!, things[(i * 3 + 1) % things.length]!);
    for (let i = 0; i < 20; i++) take(seed, `2026-06-01 21:${30 + i}:00`, { user: 1, username: 'alex', type: 'InventoryItem', id: 1 });
    return seed;
}

test('every filter alone and together, page after page and back: exactly the entries of the table, the newest first', async (t) => {
    const seed = mixed(t);
    const all = within(seed, (db) => db.prepare('SELECT * FROM AuditEntries ORDER BY At DESC, Id DESC').all());
    const berlin = (from: string | null, to: string | null) => dayRange('Europe/Berlin', from, to);
    type Is = (e: Record<string, unknown>) => boolean;
    const here: Is = (e) => e['TakenFrom'] === null;
    const by: [Partial<HistoryFilter>, Is][] = [
        [{ by: { account: 1 } }, (e) => here(e) && (e['UserId'] === 1 || (e['UserId'] === null && e['EntityType'] === 'User' && e['EntityId'] === 1))],
        [{ by: { key: 3 } }, (e) => here(e) && e['ApiKeyId'] === 3], [{ by: 'server' }, (e) => e['Origin'] === 'server'],
    ];
    const alone: [Partial<HistoryFilter>, Is][] = [
        [{}, () => true], ...by, [{ item: 1 }, (e) => here(e) && e['EntityType'] === 'InventoryItem' && e['EntityId'] === 1],
        ...KINDS.map((kind): [Partial<HistoryFilter>, Is] => [{ kind }, (e) => kindOf({ action: String(e['Action']), type: e['EntityType'] as string | null }) === kind]),
        ...FROMS.map((from): [Partial<HistoryFilter>, Is] => [{ from }, (e) => (from === 'taken' ? !here(e) : e['Origin'] === from)]),
        [{ range: berlin('2026-06-02', null) }, (e) => String(e['At']) >= '2026-06-01 22:00:00'], [{ range: berlin(null, '2026-06-01') }, (e) => String(e['At']) < '2026-06-01 22:00:00'],
        [{ range: berlin('2026-06-01', '2026-06-01') }, (e) => String(e['At']) < '2026-06-01 22:00:00'], [{ range: berlin('2026-07-01', '2026-07-31') }, () => false],
    ];
    const pairs = alone.flatMap(([a, isA]) => alone.map(([b, isB]): [Partial<HistoryFilter>, Is] => [{ ...a, ...b }, (e) => (Object.keys(b).some((name) => name in a) ? true : isA(e)) && isB(e)]));
    let found = 0;
    for (const [filter, is] of [...alone, ...pairs.filter(([filter]) => Object.keys(filter).length === 2)]) {
        const expected = all.filter(is).map((e) => Number(e['Id']));
        assert.deepEqual(await walked(seed, filter), expected, JSON.stringify(filter, (_, value: unknown) => (typeof value === 'bigint' ? String(value) : value)));
        found += expected.length;
    }
    assert.ok(found > 5_000);
    // Three at once, and an address that asks for an entry that is not there: the first page
    const three = { by: { account: 2 }, kind: 'stock', from: 'terminal' } as const;
    assert.ok((await walked(seed, three)).length > 3);
    for (const start of [{ before: 9_999, after: null }, { before: null, after: 9_999 }]) assert.deepEqual(ids(await read(seed, {}, start)), ids(await read(seed)));
});

test('the kind of every action the app stores, about the thing it is stored with', () => {
    const table: Readonly<Record<Kind, Readonly<Record<string, string>>>> = {
        stock: {
            InventoryItem: 'CheckOut CheckIn CheckInUndone CheckStart CheckDone Lost Found WriteOff Consume Restock LocationChanged KitCheckOut KitCheckIn KitLost KitReconcile '
                + 'MaintenanceOut MaintenanceReturn PartIn PartOut UnitLinked UnitAdded UnitRemoved UnitRenamed UnitRestored UnitMoved AssetNumberChanged ConditionChanged SetAside PutBack HandedOver '
                + 'SealPut SealBroken SealOpened SealIntactAgain SealWrongNumber',
            PreparedOrder: 'Created Updated Deleted OrderCreated OrderChanged OrderReady OrderEnded',
        },
        items: { InventoryItem: 'Created Updated Deleted CategoryChanged TypeConverted KitComponentLinked KitComponentQuantity KitComponentUnlinked MaintenanceSchedule TagAdded TagRemoved', '': 'ItemsImported' },
        catalogue: {
            Location: 'Created Updated Deleted LocationCleared LocationCreated LocationDeleted LocationMerged LocationMoved LocationRenamed CheckPlaceOn CheckPlaceOff', Category: 'Created Updated Deleted',
            Tag: 'Created Deleted', Condition: 'Created Updated Deleted', NumberTemplate: 'Updated', ProductMetadata: 'Created', Software: 'Created Updated Deleted LicenceKeyShown', '': 'LookupCacheCleared', Server: 'LookupCacheCleared',
        },
        clients: { Client: 'Created Updated Deleted', ClientService: 'Created Updated Deleted', ClientMachine: 'Created Updated Deleted MachineAdded MachineChanged MachineDeleted', Vendor: 'Created Updated Deleted', '': 'ClientsImported' },
        accounts: { User: 'Created Updated Deleted Login SignedOut SignInFailed PasswordReset PasswordResetCompleted PasswordResetRequested Suspended Unsuspended System' },
        settings: { AppSetting: 'Created Updated Deleted', ApiKey: 'Created Updated Deleted', WebhookEndpoint: 'Created Updated Deleted', Server: 'CertificateChanged', '': 'TestSent' },
        data: { '': 'Exported BackupDownloaded', Server: 'BackupRestored BackupDownloaded', InventoryItem: 'Exported', Client: 'Exported' },
        server: { Server: 'RestartRequested NotificationsPaused NotificationsResumed ServerUpdated ValuesErased HistoryStarted HistoryGap HistoryUnprotected HistoryShortened HistoryChecked', '': 'Whatever' },
    };
    const listed = new Set<string>();
    for (const [kind, types] of Object.entries(table)) for (const [type, actions] of Object.entries(types)) for (const action of actions.split(' ')) {
        assert.equal(kindOf({ action, type: type || null }), kind, `${action} of ${type}`);
        listed.add(action);
    }
    // A new action, also one that only the activity log names, has to be put into the table above, and into kinds.ts when it is a booking or an event
    const others = ['Consumable', 'Reusable', 'Kit', 'Admin', 'Manager', 'Viewer', 'Staff', 'Days', 'Months', 'Years', 'Written off', 'Returned', 'Checked out', 'Installed', 'unknown name', '{0} more failed sign-ins',
        'Used', 'Returned unused', 'Danger', 'Warning', 'Explosive', 'Flammable', 'Oxidizer', 'Compressed Gas', 'Corrosive', 'Acute Toxic', 'Irritant', 'Health Hazard', 'Environmental Hazard',
        'Taken over from the data before the restore', 'The history since the backup could not be taken over.',
        'Entries up to {0} were expected, the last one here is {1}.'];
    assert.deepEqual([...STORED_TEXTS, ...Object.keys(SENTENCES)].filter((text) => !listed.has(text) && !others.includes(text)), []);
});

test('no entry twice and none missing while others write', async (t) => {
    const seed = mixed(t), before = await walked(seed), found: number[] = [];
    let start: Start = FROM_THE_NEWEST;
    for (let i = 0; ; i++) {
        const page = await read(seed, {}, start);
        found.push(...ids(page));
        if (page.older === null) break;
        start = { before: page.older.id, after: null };
        add(seed, ALEX, T0 + (i + 1_000) * MINUTE, about('InventoryItem', 1));
    }
    assert.deepEqual(found, before);
});

test('a page asks once which transactions are long, not for each entry', async (t) => {
    const seed = reportDb(t), asked: string[] = [];
    for (let i = 0; i < 30; i++) add(seed, ALEX, T0 + i * MINUTE, about('InventoryItem', 1), about('InventoryItem', 2));
    const end = onPrepare((sql) => void (/\bAudit(Entries|Values)\b/.test(sql) && asked.push(sql)));
    try { assert.equal((await read(seed)).rows.length, 60); } finally { end(); }
    // The entries, which transactions are long, and the values
    assert.equal(asked.length, 3, asked.join('\n'));
});

test('more than ten entries of one transaction are one row that leads to them; those of one item stay apart', async (t) => {
    const seed = reportDb(t);
    add(seed, ALEX, T0, about('InventoryItem', 1));
    const items = (count: number): Addition[] => Array.from({ length: count }, (_, i) => about('InventoryItem', i + 1));
    add(seed, ALEX, T0, ...items(FOLD));
    const last = add(seed, ALEX, T0 + MINUTE, about(null, null, 'ItemsImported', { name: null, values: { file: 'a.csv', saved: 600, refused: 0 }, rows: [] }), ...items(600));
    const named = add(seed, SAM, T0 + 2 * MINUTE, ...items(20), about('Category', 7, 'Deleted'));
    const first = last - 600, page = await read(seed);
    assert.deepEqual(page.rows.map(({ entry, entries }) => [entry.id, entry.action, entries]).slice(0, 3), [[named, 'Deleted', 21], [first, 'ItemsImported', 601], [FOLD + 1, 'Updated', null]]);
    assert.deepEqual([page.rows.length, page.older], [2 + FOLD + 1, null]);
    // Its page has them all, page after page and back
    const inside: number[] = [];
    for (let start: Start = FROM_THE_NEWEST; ;) {
        const part = await read(seed, { batch: first, kind: 'clients' }, start);
        inside.push(...ids(part));
        assert.equal(part.rows.every(({ entries }) => entries === null), true);
        if (part.newer !== null) assert.equal(ids(await read(seed, { batch: first }, { before: null, after: part.newer.id })).at(-1), part.newer.id + 1);
        if (part.older === null) break;
        start = { before: part.older.id, after: null };
    }
    assert.deepEqual(inside, Array.from({ length: 601 }, (_, i) => last - i));
    for (const batch of [first + 1, 9_999, 0]) assert.deepEqual(await read(seed, { batch }), { rows: [], older: null, newer: null });
    assert.deepEqual((await read(seed, { item: 3 })).rows.map(({ entries }) => entries), [null, null, null]);
    // The import is no entry of stock or of a client, but each of the others is an item
    assert.deepEqual((await read(seed, { kind: 'catalogue' })).rows.map(({ entry }) => entry.action), ['Deleted']);
    const shown = await report(seed, { batch: first });
    assert.equal(shown.inBatch, 601);
    assert.equal((await report(seed)).rows[1]!.changes[0], 'File: a.csv');
});

test('an entry taken over from other data: in its own time, marked, without a link, and found by none of its numbers', async (t) => {
    const seed = reportDb(t);
    seed.add('InventoryItems', reusable('Drill'));
    seed.add('Clients', { FirstName: 'Nadia', LastName: 'Roth' });
    add(seed, ALEX, T0, about('InventoryItem', 1));
    const taken = take(seed, '2026-05-01 10:00:00', {
        user: 77, username: 'olga', type: 'InventoryItem', id: 1,
        data: { name: 'Saw', rows: [{ table: 'InventoryItems', id: 1, old: { CategoryId: { id: 9, name: 'Old shelf' }, CreatedByUserId: 1 }, new: { CategoryId: null, CreatedByUserId: 2 } }, { table: 'CheckoutRecords', id: 5, new: { ClientId: 1 } }] },
    });
    const { rows, accounts, taken: offered } = await report(seed);
    const row = rows[1]!;
    assert.deepEqual([row.id, row.at, row.user, row.taken, row.thing], [taken, '2026-05-01 10:00:00', 'olga', true, { kind: 'Item', name: 'Saw', href: null }]);
    assert.deepEqual([...row.changes].sort(), ['Category: Old shelf removed', 'Client: #1', 'Created by: #1 → #2']);
    assert.equal(offered, true);
    // The other account is no choice, and its entries are not those of the account with the same number here
    assert.deepEqual(accounts.map(({ name }) => name), ['alex', 'kim', 'sam']);
    assert.deepEqual((await report(seed, { item: 1 })).rows.map(({ id }) => id), [1]);
    assert.deepEqual((await report(seed, { by: { account: 77 } })).rows, []);
    assert.deepEqual((await report(seed, { origin: 'taken' })).rows.map(({ id }) => id), [taken]);
    // Without such entries the choice is not there, unless a restore says that there may be some
    const clean = reportDb(t);
    assert.equal((await report(clean)).taken, false);
    add(clean, ALEX, T0, about('Server', null, 'BackupRestored', { name: null, values: {}, rows: [] }));
    assert.equal((await report(clean, { kind: 'stock' })).taken, true);
});

test('an account finds what it did, its sign-ins, the failed ones and a reset by mail; a deleted account and a deleted key stay in the list', async (t) => {
    const seed = reportDb(t);
    const login = add(seed, ALEX, T0, about('User', 1, 'Login', { name: 'alex', values: {}, rows: [] }));
    const failed = add(seed, NOBODY, T0 + MINUTE, about('User', 1, 'SignInFailed', { name: 'alex', values: {}, rows: [] }));
    const reset = add(seed, NOBODY, T0 + 2 * MINUTE, about('User', 1, 'PasswordResetRequested', { name: 'alex', values: {}, rows: [] }));
    add(seed, NOBODY, T0 + 3 * MINUTE, about('User', null, 'SignInFailed', { name: 'unknown name', values: {}, rows: [] }), about('User', 2, 'SignInFailed', { name: 'sam', values: {}, rows: [] }));
    add(seed, { id: 40, username: 'gone', origin: 'page' }, T0 + 4 * MINUTE, about('ApiKey', 8, 'Deleted', { name: 'old shop', rows: [] }));
    add(seed, ALEX, T0 + 5 * MINUTE, about('User', 41, 'Deleted', { name: 'never did anything', rows: [] }));
    const mine = await report(seed, { by: { account: 1 } });
    assert.deepEqual(mine.rows.map(({ id }) => id).slice(1), [reset, failed, login]);
    assert.deepEqual(mine.rows.slice(1).map(({ user, action }) => [user, action]), [[null, 'PasswordResetRequested'], [null, 'SignInFailed'], ['alex', 'Login']]);
    assert.deepEqual([mine.accounts, mine.keys], [
        [{ by: { account: 1 }, name: 'alex' }, { by: { account: 40 }, name: 'gone' }, { by: { account: 3 }, name: 'kim' }, { by: { account: 41 }, name: 'never did anything' }, { by: { account: 2 }, name: 'sam' }],
        [{ by: { key: 8 }, name: 'old shop' }],
    ]);
    assert.deepEqual((await report(seed, {}, { lang: 'de' })).rows.find(({ thing }) => thing?.name === 'unbekannter Name')?.thing, { kind: 'Konto', name: 'unbekannter Name', href: null });
    // A site of a provider: its account has no name, wherever the history has it
    add(seed, ALEX, T0 + 6 * MINUTE, changed('User', 1, 'Users', { Email: 'old@provider.example' }, { Email: 'new@provider.example' }));
    const hosted = await report(seed, {}, { hosted: true });
    assert.doesNotMatch(JSON.stringify([hosted.rows, hosted.accounts]), /alex|provider\.example/);
    assert.deepEqual(hosted.rows[0]!.changes, ['Email: … → …']);
    assert.deepEqual([hosted.accounts.at(0)?.name, hosted.rows[0]!.user], ['gone', 'Hosting provider']);
    // Neither in entries from other data, where its number says nothing, but its login name does
    const taken = take(seed, '2026-05-01 10:00:00', { user: 9, username: 'alex', type: 'User', id: 9, data: { name: 'alex', rows: [{ table: 'Users', id: 9, old: { Email: 'old@provider.example' }, new: { Email: 'new@provider.example' } }] } });
    take(seed, '2026-05-01 09:00:00', { user: 2, username: 'olga', type: 'InventoryItem', id: 1, data: { name: 'Drill', rows: [{ table: 'StockMovements', id: 1, old: { Username: 'alex' } }] } });
    take(seed, '2026-05-01 08:00:00', { user: 1, username: 'olga', type: 'User', id: 1, data: { name: 'olga', rows: [{ table: 'Users', id: 1, old: { Email: 'a@olga.example' }, new: { Email: 'b@olga.example' } }] } });
    const { rows } = await report(seed, { origin: 'taken' }, { hosted: true });
    assert.doesNotMatch(JSON.stringify(rows), /alex|provider\.example/);
    assert.deepEqual([rows[0]!.id, rows[0]!.user, rows[0]!.thing?.name, rows[0]!.changes], [taken, 'Hosting provider', 'Hosting provider', ['Email: … → …']]);
    assert.deepEqual(rows[1]!.changes, ['Username: was Hosting provider']);
    assert.deepEqual([rows[2]!.user, rows[2]!.thing?.name, rows[2]!.changes], ['olga', 'olga', ['Email: a@olga.example → b@olga.example']]);
    assert.deepEqual((await report(seed, { origin: 'taken' })).rows[0]!.changes, ['Email: old@provider.example → new@provider.example']);
});

test('a hosted site shows the values of the mail server and the public base URL to its provider only', async (t) => {
    const seed = reportDb(t);
    const setting = (key: string, old: object | undefined, now: object): Addition => about('AppSetting', 5, 'Updated', { name: key, rows: [{ table: 'AppSettings', id: 5, ...(old === undefined ? {} : { old }), new: now }] });
    const { host, port, security, user, fromAddress, fromName, recipients } = email.own;
    const kept = ['app.publicBaseUrl', ...[host, port, security, user, fromAddress, fromName].map(({ key }) => key)];
    for (const key of kept) add(seed, ALEX, T0, setting(key, { Value: 'relay-old' }, { Value: 'relay-new' }));
    add(seed, ALEX, T0, setting(user.key, undefined, { Key: user.key, Value: 'relay-login' }));
    take(seed, '2026-05-01 10:00:00', { username: 'olga', type: 'AppSetting', id: 7, data: { name: host.key, rows: [{ table: 'AppSettings', id: 7, old: { Value: 'relay-old' }, new: { Value: 'relay-new' } }] } });
    add(seed, ALEX, T0 + MINUTE, setting(recipients.key, { Value: 'a@b.example' }, { Value: 'c@d.example' }));
    // ALEX is the first admin, the provider; the others are not, nor is somebody who is not known
    for (const viewer of [2, null]) {
        const { rows } = await report(seed, {}, { hosted: true, viewer });
        assert.doesNotMatch(JSON.stringify(rows), /relay-/);
        assert.deepEqual(rows.map(({ changes }) => changes), [['Value: a@b.example → c@d.example'], ['Value: …'], ...kept.map(() => ['Value: … → …']), ['Value: … → …']]);
    }
    for (const options of [{ hosted: true, viewer: 1 }, { hosted: false, viewer: 2 }])
        assert.equal((await report(seed, {}, options)).rows.filter(({ changes }) => changes.includes('Value: relay-old → relay-new')).length, kept.length + 1);
});

test('what an entry says: old and new values in words, first those of the thing itself, in both languages', async (t) => {
    const seed = reportDb(t);
    seed.add('InventoryItems', reusable('Drill'));
    seed.add('Clients', { FirstName: 'Nadia', LastName: 'Roth' });
    let minute = 0;
    const next = (...entries: Addition[]): number => add(seed, ALEX, T0 + minute++ * MINUTE, ...entries);
    next(about('InventoryItem', 1, 'CheckOut', {
        name: 'Drill', steps: ['Updated', 'CheckOut', 'CheckOut'], rows: [
            { table: 'CheckoutRecords', id: 1, new: { ClientId: 1, CheckedOutAt: '2026-06-01 22:30:00', IsLost: 0 } },
            { table: 'InventoryItems', id: 1, old: { Quantity: 5, Description: null, ItemType: 0, ExpiryDate: '2026-12-31 00:00:00', CategoryId: { id: 1, name: 'Shelf' } }, new: { Quantity: 8, Description: 'x', ItemType: 1, ExpiryDate: null, CategoryId: { id: 2, name: 'Cellar' } } },
        ],
    }));
    const row = (await report(seed)).rows[0]!;
    assert.equal(row.action, 'Updated, CheckOut');
    assert.deepEqual(row.thing, { kind: 'Item', name: 'Drill', href: '/Inventory?open=1' });
    assert.deepEqual([...row.changes].sort(), ['Date Out: Jun 2, 2026 00:30', 'Client: Nadia Roth', 'Expiry Date: Dec 31, 2026 removed', 'Category: Shelf → Cellar', 'Lost: no', 'Description: set to x', 'Quantity: 5 → 8', 'Item Type: Consumable → Reusable'].sort());
    assert.ok(row.changes.indexOf('Quantity: 5 → 8') < row.changes.indexOf('Client: Nadia Roth'));
    const german = (await report(seed, {}, { lang: 'de' })).rows[0]!;
    assert.deepEqual([...german.changes].sort(), ['Ablaufdatum: 31. Dez. 2026 entfernt', 'Artikelart: Verbrauch → Mehrweg', 'Ausgeliehen am: 2. Juni 2026 00:30', 'Beschreibung: auf x gesetzt', 'Kategorie: Shelf → Cellar', 'Kunde: Nadia Roth', 'Menge: 5 → 8', 'Verloren: nein']);
    // The zone is named where the page has another one
    assert.ok((await lines(seed, { ownZone: false })).some((text) => text.endsWith('00:30 (Europe/Berlin)')));

    // A movement does not say again what was done, by whom and when
    const movement = { ChangeType: 'Consume', Quantity: 2, Username: 'alex', Notes: 'For a job' };
    next(changed('InventoryItem', 1, 'StockMovements', undefined, { ...movement, Timestamp: new Date(T0 + minute * MINUTE).toISOString().slice(0, 19).replace('T', ' ') }, {}, 'Consume'));
    assert.deepEqual([...await lines(seed)].sort(), ['Amount booked: 2', 'Notes: For a job']);
    next(changed('InventoryItem', 1, 'StockMovements', { ...movement, Timestamp: '2026-01-05 12:00:00' }, undefined, {}, 'Deleted'));
    assert.deepEqual([...await lines(seed)].sort(), ['Action: was Consume', 'Amount booked: was 2', 'Date: was Jan 5, 2026 13:00', 'Notes: was For a job', 'Username: was alex']);
    assert.ok((await lines(seed, { lang: 'de' })).includes('Gebuchte Menge: bisher 2'));

    next(changed('User', 2, 'Users', { Role: 3 }, { Role: 1 }, { hidden: { PasswordHash: 'changed', SecurityStamp: 'changed' } }));
    assert.deepEqual([...await lines(seed)].sort(), ['Password changed (the value is not kept)', 'Role: Staff → Manager']);
    next(changed('AppSetting', 4, 'AppSettings', undefined, { Key: 'ntfy.token' }, { hidden: { Value: 'set' } }));
    assert.ok((await lines(seed, { lang: 'de' })).some((text) => text.endsWith('gesetzt (der Wert wird nicht aufgezeichnet)')));
    // An emptied text is no value
    const value = (old: string | null, now: string | null): Addition => changed('AppSetting', 4, 'AppSettings', { Value: old }, { Value: now });
    for (const [old, now, says] of [['a@b.example', '', ['Value: a@b.example removed']], ['', 'EUR', ['Value: set to EUR']], [null, '', []], ['', null, []]] as const) {
        next(value(old, now));
        assert.deepEqual(await lines(seed), says);
    }
    // Safety data is kept in English
    next(changed('InventoryItem', 1, 'SafetyDataSheets', undefined, { SignalWord: 'Danger', Pictograms: 'Flammable; Corrosive' }));
    assert.deepEqual(await lines(seed), ['Signal: Danger', 'Hazard pictograms: Flammable; Corrosive']);
    assert.deepEqual(await lines(seed, { lang: 'de' }), ['Signalwort: Gefahr', 'Gefahrenpiktogramme: Entzündbar; Ätzend']);
    next(about(null, null, 'Exported', { name: null, values: { list: 'checkouts', rows: 12, show: 'Out', clientId: 1, from: '2026-06-01', to: null, onlyOverdue: 'yes' }, hidden: { text: 'set' }, rows: [] }));
    assert.deepEqual(await lines(seed), ['List: Checkouts', 'Rows: 12', 'Selection: Out now', 'Client: Nadia Roth', 'From: Jun 1, 2026', 'Overdue: yes', 'Search (the value is not kept)']);
    // Each choice of the reports has its word, in both languages
    for (const show of new Set([...CHECKOUT_STATES, ...REPORT_VIEWS, ...JOB_LINES])) {
        next(about(null, null, 'Exported', { name: null, values: { list: 'checkouts', show }, rows: [] }));
        const [english, german] = [(await lines(seed))[1]!, (await lines(seed, { lang: 'de' }))[1]!].map((line) => line.split(': ')[1]!);
        assert.ok(show === 'Returned' || show === 'Lost' || show === 'Used' || show === 'Reusable' || show === 'Installed' || show === 'Prepared' || english !== show, show);
        assert.ok(german !== show && german !== english, show);
    }
    // Those of the software and the licences have the words of their form
    next(about(null, null, 'Exported', { name: null, values: { list: 'software', kind: 'licence', show: 'noend', rows: 2 }, rows: [] }));
    assert.deepEqual(await lines(seed), ['List: Software and licences', 'Kind: Licences', 'Selection: Without an end date', 'Rows: 2']);
    for (const [name, choices] of [['show', shownChoices((text) => text)], ['kind', kindChoices((text) => text)]] as const) for (const [value, text] of choices) {
        next(about(null, null, 'Exported', { name: null, values: { list: 'software', [name]: value }, rows: [] }));
        const [english, german] = [(await lines(seed))[1]!, (await lines(seed, { lang: 'de' }))[1]!].map((line) => line.split(': ')[1]!);
        assert.ok(english === text && (german !== text || value === 'software'), value);
    }
    next(about('Location', 1, 'Deleted', { name: 'Shelf', unlinked: 2, rows: [] }), about('User', null, 'SignInFailed', { name: 'unknown name', values: { more: 7 }, rows: [] }));
    assert.deepEqual((await report(seed)).rows.slice(0, 2).map(({ changes }) => changes), [['7 more failed sign-ins'], ['2 checkouts no longer point to it']]);
    // A client is called what it is called today, and only by its number once it is deleted; its values are gone then
    const client = next(changed('Client', 1, 'Clients', { Email: 'a@example.test' }, { Email: 'b@example.test' }));
    assert.deepEqual((await report(seed)).rows[0]!.thing, { kind: 'Client', name: 'Nadia Roth', href: '/Clients?open=1' });
    withoutTriggers(seed, `DELETE FROM Clients; DELETE FROM AuditValues WHERE EntryId = ${client}`);
    const gone = (await report(seed, {}, { lang: 'de' })).rows[0]!;
    assert.deepEqual([gone.thing?.name, gone.thing?.href, gone.changes], ['Kunde 1 (gelöscht)', null, ['Die Werte wurden gelöscht.']]);
    assert.doesNotMatch(JSON.stringify((await report(seed)).rows), /Nadia/);
});

test('odd values of another release or of a changed file never break the page', async (t) => {
    const seed = reportDb(t);
    add(seed, ALEX, T0, about('Kaputt', 3, 'Whatever{0', { name: 5, steps: 'x', unlinked: 'y', rows: [7, null, { table: 'Gone', id: 1, old: { constructor: 1, a: { b: 1 } }, new: { a: [1], CreatedAt: 'soon', ExpiryDate: 9 } }] }),
        about('constructor', 1, 'Updated', { rows: [{ table: '__proto__', new: { '{0}': '{1}' } }], values: { toString: {}, until: 'never', list: 'other', more: 'x' }, erased: 1 }));
    for (const data of ['no json', '[]', 'null', '']) {
        const id = add(seed, ALEX, T0 + MINUTE, about('InventoryItem', 1));
        withoutTriggers(seed, `UPDATE AuditValues SET Data = '${data}' WHERE EntryId = ${id}`);
    }
    const { rows } = await report(seed);
    assert.equal(rows.length, 6);
    assert.deepEqual(rows.at(-2)!.changes.slice(0, 2), ['{0}: {1}', 'The values of 1 entry were erased']);
    assert.ok(rows.at(-1)!.changes.includes('a: {"b":1} → 1'));
});

test('the page: names are text, more than five lines are folded, the way to older entries keeps the filter', async (t) => {
    const seed = reportDb(t), bad = '<img src=x onerror=alert(1)>"\'';
    seed.add('InventoryItems', reusable(bad, { SKU: 'X-1' }));
    seed.add('InventoryItems', reusable('Hammer', { SKU: 'X-2' }));
    const values = Object.fromEntries(['Name', 'Notes', 'SKU', 'Quantity', 'Unit', 'MinimumQuantity', 'Author'].map((name) => [name, bad]));
    for (let i = 0; i < PAGE + 1; i++) add(seed, { ...ALEX, username: bad }, T0 + i, changed('InventoryItem', 1, 'InventoryItems', undefined, values, {}, 'Created'));
    const query = '?tab=audit&from=2026-06-01&to=2026-06-01&user=1&kind=items&origin=page&item=1', asked = queryOf(query);
    assert.deepEqual(asked, { ...NO_QUERY, from: '2026-06-01', to: '2026-06-01', by: { account: 1 }, kind: 'items', origin: 'page', item: 1 });
    const shown = await report(seed, asked), text = page(query, shown);
    assert.ok(!text.includes('<img') && text.includes('&lt;img src=x'));
    assert.match(text, /<summary>\.\.\. and 2 more<\/summary>/);
    assert.match(text, new RegExp(`id="audit-older" class="btn il-btn" href="/Reports\\?tab=audit&amp;from=2026-06-01&amp;to=2026-06-01&amp;user=1&amp;kind=items&amp;origin=page&amp;item=1&amp;before=${shown.older!.id}">Older<`));
    assert.match(text, /<option value="items" selected="selected">Items<\/option>/);
    assert.match(page(query, { ...shown, older: { id: 1, further: true } }), />Search further back</);
    assert.ok(page(query, shown, 'de').includes('Ältere') && page('?tab=audit', await report(seed), 'de').includes('Herkunft'));
    // The field of the item: one that is meant, several to choose from, none
    assert.equal((await report(seed, { find: 'x-2' })).item?.name, 'Hammer');
    const several = await report(seed, { find: 'X-' });
    assert.deepEqual([several.found?.length, several.rows.length], [2, 0]);
    assert.match(page('?tab=audit&find=X-&kind=items', several), /<a href="\/Reports\?tab=audit&amp;kind=items&amp;item=2">Hammer<\/a>/);
    assert.match(page('?tab=audit&find=nothing', await report(seed, { find: 'nothing%' })), /Nothing matches the filter\./);
    // The form sends the chosen item with its field: emptied, it means no item, and with another text that one
    assert.deepEqual(['&item=2&find=', '&item=2&find=+', '&item=2', '&item=2&find=Hammer'].map((more) => queryOf(`?tab=audit${more}`).item), [null, null, 2, 2]);
    const without = await report(seed, queryOf('?tab=audit&item=2&find='));
    assert.deepEqual([without.item, without.found, without.rows.length], [null, null, PAGE]);
    assert.doesNotMatch(page('?tab=audit&item=2&find=', without), /name="item"|Clear</);
    assert.equal((await report(seed, queryOf('?tab=audit&item=1&find=x-2'))).item?.name, 'Hammer');
    assert.match(page('?tab=audit&user=server', await report(seed, { by: 'server' })), /Nothing recorded for this selection\./);
    // A deleted item is found by its number, with the last name it had
    seed.run('DELETE FROM InventoryItems WHERE Id = 1');
    const gone = await report(seed, { item: 1 });
    assert.deepEqual([gone.item?.name, gone.rows.length, gone.rows[0]!.thing?.href], ['Drill', PAGE, null]);
    // Odd addresses ask for nothing
    assert.deepEqual(queryOf('?tab=audit&from=x&user=key-&kind=all&origin=&item=1.5&batch=a&before=-'), NO_QUERY);
    assert.deepEqual(queryOf('?tab=audit&user=key-12').by, { key: 12 });
});

test('what the recorder writes is what the report reads: a change through the real write', async (t) => {
    const seed = reportDb(t);
    seed.run("INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.audit.enabled', 'true', '2026-01-01')");
    const id = seed.add('InventoryItems', reusable('Drill', { Quantity: 5 }));
    await accessTo(seed.file).write(ALEX, (db) => execute(db, `UPDATE InventoryItems SET Quantity = 8 WHERE Id = ${id}`));
    const { rows: [row] } = await report(seed) as { rows: readonly ShownEntry[] };
    assert.deepEqual([row!.user, row!.origin, row!.action, row!.thing, row!.changes], ['alex', 'Page', 'Updated', { kind: 'Item', name: 'Drill', href: `/Inventory?open=${id}` }, ['Quantity: 5 → 8']]);
});

test('an entry of thousands of rows: the first 200 lines, and how many more there are', async (t) => {
    const seed = reportDb(t), rows = Array.from({ length: 300 }, (_, i) => ({ table: 'StockMovements', id: i, old: { Quantity: i, Notes: i % 2 === 0 ? 'x' : '' } }));
    add(seed, ALEX, T0, about('InventoryItem', 1, 'Deleted', { name: 'Drill', rows: [...rows, { table: 'InventoryItems', id: 1, old: { Name: 'Drill' } }] }));
    const shown = await report(seed), [entry] = shown.rows;
    // One for the item, first, 300 quantities and 150 notes
    assert.deepEqual([entry!.changes.length, entry!.more, entry!.changes[0]], [200, 251, 'Name: was Drill']);
    const text = page('?tab=audit', shown);
    assert.match(text, /<summary>\.\.\. and 446 more<\/summary>/);
    assert.match(text, /<div>\.\.\. and 251 more<\/div>\s*<\/details>/);
    assert.equal(text.match(/<div>[^<]*: was [^<]*<\/div>/g)?.length, 200);
});

test('a setting by the name people know: a module on or off, a field with its module, any other by its key', async (t) => {
    const seed = reportDb(t);
    const said = async (key: string, old: string | null | undefined, now: string | null | undefined, lang = 'en'): Promise<unknown[]> => {
        const id = add(seed, ALEX, T0, about('AppSetting', 4, 'Updated', { name: key, rows: [{ table: 'AppSettings', id: 4,
            ...(old === undefined ? {} : { old: { Key: key, Value: old } }), ...(now === undefined ? {} : { new: { Key: key, Value: now } }) }] }));
        const row = (await report(seed, {}, { lang })).rows.find((shown) => shown.id === id)!;
        return [`${row.thing!.kind}: ${row.thing!.name}`, ...row.changes];
    };
    assert.deepEqual(await said('module.audit.enabled', undefined, 'true'), ['Module: Audit History', 'Value: on']);
    assert.deepEqual(await said('module.audit.enabled', 'false', 'true', 'de'), ['Modul: Änderungsnachweis', 'Wert: aus → an']);
    // As the registry reads it: without a value it is off, with an empty text it is as without a setting. An odd value stays as it is
    assert.deepEqual(await said('module.audit.enabled', 'true', null), ['Module: Audit History', 'Value: on → off']);
    assert.deepEqual(await said('module.audit.enabled', 'false', ''), ['Module: Audit History', 'Value: off → on']);
    assert.deepEqual(await said('module.kits.enabled', 'true', ''), [`Module: ${kits.name}`, 'Value: on → off']);
    assert.deepEqual(await said('module.audit.enabled', 'yes', 'true'), ['Module: Audit History', 'Value: yes → on']);
    assert.deepEqual(await said(email.own.recipients.key, 'a@b.example', undefined), [`Setting: ${email.name}: ${email.own.recipients.label}`, 'Value: was a@b.example']);
    assert.equal((await said(SERVER_REQUEST, undefined, '{}'))[0], 'Setting: Request to the server from the browser');
    assert.equal((await said(SERVER_REQUEST, undefined, '{}', 'de'))[0], 'Einstellung: Anfrage an den Server aus dem Browser');
    for (const key of ['general.timezone', 'module.gone.enabled', 'constructor']) assert.deepEqual(await said(key, 'false', 'true'), [`Setting: ${key}`, 'Value: false → true'], key);
    // Of an entry that is taken over too: a key means the same in all data
    const taken = take(seed, '2026-05-01 10:00:00', { type: 'AppSetting', id: 9, data: { name: 'module.audit.enabled', rows: [{ table: 'AppSettings', id: 9, old: { Value: 'true' }, new: { Value: 'false' } }] } });
    const old = (await report(seed)).rows.find(({ id }) => id === taken)!;
    assert.deepEqual([old.thing, old.changes], [{ kind: 'Module', name: 'Audit History', href: null }, ['Value: on → off']]);
    // The state of the database is no number of changes
    add(seed, CLI, T0 + MINUTE, about('Server', null, 'Restored', { rows: [], values: { migrations: 17 } }));
    assert.deepEqual([await lines(seed), await lines(seed, { lang: 'de' })], [['State of the database: 17'], ['Stand der Datenbank: 17']]);
});

test('a change of one piece says which one as the entry has it, and a quantity which one it is; what is cut off with a row is "removed" from the item', async (t) => {
    const seed = reportDb(t), unit = (Id: number, SerialNumber: string) => seed.add('ItemUnits', { Id, InventoryItemId: 1, SerialNumber, SerialKey: SerialNumber.toUpperCase(), CreatedAt: '2026-01-01 00:00:00' });
    seed.add('InventoryItems', reusable('Drill', { Id: 1 }));
    unit(3, 'Today');
    seed.add('CheckoutRecords', { Id: 5, InventoryItemId: 1, CheckedOutBy: 'Sam', Quantity: 1, CheckedOutAt: '2026-01-02 10:00:00', IsLost: 0, UnitId: 3 });
    const said = async (table: string, id: number, old: object | undefined, now: object | undefined, lang = 'en', piece?: unknown): Promise<string[]> => {
        const entry = add(seed, ALEX, T0, about('InventoryItem', 1, 'Updated', { name: 'Drill', rows: [{ table, id, ...(old === undefined ? {} : { old }), ...(now === undefined ? {} : { new: now }), ...(piece === undefined ? {} : { piece }) }] }));
        return [...(await report(seed, {}, { lang })).rows.find((row) => row.id === entry)!.changes];
    };
    assert.deepEqual(await said('ItemUnits', 3, { LocationId: null }, { LocationId: { id: 2, name: 'Shelf B' } }, 'en', 'D-<3>'), ['S/N D-<3>, Location: set to Shelf B']);
    assert.deepEqual(await said('CheckoutRecords', 5, { IsLost: 0 }, { IsLost: 1 }, 'de', 'D-<3>'), ['S/N D-<3>, Verloren: nein → ja']);
    // An older entry does not say it: a loan can have got its piece later, and a piece is only known by its Id
    assert.deepEqual(await said('CheckoutRecords', 5, { IsLost: 0 }, { IsLost: 1 }), ['Lost: no → yes']);
    assert.deepEqual(await said('ItemUnits', 3, { LocationId: { id: 2, name: 'Shelf B' } }, { LocationId: null }, 'en', { odd: 1 }), ['One piece, Location: Shelf B removed']);
    assert.deepEqual(await said('ItemUnits', 3, { LocationId: null }, { LocationId: { id: 2, name: 'Shelf B' } }, 'de'), ['Ein Stück, Lagerort: auf Shelf B gesetzt']);
    assert.deepEqual(await said('CheckoutRecords', 6, { Quantity: 3 }, { Quantity: 2 }), ['Quantity of the checkout: 3 → 2']);
    // An answer that a part in a machine comes back names its client (#11)
    seed.add('Clients', { Id: 4, FirstName: 'Nadia', LastName: 'Roth' });
    assert.deepEqual(await said('CheckoutRecords', 6, undefined, { ComesBack: 1, InstalledForClientId: 4 }), ['Comes back: yes', 'Comes back from: Nadia Roth']);
    assert.deepEqual(await said('CheckoutRecords', 6, { ComesBack: 1, InstalledForClientId: 4 }, { ComesBack: 0, InstalledForClientId: null }, 'de'), ['Kommt zurück: ja → nein', 'Kommt zurück von: Nadia Roth entfernt']);
    // The line itself has the number
    assert.deepEqual(await said('ItemUnits', 3, { SerialNumber: 'D-1' }, { SerialNumber: 'D-3' }), ['Serial number: D-1 → D-3']);
    assert.deepEqual(await said('MaintenanceVisits', 1, undefined, { Quantity: 2 }, 'de'), ['Menge in Wartung: 2']);
    assert.deepEqual(await said('InventoryItemTags', 1, { TagId: { id: 1, name: 'fragile' } }, undefined), ['Tag: fragile removed']);
    // Nothing of today is said of a row of other data, but what its entry has
    const taken = take(seed, '2026-05-01 10:00:00', { type: 'InventoryItem', id: 1, data: { name: 'Saw', rows: [5, 6].map((id) => ({ table: 'CheckoutRecords', id, old: { IsLost: 0 }, new: { IsLost: 1 }, ...(id === 6 ? { piece: 'S-6' } : {}) })) } });
    assert.deepEqual((await report(seed)).rows.find(({ id }) => id === taken)!.changes, ['Lost: no → yes', 'S/N S-6, Lost: no → yes']);
});
