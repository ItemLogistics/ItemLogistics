// seed-contract.mjs <data dir> [writes | history]: the fixed data of a contract run, written into a database that has only the first
// admin (made by first-admin.mjs). The server must be stopped. Independent of tests/e2e/seed.py: no randomness and every
// timestamp fixed, so that two runs give the same ids and the same answers.
//   - users c-mgr, c-view, c-staff with the admin's password hash (as t-roles.mjs does), and c-wrong-en and c-wrong-de,
//     whom only the failed sign-ins of cases/unsafe-pages-auth.mjs name (3 tries each, below the brake of #65 step 8);
//     the phase B seed removes them again, so the users of phase B keep their ids
//   - a Public API key (only its SHA-256 is stored, as the app does), the api module on
//   - the usage prompt answered, so that a build from before #65 step 7a (which removed it) does not show it on pages.
//     A build from 7a on writes that row when it sets up the database (m0005); the seed takes it out first and writes
//     it at its old place, so that every setting has the same id with every build
//   - base fixtures for the cases: 2 categories, 2 locations, 2 consumables (one low on stock) and 1 reusable item
//   - every module on (lookup is on by default) but the audit history, which has no route, so that the module routes answer; the module-off part of the run
//     switches each one off for a while (lib/modules.mjs). The app's time zone is fixed, so that no answer depends on
//     the zone of the machine.
//   - for the GET cases (FIXTURES in lib/fixtures.mjs): a kit, a client with one returned and one open checkout, a kit
//     checkout waiting for reconciliation, a stock movement with a job number, a vendor, a tag, costs, a safety data
//     sheet, a webhook (off), number templates and the public view with one public item
//   - for the unsafe cases: a cached online lookup of a barcode, and a booked and a discarded "Scan several" list of
//     c-admin, c-mgr and c-staff, so that reading them changes nothing
//   - local-api.key, the key of the local API, which the server keeps when it exists
// With "writes" it adds the rows of phase B instead (see seedWrites below, then the rows of the page writes,
// lib/seed-page-writes.mjs, of the notification writes, lib/notify-fixtures.mjs, and of #65 step 7c,
// lib/api-fixtures.mjs), to a database that has the base
// seed and nothing else: after phase A, with the server stopped too, so that phase A answers as if they did not exist.
// With "history" it only switches the audit history on (#236), for AUDIT=1 of run.sh.
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { API_KEY, FIXTURES, SEED_TIME as T, SEED_TIME_LATER as T2, TRAY_SECRET, USERS } from './lib/fixtures.mjs';
import { W } from './lib/write-fixtures.mjs';
import { seedBrakeUsers, seedPageWrites } from './lib/seed-page-writes.mjs';
import { seedNotifyWrites } from './lib/notify-fixtures.mjs';
import { seedApiWrites } from './lib/api-fixtures.mjs';
import { putSettings } from './lib/modules.mjs';

const [dir, mode] = process.argv.slice(2);
const WRONG_USERS = ['c-wrong-en', 'c-wrong-de'];
if (!dir || (mode && !['writes', 'history'].includes(mode))) {
    console.error('usage: node seed-contract.mjs <data dir> [writes | history]');
    process.exit(2);
}
if (mode === 'history') {
    putSettings(dir, { 'module.audit.enabled': 'true' });
    process.exit(0);
}
const db = new DatabaseSync(join(dir, 'inventory-dev.db'), { timeout: 5000 });
const one = (sql, ...a) => db.prepare(sql).get(...a);
const run = sql => db.prepare(sql).run();
const add = (table, row) => db.prepare(`INSERT INTO ${table} (${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`)
    .run(...Object.values(row)).lastInsertRowid;

if (mode === 'writes') {
    seedWrites();
    console.log(`seeded the page writes of phase B: ${seedPageWrites(db)} items`);
    console.log(`seeded the notification writes of phase B: ${seedNotifyWrites(db)} items`);
    console.log(`seeded the reads, key states, cost and lookup rows of phase B and L: ${seedApiWrites(db)} items`);
    console.log(`seeded the users of the sign-in brake: ${seedBrakeUsers(db)}`);
    db.close();
    process.exit(0);
}

const admin = one('SELECT Id, PasswordHash FROM Users WHERE Username = ?', USERS.admin.username);
if (!admin || one('SELECT count(*) AS n FROM Users').n !== 1 || one('SELECT count(*) AS n FROM InventoryItems').n !== 0) {
    console.error(`not a fresh database with only ${USERS.admin.username} in it: ${dir}`);
    process.exit(1);
}

run('BEGIN');
if (one("SELECT 1 AS x FROM AppSettings WHERE Key = 'usage.prompt.resolved'")) {
    run("DELETE FROM AppSettings WHERE Key = 'usage.prompt.resolved'");
    run("UPDATE sqlite_sequence SET seq = (SELECT coalesce(max(Id), 0) FROM AppSettings) WHERE name = 'AppSettings'");
}
for (const id of ['manager', 'viewer', 'staff']) {
    const { username, role } = USERS[id];
    add('Users', {
        Username: username, FirstName: id[0].toUpperCase() + id.slice(1), LastName: 'Contract',
        Email: `${username}@example.test`, PasswordHash: admin.PasswordHash, Role: role, IsActive: 1, CreatedAt: T,
    });
}
for (const Username of WRONG_USERS)
    add('Users', { Username, FirstName: 'Wrong', LastName: 'Contract', PasswordHash: admin.PasswordHash, Role: 2, IsActive: 1, CreatedAt: T });
add('ApiKeys', {
    Name: 'contract', KeyHash: createHash('sha256').update(API_KEY).digest('hex'), Prefix: API_KEY.slice(0, 8),
    Enabled: 1, CreatedAt: T,
});
// lookup is written too, so that switching it off and back is an update and leaves no gap in the row ids
const MODULES = ['api', 'cost', 'email', 'forecast', 'jobs', 'kits', 'lookup', 'maintenance', 'numbers', 'sds', 'webhooks'];
for (const [Key, Value] of [
    // Keeps the id the AI module's row had, so the later ids stay (the assistant was removed, #65 step 7b); nothing reads it
    ['contract.reserved', 'true'],
    ...MODULES.map(m => [`module.${m}.enabled`, 'true']), ['module.kits.reconcile', 'true'],
    ['usage.prompt.resolved', 'true'], ['general.timezone', 'Europe/Berlin'], ['public.view.enabled', 'true'],
    // On by default and written like lookup, but last, so the ids of the rows before them stay
    ['module.reports.enabled', 'true'], ['module.labels.enabled', 'true'], ['module.search.enabled', 'true'],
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
console.log(`seeded ${dir}: 6 users, 1 API key, 4 items, 1 client, 1 vendor`);

// The rows of phase B (lib/writes.mjs), one set per write case, with the ids listed in lib/write-fixtures.mjs. Added
// after phase A, with the server stopped, after the rows of the base seed, which phase A has not changed
// (CHECK_WRITES=1 proves it), so their ids follow from the base seed.
function seedWrites() {
    const admin = one('SELECT Id FROM Users WHERE Username = ?', USERS.admin.username);
    if (!admin || one('SELECT count(*) AS n FROM InventoryItems').n !== 4 || one('SELECT count(*) AS n FROM Vendors').n !== 1) {
        console.error(`not a database with the base seed and nothing else: ${dir}`);
        process.exit(1);
    }
    // The users only phase A signs in with wrong passwords go, so that the users of phase B start at 5
    if (db.prepare(`DELETE FROM Users WHERE Username IN (${WRONG_USERS.map(() => '?').join(',')})`).run(...WRONG_USERS).changes !== 2
        || one('SELECT max(Id) AS id FROM Users').id !== 4)
        throw new Error('Users: c-wrong-en and c-wrong-de were not the last users of the base seed');
    run("UPDATE sqlite_sequence SET seq = 4 WHERE name = 'Users'");
    // Every row must get the id lib/write-fixtures.mjs gives it.
    const at = (want, table, row) => {
        const got = Number(add(table, row));
        if (got !== want) throw new Error(`${table}: id ${got}, lib/write-fixtures.mjs expects ${want}`);
        return got;
    };
    const { item: I, kit: KIT_ITEMS, record: R, kitCheckout: K, kitRecord: KR, client: C, vendor: V, location: L } = W;
    const CONSUMABLE = 0, REUSABLE = 1, KIT = 2;
    const tools = FIXTURES.category.tools;
    const items = new Map(); // id -> row, added in id order below
    const item = (id, Name, ItemType, Quantity, more = {}) => items.set(id, {
        Name, Quantity, Description: null, Location: 'Shelf A', LocationRequired: 0, SKU: null, MinimumQuantity: 0,
        CategoryId: tools, IsPublic: 0, IsMetadataMatched: 0, CreatedAt: T, UpdatedAt: T, CreatedByUserId: admin.Id, ItemType,
        ...(ItemType === REUSABLE ? { CheckedOutCount: 0, LostCount: 0, OutForMaintenanceCount: 0 } : {}),
        ...(ItemType === KIT ? { AllowPartial: 0 } : {}),
        ...more,
    });
    const record = (id, InventoryItemId, CheckedOutBy, more = {}) => at(id, 'CheckoutRecords', {
        InventoryItemId, CheckedOutBy, Quantity: 1, CheckedOutAt: T, IsLost: 0, ...more,
    });

    item(I.bolts, 'W Bolts M6', CONSUMABLE, 100, { MinimumQuantity: 10, SKU: 'W-BOLT' });
    item(I.washers, 'W Washers', CONSUMABLE, 50);
    item(I.drill, 'W Drill', REUSABLE, 3, { SKU: 'W-DRILL' });
    item(I.ladder, 'W Ladder', REUSABLE, 2, { CheckedOutCount: 1 });
    item(I.multimeter, 'W Multimeter', REUSABLE, 2, { CheckedOutCount: 1 });
    item(I.crate, 'W Crate', REUSABLE, 1, { Location: 'Workbench' });
    item(I.glue, 'W Glue', CONSUMABLE, 5, { MinimumQuantity: 4, SKU: 'W-GLUE' });
    item(I.rope, 'W Rope', CONSUMABLE, 10, { MinimumQuantity: 2 });
    item(I.generator, 'W Generator', REUSABLE, 2);
    item(I.saw, 'W Saw', REUSABLE, 1);
    item(I.pump, 'W Pump', REUSABLE, 1, { OutForMaintenanceCount: 1 });
    item(I.paint, 'W Paint', CONSUMABLE, 30, { SKU: 'W-PAINT' });
    item(I.primer, 'W Primer', CONSUMABLE, 10, { SKU: 'W-PRIMER' });
    item(I.varnish, 'W Varnish', CONSUMABLE, 3, { SKU: 'W-VARNISH' });
    item(I.reel, 'W Cable Reel', CONSUMABLE, 12);
    item(I.laser, 'W Laser', REUSABLE, 2);
    item(I.box, 'W Box', REUSABLE, 1, { Location: 'Workbench' });
    item(I.clamp, 'W Clamp', REUSABLE, 2, { CheckedOutCount: 1 });
    item(I.spool, 'W Spool', CONSUMABLE, 5);
    item(I.sealant, 'W Sealant', CONSUMABLE, 8);
    item(I.solvent, 'W Solvent', CONSUMABLE, 4);
    item(I.marker, 'W Marker', CONSUMABLE, 6);
    item(I.filter, 'W Filter', CONSUMABLE, 9);
    item(I.hose, 'W Hose', CONSUMABLE, 4);
    item(I.spacer, 'W Spacer', CONSUMABLE, 7);
    const KIT_NAMES = { service: 'Service', short: 'Short', checkinCounted: 'Site A', checkinSkipped: 'Site B', reconcile: 'Site C',
        lost: 'Site D', reconcileOut: 'Site E' };
    for (const [name, k] of Object.entries(KIT_ITEMS)) {
        const label = KIT_NAMES[name];
        item(k.kit, `W ${label} Kit`, KIT, 1);
        if (k.gloves) {
            item(k.gloves, `W ${label} Gloves`, CONSUMABLE, 40);
            item(k.torch, `W ${label} Torch`, REUSABLE, 2);
        } else {
            // The tape rolls are already drawn; the helmet is out with the checkout unless the kit is back
            item(k.tape, `W ${label} Tape`, CONSUMABLE, 20);
            item(k.helmet, `W ${label} Helmet`, REUSABLE, 2, { CheckedOutCount: name === 'reconcile' ? 0 : 1 });
        }
    }

    run('BEGIN');
    for (const id of [...items.keys()].sort((a, b) => a - b)) at(id, 'InventoryItems', items.get(id));
    for (const k of Object.values(KIT_ITEMS)) {
        const [consumable, reusable, count] = k.gloves ? [k.gloves, k.torch, 4] : [k.tape, k.helmet, 2];
        add('KitComponents', { KitItemId: k.kit, ComponentItemId: consumable, Quantity: count });
        add('KitComponents', { KitItemId: k.kit, ComponentItemId: reusable, Quantity: 1 });
    }

    at(C.edit, 'Clients', { FirstName: 'Wendy', LastName: 'Edit', Phone: '+49 30 1111111', CreatedAt: T, UpdatedAt: T });
    at(C.remove, 'Clients', { FirstName: 'Walter', LastName: 'Remove', CreatedAt: T, UpdatedAt: T });
    at(C.used, 'Clients', { Number: 'C-0050', FirstName: 'Wilma', LastName: 'Used', CreatedAt: T, UpdatedAt: T });

    record(R.ladder, I.ladder, 'Bob Builder', { JobNumber: 'J-300' });
    record(R.multimeter, I.multimeter, 'Bob Builder');
    record(R.clamp, I.clamp, 'Bob Builder');
    // Each site kit out to Bob Builder once, with its helmet and two tape rolls (the stock is already drawn). The
    // checkout "reconcile" is back and waits for the tape rolls to be counted.
    for (const [name, id] of Object.entries(K)) {
        const back = name === 'reconcile';
        at(id, 'KitCheckouts', {
            KitItemId: KIT_ITEMS[name].kit, CheckedOutBy: 'Bob Builder', Quantity: 1, CheckedOutAt: T, IsLost: 0, JobNumber: 'J-400',
            NeedsReconciliation: back ? 1 : 0, ...(back ? { CheckedInAt: T2 } : {}),
        });
    }
    for (const [name, id] of Object.entries(K))
        record(KR[name], KIT_ITEMS[name].helmet, 'Bob Builder',
            { KitCheckoutId: id, JobNumber: 'J-400', ...(name === 'reconcile' ? { CheckedInAt: T2 } : {}) });
    for (const [name, id] of Object.entries(K)) {
        const { kit, tape } = KIT_ITEMS[name];
        add('KitConsumableAllocations', { KitCheckoutId: id, ConsumableItemId: tape, AllocatedQuantity: 2, UsedQuantity: 2 });
        add('StockMovements', {
            InventoryItemId: tape, ChangeType: 'Consume', Quantity: 2, Timestamp: T, UserId: admin.Id, Username: USERS.admin.username,
            Notes: `Kit '${items.get(kit).Name}' checkout`, JobNumber: 'J-400', UsedBy: 'Bob Builder', KitCheckoutId: id,
        });
    }
    // A returned checkout of the client that is deleted while it is still named in it.
    record(R.usedClient, I.drill, 'Wilma Used', { ClientId: C.used, CheckedInAt: T2 });

    at(V.service, 'Vendors', { Name: 'W Service Co', CreatedAt: T, UpdatedAt: T });
    at(V.edit, 'Vendors', { Name: 'W Edit Vendor', Phone: '+49 30 2222222', CreatedAt: T, UpdatedAt: T });
    at(V.remove, 'Vendors', { Name: 'W Remove Vendor', CreatedAt: T, UpdatedAt: T });
    at(V.used, 'Vendors', { Name: 'W Used Vendor', CreatedAt: T, UpdatedAt: T });
    at(W.visit.pump, 'MaintenanceVisits', { InventoryItemId: I.pump, Quantity: 1, VendorId: V.service, OutForMaintenanceAt: T });
    add('MaintenanceVisits', { InventoryItemId: I.generator, Quantity: 1, VendorId: V.used, OutForMaintenanceAt: T, ReturnedAt: T2 });
    add('MaintenanceSchedules', { InventoryItemId: I.pump, LastMaintainedDate: '2026-01-01', IntervalValue: 12, IntervalUnit: 1, UpdatedAt: T });

    at(W.cost.hose, 'ItemCosts', { InventoryItemId: I.hose, UnitCost: '2.50', UpdatedAt: T });
    at(W.sds.sealant, 'SafetyDataSheets', {
        InventoryItemId: I.sealant, Source: 'PubChem', ChemicalName: 'Acetone', Cid: '180', CasNumber: '67-64-1',
        SignalWord: 'Danger', Pictograms: 'Flammable', HazardStatements: 'H225', FetchedAt: T,
    });
    at(W.metadata.marker, 'ProductMetadata', {
        Barcode: '4006381333948', Source: 'OpenFoodFacts', Name: 'Marker Black', Brand: 'Example Pens', FetchedAt: T,
    });
    db.prepare('UPDATE InventoryItems SET SelectedMetadataId = ?, IsMetadataMatched = 1 WHERE Id = ?').run(W.metadata.marker, I.marker);
    at(W.webhook.remove, 'WebhookEndpoints', { Url: 'https://hooks.example.test/old', Events: 'all', Enabled: 0, CreatedAt: T });
    for (const [name, id] of Object.entries(W.apiKey)) {
        const key = W.apiKeyOf(name);
        at(id, 'ApiKeys', {
            Name: `w-${name}`, KeyHash: createHash('sha256').update(key).digest('hex'), Prefix: key.slice(0, 8),
            Enabled: name === 'enable' ? 0 : 1, CreatedAt: T,
        });
    }
    if (one('SELECT count(*) AS n FROM Locations').n !== L.workbench) throw new Error('Locations: the base seed has changed');
    run('COMMIT');
    console.log(`seeded the writes of phase B: ${items.size} items, ${Object.keys(K).length} kit checkouts`);
}
