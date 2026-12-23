// m0001_adopt: the C# DatabaseInitializer (at 98ccc00), step by step and in its order, so every database this app ever
// made ends where the last C# release left it. It runs on every database that has no SchemaMigrations table yet, the
// empty file included, and changes nothing on one the last C# release has already set up (apart from new Locations rows
// for locations typed since, which that release would add at its next start too). Not ported: the switch to WAL (the
// migrator does it at the end) and the stock counter warnings (stock/counter-check.ts logs them after the migrate step).
// Frozen: applied migrations never change.
import { all, get, ident, roundTripDate, run, runScript, scalar, type Db } from '../sqlite.ts';
import { EF_SCHEMA } from './m0001-ef-schema.ts';
import { BACKFILL_USERNAMES, DELETE_ORPHANED_CHECKOUTS, ENSURE, USERS_EMAIL_REBUILD, type EnsureStep } from './m0001-tables.ts';
import type { Migration, RowChanges } from './types.ts';

// AddColumnIfMissingAsync's allow lists (names compared ignoring case, as in C#)
const TABLES = new Set(['users', 'inventoryitems', 'checkoutrecords', 'clients', 'productmetadata', 'safetydatasheets',
    'itemcosts', 'stockmovements', 'webhookendpoints', 'kitcomponents', 'kitcheckouts', 'kitconsumableallocations',
    'vendors', 'maintenanceschedules', 'maintenancevisits', 'categories', 'scanrequests']);
const COLUMNS = new Set(['firstname', 'lastname', 'itemtype', 'checkedoutcount', 'lostcount', 'scanwarning', 'categoryid',
    'expirydate', 'ispublic', 'clientid', 'email', 'ismetadatamatched', 'metadatasource', 'selectedmetadataid', 'size',
    'weight', 'allowpartial', 'kitcheckoutid', 'outformaintenancecount', 'needsreconciliation', 'reconciledat', 'jobnumber',
    'locationrequired', 'writtenoffat', 'writtenoffby', 'number', 'usedby', 'securitystamp', 'numbertemplateid', 'discarded']);

type Step =
    | readonly ['column', string, string, string]
    | readonly ['ensure', EnsureStep]
    | readonly ['users-email' | 'usernames' | 'orphans'];

// ApplySchemaUpgradesAsync, in its order
const STEPS: readonly Step[] = [
    ['column', 'Users', 'FirstName', 'TEXT NULL'],
    ['column', 'Users', 'LastName', 'TEXT NULL'],
    ['users-email'],
    ['column', 'Users', 'SecurityStamp', 'TEXT NULL'],
    ['column', 'InventoryItems', 'ItemType', 'INTEGER NOT NULL DEFAULT 0'],
    ['column', 'InventoryItems', 'CheckedOutCount', 'INTEGER NOT NULL DEFAULT 0'],
    ['column', 'InventoryItems', 'LostCount', 'INTEGER NOT NULL DEFAULT 0'],
    ['column', 'InventoryItems', 'ScanWarning', 'TEXT NULL'],
    ['ensure', 'CheckoutRecordsTable'],
    ['ensure', 'CategoriesTable'],
    ['ensure', 'TagsTables'],
    ['column', 'InventoryItems', 'CategoryId', 'INTEGER NULL'],
    ['column', 'InventoryItems', 'ExpiryDate', 'TEXT NULL'],
    ['column', 'InventoryItems', 'IsPublic', 'INTEGER NOT NULL DEFAULT 0'],
    ['column', 'InventoryItems', 'LocationRequired', 'INTEGER NOT NULL DEFAULT 0'],
    ['column', 'Categories', 'LocationRequired', 'INTEGER NOT NULL DEFAULT 0'],
    ['ensure', 'LocationsTable'],
    ['ensure', 'NumberTemplatesTable'],
    ['column', 'Categories', 'NumberTemplateId', 'INTEGER NULL'],
    ['ensure', 'ClientsTable'],
    ['column', 'CheckoutRecords', 'ClientId', 'INTEGER NULL'],
    ['column', 'Clients', 'Email', 'TEXT NULL'],
    ['column', 'Clients', 'Number', 'TEXT NULL'],
    ['ensure', 'NumberIndexes'],
    ['column', 'InventoryItems', 'IsMetadataMatched', 'INTEGER NOT NULL DEFAULT 0'],
    ['column', 'InventoryItems', 'MetadataSource', 'TEXT NULL'],
    ['column', 'InventoryItems', 'SelectedMetadataId', 'INTEGER NULL'],
    ['ensure', 'ProductMetadataTable'],
    ['column', 'ProductMetadata', 'Size', 'TEXT NULL'],
    ['column', 'ProductMetadata', 'Weight', 'TEXT NULL'],
    ['ensure', 'SafetyDataSheetsTable'],
    ['ensure', 'ItemCostsTable'],
    ['ensure', 'StockMovementsTable'],
    ['ensure', 'WebhookEndpointsTable'],
    ['ensure', 'ApiKeysTable'],
    ['column', 'InventoryItems', 'AllowPartial', 'INTEGER NOT NULL DEFAULT 0'],
    ['column', 'CheckoutRecords', 'KitCheckoutId', 'INTEGER NULL'],
    ['ensure', 'KitComponentsTable'],
    ['ensure', 'KitCheckoutsTable'],
    ['column', 'KitCheckouts', 'NeedsReconciliation', 'INTEGER NOT NULL DEFAULT 0'],
    ['column', 'KitCheckouts', 'ReconciledAt', 'TEXT NULL'],
    ['column', 'CheckoutRecords', 'JobNumber', 'TEXT NULL'],
    ['column', 'StockMovements', 'JobNumber', 'TEXT NULL'],
    ['column', 'KitCheckouts', 'JobNumber', 'TEXT NULL'],
    ['column', 'StockMovements', 'ClientId', 'INTEGER NULL'],
    ['column', 'StockMovements', 'UsedBy', 'TEXT NULL'],
    ['column', 'StockMovements', 'KitCheckoutId', 'INTEGER NULL'],
    ['column', 'CheckoutRecords', 'WrittenOffAt', 'TEXT NULL'],
    ['column', 'CheckoutRecords', 'WrittenOffBy', 'TEXT NULL'],
    ['ensure', 'KitConsumableAllocationsTable'],
    ['column', 'InventoryItems', 'OutForMaintenanceCount', 'INTEGER NOT NULL DEFAULT 0'],
    ['ensure', 'VendorsTable'],
    ['ensure', 'MaintenanceSchedulesTable'],
    ['ensure', 'MaintenanceVisitsTable'],
    ['ensure', 'ChatConversationsTable'],
    ['ensure', 'ChatMessagesTable'],
    ['ensure', 'PasswordResetTokensTable'],
    ['ensure', 'ScanRequestsTable'],
    // A table made by an early test build of "Scan several" had no Discarded column
    ['column', 'ScanRequests', 'Discarded', 'INTEGER NOT NULL DEFAULT 0'],
    ['usernames'],
    ['orphans'],
];

/** EF's HasTables: an empty file gets EF's create script, as EnsureCreated did. */
const hasTables = (db: Db): boolean =>
    Number(scalar(db, "SELECT COUNT(*) FROM \"sqlite_master\" WHERE \"type\" = 'table' AND \"rootpage\" IS NOT NULL;")) > 0;

function addColumnIfMissing(db: Db, table: string, column: string, definition: string): void {
    if (!TABLES.has(table.toLowerCase())) throw new Error(`Table '${table}' is not permitted for schema upgrades.`);
    if (!COLUMNS.has(column.toLowerCase())) throw new Error(`Column '${column}' is not permitted for schema upgrades.`);
    const exists = all(db, `PRAGMA table_info(${table})`).some((c) => String(c.name).toLowerCase() === column.toLowerCase());
    if (!exists) run(db, `ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

function makeUsersEmailNullable(db: Db): void {
    const notNull = all(db, 'PRAGMA table_info(Users)').some((c) => String(c.name).toLowerCase() === 'email' && Number(c.notnull) === 1);
    // The PRAGMA foreign_keys lines are no-ops inside the migrator's transaction, which runs with foreign keys off.
    if (notNull) for (const sql of USERS_EMAIL_REBUILD) runScript(db, sql);
}

/** A one-time step guarded by a flag row in AppSettings, written in .NET's round-trip format as C# did. */
function once(db: Db, flag: string, body: () => void): boolean {
    if (get(db, 'SELECT Value FROM AppSettings WHERE Key = ?', flag)?.Value === 'done') return false;
    body();
    run(db, "INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, 'done', ?)", flag, roundTripDate());
    return true;
}

const count = (db: Db, table: string): number => Number(scalar(db, `SELECT count(*) FROM ${ident(table)}`));
const tableExists = (db: Db, table: string): boolean =>
    scalar(db, "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = ?", table) === 1;

export const m0001: Migration = {
    id: 'm0001_adopt',
    run(db, context): RowChanges {
        const changes: RowChanges = new Map();
        const add = (table: string, rows: number): void => {
            changes.set(table, (changes.get(table) ?? 0) + rows);
        };
        if (!hasTables(db)) runScript(db, EF_SCHEMA);
        for (const step of STEPS) {
            switch (step[0]) {
                case 'column':
                    addColumnIfMissing(db, step[1], step[2], step[3]);
                    break;
                case 'users-email':
                    makeUsersEmailNullable(db);
                    break;
                case 'ensure': {
                    // Locations is the one step that adds rows: every location in use that is not a row yet
                    const before = step[1] === 'LocationsTable' && tableExists(db, 'Locations') ? count(db, 'Locations') : 0;
                    runScript(db, ENSURE[step[1]]);
                    if (step[1] === 'LocationsTable') add('Locations', count(db, 'Locations') - before);
                    break;
                }
                case 'usernames':
                    if (once(db, 'migration.activitylog.usernames', () => runScript(db, BACKFILL_USERNAMES))) add('AppSettings', 1);
                    break;
                case 'orphans': {
                    const before = count(db, 'CheckoutRecords');
                    if (once(db, 'migration.checkoutrecords.orphans', () => runScript(db, DELETE_ORPHANED_CHECKOUTS))) {
                        add('AppSettings', 1);
                        add('CheckoutRecords', count(db, 'CheckoutRecords') - before);
                    }
                    break;
                }
            }
        }
        for (const [table, rows] of changes) if (rows !== 0) context.note('rows', { table, rows });
        return changes;
    },
};
