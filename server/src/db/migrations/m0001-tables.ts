// The SQL of the C# DatabaseInitializer (src/InventoryStore.Infrastructure/Data/DatabaseInitializer.cs at 98ccc00),
// character for character: SQLite keeps the text of every CREATE in sqlite_master, so m0001_adopt leaves a database
// exactly as the C# code did (test/fixtures/db/README.md: the golden files). Frozen like every applied migration.

/** The "Ensure<Name>TableAsync" steps: CREATE TABLE and CREATE INDEX IF NOT EXISTS, a few with data steps. */
export const ENSURE = {
    CheckoutRecordsTable: `
            CREATE TABLE IF NOT EXISTS CheckoutRecords (
                Id              INTEGER PRIMARY KEY AUTOINCREMENT,
                InventoryItemId INTEGER NOT NULL,
                CheckedOutBy    TEXT    NOT NULL,
                Quantity        INTEGER NOT NULL DEFAULT 1,
                CheckedOutAt    TEXT    NOT NULL,
                CheckedInAt     TEXT    NULL,
                IsLost          INTEGER NOT NULL DEFAULT 0,
                Notes           TEXT    NULL
            );
            CREATE INDEX IF NOT EXISTS IX_CheckoutRecords_InventoryItemId
                ON CheckoutRecords (InventoryItemId);`,
    LocationsTable: `
            CREATE TABLE IF NOT EXISTS Locations (
                Id   INTEGER PRIMARY KEY AUTOINCREMENT,
                Name TEXT    NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS IX_Locations_Name ON Locations (Name);
            -- The first releases stored spaces around a location
            UPDATE InventoryItems SET Location = TRIM(Location, char(9, 10, 13, 32, 160))
                WHERE Location <> TRIM(Location, char(9, 10, 13, 32, 160));
            INSERT INTO Locations (Name)
                SELECT DISTINCT Location FROM InventoryItems
                WHERE TRIM(Location) <> '' AND Location NOT IN (SELECT Name FROM Locations)
                ORDER BY Location;`,
    NumberTemplatesTable: `
            CREATE TABLE IF NOT EXISTS NumberTemplates (
                Id         INTEGER PRIMARY KEY AUTOINCREMENT,
                Kind       INTEGER NOT NULL,
                Prefix     TEXT    NOT NULL,
                NextNumber INTEGER NOT NULL,
                Digits     INTEGER NOT NULL
            );`,
    NumberIndexes: `
            CREATE INDEX IF NOT EXISTS IX_Clients_Number ON Clients (Number COLLATE NOCASE);
            CREATE INDEX IF NOT EXISTS IX_InventoryItems_SKU ON InventoryItems (SKU COLLATE NOCASE);`,
    ClientsTable: `
            CREATE TABLE IF NOT EXISTS Clients (
                Id          INTEGER PRIMARY KEY AUTOINCREMENT,
                FirstName   TEXT    NOT NULL,
                LastName    TEXT    NULL,
                Phone       TEXT    NULL,
                DateOfBirth TEXT    NULL,
                Address     TEXT    NULL,
                Notes       TEXT    NULL,
                CreatedAt   TEXT    NOT NULL,
                UpdatedAt   TEXT    NOT NULL
            );`,
    ProductMetadataTable: `
            CREATE TABLE IF NOT EXISTS ProductMetadata (
                Id          INTEGER PRIMARY KEY AUTOINCREMENT,
                Barcode     TEXT    NOT NULL,
                Source      TEXT    NOT NULL,
                Name        TEXT    NOT NULL,
                Description TEXT    NULL,
                ImageUrl    TEXT    NULL,
                Brand       TEXT    NULL,
                Category    TEXT    NULL,
                Size        TEXT    NULL,
                Weight      TEXT    NULL,
                FetchedAt   TEXT    NOT NULL
            );
            CREATE INDEX IF NOT EXISTS IX_ProductMetadata_Barcode ON ProductMetadata (Barcode);`,
    SafetyDataSheetsTable: `
            CREATE TABLE IF NOT EXISTS SafetyDataSheets (
                Id                      INTEGER PRIMARY KEY AUTOINCREMENT,
                InventoryItemId         INTEGER NOT NULL,
                Source                  TEXT    NOT NULL,
                ChemicalName            TEXT    NOT NULL,
                Cid                     TEXT    NULL,
                CasNumber               TEXT    NULL,
                SignalWord              TEXT    NULL,
                Pictograms              TEXT    NULL,
                HazardStatements        TEXT    NULL,
                PrecautionaryStatements TEXT    NULL,
                SdsUrl                  TEXT    NULL,
                FetchedAt               TEXT    NOT NULL,
                FOREIGN KEY (InventoryItemId) REFERENCES InventoryItems (Id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS IX_SafetyDataSheets_InventoryItemId
                ON SafetyDataSheets (InventoryItemId);`,
    ItemCostsTable: `
            CREATE TABLE IF NOT EXISTS ItemCosts (
                Id               INTEGER PRIMARY KEY AUTOINCREMENT,
                InventoryItemId  INTEGER NOT NULL,
                UnitCost         TEXT    NOT NULL,
                PurchaseDate     TEXT    NULL,
                UsefulLifeMonths INTEGER NULL,
                UpdatedAt        TEXT    NOT NULL,
                FOREIGN KEY (InventoryItemId) REFERENCES InventoryItems (Id) ON DELETE CASCADE
            );
            CREATE UNIQUE INDEX IF NOT EXISTS IX_ItemCosts_InventoryItemId
                ON ItemCosts (InventoryItemId);`,
    StockMovementsTable: `
            CREATE TABLE IF NOT EXISTS StockMovements (
                Id              INTEGER PRIMARY KEY AUTOINCREMENT,
                InventoryItemId INTEGER NOT NULL,
                ChangeType      TEXT    NOT NULL,
                Quantity        INTEGER NOT NULL,
                Timestamp       TEXT    NOT NULL,
                UserId          INTEGER NULL,
                Username        TEXT    NULL,
                Notes           TEXT    NULL,
                FOREIGN KEY (InventoryItemId) REFERENCES InventoryItems (Id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS IX_StockMovements_InventoryItemId ON StockMovements (InventoryItemId);
            CREATE INDEX IF NOT EXISTS IX_StockMovements_Timestamp ON StockMovements (Timestamp);`,
    WebhookEndpointsTable: `
            CREATE TABLE IF NOT EXISTS WebhookEndpoints (
                Id         INTEGER PRIMARY KEY AUTOINCREMENT,
                Url        TEXT    NOT NULL,
                Events     TEXT    NOT NULL,
                Secret     TEXT    NULL,
                Enabled    INTEGER NOT NULL DEFAULT 1,
                CreatedAt  TEXT    NOT NULL,
                LastStatus TEXT    NULL,
                LastSentAt TEXT    NULL
            );`,
    ApiKeysTable: `
            CREATE TABLE IF NOT EXISTS ApiKeys (
                Id                   INTEGER PRIMARY KEY AUTOINCREMENT,
                Name                 TEXT    NOT NULL,
                KeyHash              TEXT    NOT NULL,
                Prefix               TEXT    NOT NULL,
                Enabled              INTEGER NOT NULL DEFAULT 1,
                CreatedAt            TEXT    NOT NULL,
                LastUsedAt           TEXT    NULL,
                RotatedAt            TEXT    NULL,
                PreviousKeyHash      TEXT    NULL,
                PreviousKeyExpiresAt TEXT    NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS IX_ApiKeys_KeyHash ON ApiKeys (KeyHash);`,
    KitComponentsTable: `
            CREATE TABLE IF NOT EXISTS KitComponents (
                Id              INTEGER PRIMARY KEY AUTOINCREMENT,
                KitItemId       INTEGER NOT NULL,
                ComponentItemId INTEGER NOT NULL,
                Quantity        INTEGER NOT NULL DEFAULT 1,
                FOREIGN KEY (KitItemId)       REFERENCES InventoryItems (Id) ON DELETE CASCADE,
                FOREIGN KEY (ComponentItemId) REFERENCES InventoryItems (Id) ON DELETE RESTRICT
            );
            CREATE INDEX IF NOT EXISTS IX_KitComponents_KitItemId       ON KitComponents (KitItemId);
            CREATE INDEX IF NOT EXISTS IX_KitComponents_ComponentItemId ON KitComponents (ComponentItemId);`,
    KitCheckoutsTable: `
            CREATE TABLE IF NOT EXISTS KitCheckouts (
                Id           INTEGER PRIMARY KEY AUTOINCREMENT,
                KitItemId    INTEGER NOT NULL,
                CheckedOutBy TEXT    NOT NULL,
                Quantity     INTEGER NOT NULL DEFAULT 1,
                CheckedOutAt TEXT    NOT NULL,
                CheckedInAt  TEXT    NULL,
                IsLost       INTEGER NOT NULL DEFAULT 0,
                Notes        TEXT    NULL,
                ClientId     INTEGER NULL
            );
            CREATE INDEX IF NOT EXISTS IX_KitCheckouts_KitItemId ON KitCheckouts (KitItemId);`,
    KitConsumableAllocationsTable: `
            CREATE TABLE IF NOT EXISTS KitConsumableAllocations (
                Id                INTEGER PRIMARY KEY AUTOINCREMENT,
                KitCheckoutId     INTEGER NOT NULL,
                ConsumableItemId  INTEGER NOT NULL,
                AllocatedQuantity INTEGER NOT NULL DEFAULT 0,
                UsedQuantity      INTEGER NOT NULL DEFAULT 0,
                ReconciledAt      TEXT    NULL,
                FOREIGN KEY (KitCheckoutId) REFERENCES KitCheckouts (Id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS IX_KitConsumableAllocations_KitCheckoutId
                ON KitConsumableAllocations (KitCheckoutId);
            CREATE INDEX IF NOT EXISTS IX_KitConsumableAllocations_ConsumableItemId
                ON KitConsumableAllocations (ConsumableItemId);`,
    VendorsTable: `
            CREATE TABLE IF NOT EXISTS Vendors (
                Id        INTEGER PRIMARY KEY AUTOINCREMENT,
                Name      TEXT    NOT NULL,
                Phone     TEXT    NULL,
                Email     TEXT    NULL,
                Address   TEXT    NULL,
                Notes     TEXT    NULL,
                CreatedAt TEXT    NOT NULL,
                UpdatedAt TEXT    NOT NULL
            );`,
    MaintenanceSchedulesTable: `
            CREATE TABLE IF NOT EXISTS MaintenanceSchedules (
                Id                 INTEGER PRIMARY KEY AUTOINCREMENT,
                InventoryItemId    INTEGER NOT NULL,
                LastMaintainedDate TEXT    NULL,
                IntervalValue      INTEGER NOT NULL DEFAULT 0,
                IntervalUnit       INTEGER NOT NULL DEFAULT 1,
                Notes              TEXT    NULL,
                UpdatedAt          TEXT    NOT NULL,
                FOREIGN KEY (InventoryItemId) REFERENCES InventoryItems (Id) ON DELETE CASCADE
            );
            CREATE UNIQUE INDEX IF NOT EXISTS IX_MaintenanceSchedules_InventoryItemId
                ON MaintenanceSchedules (InventoryItemId);`,
    MaintenanceVisitsTable: `
            CREATE TABLE IF NOT EXISTS MaintenanceVisits (
                Id                  INTEGER PRIMARY KEY AUTOINCREMENT,
                InventoryItemId     INTEGER NOT NULL,
                Quantity            INTEGER NOT NULL DEFAULT 1,
                VendorId            INTEGER NULL,
                OutForMaintenanceAt TEXT    NOT NULL,
                ReturnedAt          TEXT    NULL,
                Notes               TEXT    NULL,
                FOREIGN KEY (InventoryItemId) REFERENCES InventoryItems (Id) ON DELETE CASCADE,
                FOREIGN KEY (VendorId)        REFERENCES Vendors (Id)        ON DELETE SET NULL
            );
            CREATE INDEX IF NOT EXISTS IX_MaintenanceVisits_InventoryItemId
                ON MaintenanceVisits (InventoryItemId);`,
    ChatConversationsTable: `
            CREATE TABLE IF NOT EXISTS ChatConversations (
                Id            INTEGER PRIMARY KEY AUTOINCREMENT,
                CreatedAt     TEXT    NOT NULL,
                LastMessageAt TEXT    NOT NULL
            );`,
    ChatMessagesTable: `
            CREATE TABLE IF NOT EXISTS ChatMessages (
                Id             INTEGER PRIMARY KEY AUTOINCREMENT,
                ConversationId INTEGER NOT NULL,
                Role           INTEGER NOT NULL,
                Content        TEXT    NOT NULL,
                ToolTrace      TEXT    NULL,
                CreatedAt      TEXT    NOT NULL,
                FOREIGN KEY (ConversationId) REFERENCES ChatConversations (Id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS IX_ChatMessages_ConversationId
                ON ChatMessages (ConversationId);`,
    PasswordResetTokensTable: `
            CREATE TABLE IF NOT EXISTS PasswordResetTokens (
                Id        INTEGER PRIMARY KEY AUTOINCREMENT,
                UserId    INTEGER NOT NULL,
                TokenHash TEXT    NOT NULL,
                ExpiresAt TEXT    NOT NULL,
                CreatedAt TEXT    NOT NULL,
                UsedAt    TEXT    NULL,
                FOREIGN KEY (UserId) REFERENCES Users (Id) ON DELETE CASCADE
            );
            CREATE UNIQUE INDEX IF NOT EXISTS IX_PasswordResetTokens_TokenHash ON PasswordResetTokens (TokenHash);
            CREATE INDEX IF NOT EXISTS IX_PasswordResetTokens_UserId ON PasswordResetTokens (UserId);`,
    ScanRequestsTable: `
            CREATE TABLE IF NOT EXISTS ScanRequests (
                Id        INTEGER PRIMARY KEY AUTOINCREMENT,
                UserId    INTEGER NOT NULL,
                RequestId TEXT    NOT NULL,
                CreatedAt TEXT    NOT NULL,
                Result    TEXT    NOT NULL,
                Discarded INTEGER NOT NULL DEFAULT 0
            );
            CREATE UNIQUE INDEX IF NOT EXISTS IX_ScanRequests_UserId_RequestId ON ScanRequests (UserId, RequestId);
            CREATE INDEX IF NOT EXISTS IX_ScanRequests_CreatedAt ON ScanRequests (CreatedAt);`,
    TagsTables: `
            CREATE TABLE IF NOT EXISTS Tags (
                Id   INTEGER PRIMARY KEY AUTOINCREMENT,
                Name TEXT    NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS IX_Tags_Name ON Tags (Name);

            CREATE TABLE IF NOT EXISTS InventoryItemTags (
                InventoryItemId INTEGER NOT NULL,
                TagId           INTEGER NOT NULL,
                PRIMARY KEY (InventoryItemId, TagId),
                FOREIGN KEY (InventoryItemId) REFERENCES InventoryItems (Id) ON DELETE CASCADE,
                FOREIGN KEY (TagId)           REFERENCES Tags (Id)           ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS IX_InventoryItemTags_TagId ON InventoryItemTags (TagId);`,
    CategoriesTable: `
            CREATE TABLE IF NOT EXISTS Categories (
                Id    INTEGER PRIMARY KEY AUTOINCREMENT,
                Name  TEXT    NOT NULL,
                Color TEXT    NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS IX_Categories_Name ON Categories (Name);`,
} as const;

export type EnsureStep = keyof typeof ENSURE;

/** MakeUsersEmailNullableAsync: rebuilds Users when its Email column is NOT NULL (the first releases). */
export const USERS_EMAIL_REBUILD: readonly string[] = [
    `PRAGMA foreign_keys = OFF`,
    `CREATE TABLE Users_v2 (
                Id           INTEGER PRIMARY KEY AUTOINCREMENT,
                Username     TEXT    NOT NULL,
                FirstName    TEXT    NULL,
                LastName     TEXT    NULL,
                Email        TEXT    NULL,
                PasswordHash TEXT    NOT NULL,
                Role         INTEGER NOT NULL,
                IsActive     INTEGER NOT NULL DEFAULT 1,
                CreatedAt    TEXT    NOT NULL,
                LastLoginAt  TEXT    NULL
            )`,
    `INSERT INTO Users_v2
                (Id, Username, FirstName, LastName, Email, PasswordHash, Role, IsActive, CreatedAt, LastLoginAt)
              SELECT
                Id, Username, FirstName, LastName, Email, PasswordHash, Role, IsActive, CreatedAt, LastLoginAt
              FROM Users`,
    `DROP TABLE Users`,
    `ALTER TABLE Users_v2 RENAME TO Users`,
    `CREATE UNIQUE INDEX IF NOT EXISTS IX_Users_Username ON Users (Username)`,
    `PRAGMA foreign_keys = ON`,
];

/** CleanupOrphanedCheckoutRecordsAsync, once (flag migration.checkoutrecords.orphans). */
export const DELETE_ORPHANED_CHECKOUTS = `
                DELETE FROM CheckoutRecords
                WHERE InventoryItemId NOT IN (SELECT Id FROM InventoryItems);`;

/** BackfillActivityLogUsernamesAsync, once (flag migration.activitylog.usernames). */
export const BACKFILL_USERNAMES = `
                UPDATE ActivityLogs
                SET Username = (SELECT u.Username FROM Users u WHERE u.Id = ActivityLogs.UserId)
                WHERE UserId IS NOT NULL
                  AND EXISTS (SELECT 1 FROM Users u WHERE u.Id = ActivityLogs.UserId);`;
