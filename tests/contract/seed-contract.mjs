// seed-contract.mjs <data dir>: the fixed data of a contract run, written into a database that has only the first
// admin (made by first-admin.mjs). The server must be stopped. Independent of tests/e2e/seed.py: no randomness and every
// timestamp fixed, so that two runs give the same ids and the same answers.
//   - users c-mgr, c-view, c-staff with the admin's password hash (as t-roles.mjs does)
//   - a Public API key (only its SHA-256 is stored, as the app does), the api module on
//   - the usage prompt answered, so that it does not show up on pages
//   - base fixtures for the cases: 2 categories, 2 locations, 2 consumables (one low on stock) and 1 reusable item
//   - local-api.key, the tray companion's secret, which the server keeps when it exists
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { API_KEY, SEED_TIME as T, TRAY_SECRET, USERS } from './lib/fixtures.mjs';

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
for (const [Key, Value] of [['module.api.enabled', 'true'], ['usage.prompt.resolved', 'true']])
    add('AppSettings', { Key, Value, UpdatedAt: T });

const cables = add('Categories', { Name: 'Cables', Color: '#20c997', LocationRequired: 0 });
const tools = add('Categories', { Name: 'Tools', Color: '#dc3545', LocationRequired: 0 });
for (const Name of ['Shelf A', 'Workbench']) add('Locations', { Name });

const CONSUMABLE = 0, REUSABLE = 1;
const item = (Name, ItemType, Quantity, MinimumQuantity, SKU, Location, CategoryId, Description) => add('InventoryItems', {
    Name, Quantity, Description, Location, LocationRequired: 0, SKU, MinimumQuantity, CategoryId, IsPublic: 0,
    IsMetadataMatched: 0, CreatedAt: T, UpdatedAt: T, CreatedByUserId: admin.Id, ItemType,
    ...(ItemType === REUSABLE ? { CheckedOutCount: 0, LostCount: 0, OutForMaintenanceCount: 0 } : {}),
});
item('Cable Ties 200 mm', CONSUMABLE, 900, 200, 'CT-200', 'Shelf A', cables, 'Black, UV resistant');
item('Label Tape 12 mm', CONSUMABLE, 3, 4, 'LT-12', 'Workbench', tools, 'Black on white, 8 m');
item('Cable Tester', REUSABLE, 2, 1, 'TL-CABLE', 'Workbench', tools, 'RJ45 and coax, with remote unit');
run('COMMIT');
db.close();

writeFileSync(join(dir, 'local-api.key'), TRAY_SECRET, { mode: 0o600 });
console.log(`seeded ${dir}: 4 users, 1 API key, 3 items`);
