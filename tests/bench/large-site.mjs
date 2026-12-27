// The rows of a large site, for reports.mjs and database.mjs: the same in every database, a fixed sequence.
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { append } from '../../server/src/audit/chain.ts';

const NUMBERS = 15_000;

/**
 * Fills the SQLite file in this data folder up to so many items, with what a site of 20,000 has done with them in years (reports.mjs), and switches
 * the modules on that show it. How many rows the large tables have then. A file that was filled before is left as it is.
 */
export function fillSite(dataDir, items) {
    // Nearly all bookings are about these; the parts of the kits come from the first of them
    const booked = items * 0.75, parts = items * 0.45;
    const db = new DatabaseSync(join(dataDir, 'inventory-dev.db'), { timeout: 30_000 });
    const rows = table => db.prepare(`SELECT count(*) AS n FROM "${table}"`).get().n;
    const upTo = n => `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${n})`;
    db.exec('BEGIN IMMEDIATE');
    for (const name of ['jobs', 'kits', 'maintenance', 'cost', 'forecast'])
        db.prepare(`INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, 'true', '2026-01-01 00:00:00')
            ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value`).run(`module.${name}.enabled`);
    if (db.prepare(`SELECT count(*) AS n FROM Locations WHERE Name LIKE 'Report rack %'`).get().n === 0) {
        db.exec(`${upTo(300)} INSERT INTO Locations (Name) SELECT 'Report rack ' || i FROM n`);
        const missing = Math.max(0, items - rows('InventoryItems'));
        if (missing > 0) db.exec(`${upTo(missing)} INSERT INTO InventoryItems (Name, Quantity, MinimumQuantity, LocationRequired, IsPublic,
            IsMetadataMatched, CreatedAt, UpdatedAt, CreatedByUserId, ItemType, CheckedOutCount, LostCount, OutForMaintenanceCount)
            SELECT 'Report item ' || i, 1 + i % 97, 0, 0, 0, 0, '2026-01-01 00:00:00', '2026-01-01 00:00:00', 1, i % 3 = 0,
            iif(i % 3 = 0, i % 2, NULL), iif(i % 3 = 0, 0, NULL), iif(i % 3 = 0, 0, NULL) FROM n`);
        db.exec(`UPDATE InventoryItems SET SKU = coalesce(SKU, 'RPT-' || Id), Location = coalesce(Location, 'Report rack ' || (1 + Id % 300)),
            MinimumQuantity = Id % 7`);
        db.exec(`${upTo(40)} INSERT INTO Tags (Name) SELECT 'Report tag ' || i FROM n`);
        const tag = db.prepare(`SELECT min(Id) AS first FROM Tags WHERE Name LIKE 'Report tag %'`).get().first;
        db.exec(`${upTo(3)} INSERT INTO InventoryItemTags (InventoryItemId, TagId)
            SELECT Id, ${tag} + (Id + i * 7) % 40 FROM InventoryItems, n`);
        db.exec(`UPDATE InventoryItems SET ExpiryDate = date('now', (Id % 90) - 30 || ' days') WHERE Id IN
            (SELECT Id FROM InventoryItems ORDER BY Id LIMIT 5000)`);
        db.exec(`INSERT INTO MaintenanceSchedules (InventoryItemId, LastMaintainedDate, IntervalValue, IntervalUnit, UpdatedAt)
            SELECT Id, date('now', -(Id % 400) || ' days'), 6, 1, '2026-01-01 00:00:00' FROM InventoryItems
            WHERE ItemType = 1 AND Id NOT IN (SELECT InventoryItemId FROM MaintenanceSchedules) ORDER BY Id LIMIT 2000`);
        const ids = db.prepare('SELECT min(Id) AS first FROM InventoryItems').get().first;
        db.exec(`${upTo(500)} INSERT INTO InventoryItems (Name, Quantity, MinimumQuantity, LocationRequired, IsPublic, IsMetadataMatched, SKU,
            CreatedAt, UpdatedAt, CreatedByUserId, ItemType, AllowPartial)
            SELECT 'Report kit ' || i, 0, 0, 0, 0, 0, 'KIT-' || i, '2026-01-01 00:00:00', '2026-01-01 00:00:00', 1, 2, 0 FROM n`);
        db.exec(`INSERT INTO KitComponents (KitItemId, ComponentItemId, Quantity)
            SELECT k.Id, m.Id, 1 + (k.Id + m.Id) % 60 FROM InventoryItems k JOIN InventoryItems m
            ON m.Id BETWEEN ${ids} + (k.Id * 13) % ${parts} AND ${ids} + (k.Id * 13) % ${parts} + 4 WHERE k.Name LIKE 'Report kit %' AND m.ItemType <> 2`);
        db.exec(`${upTo(50_000)} INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost, Notes,
            JobNumber, WrittenOffAt, WrittenOffBy)
            SELECT ${ids} + (i * 7) % ${booked}, 'Person ' || (i % 400), 1 + i % 3, datetime('2026-12-20', -(i % 40000) || ' minutes'),
            iif(i % 10 = 0 OR i % 3 = 0, NULL, datetime('2026-12-20', (600 - i % 40000) || ' minutes')), iif(i % 20 = 0, 1, 0), 'Note ' || i, 'BJ-' || (i % 2000),
            iif(i % 20 = 10, '2026-12-01 10:00:00', NULL), iif(i % 20 = 10, 'admin', NULL) FROM n`);
        db.exec(`${upTo(50_000)} INSERT INTO StockMovements (InventoryItemId, ChangeType, Quantity, Timestamp, Username, JobNumber)
            SELECT ${ids} + (i * 11) % ${booked}, 'Consume', 1 + i % 9, datetime('2026-12-20', -(i % 50000) || ' minutes'), 'admin', 'BJ-' || (i % 2000) FROM n`);
        db.exec(`${upTo(300_000)} INSERT INTO ActivityLogs (UserId, Username, Action, EntityType, EntityId, Details, Timestamp)
            SELECT 1, 'user' || (i % 12), 'ItemUpdated', 'Item', i, 'Changed quantity of Report item ' || i, datetime('2020-01-02', (i * 11) || ' minutes') FROM n`);
    }
    db.exec('COMMIT');
    const found = Object.fromEntries(['InventoryItems', 'InventoryItemTags', 'CheckoutRecords', 'StockMovements', 'KitComponents', 'MaintenanceSchedules', 'ActivityLogs'].map(t => [t, rows(t)]));
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    db.close();
    return found;
}

/** Gives the reusable items 15,000 numbered pieces in all, and enough of each for them. */
export function addNumbers(dataDir) {
    const db = new DatabaseSync(join(dataDir, 'inventory-dev.db'), { timeout: 30_000 });
    try {
        const items = db.prepare("SELECT Id FROM InventoryItems WHERE ItemType = 1 AND Name LIKE 'Report item %' ORDER BY Id").all(), each = Math.floor(NUMBERS / items.length);
        const add = db.prepare("INSERT INTO ItemUnits (InventoryItemId, SerialNumber, SerialKey, CreatedAt) VALUES (?, ?, ?, '2026-01-01 00:00:00')");
        db.exec('BEGIN IMMEDIATE');
        for (const [n, { Id }] of items.entries()) for (let i = 0; i < each + (n < NUMBERS % items.length ? 1 : 0); i++) add.run(Id, `RPN-${Id}-${i}`, `RPN-${Id}-${i}`);
        db.exec(`UPDATE InventoryItems SET Quantity = Quantity + ${each + 1} WHERE ItemType = 1 AND Name LIKE 'Report item %'`);
        // There is always one to take of the first
        db.prepare('UPDATE InventoryItems SET Quantity = 1000000 WHERE Id = ?').run(items[0].Id);
        db.exec('COMMIT');
        return { ItemUnits: db.prepare('SELECT count(*) AS n FROM ItemUnits').get().n, firstReusable: items[0].Id };
    } finally { db.close(); }
}

/** A file for the import with as much as one may have: 5,000 items, 15,000 tags and 15,000 numbers. n: each file has names and numbers of its own. */
export function importFile(n) {
    const rows = ['Type,Name,Quantity,MinimumQuantity,SKU,Location,Category,ExpiryDate,Description,ScanWarning,Tags,SerialNumbers'];
    for (let i = 0; i < 5_000; i++) rows.push(`Reusable,Import ${n} item ${i},${3 + (i % 50)},0,IM-${n}-${i},Shelf ${i % 40},Import,,For machine ${i % 90},,"tag ${i % 30}, tag ${30 + (i % 30)}, tag ${60 + (i % 30)}","S${n}-${i}-1; S${n}-${i}-2; S${n}-${i}-3"`);
    return rows.join('\n');
}

/** Adds so many entries to the history, each a change of the quantity of an item by itself, with the chain the app makes; how many there are then. One in a thousand is of account 2. */
export function addHistory(dataDir, entries) {
    const db = new DatabaseSync(join(dataDir, 'inventory-dev.db'), { timeout: 30_000 }), PIECE = 5_000;
    try {
        const admin = { id: 1, username: 'c-admin', origin: 'page', key: null }, other = { ...admin, id: 2, username: 'c-other' };
        db.exec('PRAGMA synchronous = OFF');
        for (let from = 0; from < entries; from += PIECE) {
            db.exec('BEGIN IMMEDIATE');
            for (let n = from; n < Math.min(from + PIECE, entries); n++) {
                const id = 1 + (n % 5_000), rows = [{ table: 'InventoryItems', id, old: { Quantity: n % 90 }, new: { Quantity: n % 90 + 1 } }];
                append(db, n % 1000 === 7 ? other : admin, new Date(Date.UTC(2026, 0, 1) + n * 1000), [{ action: 'Updated', entityType: 'InventoryItem', entityId: id, data: { name: `Report item ${id}`, rows } }]);
            }
            db.exec('COMMIT');
        }
        return db.prepare('SELECT count(*) AS n FROM AuditEntries').get().n;
    } finally { db.close(); }
}
