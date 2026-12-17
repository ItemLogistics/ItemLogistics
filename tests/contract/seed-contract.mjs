// seed-contract.mjs <data dir>: the fixed data of a contract run, written into a database that has only the first
// admin (made by first-admin.mjs). The server must be stopped. Independent of tests/e2e/seed.py: no randomness and every
// timestamp fixed, so that two runs give the same ids and the same answers.
//   - users c-mgr, c-view, c-staff with the admin's password hash (as t-roles.mjs does)
//   - a Public API key (only its SHA-256 is stored, as the app does), the api module on
//   - the usage prompt answered, so that it does not show up on pages
//   - base fixtures for the cases: 2 categories, 2 locations, 2 consumables (one low on stock) and 1 reusable item
//   - every module on (lookup is on by default), so that the module routes answer; the module-off part of the run
//     switches each one off for a while (lib/modules.mjs). The app's time zone is fixed, so that no answer depends on
//     the zone of the machine.
//   - for the GET cases (FIXTURES in lib/fixtures.mjs): a kit, a client with one returned and one open checkout, a kit
//     checkout waiting for reconciliation, a stock movement with a job number, a vendor, a tag, costs, a safety data
//     sheet, a webhook (off), a chat conversation, number templates and the public view with one public item
//   - for the unsafe cases: a cached online lookup of a barcode, and a booked and a discarded "Scan several" list of
//     c-admin, c-mgr and c-staff, so that reading them changes nothing
//   - local-api.key, the tray companion's secret, which the server keeps when it exists
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { API_KEY, FIXTURES, SEED_TIME as T, SEED_TIME_LATER as T2, TRAY_SECRET, USERS } from './lib/fixtures.mjs';

const dir = process.argv[2];
if (!dir) {
    console.error('usage: node seed-contract.mjs <data dir>');
    process.exit(2);
}
const db = new DatabaseSync(join(dir, 'inventory-dev.db'));
const one = (sql, ...a) => db.prepare(sql).get(...a);
const run = sql => db.prepare(sql).run();
const add = (table, row) => db.prepare(`INSERT INTO ${table} (${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`)
    .run(...Object.values(row)).lastInsertRowid;

const admin = one('SELECT Id, PasswordHash FROM Users WHERE Username = ?', USERS.admin.username);
if (!admin || one('SELECT count(*) AS n FROM Users').n !== 1 || one('SELECT count(*) AS n FROM InventoryItems').n !== 0) {
    console.error(`not a fresh database with only ${USERS.admin.username} in it: ${dir}`);
    process.exit(1);
}

run('BEGIN');
for (const id of ['manager', 'viewer', 'staff']) {
    const { username, role } = USERS[id];
    add('Users', {
        Username: username, FirstName: id[0].toUpperCase() + id.slice(1), LastName: 'Contract',
        Email: `${username}@example.test`, PasswordHash: admin.PasswordHash, Role: role, IsActive: 1, CreatedAt: T,
    });
}
add('ApiKeys', {
    Name: 'contract', KeyHash: createHash('sha256').update(API_KEY).digest('hex'), Prefix: API_KEY.slice(0, 8),
    Enabled: 1, CreatedAt: T,
});
// lookup is written too, so that switching it off and back is an update and leaves no gap in the row ids
const MODULES = ['ai', 'api', 'cost', 'email', 'forecast', 'jobs', 'kits', 'lookup', 'maintenance', 'numbers', 'sds', 'webhooks'];
for (const [Key, Value] of [
    ...MODULES.map(m => [`module.${m}.enabled`, 'true']), ['module.kits.reconcile', 'true'],
    ['usage.prompt.resolved', 'true'], ['general.timezone', 'Europe/Berlin'], ['public.view.enabled', 'true'],
]) add('AppSettings', { Key, Value, UpdatedAt: T });

const cables = add('Categories', { Name: 'Cables', Color: '#20c997', LocationRequired: 0 });
const tools = add('Categories', { Name: 'Tools', Color: '#dc3545', LocationRequired: 0 });
for (const Name of ['Shelf A', 'Workbench']) add('Locations', { Name });

const CONSUMABLE = 0, REUSABLE = 1;
const item = (Name, ItemType, Quantity, MinimumQuantity, SKU, Location, CategoryId, Description) => add('InventoryItems', {
    Name, Quantity, Description, Location, LocationRequired: 0, SKU, MinimumQuantity, CategoryId, IsPublic: 0,
    IsMetadataMatched: 0, CreatedAt: T, UpdatedAt: T, CreatedByUserId: admin.Id, ItemType,
    ...(ItemType === REUSABLE ? { CheckedOutCount: 0, LostCount: 0, OutForMaintenanceCount: 0 } : {}),
});
const ties = item('Cable Ties 200 mm', CONSUMABLE, 900, 200, 'CT-200', 'Shelf A', cables, 'Black, UV resistant');
const tape = item('Label Tape 12 mm', CONSUMABLE, 3, 4, 'LT-12', 'Workbench', tools, 'Black on white, 8 m');
const tester = item('Cable Tester', REUSABLE, 2, 1, 'TL-CABLE', 'Workbench', tools, 'RJ45 and coax, with remote unit');

// The fixtures of the GET cases, after the base ones so that their ids stay as they were.
const KIT = 2;
const kit = add('InventoryItems', {
    Name: 'Network Kit', Quantity: 1, Description: 'Tester and ties', Location: 'Workbench', LocationRequired: 0,
    SKU: 'KIT-NET', MinimumQuantity: 0, CategoryId: tools, IsPublic: 0, IsMetadataMatched: 0, CreatedAt: T, UpdatedAt: T,
    CreatedByUserId: admin.Id, ItemType: KIT, AllowPartial: 0,
});
add('KitComponents', { KitItemId: kit, ComponentItemId: ties, Quantity: 10 });
add('KitComponents', { KitItemId: kit, ComponentItemId: tester, Quantity: 1 });
db.prepare('UPDATE InventoryItems SET IsPublic = 1 WHERE Id = ?').run(ties);

const client = add('Clients', {
    Number: 'C-0001', FirstName: 'Ada', LastName: 'Example', Phone: '+49 30 1234567', Email: 'ada@example.test',
    CreatedAt: T, UpdatedAt: T,
});
const borrower = 'Ada Example';
add('CheckoutRecords', {
    InventoryItemId: tester, CheckedOutBy: borrower, Quantity: 1, CheckedOutAt: T, CheckedInAt: T2, IsLost: 0,
    ClientId: client, JobNumber: 'J-100',
});
add('CheckoutRecords', {
    InventoryItemId: tester, CheckedOutBy: borrower, Quantity: 1, CheckedOutAt: T2, IsLost: 0, ClientId: client,
    JobNumber: 'J-100',
});
db.prepare('UPDATE InventoryItems SET CheckedOutCount = 1 WHERE Id = ?').run(tester);
add('KitCheckouts', {
    KitItemId: kit, CheckedOutBy: borrower, Quantity: 1, CheckedOutAt: T, CheckedInAt: T2, IsLost: 0, ClientId: client,
    JobNumber: 'J-100', NeedsReconciliation: 1,
});
add('StockMovements', {
    InventoryItemId: ties, ChangeType: 'Consume', Quantity: 25, Timestamp: T, UserId: admin.Id,
    Username: USERS.admin.username, JobNumber: 'J-100', ClientId: client, UsedBy: borrower,
});

add('Vendors', { Name: 'Acme Repairs', Phone: '+49 30 7654321', Email: 'service@acme.example.test', CreatedAt: T, UpdatedAt: T });
const fragile = add('Tags', { Name: 'fragile' });
add('InventoryItemTags', { InventoryItemId: tester, TagId: fragile });
add('ItemCosts', { InventoryItemId: ties, UnitCost: '0.05', UpdatedAt: T });
add('ItemCosts', { InventoryItemId: tester, UnitCost: '120.00', UpdatedAt: T });
add('SafetyDataSheets', {
    InventoryItemId: tape, Source: 'PubChem', ChemicalName: 'Isopropanol', Cid: '3776', CasNumber: '67-63-0',
    SignalWord: 'Danger', Pictograms: 'Flammable; Irritant', HazardStatements: 'H225; H319; H336',
    PrecautionaryStatements: 'P210; P233', SdsUrl: 'https://pubchem.example.test/compound/3776', FetchedAt: T,
});
// Off, so that nothing is ever sent; its secret must never show up in an answer.
add('WebhookEndpoints', {
    Url: 'https://hooks.example.test/inventory', Events: 'all', Secret: 'contract-webhook-secret', Enabled: 0, CreatedAt: T,
});
const chat = add('ChatConversations', { CreatedAt: T, LastMessageAt: T });
add('ChatMessages', { ConversationId: chat, Role: 0, Content: 'How many cable ties are left?', CreatedAt: T });
add('ChatMessages', { ConversationId: chat, Role: 1, Content: 'There are 900 cable ties on Shelf A.', CreatedAt: T });
const CLIENT_NUMBER = 0, ITEM_NUMBER = 1;
add('NumberTemplates', { Kind: ITEM_NUMBER, Prefix: 'IT-', NextNumber: 1, Digits: 4 });
add('NumberTemplates', { Kind: CLIENT_NUMBER, Prefix: 'C-', NextNumber: 2, Digits: 4 });

// The fixtures of the unsafe cases.
add('ProductMetadata', {
    Barcode: FIXTURES.barcode, Source: 'OpenFoodFacts', Name: 'Highlighter Yellow', Description: 'Text marker, chisel tip',
    Brand: 'Example Pens', Category: 'Office', Size: '1 pc', FetchedAt: T,
});
for (const id of ['admin', 'manager', 'staff']) {
    const UserId = one('SELECT Id FROM Users WHERE Username = ?', USERS[id].username).Id;
    add('ScanRequests', { UserId, RequestId: FIXTURES.scanRequest.booked, CreatedAt: T, Result: '{"rows":2,"kitsBack":[]}', Discarded: 0 });
    add('ScanRequests', { UserId, RequestId: FIXTURES.scanRequest.discarded, CreatedAt: T, Result: '', Discarded: 1 });
}
run('COMMIT');
db.close();

writeFileSync(join(dir, 'local-api.key'), TRAY_SECRET, { mode: 0o600 });
console.log(`seeded ${dir}: 4 users, 1 API key, 4 items, 1 client, 1 vendor`);
