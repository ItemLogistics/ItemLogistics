// hosting-seed.mjs <data dir> [https <port>]: the rows of the front door records (hosting.mjs), added to a database that
// has the base seed of seed-contract.mjs, with the server stopped: the accounts and items of lib/hosting-fixtures.mjs,
// and the Tunnels switch off, so that no tunnel starts. With "https <port>" instead: the certificate mode of the HTTPS
// settings, with that port and no password; the .pfx is made by .forgejo/scripts/https-smoke.mjs (hosting.sh). The .NET
// server reads these settings from inventory.db, also in Development, where its other data is in inventory-dev.db; so the
// database is copied there.
import { DatabaseSync } from 'node:sqlite';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { NAME_USERS, ODD_SKUS } from './lib/hosting-fixtures.mjs';
import { SEED_TIME as T, USERS } from './lib/fixtures.mjs';

const [dir, mode, port] = process.argv.slice(2);
if (!dir || (mode !== undefined && (mode !== 'https' || !/^\d+$/.test(port ?? '')))) {
    console.error('usage: node hosting-seed.mjs <data dir> [https <port>]');
    process.exit(2);
}
const db = new DatabaseSync(join(dir, 'inventory-dev.db'), { timeout: 5000 });
const add = (table, row) => db.prepare(`INSERT INTO ${table} (${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`)
    .run(...Object.values(row));
const setting = (key, value) => {
    db.prepare('DELETE FROM AppSettings WHERE Key = ?').run(key);
    add('AppSettings', { Key: key, Value: value, UpdatedAt: T });
};

if (mode === 'https') {
    for (const [key, value] of [['https.enabled', 'true'], ['https.mode', 'manual'], ['https.port', port], ['https.cert.password', '']]) setting(key, value);
    const copy = join(dir, 'inventory.db');
    rmSync(copy, { force: true });
    db.prepare('VACUUM INTO ?').run(copy);
} else {
    const { PasswordHash } = db.prepare('SELECT PasswordHash FROM Users WHERE Username = ?').get(USERS.admin.username);
    for (const { username, first, last, createdAt } of NAME_USERS)
        add('Users', { Username: username, FirstName: first, LastName: last, PasswordHash, Role: USERS.staff.role, IsActive: 1, CreatedAt: createdAt });
    for (const SKU of ODD_SKUS)
        add('InventoryItems', {
            Name: `Item ${SKU}`, Quantity: 5, LocationRequired: 0, SKU, MinimumQuantity: 0, CategoryId: 1, IsPublic: 0, IsMetadataMatched: 0,
            CreatedAt: T, UpdatedAt: T, CreatedByUserId: 1, ItemType: 0,
        });
    setting('privacy.tunnels', 'false');
    // Used before, so that the list of keys is the same whether a case with the key ran first or not (HOSTING_SKIP)
    db.prepare('UPDATE ApiKeys SET LastUsedAt = ?').run(T);
}
db.close();
