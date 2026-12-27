-- A database of version 1.0.0 with rows in every table, for db-next-migration.test.ts: what every later release must be able to update.
-- Frozen: once 1.0.0 is out, nothing in here changes any more, whatever becomes of the tables. Every row is made up; nothing is from a
-- real installation. alex and sam have the password Frozen-Test-1234, and the token of the sign-in of alex is
-- sign-in-of-alex-in-the-frozen-database-1-0-

CREATE TABLE "ActivityLogs" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "UserId" INTEGER NULL,
    "Username" TEXT NOT NULL,
    "Action" TEXT NOT NULL,
    "EntityType" TEXT NULL,
    "EntityId" INTEGER NULL,
    "Details" TEXT NULL,
    "Timestamp" TEXT NOT NULL
);

CREATE TABLE "ApiKeys" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "Name" TEXT NOT NULL,
    "KeyHash" TEXT NOT NULL,
    "Prefix" TEXT NOT NULL,
    "Enabled" INTEGER NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    "LastUsedAt" TEXT NULL,
    "RotatedAt" TEXT NULL,
    "PreviousKeyHash" TEXT NULL,
    "PreviousKeyExpiresAt" TEXT NULL
);

CREATE TABLE "AppSettings" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "Key" TEXT NOT NULL,
    "Value" TEXT NULL,
    "UpdatedAt" TEXT NOT NULL
);

CREATE TABLE "AuditCuts" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "EntryId" INTEGER NOT NULL,
    "StartHash" TEXT NOT NULL,
    "LastId" INTEGER NOT NULL,
    "LastHash" TEXT NOT NULL,
    "Entries" INTEGER NOT NULL,
    "At" TEXT NOT NULL
);

CREATE TABLE "AuditEntries" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "At" TEXT NOT NULL,
    "Batch" INTEGER NOT NULL,
    "UserId" INTEGER NULL,
    "Username" TEXT NULL,
    "Origin" TEXT NOT NULL,
    "ApiKeyId" INTEGER NULL,
    "ApiKeyName" TEXT NULL,
    "Action" TEXT NOT NULL,
    "EntityType" TEXT NULL,
    "EntityId" INTEGER NULL,
    "ValuesHash" TEXT NULL,
    "TakenFrom" TEXT NULL,
    "Hash" TEXT NOT NULL
);

CREATE TABLE "AuditValues" (
    "EntryId" INTEGER NOT NULL PRIMARY KEY,
    "Data" TEXT NOT NULL,
    FOREIGN KEY ("EntryId") REFERENCES "AuditEntries" ("Id")
);

CREATE TABLE "Categories" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "Name" TEXT NOT NULL,
    "Color" TEXT NULL,
    "LocationRequired" INTEGER NOT NULL,
    "NumberTemplateId" INTEGER NULL
);

CREATE TABLE "CheckPlaces" (
    "LocationId" INTEGER NOT NULL PRIMARY KEY,
    FOREIGN KEY ("LocationId") REFERENCES "Locations" ("Id") ON DELETE CASCADE
);

CREATE TABLE "CheckRecords" (
    "CheckoutRecordId" INTEGER NOT NULL PRIMARY KEY,
    "LocationId" INTEGER NULL,
    FOREIGN KEY ("CheckoutRecordId") REFERENCES "CheckoutRecords" ("Id") ON DELETE CASCADE,
    FOREIGN KEY ("LocationId") REFERENCES "Locations" ("Id") ON DELETE SET NULL
);

CREATE TABLE "CheckoutRecords" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "InventoryItemId" INTEGER NOT NULL,
    "CheckedOutBy" TEXT NOT NULL,
    "Quantity" INTEGER NOT NULL,
    "CheckedOutAt" TEXT NOT NULL,
    "CheckedInAt" TEXT NULL,
    "IsLost" INTEGER NOT NULL,
    "Notes" TEXT NULL,
    "ClientId" INTEGER NULL,
    "JobNumber" TEXT NULL,
    "WrittenOffAt" TEXT NULL,
    "WrittenOffBy" TEXT NULL,
    "KitCheckoutId" INTEGER NULL,
    "UnitId" INTEGER NULL,
    "InstalledInUnitId" INTEGER NULL,
    "InstalledInClientMachineId" INTEGER NULL,
    "ComesBack" INTEGER NULL,
    "InstalledForClientId" INTEGER NULL,
    FOREIGN KEY ("KitCheckoutId") REFERENCES "KitCheckouts" ("Id") ON DELETE CASCADE,
    FOREIGN KEY ("UnitId") REFERENCES "ItemUnits" ("Id") ON DELETE SET NULL,
    FOREIGN KEY ("InstalledInUnitId") REFERENCES "ItemUnits" ("Id"),
    FOREIGN KEY ("InstalledInClientMachineId") REFERENCES "ClientMachines" ("Id")
);

CREATE TABLE "ClientMachines" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "ClientId" INTEGER NOT NULL,
    "Name" TEXT NOT NULL,
    "Number" TEXT NOT NULL,
    "NumberKey" TEXT NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    FOREIGN KEY ("ClientId") REFERENCES "Clients" ("Id")
);

CREATE TABLE "Clients" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "Number" TEXT NULL,
    "FirstName" TEXT NOT NULL,
    "LastName" TEXT NULL,
    "Phone" TEXT NULL,
    "Email" TEXT NULL,
    "DateOfBirth" TEXT NULL,
    "Address" TEXT NULL,
    "Notes" TEXT NULL,
    "CreatedAt" TEXT NOT NULL,
    "UpdatedAt" TEXT NOT NULL
);

CREATE TABLE "InventoryItemTags" (
    "InventoryItemId" INTEGER NOT NULL,
    "TagId" INTEGER NOT NULL,
    PRIMARY KEY ("InventoryItemId", "TagId"),
    FOREIGN KEY ("InventoryItemId") REFERENCES "InventoryItems" ("Id") ON DELETE CASCADE,
    FOREIGN KEY ("TagId") REFERENCES "Tags" ("Id") ON DELETE CASCADE
);

CREATE TABLE "InventoryItems" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "Name" TEXT NOT NULL,
    "Quantity" INTEGER NOT NULL,
    "Description" TEXT NULL,
    "Location" TEXT NULL,
    "LocationRequired" INTEGER NOT NULL,
    "SKU" TEXT NULL,
    "MinimumQuantity" INTEGER NOT NULL,
    "ScanWarning" TEXT NULL,
    "ExpiryDate" TEXT NULL,
    "CategoryId" INTEGER NULL,
    "IsPublic" INTEGER NOT NULL,
    "IsMetadataMatched" INTEGER NOT NULL,
    "SelectedMetadataId" INTEGER NULL,
    "CreatedAt" TEXT NOT NULL,
    "UpdatedAt" TEXT NOT NULL,
    "CreatedByUserId" INTEGER NOT NULL,
    "ItemType" INTEGER NOT NULL,
    "AllowPartial" INTEGER NULL,
    "CheckedOutCount" INTEGER NULL,
    "LostCount" INTEGER NULL,
    "OutForMaintenanceCount" INTEGER NULL,
    FOREIGN KEY ("CategoryId") REFERENCES "Categories" ("Id") ON DELETE SET NULL,
    FOREIGN KEY ("SelectedMetadataId") REFERENCES "ProductMetadata" ("Id") ON DELETE SET NULL
);

CREATE TABLE "ItemCosts" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "InventoryItemId" INTEGER NOT NULL,
    "UnitCost" TEXT NOT NULL,
    "PurchaseDate" TEXT NULL,
    "UsefulLifeMonths" INTEGER NULL,
    "UpdatedAt" TEXT NOT NULL,
    FOREIGN KEY ("InventoryItemId") REFERENCES "InventoryItems" ("Id") ON DELETE CASCADE
);

CREATE TABLE "ItemUnits" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "InventoryItemId" INTEGER NOT NULL,
    "SerialNumber" TEXT NOT NULL,
    "SerialKey" TEXT NOT NULL,
    "LocationId" INTEGER NULL,
    "CreatedAt" TEXT NOT NULL,
    "RetiredAt" TEXT NULL,
    "LeftStock" INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY ("InventoryItemId") REFERENCES "InventoryItems" ("Id") ON DELETE CASCADE,
    FOREIGN KEY ("LocationId") REFERENCES "Locations" ("Id") ON DELETE SET NULL
);

CREATE TABLE "KitCheckouts" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "KitItemId" INTEGER NOT NULL,
    "CheckedOutBy" TEXT NOT NULL,
    "Quantity" INTEGER NOT NULL,
    "CheckedOutAt" TEXT NOT NULL,
    "CheckedInAt" TEXT NULL,
    "IsLost" INTEGER NOT NULL,
    "Notes" TEXT NULL,
    "ClientId" INTEGER NULL,
    "JobNumber" TEXT NULL,
    "NeedsReconciliation" INTEGER NOT NULL,
    "ReconciledAt" TEXT NULL
);

CREATE TABLE "KitComponents" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "KitItemId" INTEGER NOT NULL,
    "ComponentItemId" INTEGER NOT NULL,
    "Quantity" INTEGER NOT NULL,
    FOREIGN KEY ("KitItemId") REFERENCES "InventoryItems" ("Id") ON DELETE CASCADE,
    FOREIGN KEY ("ComponentItemId") REFERENCES "InventoryItems" ("Id") ON DELETE RESTRICT
);

CREATE TABLE "KitConsumableAllocations" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "KitCheckoutId" INTEGER NOT NULL,
    "ConsumableItemId" INTEGER NOT NULL,
    "AllocatedQuantity" INTEGER NOT NULL,
    "UsedQuantity" INTEGER NOT NULL,
    "ReconciledAt" TEXT NULL,
    FOREIGN KEY ("KitCheckoutId") REFERENCES "KitCheckouts" ("Id") ON DELETE CASCADE
);

CREATE TABLE "Locations" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "Name" TEXT NOT NULL,
    "ParentId" INTEGER NULL,
    FOREIGN KEY ("ParentId") REFERENCES "Locations" ("Id") ON DELETE SET NULL
);

CREATE TABLE "LookupCache" (
    "Service" TEXT NOT NULL,
    "Query" TEXT NOT NULL,
    "Version" INTEGER NOT NULL,
    "Outcome" TEXT NOT NULL,
    "Result" TEXT NULL,
    "FetchedAt" TEXT NOT NULL,
    "ExpiresAt" TEXT NOT NULL,
    PRIMARY KEY ("Service", "Query")
);

CREATE TABLE "MaintenanceSchedules" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "InventoryItemId" INTEGER NOT NULL,
    "LastMaintainedDate" TEXT NULL,
    "IntervalValue" INTEGER NOT NULL,
    "IntervalUnit" INTEGER NOT NULL,
    "Notes" TEXT NULL,
    "UpdatedAt" TEXT NOT NULL,
    FOREIGN KEY ("InventoryItemId") REFERENCES "InventoryItems" ("Id") ON DELETE CASCADE
);

CREATE TABLE "MaintenanceVisits" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "InventoryItemId" INTEGER NOT NULL,
    "Quantity" INTEGER NOT NULL,
    "VendorId" INTEGER NULL,
    "OutForMaintenanceAt" TEXT NOT NULL,
    "ReturnedAt" TEXT NULL,
    "Notes" TEXT NULL,
    FOREIGN KEY ("InventoryItemId") REFERENCES "InventoryItems" ("Id") ON DELETE CASCADE,
    FOREIGN KEY ("VendorId") REFERENCES "Vendors" ("Id") ON DELETE SET NULL
);

CREATE TABLE "NodeState" (
    "Key" TEXT NOT NULL PRIMARY KEY,
    "Value" TEXT NOT NULL
);

CREATE TABLE "NotificationDeliveries" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "NotificationId" INTEGER NOT NULL,
    "Key" TEXT NOT NULL,
    "Channel" TEXT NOT NULL,
    "Target" TEXT NOT NULL,
    "Recipient" INTEGER NULL,
    "GroupKey" TEXT NULL,
    "Body" TEXT NULL,
    "State" TEXT NOT NULL,
    "Attempts" INTEGER NOT NULL DEFAULT 0,
    "NextAt" INTEGER NOT NULL,
    "NotAfter" INTEGER NOT NULL,
    "ClaimToken" TEXT NULL,
    "LeaseUntil" INTEGER NULL,
    "CreatedAt" INTEGER NOT NULL,
    "DoneAt" INTEGER NULL,
    "LastResult" TEXT NULL
);

CREATE TABLE "Notifications" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "Kind" TEXT NOT NULL,
    "Name" TEXT NOT NULL,
    "Payload" TEXT NOT NULL,
    "CreatedAt" INTEGER NOT NULL
);

CREATE TABLE "NumberTemplates" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "Kind" INTEGER NOT NULL,
    "Prefix" TEXT NOT NULL,
    "NextNumber" INTEGER NOT NULL,
    "Digits" INTEGER NOT NULL
);

CREATE TABLE "PasswordResetTokens" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "UserId" INTEGER NOT NULL,
    "TokenHash" TEXT NOT NULL,
    "ExpiresAt" TEXT NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    "UsedAt" TEXT NULL,
    FOREIGN KEY ("UserId") REFERENCES "Users" ("Id") ON DELETE CASCADE
);

CREATE TABLE "ProductMetadata" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "Barcode" TEXT NOT NULL,
    "Source" TEXT NOT NULL,
    "Name" TEXT NOT NULL,
    "Description" TEXT NULL,
    "ImageUrl" TEXT NULL,
    "Brand" TEXT NULL,
    "Category" TEXT NULL,
    "Size" TEXT NULL,
    "Weight" TEXT NULL,
    "FetchedAt" TEXT NOT NULL
);

CREATE TABLE "SafetyDataSheets" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "InventoryItemId" INTEGER NOT NULL,
    "Source" TEXT NOT NULL,
    "ChemicalName" TEXT NOT NULL,
    "Cid" TEXT NULL,
    "CasNumber" TEXT NULL,
    "SignalWord" TEXT NULL,
    "Pictograms" TEXT NULL,
    "HazardStatements" TEXT NULL,
    "PrecautionaryStatements" TEXT NULL,
    "SdsUrl" TEXT NULL,
    "FetchedAt" TEXT NOT NULL,
    FOREIGN KEY ("InventoryItemId") REFERENCES "InventoryItems" ("Id") ON DELETE CASCADE
);

CREATE TABLE "ScanRequests" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "UserId" INTEGER NOT NULL,
    "RequestId" TEXT NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    "Result" TEXT NOT NULL,
    "Discarded" INTEGER NOT NULL
);

CREATE TABLE "SchemaMigrations" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "AppliedAt" TEXT NOT NULL
);

CREATE VIRTUAL TABLE "SearchCheckouts" USING fts5("Who", "Job", "Notes", tokenize = 'trigram case_sensitive 1');

CREATE VIRTUAL TABLE "SearchItems" USING fts5("Name", "Sku", "More", "Product", "Hazard", "Serials", "Who", "Job", "Notes", tokenize = 'trigram case_sensitive 1');

CREATE VIRTUAL TABLE "SearchLog" USING fts5("Entry", tokenize = 'trigram case_sensitive 1');

CREATE TABLE "SearchQueue" (
    "Id" INTEGER NOT NULL PRIMARY KEY,
    "Part" TEXT NOT NULL,
    "Kind" TEXT NOT NULL,
    "Of" INTEGER NOT NULL
);

CREATE TABLE "SearchState" (
    "Part" TEXT NOT NULL PRIMARY KEY,
    "Version" INTEGER NOT NULL
);

CREATE TABLE "Sessions" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "UserId" INTEGER NOT NULL,
    "UserCreatedAt" TEXT NOT NULL,
    "Stamp" TEXT NOT NULL,
    "Persistent" INTEGER NOT NULL,
    "CreatedAt" INTEGER NOT NULL,
    "ExpiresAt" INTEGER NOT NULL,
    "RenewedAt" INTEGER NOT NULL,
    "EndedAt" INTEGER NULL,
    FOREIGN KEY ("UserId") REFERENCES "Users" ("Id") ON DELETE CASCADE
);

CREATE TABLE "StockMovements" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "InventoryItemId" INTEGER NOT NULL,
    "ChangeType" TEXT NOT NULL,
    "Quantity" INTEGER NOT NULL,
    "Timestamp" TEXT NOT NULL,
    "UserId" INTEGER NULL,
    "Username" TEXT NULL,
    "Notes" TEXT NULL,
    "JobNumber" TEXT NULL,
    "ClientId" INTEGER NULL,
    "UsedBy" TEXT NULL,
    "KitCheckoutId" INTEGER NULL,
    FOREIGN KEY ("InventoryItemId") REFERENCES "InventoryItems" ("Id") ON DELETE CASCADE
);

CREATE TABLE "Tags" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "Name" TEXT NOT NULL
);

CREATE TABLE "Users" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "Username" TEXT NOT NULL,
    "FirstName" TEXT NULL,
    "LastName" TEXT NULL,
    "Email" TEXT NULL,
    "PasswordHash" TEXT NOT NULL,
    "Role" INTEGER NOT NULL,
    "IsActive" INTEGER NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    "LastLoginAt" TEXT NULL,
    "SecurityStamp" TEXT NULL,
    "AccentColor" TEXT NULL
);

CREATE TABLE "Vendors" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "Name" TEXT NOT NULL,
    "Phone" TEXT NULL,
    "Email" TEXT NULL,
    "Address" TEXT NULL,
    "Notes" TEXT NULL,
    "CreatedAt" TEXT NOT NULL,
    "UpdatedAt" TEXT NOT NULL
);

CREATE TABLE "WebhookEndpoints" (
    "Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "Url" TEXT NOT NULL,
    "Events" TEXT NOT NULL,
    "Secret" TEXT NULL,
    "Enabled" INTEGER NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    "LastStatus" TEXT NULL,
    "LastSentAt" TEXT NULL
);

INSERT INTO "ActivityLogs" ("Id", "UserId", "Username", "Action", "EntityType", "EntityId", "Details", "Timestamp") VALUES
(1, 1, 'alex', 'Consume', 'InventoryItem', 1, 'Consumed 12x ''Schrauben 4 × 40'' (job JOB-7)', '2026-12-15 09:00:00'),
(2, 1, 'alex', 'Restock', 'InventoryItem', 1, 'Restocked 5x ''Schrauben 4 × 40'': New box', '2026-12-15 09:00:00'),
(3, 1, 'alex', 'CheckOut', 'InventoryItem', 2, '''Sam'' checked out 1x ''Drill''', '2026-12-15 09:00:00'),
(4, 1, 'alex', 'CheckIn', 'InventoryItem', 2, '''Sam'' checked in 1x ''Drill''', '2026-12-15 15:00:00'),
(5, 1, 'alex', 'CheckOut', 'InventoryItem', 5, '''Kai Example'' checked out 1x ''Pump (S/N pmp-a1)'' (job JOB-8)', '2026-12-15 15:00:00'),
(6, 1, 'alex', 'CheckOut', 'InventoryItem', 5, '''Kim'' checked out 1x ''Pump (S/N PMP-B2)''', '2026-12-15 15:00:00'),
(7, 1, 'alex', 'Lost', 'InventoryItem', 5, '1x ''Pump (S/N PMP-B2)'' marked as lost (checked out by ''Kim'')', '2026-12-15 15:00:00'),
(8, 5, 'left', 'Updated', 'Item', 9, 'Deleted since', '2026-12-16 08:00:00');

INSERT INTO "ApiKeys" ("Id", "Name", "KeyHash", "Prefix", "Enabled", "CreatedAt", "LastUsedAt", "RotatedAt", "PreviousKeyHash", "PreviousKeyExpiresAt") VALUES
(1, 'Shop', '97e086da4784220af98a42170035b371eac5e0d08c8ac4228d0c5b9c0f0b9e22', 'frozen00', 0, '2026-12-14 08:00:00', NULL, NULL, NULL, NULL);

INSERT INTO "AppSettings" ("Id", "Key", "Value", "UpdatedAt") VALUES
(1, 'app.name', 'Lager Müller & Söhne', '2025-03-03 09:00:00'),
(2, 'module.search.closed', 'true', '2025-03-03 09:00:00'),
(3, 'module.search.log', 'true', '2025-03-03 09:00:00'),
(4, 'module.audit.keep', 'forever', '2026-12-17 03:00:00');

INSERT INTO "AuditCuts" ("Id", "EntryId", "StartHash", "LastId", "LastHash", "Entries", "At") VALUES
(1, 48, 'df82195a67dcbf8f3e839ce0df5a078a0e0632ff84f9596cbf6b2c6046e90ead', 17, '3da17544faffdbba85c1e6e48a42b7ca0662b834f062230c28e7fd37af5ffe78', 17, '2026-12-17 03:00:00');

INSERT INTO "AuditEntries" ("Id", "At", "Batch", "UserId", "Username", "Origin", "ApiKeyId", "ApiKeyName", "Action", "EntityType", "EntityId", "ValuesHash", "TakenFrom", "Hash") VALUES
(18, '2026-12-14 08:00:00', 18, 1, 'alex', 'page', NULL, NULL, 'Created', 'InventoryItem', 1, '96d287a3244da2cb1bbc2ae6bb96b4470e9e18dd958fdc89e83e6411e3c813f7', NULL, '662a868a29cfd5204612e9fd8ade1a829ae2d6b51f108a5abe4b35edf6f66574'),
(19, '2026-12-14 08:00:00', 18, 1, 'alex', 'page', NULL, NULL, 'Created', 'InventoryItem', 2, '48e0ec52ccf6148c1511efee9c92aa1db3bc136e4332df4b92e30957dbaf7259', NULL, 'f541a459f9f0a123192f862bb355d93db076887f408afd49bc4aafdf10ee4295'),
(20, '2026-12-14 08:00:00', 18, 1, 'alex', 'page', NULL, NULL, 'Created', 'InventoryItem', 3, 'e0bd497d2e22f48632336d0c2c1c540690c8dbe35760376992bba6825db23375', NULL, '5e3c057913cae53f464ad41138b66a133e97e178c318b67077a57157f95d838a'),
(21, '2026-12-14 08:00:00', 18, 1, 'alex', 'page', NULL, NULL, 'Created', 'InventoryItem', 4, 'f01dcb378206c3ee88d684ffd76a7218c90743ba41f8d02c4468b4bf55d4cbf3', NULL, 'f0efc8bf1cec4ee6de4e2babdffde90f8cb13c4d95bc788f5fed96cf725f44c3'),
(22, '2026-12-14 08:00:00', 18, 1, 'alex', 'page', NULL, NULL, 'Created', 'InventoryItem', 5, '8464e657504bb1e8b52af6ac067e7f700b9c09ba85e5871d33c158b9d8026f2b', NULL, '6d2d08a369922515b11eb451b2e51fe8783e45fbfb24e934f95bac95fb012b99'),
(23, '2026-12-14 08:00:00', 18, 1, 'alex', 'page', NULL, NULL, 'Created', 'InventoryItem', 6, 'aeea0b5efef2cf213fbe10a6647083266ba7c3c519367f8dfabcfc73f0a42fcf', NULL, '8be8e761de01d8ad1fb12a6edae056c2fad2f75add2d913638a2633bfa4b0529'),
(24, '2026-12-14 08:00:00', 18, 1, 'alex', 'page', NULL, NULL, 'Created', 'InventoryItem', 9, '1f1f9b32c345754c8168879cfc24e20e3fde50b9400804838edbd610642da09d', NULL, '708317e355737dbd957ba647bba495392175a49e21a1c0730b4c6d529fce7983'),
(25, '2026-12-14 08:00:00', 18, 1, 'alex', 'page', NULL, NULL, 'Created', 'Client', 1, '5a78dfb5aa161cfbba49673be28343710becfb46c0b303d513553ec64c8d2426', NULL, 'ac56fc5043a0a781a0a8e20bf39a60bce2b9b1b4fc9be7e0dc8e728e6850efc2'),
(26, '2026-12-14 08:00:00', 18, 1, 'alex', 'page', NULL, NULL, 'Created', 'Client', 2, 'b3282a4658c762d783c18ad22776e8c2c4b298c9deaf6a49244a69a8a1ccd89c', NULL, '020480bb77c1756042f1e9f81ac9e469b3b6847ebaa1cbb828e8a1936ebd0a76'),
(27, '2026-12-14 08:00:00', 18, 1, 'alex', 'page', NULL, NULL, 'Created', 'Client', 7, 'd3ea9ef285fb53f704b3451834b421b2f0807b53c71e91a53dbde457131868ab', NULL, '30bb6931c92712762fc2431e4a2fa06af6917b51b89274cbd051105403602b6d'),
(28, '2026-12-14 08:00:00', 18, 1, 'alex', 'page', NULL, NULL, 'Created', 'ClientMachine', 1, 'd55d596a735b6968a7bf29172c6ad01007f54b2575e3e3b1d2c0606513da2607', NULL, 'def9d0af6db1f1f20acd02c0eafe9a3dde4fed28e51c1001617a6bda9cfcb405'),
(29, '2026-12-14 08:00:00', 18, 1, 'alex', 'page', NULL, NULL, 'Created', 'ApiKey', 1, '73bfeaee7ea797673becb3d1b2c6d8fed45bd7fc3635f0941daa7f16460e7627', NULL, '96f4822c6f0dbf6fcf91f5a22a16b4076185031892a588018eee6eeb5dcc199b'),
(30, '2026-12-14 08:00:00', 18, 1, 'alex', 'page', NULL, NULL, 'Created', 'WebhookEndpoint', 1, '5ea993dd75b900d09c58686bb5c2fadcf1954e4d6cfab3ff40a442e17a81bc29', NULL, '16eb5f2c98b46dbf8da8b4c2df3aa61601845428ebff6da591ed4addfdd7043a'),
(31, '2026-12-15 09:00:00', 31, 1, 'alex', 'page', NULL, NULL, 'Consume', 'InventoryItem', 1, 'c69658db330acaf2fe92033dc87dd65fa02bf659e949e848249da9520a2ec1d9', NULL, 'b3ab0a96865640edb93874925cb3057a03c1aa62e5a4ee4191ea430f98118beb'),
(32, '2026-12-15 09:00:00', 32, 1, 'alex', 'page', NULL, NULL, 'Restock', 'InventoryItem', 1, 'a69abd7880bf1fc30c69f367fedbc3e148bda87ffffa10f2097495da3c41efaf', NULL, '3cf654aeb5791fdb156ff341ecfefd4a8441228cf1dc3b67437d8e59da7644a2'),
(33, '2026-12-15 09:00:00', 33, 1, 'alex', 'page', NULL, NULL, 'CheckOut', 'InventoryItem', 2, '5f12b98baf539149f075904167ca4fec624de148ab045e584f709a3fee3ba150', NULL, '041247051679260b35663571fa2b2031d54ce0b02db6443b00ba564a3db68b5d'),
(34, '2026-12-15 15:00:00', 34, 1, 'alex', 'page', NULL, NULL, 'CheckIn', 'InventoryItem', 2, 'edc1dea40fac3042fdc42a49c8fa1173ebd97e2407119cb272f6d716e19dfa73', NULL, '21fbc6543282ea937a749dac91343de14e902826d8ff63f85cdb90b022271e9d'),
(35, '2026-12-15 15:00:00', 35, 1, 'alex', 'page', NULL, NULL, 'CheckOut', 'InventoryItem', 5, 'd218698d1e4ad5751a605e3e05eb1cf459b30f92f91c1c4fa6942b09c560cdef', NULL, '6b15563b878714e78eb028c1b61193726d2218f38b8e70929abe8233d2e33e72'),
(36, '2026-12-15 15:00:00', 36, 1, 'alex', 'page', NULL, NULL, 'CheckOut', 'InventoryItem', 5, '88a631389b2fb87103f7d3364b24669fa0d6bfd888cd82a3b22a53e66084f83a', NULL, '5f2988f0ab0e8701fdca136f231edf823a88ce01b571cf4c283da2e00a9aecca'),
(37, '2026-12-15 15:00:00', 37, 1, 'alex', 'page', NULL, NULL, 'Lost', 'InventoryItem', 5, '1cfaf789361d088d65996ae1dd3260a9995ca92ec9620b01c1f8e9eeaaa3a3bc', NULL, 'b3c7411cb4480d2022d03e5457839aa1946bdc6d1aa53cc9cdfe0258598db81e'),
(38, '2026-12-16 09:00:00', 38, 1, 'alex', 'page', NULL, NULL, 'Updated', 'InventoryItem', 4, '63320dcd7629948dab179a1c4312ca271693ad782d9d1050d03d5dae674c3fb1', NULL, 'daca364a9f8b54ed5f4646657ccbe606ab8f77f7f5fe49467d3067c52090f3a6'),
(39, '2026-12-16 09:00:00', 38, 1, 'alex', 'page', NULL, NULL, 'Updated', 'InventoryItem', 5, '02692be0779676ed9e60983e8ff332740049a425b52e17231a40e211f18e8233', NULL, '0111eeb69b023302aaf25815523824e52ab234719b001470ce459473586760fc'),
(40, '2026-12-16 09:00:00', 38, 1, 'alex', 'page', NULL, NULL, 'Updated', 'InventoryItem', 2, 'f448e616707aece46dbc2673712989a150d64be550d7aae65149394245b7a8f2', NULL, '3a8e20f0cfe51a55ec8ee91feba84e76a790ea3e2363bf89669a3829fbd28504'),
(41, '2026-12-16 09:00:00', 38, 1, 'alex', 'page', NULL, NULL, 'Updated', 'InventoryItem', 3, '6e85ff5b6cc5696ad00fb4304af3a5134c0c97e041b722851f77d016281cf7b1', NULL, 'e98745b6e17b533f53f200de476c8acb773579a0ad6e97d6e448f9ad15888ca9'),
(42, '2026-12-16 09:00:00', 38, 1, 'alex', 'page', NULL, NULL, 'Deleted', 'InventoryItem', 9, '9862376497df19a458394bec257ffc98aecf628f622067a0bc67b4ad4b1bace6', NULL, '4e64193e615bfeb5add8a81272d2d338665052d8fbfa187ebe52f0bf8906d0ab'),
(43, '2026-12-16 09:00:00', 38, 1, 'alex', 'page', NULL, NULL, 'ValuesErased', 'User', 5, '99dc0bbc4f153821ce1137a71edb88bd23ee1a674068781f657d0ae203b7c700', NULL, '4e2b104709d73b5880f61d5a2c5278ae2822cd624f2cecfe20c3dc7a1ec9efae'),
(44, '2026-12-16 09:00:00', 38, 1, 'alex', 'page', NULL, NULL, 'Deleted', 'User', 5, '7575d8299924c54333f7a61f4cfe20d689ec283c01c52ed71ff1dceb1e3b18e3', NULL, '7e924821f9d61c3a95cbcf86e6fd272289e829298a4c87b9af9a2e501437f6c5'),
(45, '2026-12-16 09:00:00', 45, 1, 'alex', 'page', NULL, NULL, 'ValuesErased', 'Client', 7, '6294149c2c771791fe027afeb1fc4f09127992f510e78e71126f5eb3b95f76b6', NULL, 'eb86eeabcc559272190ebe76878ea7f10862a34ffdbcfc139afc92ea1309b741'),
(46, '2026-12-16 09:00:00', 45, 1, 'alex', 'page', NULL, NULL, 'Deleted', 'Client', 7, '778ae269eabcca68c872ad18a6d2a1eabbeb231d6fe57118ee1b37c580400b58', NULL, '3706b193a4445b592d0d8cf02deb989446b2f07bd7ff472f06833961dd7533cb'),
(47, '2026-12-17 03:00:00', 47, 1, 'alex', 'page', NULL, NULL, 'Created', 'AppSetting', 4, '700523a802d0069092bfc50958f6cc24d3bece213a0ca0922cd7919b3321a173', NULL, '0c21cd080e50deceef98b587fb26dbb922abd238f19b6251c18d6ba86b08d929'),
(48, '2026-12-17 03:00:00', 48, NULL, NULL, 'server', NULL, NULL, 'HistoryShortened', 'Server', NULL, '124e13cde233854d2f539e8fbc7f3ab8242c78ad98bbbd8dd9139ffd64687036', NULL, 'eb506e26212c028cb2281a1b1eefb9df93c853a0b2866d502f95dbfe9e87ceab'),
(49, '2026-12-17 03:00:00', 49, 1, 'alex', 'page', NULL, NULL, 'Updated', 'AppSetting', 4, '491cd54a45aada50055ffb1e6b04f9ee605c8f8d4ac5582e279409f8c1e75b4b', NULL, '3e9ca32845cd239780d57f7c2f90e6730c624efed5c5a0a79de2c5b3501efb45');

INSERT INTO "AuditValues" ("EntryId", "Data") VALUES
(18, '{"name":"Schrauben 4 × 40","rows":[{"table":"InventoryItems","id":1,"new":{"Name":"Schrauben 4 × 40","Quantity":100,"Description":"Box of 100\nsteel; it''s zinc-plated","Location":"Shelf A","LocationRequired":0,"SKU":"SCR-440","MinimumQuantity":10,"CategoryId":{"id":2,"name":"Verbrauch; täglich"},"IsPublic":1,"IsMetadataMatched":0,"CreatedByUserId":1,"ItemType":0}},{"table":"InventoryItemTags","id":[1,1],"new":{"TagId":{"id":1,"name":"red"}}},{"table":"InventoryItemTags","id":[1,2],"new":{"TagId":{"id":2,"name":"blue"}}}],"salt":"afd2706f51e9e9854795beede6b7d6b3"}'),
(19, '{"name":"Drill","rows":[{"table":"InventoryItems","id":2,"new":{"Name":"Drill","Quantity":3,"Location":"Shelf A","LocationRequired":1,"SKU":"DRL-1","MinimumQuantity":0,"ScanWarning":"Charge it first","CategoryId":{"id":1,"name":"Tools"},"IsPublic":0,"IsMetadataMatched":0,"CreatedByUserId":1,"ItemType":1}},{"table":"ItemCosts","id":1,"new":{"UnitCost":"129.90","PurchaseDate":"2025-05-02 00:00:00","UsefulLifeMonths":60}},{"table":"MaintenanceSchedules","id":1,"new":{"LastMaintainedDate":"2026-06-01 00:00:00","IntervalValue":12,"IntervalUnit":1,"Notes":"Oil"}},{"table":"MaintenanceVisits","id":1,"new":{"Quantity":1,"VendorId":{"id":1,"name":"Fixit Ltd"},"OutForMaintenanceAt":"2026-12-14 08:00:00","Notes":"New battery"}}],"salt":"a32241b707a4d6dfdbda941e718e85ac"}'),
(20, '{"name":"Glue","rows":[{"table":"InventoryItems","id":3,"new":{"Name":"Glue","Quantity":7,"LocationRequired":0,"SKU":"GLU-7","MinimumQuantity":0,"ExpiryDate":"2027-06-30 00:00:00","IsPublic":0,"IsMetadataMatched":0,"CreatedByUserId":1,"ItemType":0}},{"table":"SafetyDataSheets","id":1,"new":{"Source":"made up","ChemicalName":"Ethanol","Cid":"702","CasNumber":"64-17-5","SignalWord":"Danger","Pictograms":"GHS02","HazardStatements":"H225","PrecautionaryStatements":"P210","FetchedAt":"2026-12-14 08:00:00"}}],"salt":"b60367bf0fe66dc9857fd515e45ed74f"}'),
(21, '{"name":"Repair kit","rows":[{"table":"InventoryItems","id":4,"new":{"Name":"Repair kit","Quantity":1,"LocationRequired":0,"SKU":"KIT-1","MinimumQuantity":0,"IsPublic":0,"IsMetadataMatched":0,"CreatedByUserId":1,"ItemType":2,"AllowPartial":1}},{"table":"KitComponents","id":1,"new":{"ComponentItemId":{"id":2,"name":"Drill"},"Quantity":1}},{"table":"KitComponents","id":2,"new":{"ComponentItemId":{"id":3,"name":"Glue"},"Quantity":2}}],"salt":"e136962b66f009ebc42d0d32d7c08aae"}'),
(22, '{"name":"Pump","rows":[{"table":"InventoryItems","id":5,"new":{"Name":"Pump","Quantity":2,"LocationRequired":0,"SKU":"PMP-2","MinimumQuantity":0,"CategoryId":{"id":1,"name":"Tools"},"IsPublic":0,"IsMetadataMatched":0,"CreatedByUserId":1,"ItemType":1}},{"table":"ItemUnits","id":1,"new":{"SerialNumber":"pmp-a1","LocationId":{"id":2,"name":"Shelf A"},"CreatedAt":"2026-12-14 08:00:00","LeftStock":0}},{"table":"ItemUnits","id":2,"new":{"SerialNumber":"PMP-B2","CreatedAt":"2026-12-14 08:00:00","LeftStock":0}},{"table":"ItemUnits","id":3,"new":{"SerialNumber":"PMP-OLD","CreatedAt":"2026-12-14 08:00:00","RetiredAt":"2026-12-14 08:00:00","LeftStock":1}}],"salt":"c4243ef6a1788602e09724bb99ffa2b0"}'),
(23, '{"name":"Pen","rows":[{"table":"InventoryItems","id":6,"new":{"Name":"Pen","Quantity":50,"LocationRequired":0,"MinimumQuantity":0,"IsPublic":0,"IsMetadataMatched":1,"SelectedMetadataId":{"id":1,"name":"Blue pen"},"CreatedByUserId":1,"ItemType":0}}],"salt":"4f96d4932d479b9b6083c8122b8acee2"}'),
(24, '{"name":"Deleted later","rows":[{"table":"InventoryItems","id":9,"new":{"Name":"Deleted later","Quantity":1,"LocationRequired":0,"MinimumQuantity":0,"IsPublic":0,"IsMetadataMatched":0,"CreatedByUserId":1,"ItemType":0}}],"salt":"86603ecb38e861b42a2b0f20cffe9667"}'),
(25, '{"name":"c-1","rows":[{"table":"Clients","id":1,"new":{"Number":"c-1","FirstName":"Kai","LastName":"Example","Phone":"+49 30 5550101","Email":"kai@example.test","DateOfBirth":"1990-01-02 00:00:00","Address":"Example Street 2","Notes":"Rings twice","CreatedAt":"2026-12-14 08:00:00"}}],"salt":"5d687af98cb4ea41b5f2ec30ae311060"}'),
(26, '{"name":null,"rows":[{"table":"Clients","id":2,"new":{"FirstName":"Example Works","CreatedAt":"2026-12-14 08:00:00"}}],"salt":"c368d997bc7ee544c3b0581f32db493d"}'),
(28, '{"name":"exc 5","rows":[{"table":"ClientMachines","id":1,"new":{"ClientId":1,"Name":"Excavator","Number":"exc 5","CreatedAt":"2026-12-14 08:00:00"}}],"salt":"2122074f331c3caa36032461b0b71a00"}'),
(29, '{"name":"Shop","rows":[{"table":"ApiKeys","id":1,"new":{"Name":"Shop","Prefix":"frozen00","Enabled":0,"CreatedAt":"2026-12-14 08:00:00"},"hidden":{"KeyHash":"set"}}],"salt":"ae2ecd02af99b5f25ddf815bdf3919c5"}'),
(30, '{"name":"https://hook.example.test","rows":[{"table":"WebhookEndpoints","id":1,"new":{"Url":"https://hook.example.test","Events":"item.checkedout","Enabled":0,"CreatedAt":"2026-12-14 08:00:00"}}],"salt":"9687aef7ee1d240fcf11787cf78b95eb"}'),
(31, '{"name":"Schrauben 4 × 40","rows":[{"table":"InventoryItems","id":1,"old":{"Quantity":100},"new":{"Quantity":88}},{"table":"StockMovements","id":1,"new":{"ChangeType":"Consume","Quantity":12,"Timestamp":"2026-12-15 09:00:00","UserId":1,"Username":"alex","JobNumber":"JOB-7","UsedBy":"Sam"}}],"salt":"1b3a86c48da033d119598c983531a4bb"}'),
(32, '{"name":"Schrauben 4 × 40","rows":[{"table":"InventoryItems","id":1,"old":{"Quantity":88},"new":{"Quantity":93}},{"table":"StockMovements","id":2,"new":{"ChangeType":"Restock","Quantity":5,"Timestamp":"2026-12-15 09:00:00","UserId":1,"Username":"alex","Notes":"New box"}}],"salt":"df5462562366ee9cd1e04e1a86b59b98"}'),
(33, '{"name":"Drill","rows":[{"table":"CheckoutRecords","id":1,"new":{"CheckedOutBy":"Sam","Quantity":1,"CheckedOutAt":"2026-12-15 09:00:00","IsLost":0,"Notes":"zurück am Montag"}}],"salt":"626eafb3756b799af69dd79853dab482"}'),
(34, '{"name":"Drill","rows":[{"table":"CheckoutRecords","id":1,"old":{"CheckedInAt":null,"Notes":"zurück am Montag"},"new":{"CheckedInAt":"2026-12-15 15:00:00","Notes":"clean"}}],"salt":"5160efedecc39375b897d88b3a1397a2"}'),
(35, '{"name":"Pump","rows":[{"table":"CheckoutRecords","id":2,"new":{"Quantity":1,"CheckedOutAt":"2026-12-15 15:00:00","IsLost":0,"ClientId":1,"JobNumber":"JOB-8","UnitId":{"id":1,"name":"pmp-a1"}}}],"salt":"2eae362ca613edb5657d7f32f0fc55b6"}'),
(36, '{"name":"Pump","rows":[{"table":"CheckoutRecords","id":3,"new":{"CheckedOutBy":"Kim","Quantity":1,"CheckedOutAt":"2026-12-15 15:00:00","IsLost":0,"UnitId":{"id":2,"name":"PMP-B2"}}}],"salt":"f57eb88356bcb962f4d3681a96a28efa"}'),
(37, '{"name":"Pump","rows":[{"table":"CheckoutRecords","id":3,"old":{"CheckedInAt":null,"IsLost":0,"Notes":null},"new":{"CheckedInAt":"2026-12-15 15:00:00","IsLost":1,"Notes":"not found"},"piece":"PMP-B2"}],"salt":"9452fa2800c8a8e66099021ac820b446"}'),
(38, '{"name":"Repair kit","rows":[{"table":"KitCheckouts","id":1,"new":{"Quantity":1,"CheckedOutAt":"2026-12-16 09:00:00","IsLost":0,"ClientId":1,"JobNumber":"JOB-8","NeedsReconciliation":1}},{"table":"KitConsumableAllocations","id":1,"new":{"ConsumableItemId":{"id":3,"name":"Glue"},"AllocatedQuantity":2,"UsedQuantity":0}}],"salt":"ce278457db4e60a22f1a462146c95cdf"}'),
(39, '{"name":"Pump","rows":[{"table":"CheckoutRecords","id":2,"old":{"InstalledInClientMachineId":null,"ComesBack":null},"new":{"InstalledInClientMachineId":1,"ComesBack":1},"piece":"pmp-a1"}],"salt":"a73bb6f63efee809154a5944d5371010"}'),
(40, '{"name":"Drill","rows":[{"table":"CheckoutRecords","id":4,"new":{"Quantity":1,"CheckedOutAt":"2026-12-16 09:00:00","IsLost":0,"ClientId":1,"JobNumber":"JOB-8","KitCheckoutId":1}},{"table":"CheckRecords","id":4,"new":{"LocationId":{"id":3,"name":"In check"}}}],"salt":"a297cc857f3e7ee9c22ada287fd1dfc2"}'),
(41, '{"name":"Glue","rows":[{"table":"InventoryItems","id":3,"old":{"Quantity":7},"new":{"Quantity":5}}],"salt":"1f30634438f94abce1cbd5cc577f94f3"}'),
(42, '{"name":"Deleted later","rows":[{"table":"InventoryItems","id":9,"old":{"Name":"Deleted later","Quantity":1,"LocationRequired":0,"MinimumQuantity":0,"IsPublic":0,"IsMetadataMatched":0,"CreatedByUserId":1,"ItemType":0}}],"salt":"8cde9d152d21095498a78d5a9777699c"}'),
(43, '{"name":null,"erased":1,"rows":[],"salt":"c38496cbfae6843411e8085866afe99f"}'),
(44, '{"name":"left","rows":[{"table":"Users","id":5,"old":{"Username":"left"}}],"salt":"0ddc2df6c2aadd4b677cee6e769c38f2"}'),
(45, '{"name":null,"erased":1,"rows":[],"salt":"2b444f06014ee668eaca945ef62462b7"}'),
(46, '{"name":"c-7","unlinked":0,"rows":[{"table":"Clients","id":7,"old":{"Number":"c-7"}}],"salt":"f03fc6414aaba184b5381c4cbb1d20a4"}'),
(47, '{"name":"module.audit.keep","rows":[{"table":"AppSettings","id":4,"new":{"Key":"module.audit.keep","Value":"1"}}],"salt":"8bd9cdaa4d139571e5b00b0cbc889181"}'),
(48, '{"name":null,"values":{"entries":17,"from":"2025-03-03 09:00:00","to":"2025-06-10 10:00:00"},"rows":[],"cut":{"startHash":"df82195a67dcbf8f3e839ce0df5a078a0e0632ff84f9596cbf6b2c6046e90ead","lastId":17,"lastHash":"3da17544faffdbba85c1e6e48a42b7ca0662b834f062230c28e7fd37af5ffe78","entries":17},"server":{"version":"1.0.0","migrations":1},"salt":"72d3d49b772676b2e5aa7ca6a4e01102"}'),
(49, '{"name":"module.audit.keep","rows":[{"table":"AppSettings","id":4,"old":{"Value":"1"},"new":{"Value":"forever"}}],"salt":"049704b5ec5d3fadfc8bf68462c544d6"}');

INSERT INTO "Categories" ("Id", "Name", "Color", "LocationRequired", "NumberTemplateId") VALUES
(1, 'Tools', '#336699', 1, 1),
(2, 'Verbrauch; täglich', NULL, 0, NULL);

INSERT INTO "CheckPlaces" ("LocationId") VALUES
(3);

INSERT INTO "CheckRecords" ("CheckoutRecordId", "LocationId") VALUES
(4, 3);

INSERT INTO "CheckoutRecords" ("Id", "InventoryItemId", "CheckedOutBy", "Quantity", "CheckedOutAt", "CheckedInAt", "IsLost", "Notes", "ClientId", "JobNumber", "WrittenOffAt", "WrittenOffBy", "KitCheckoutId", "UnitId", "InstalledInUnitId", "InstalledInClientMachineId", "ComesBack", "InstalledForClientId") VALUES
(1, 2, 'Sam', 1, '2026-12-15 09:00:00', '2026-12-15 15:00:00', 0, 'clean', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
(2, 5, 'Kai Example', 1, '2026-12-15 15:00:00', NULL, 0, NULL, 1, 'JOB-8', NULL, NULL, NULL, 1, NULL, 1, 1, NULL),
(3, 5, 'Kim', 1, '2026-12-15 15:00:00', '2026-12-15 15:00:00', 1, 'not found', NULL, NULL, NULL, NULL, NULL, 2, NULL, NULL, NULL, NULL),
(4, 2, 'Sam', 1, '2026-12-16 09:00:00', NULL, 0, NULL, 1, 'JOB-8', NULL, NULL, 1, NULL, NULL, NULL, NULL, NULL);

INSERT INTO "ClientMachines" ("Id", "ClientId", "Name", "Number", "NumberKey", "CreatedAt") VALUES
(1, 1, 'Excavator', 'exc 5', 'EXC 5', '2026-12-14 08:00:00');

INSERT INTO "Clients" ("Id", "Number", "FirstName", "LastName", "Phone", "Email", "DateOfBirth", "Address", "Notes", "CreatedAt", "UpdatedAt") VALUES
(1, 'c-1', 'Kai', 'Example', '+49 30 5550101', 'kai@example.test', '1990-01-02 00:00:00', 'Example Street 2', 'Rings twice', '2026-12-14 08:00:00', '2026-12-14 08:00:00'),
(2, NULL, 'Example Works', NULL, NULL, NULL, NULL, NULL, NULL, '2026-12-14 08:00:00', '2026-12-14 08:00:00');

INSERT INTO "InventoryItemTags" ("InventoryItemId", "TagId") VALUES
(1, 2),
(1, 1);

INSERT INTO "InventoryItems" ("Id", "Name", "Quantity", "Description", "Location", "LocationRequired", "SKU", "MinimumQuantity", "ScanWarning", "ExpiryDate", "CategoryId", "IsPublic", "IsMetadataMatched", "SelectedMetadataId", "CreatedAt", "UpdatedAt", "CreatedByUserId", "ItemType", "AllowPartial", "CheckedOutCount", "LostCount", "OutForMaintenanceCount") VALUES
(1, 'Schrauben 4 × 40', 93, 'Box of 100
steel; it''s zinc-plated', 'Shelf A', 0, 'SCR-440', 10, NULL, NULL, 2, 1, 0, NULL, '2026-12-14 08:00:00', '2026-12-15 09:00:00', 1, 0, NULL, 0, 0, NULL),
(2, 'Drill', 3, NULL, 'Shelf A', 1, 'DRL-1', 0, 'Charge it first', NULL, 1, 0, 0, NULL, '2026-12-14 08:00:00', '2026-12-15 15:00:00', 1, 1, NULL, 1, 0, 1),
(3, 'Glue', 5, NULL, NULL, 0, 'GLU-7', 0, NULL, '2027-06-30 00:00:00', NULL, 0, 0, NULL, '2026-12-14 08:00:00', '2026-12-14 08:00:00', 1, 0, NULL, 0, 0, NULL),
(4, 'Repair kit', 1, NULL, NULL, 0, 'KIT-1', 0, NULL, NULL, NULL, 0, 0, NULL, '2026-12-14 08:00:00', '2026-12-14 08:00:00', 1, 2, 1, 0, 0, NULL),
(5, 'Pump', 2, NULL, NULL, 0, 'PMP-2', 0, NULL, NULL, 1, 0, 0, NULL, '2026-12-14 08:00:00', '2026-12-15 15:00:00', 1, 1, NULL, 1, 1, NULL),
(6, 'Pen', 50, NULL, NULL, 0, NULL, 0, NULL, NULL, NULL, 0, 1, 1, '2026-12-14 08:00:00', '2026-12-14 08:00:00', 1, 0, NULL, 0, 0, NULL);

INSERT INTO "ItemCosts" ("Id", "InventoryItemId", "UnitCost", "PurchaseDate", "UsefulLifeMonths", "UpdatedAt") VALUES
(1, 2, '129.90', '2025-05-02 00:00:00', 60, '2026-12-14 08:00:00');

INSERT INTO "ItemUnits" ("Id", "InventoryItemId", "SerialNumber", "SerialKey", "LocationId", "CreatedAt", "RetiredAt", "LeftStock") VALUES
(1, 5, 'pmp-a1', 'PMP-A1', 2, '2026-12-14 08:00:00', NULL, 0),
(2, 5, 'PMP-B2', 'PMP-B2', NULL, '2026-12-14 08:00:00', NULL, 0),
(3, 5, 'PMP-OLD', 'PMP-OLD', NULL, '2026-12-14 08:00:00', '2026-12-14 08:00:00', 1);

INSERT INTO "KitCheckouts" ("Id", "KitItemId", "CheckedOutBy", "Quantity", "CheckedOutAt", "CheckedInAt", "IsLost", "Notes", "ClientId", "JobNumber", "NeedsReconciliation", "ReconciledAt") VALUES
(1, 4, 'Sam', 1, '2026-12-16 09:00:00', NULL, 0, NULL, 1, 'JOB-8', 1, NULL);

INSERT INTO "KitComponents" ("Id", "KitItemId", "ComponentItemId", "Quantity") VALUES
(1, 4, 2, 1),
(2, 4, 3, 2);

INSERT INTO "KitConsumableAllocations" ("Id", "KitCheckoutId", "ConsumableItemId", "AllocatedQuantity", "UsedQuantity", "ReconciledAt") VALUES
(1, 1, 3, 2, 0, NULL);

INSERT INTO "Locations" ("Id", "Name", "ParentId") VALUES
(1, 'Hall 1', NULL),
(2, 'Shelf A', 1),
(3, 'In check', NULL);

INSERT INTO "LookupCache" ("Service", "Query", "Version", "Outcome", "Result", "FetchedAt", "ExpiresAt") VALUES
('barcode', '4006381333931', 1, 'found', '{"name":"Blue pen"}', '2026-12-16 09:00:00', '2027-01-16 09:00:00');

INSERT INTO "MaintenanceSchedules" ("Id", "InventoryItemId", "LastMaintainedDate", "IntervalValue", "IntervalUnit", "Notes", "UpdatedAt") VALUES
(1, 2, '2026-06-01 00:00:00', 12, 1, 'Oil', '2026-12-14 08:00:00');

INSERT INTO "MaintenanceVisits" ("Id", "InventoryItemId", "Quantity", "VendorId", "OutForMaintenanceAt", "ReturnedAt", "Notes") VALUES
(1, 2, 1, 1, '2026-12-14 08:00:00', NULL, 'New battery');

INSERT INTO "NodeState" ("Key", "Value") VALUES
('notify.expanded-to', '12'),
('signin.known.secret', 'made-up-key-of-the-frozen-database');

INSERT INTO "NotificationDeliveries" ("Id", "NotificationId", "Key", "Channel", "Target", "Recipient", "GroupKey", "Body", "State", "Attempts", "NextAt", "NotAfter", "ClaimToken", "LeaseUntil", "CreatedAt", "DoneAt", "LastResult") VALUES
(1, 12, 'frozen-1', 'webhook', '1', NULL, NULL, NULL, 'sent', 1, 1797346800000, 1797350400000, NULL, NULL, 1797346800000, 1797346801000, '200');

INSERT INTO "Notifications" ("Id", "Kind", "Name", "Payload", "CreatedAt") VALUES
(1, 'event', 'item.consumed', '{"item":{"id":1,"name":"Schrauben 4 \u00D7 40","sku":"SCR-440","quantity":88},"actor":"alex","quantity":12,"notes":null}', 1797325200000),
(2, 'event', 'item.restocked', '{"item":{"id":1,"name":"Schrauben 4 \u00D7 40","sku":"SCR-440","quantity":93},"actor":"alex","quantity":5,"notes":"New box"}', 1797325200000),
(3, 'notice', 'checkout', '{"item":"Drill","by":"Sam","client":null,"quantity":1}', 1797325200000),
(4, 'event', 'item.checkout', '{"item":{"id":2,"name":"Drill","sku":"DRL-1","quantity":3},"actor":"alex","checkedOutBy":"Sam","quantity":1}', 1797325200000),
(5, 'notice', 'checkin', '{"item":"Drill","by":"Sam","quantity":1}', 1797346800000),
(6, 'event', 'item.checkin', '{"item":{"id":2,"name":"Drill","sku":"DRL-1","quantity":3},"actor":"alex","checkedOutBy":"Sam","quantity":1}', 1797346800000),
(7, 'notice', 'checkout', '{"item":"Pump (S/N pmp-a1)","by":"Kai Example","client":null,"quantity":1}', 1797346800000),
(8, 'event', 'item.checkout', '{"item":{"id":5,"name":"Pump","sku":"PMP-2","quantity":2},"actor":"alex","checkedOutBy":"Kai Example","quantity":1,"serialNumber":"pmp-a1"}', 1797346800000),
(9, 'notice', 'checkout', '{"item":"Pump (S/N PMP-B2)","by":"Kim","client":null,"quantity":1}', 1797346800000),
(10, 'event', 'item.checkout', '{"item":{"id":5,"name":"Pump","sku":"PMP-2","quantity":2},"actor":"alex","checkedOutBy":"Kim","quantity":1,"serialNumber":"PMP-B2"}', 1797346800000),
(11, 'notice', 'lost', '{"item":"Pump (S/N PMP-B2)","by":"Kim","quantity":1}', 1797346800000),
(12, 'event', 'item.lost', '{"item":{"id":5,"name":"Pump","sku":"PMP-2","quantity":2},"actor":"alex","checkedOutBy":"Kim","quantity":1,"serialNumber":"PMP-B2"}', 1797346800000);

INSERT INTO "NumberTemplates" ("Id", "Kind", "Prefix", "NextNumber", "Digits") VALUES
(1, 0, 'T-', 12, 4);

INSERT INTO "PasswordResetTokens" ("Id", "UserId", "TokenHash", "ExpiresAt", "CreatedAt", "UsedAt") VALUES
(1, 2, 'f3230f2d228d412cf777b74bba533c47d11dace5ecfef8b0fc29697c9f8058f1', '2026-12-16 10:00:00', '2026-12-16 09:00:00', '2026-12-16 09:30:00');

INSERT INTO "ProductMetadata" ("Id", "Barcode", "Source", "Name", "Description", "ImageUrl", "Brand", "Category", "Size", "Weight", "FetchedAt") VALUES
(1, '4006381333931', 'made up', 'Blue pen', 'Writes blue', NULL, 'Example', 'Office', '14 cm', '10 g', '2025-03-03 09:00:00');

INSERT INTO "SafetyDataSheets" ("Id", "InventoryItemId", "Source", "ChemicalName", "Cid", "CasNumber", "SignalWord", "Pictograms", "HazardStatements", "PrecautionaryStatements", "SdsUrl", "FetchedAt") VALUES
(1, 3, 'made up', 'Ethanol', '702', '64-17-5', 'Danger', 'GHS02', 'H225', 'P210', NULL, '2026-12-14 08:00:00');

INSERT INTO "ScanRequests" ("Id", "UserId", "RequestId", "CreatedAt", "Result", "Discarded") VALUES
(1, 2, '00000000-0000-4000-8000-000000000001', '2026-12-16 09:00:00', '{"done":true}', 0);

INSERT INTO "SchemaMigrations" ("Id", "AppliedAt") VALUES
('v0001_start', '2025-03-03 09:00:00');

INSERT INTO "SearchCheckouts" (rowid, "Who", "Job", "Notes") VALUES
(1, 'sam', '', 'clean');

INSERT INTO "SearchItems" (rowid, "Name", "Sku", "More", "Product", "Hazard", "Serials", "Who", "Job", "Notes") VALUES
(1, 'schrauben 4 × 40', 'scr-440', 'shelf a
verbrauch; taglich
red
blue
box of 100
steel; it''s zinc-plated', '', '', '', '', '', ''),
(2, 'drill', 'drl-1', 'shelf a
tools', '', '', '', 'kai example
c-1', 'job-8', ''),
(3, 'glue', 'glu-7', '', '', 'ethanol
64-17-5', '', '', '', ''),
(4, 'repair kit', 'kit-1', '', '', '', '', 'sam
kai example
c-1', 'job-8', ''),
(5, 'pump', 'pmp-2', 'tools
shelf a', '', '', 'pmp-a1
pmp-b2', 'kai example
kai example
c-1
kim', 'job-8', 'not found'),
(6, 'pen', '', '', 'example
blue pen
writes blue', '', '', '', '', '');

INSERT INTO "SearchLog" (rowid, "Entry") VALUES
(1, 'alex
consumed 12x ''schrauben 4 × 40'' (job job-7)
12x „schrauben 4 × 40“ verbraucht (auftrag job-7)'),
(2, 'alex
restocked 5x ''schrauben 4 × 40'': new box
5x „schrauben 4 × 40“ aufgefullt: new box'),
(3, 'alex
''sam'' checked out 1x ''drill''
„sam“ hat 1x „drill“ ausgeliehen'),
(4, 'alex
''sam'' checked in 1x ''drill''
„sam“ hat 1x „drill“ zuruckgegeben'),
(5, 'alex
''kai example'' checked out 1x ''pump (s/n pmp-a1)'' (job job-8)
„kai example“ hat 1x „pump (s/n pmp-a1)“ ausgeliehen (auftrag job-8)'),
(6, 'alex
''kim'' checked out 1x ''pump (s/n pmp-b2)''
„kim“ hat 1x „pump (s/n pmp-b2)“ ausgeliehen'),
(7, 'alex
1x ''pump (s/n pmp-b2)'' marked as lost (checked out by ''kim'')
1x „pump (s/n pmp-b2)“ als verloren gemeldet (zuletzt bei „kim“)'),
(8, 'left
deleted later');

INSERT INTO "SearchQueue" ("Id", "Part", "Kind", "Of") VALUES
(1, 'log', 'log', 8);

INSERT INTO "SearchState" ("Part", "Version") VALUES
('items', 2),
('checkouts', 2),
('log', 2);

INSERT INTO "Sessions" ("Id", "UserId", "UserCreatedAt", "Stamp", "Persistent", "CreatedAt", "ExpiresAt", "RenewedAt", "EndedAt") VALUES
('0b8fad7401ef4cd02ec07cde88273188d27e1930a7c046ad703c388699536e6b', 1, '2025-03-03 09:00:00', 'FROZEN-STAMP-1', 1, 1797411600000, 4102358400000, 1797411600000, NULL),
('2dfb648ec0a60b3991fc85a5cda9bafd53fe30ffd4fc3f202783fadf8a78bee1', 2, '2025-03-03 09:05:00.1234567', 'FROZEN-STAMP-2', 1, 1797411600000, 4102358400000, 1797411600000, 1797415200000);

INSERT INTO "StockMovements" ("Id", "InventoryItemId", "ChangeType", "Quantity", "Timestamp", "UserId", "Username", "Notes", "JobNumber", "ClientId", "UsedBy", "KitCheckoutId") VALUES
(1, 1, 'Consume', 12, '2026-12-15 09:00:00', 1, 'alex', NULL, 'JOB-7', NULL, 'Sam', NULL),
(2, 1, 'Restock', 5, '2026-12-15 09:00:00', 1, 'alex', 'New box', NULL, NULL, NULL, NULL);

INSERT INTO "Tags" ("Id", "Name") VALUES
(1, 'red'),
(2, 'blue');

INSERT INTO "Users" ("Id", "Username", "FirstName", "LastName", "Email", "PasswordHash", "Role", "IsActive", "CreatedAt", "LastLoginAt", "SecurityStamp", "AccentColor") VALUES
(1, 'alex', 'Alex', 'Admin', 'alex@example.test', 'n3VdnMId666XHLc6vU8RRg==:MNRYXUfGJ8AmsUnIC8skNsknBj95RH24r/QCfXzJTS8=', 0, 1, '2025-03-03 09:00:00', '2026-12-14 08:00:00', 'FROZEN-STAMP-1', 'violet'),
(2, 'sam', NULL, NULL, 'sam@example.test', 'n3VdnMId666XHLc6vU8RRg==:MNRYXUfGJ8AmsUnIC8skNsknBj95RH24r/QCfXzJTS8=', 3, 1, '2025-03-03 09:05:00.1234567', NULL, 'FROZEN-STAMP-2', NULL);

INSERT INTO "Vendors" ("Id", "Name", "Phone", "Email", "Address", "Notes", "CreatedAt", "UpdatedAt") VALUES
(1, 'Fixit Ltd', '+49 30 5550100', 'service@example.test', 'Example Street 1', 'Mon to Fri', '2025-03-03 09:00:00', '2025-03-03 09:00:00');

INSERT INTO "WebhookEndpoints" ("Id", "Url", "Events", "Secret", "Enabled", "CreatedAt", "LastStatus", "LastSentAt") VALUES
(1, 'https://hook.example.test/in', 'item.checkedout', NULL, 0, '2026-12-14 08:00:00', NULL, NULL);

DELETE FROM sqlite_sequence;
INSERT INTO sqlite_sequence (name, seq) VALUES
('ActivityLogs', 8),
('ApiKeys', 1),
('AppSettings', 4),
('AuditCuts', 1),
('AuditEntries', 49),
('Categories', 2),
('CheckoutRecords', 4),
('ClientMachines', 1),
('Clients', 7),
('InventoryItems', 9),
('ItemCosts', 1),
('ItemUnits', 3),
('KitCheckouts', 1),
('KitComponents', 2),
('KitConsumableAllocations', 1),
('Locations', 3),
('MaintenanceSchedules', 1),
('MaintenanceVisits', 1),
('NotificationDeliveries', 1),
('Notifications', 12),
('NumberTemplates', 1),
('PasswordResetTokens', 1),
('ProductMetadata', 1),
('SafetyDataSheets', 1),
('ScanRequests', 1),
('StockMovements', 2),
('Tags', 2),
('Users', 5),
('Vendors', 1),
('WebhookEndpoints', 1);

CREATE INDEX "IX_ActivityLogs_Timestamp" ON "ActivityLogs" ("Timestamp");

CREATE UNIQUE INDEX "IX_ApiKeys_KeyHash" ON "ApiKeys" ("KeyHash");

CREATE UNIQUE INDEX "IX_AppSettings_Key" ON "AppSettings" ("Key");

CREATE INDEX "IX_AuditEntries_At" ON "AuditEntries" ("At");

CREATE INDEX "IX_AuditEntries_EntityType_EntityId_At" ON "AuditEntries" ("EntityType", "EntityId", "At");

CREATE INDEX "IX_AuditEntries_Erased" ON "AuditEntries" ("EntityType", "EntityId") WHERE "Action" = 'ValuesErased';

CREATE INDEX "IX_AuditEntries_UserId_At" ON "AuditEntries" ("UserId", "At");

CREATE UNIQUE INDEX "IX_Categories_Name" ON "Categories" ("Name");

CREATE INDEX "IX_CheckRecords_LocationId" ON "CheckRecords" ("LocationId");

CREATE INDEX "IX_CheckoutRecords_InstalledInClientMachineId" ON "CheckoutRecords" ("InstalledInClientMachineId") WHERE "InstalledInClientMachineId" IS NOT NULL;

CREATE INDEX "IX_CheckoutRecords_InstalledInUnitId" ON "CheckoutRecords" ("InstalledInUnitId") WHERE "InstalledInUnitId" IS NOT NULL;

CREATE INDEX "IX_CheckoutRecords_InventoryItemId" ON "CheckoutRecords" ("InventoryItemId");

CREATE INDEX "IX_CheckoutRecords_KitCheckoutId" ON "CheckoutRecords" ("KitCheckoutId");

CREATE INDEX "IX_CheckoutRecords_UnitId" ON "CheckoutRecords" ("UnitId");

CREATE UNIQUE INDEX "IX_CheckoutRecords_UnitId_Open" ON "CheckoutRecords" ("UnitId") WHERE "UnitId" IS NOT NULL AND ("CheckedInAt" IS NULL OR "IsLost" <> 0);

CREATE UNIQUE INDEX "IX_ClientMachines_ClientId_NumberKey" ON "ClientMachines" ("ClientId", "NumberKey");

CREATE INDEX "IX_ClientMachines_NumberKey" ON "ClientMachines" ("NumberKey");

CREATE INDEX "IX_Clients_Number" ON "Clients" ("Number" COLLATE NOCASE);

CREATE INDEX "IX_InventoryItemTags_TagId" ON "InventoryItemTags" ("TagId");

CREATE INDEX "IX_InventoryItems_CategoryId" ON "InventoryItems" ("CategoryId");

CREATE INDEX "IX_InventoryItems_SKU" ON "InventoryItems" ("SKU" COLLATE NOCASE);

CREATE INDEX "IX_InventoryItems_SelectedMetadataId" ON "InventoryItems" ("SelectedMetadataId");

CREATE UNIQUE INDEX "IX_ItemCosts_InventoryItemId" ON "ItemCosts" ("InventoryItemId");

CREATE UNIQUE INDEX "IX_ItemUnits_InventoryItemId_SerialKey" ON "ItemUnits" ("InventoryItemId", "SerialKey");

CREATE INDEX "IX_ItemUnits_LocationId" ON "ItemUnits" ("LocationId");

CREATE INDEX "IX_ItemUnits_SerialKey" ON "ItemUnits" ("SerialKey");

CREATE INDEX "IX_KitCheckouts_KitItemId" ON "KitCheckouts" ("KitItemId");

CREATE INDEX "IX_KitComponents_ComponentItemId" ON "KitComponents" ("ComponentItemId");

CREATE INDEX "IX_KitComponents_KitItemId" ON "KitComponents" ("KitItemId");

CREATE INDEX "IX_KitConsumableAllocations_ConsumableItemId" ON "KitConsumableAllocations" ("ConsumableItemId");

CREATE INDEX "IX_KitConsumableAllocations_KitCheckoutId" ON "KitConsumableAllocations" ("KitCheckoutId");

CREATE UNIQUE INDEX "IX_Locations_Name" ON "Locations" ("Name");

CREATE INDEX "IX_Locations_ParentId" ON "Locations" ("ParentId");

CREATE INDEX "IX_LookupCache_ExpiresAt" ON "LookupCache" ("ExpiresAt");

CREATE UNIQUE INDEX "IX_MaintenanceSchedules_InventoryItemId" ON "MaintenanceSchedules" ("InventoryItemId");

CREATE INDEX "IX_MaintenanceVisits_InventoryItemId" ON "MaintenanceVisits" ("InventoryItemId");

CREATE INDEX "IX_MaintenanceVisits_VendorId" ON "MaintenanceVisits" ("VendorId");

CREATE INDEX "IX_NotificationDeliveries_DoneAt" ON "NotificationDeliveries" ("DoneAt");

CREATE UNIQUE INDEX "IX_NotificationDeliveries_NotificationId_Channel_Target" ON "NotificationDeliveries" ("NotificationId", "Channel", "Target");

CREATE INDEX "IX_NotificationDeliveries_State_Channel_Target_Id" ON "NotificationDeliveries" ("State", "Channel", "Target", "Id");

CREATE INDEX "IX_Notifications_CreatedAt" ON "Notifications" ("CreatedAt");

CREATE UNIQUE INDEX "IX_PasswordResetTokens_TokenHash" ON "PasswordResetTokens" ("TokenHash");

CREATE INDEX "IX_PasswordResetTokens_UserId" ON "PasswordResetTokens" ("UserId");

CREATE INDEX "IX_ProductMetadata_Barcode" ON "ProductMetadata" ("Barcode");

CREATE INDEX "IX_SafetyDataSheets_InventoryItemId" ON "SafetyDataSheets" ("InventoryItemId");

CREATE INDEX "IX_ScanRequests_CreatedAt" ON "ScanRequests" ("CreatedAt");

CREATE UNIQUE INDEX "IX_ScanRequests_UserId_RequestId" ON "ScanRequests" ("UserId", "RequestId");

CREATE INDEX "IX_SearchQueue_Part" ON "SearchQueue" ("Part");

CREATE INDEX "IX_Sessions_EndedAt" ON "Sessions" ("EndedAt");

CREATE INDEX "IX_Sessions_ExpiresAt" ON "Sessions" ("ExpiresAt");

CREATE INDEX "IX_Sessions_UserId" ON "Sessions" ("UserId");

CREATE INDEX "IX_StockMovements_InventoryItemId" ON "StockMovements" ("InventoryItemId");

CREATE INDEX "IX_StockMovements_Timestamp" ON "StockMovements" ("Timestamp");

CREATE UNIQUE INDEX "IX_Tags_Name" ON "Tags" ("Name");

CREATE UNIQUE INDEX "IX_Users_Username" ON "Users" ("Username");

CREATE TRIGGER "TR_AuditCuts_Delete" BEFORE DELETE ON "AuditCuts" BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END;

CREATE TRIGGER "TR_AuditCuts_Insert" BEFORE INSERT ON "AuditCuts" WHEN EXISTS (SELECT 1 FROM "AuditCuts" WHERE "Id" = NEW."Id" OR "LastId" >= NEW."LastId") OR NOT EXISTS (SELECT 1 FROM "AuditEntries" WHERE "Id" = NEW."EntryId" AND "Id" > NEW."LastId" AND "Action" = 'HistoryShortened' AND "TakenFrom" IS NULL) BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END;

CREATE TRIGGER "TR_AuditCuts_Update" BEFORE UPDATE ON "AuditCuts" BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END;

CREATE TRIGGER "TR_AuditEntries_Delete" BEFORE DELETE ON "AuditEntries" WHEN OLD."Id" > ifnull((SELECT max("LastId") FROM "AuditCuts"), 0) BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END;

CREATE TRIGGER "TR_AuditEntries_Insert" BEFORE INSERT ON "AuditEntries" WHEN EXISTS (SELECT 1 FROM "AuditEntries" WHERE "Id" = NEW."Id") BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END;

CREATE TRIGGER "TR_AuditEntries_Update" BEFORE UPDATE ON "AuditEntries" BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END;

CREATE TRIGGER "TR_AuditValues_Delete" BEFORE DELETE ON "AuditValues" WHEN OLD."EntryId" > ifnull((SELECT max("LastId") FROM "AuditCuts"), 0) AND NOT EXISTS (SELECT 1 FROM "AuditEntries" AS "o" INNER JOIN "AuditEntries" AS "e" ON "e"."EntityType" = "o"."EntityType" AND "e"."EntityId" = "o"."EntityId" WHERE "o"."Id" = OLD."EntryId" AND "o"."TakenFrom" IS NULL AND "e"."TakenFrom" IS NULL AND "e"."Action" = 'ValuesErased' AND "e"."Id" > "o"."Id") BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END;

CREATE TRIGGER "TR_AuditValues_Insert" BEFORE INSERT ON "AuditValues" WHEN EXISTS (SELECT 1 FROM "AuditValues" WHERE "EntryId" = NEW."EntryId") BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END;

CREATE TRIGGER "TR_AuditValues_Update" BEFORE UPDATE ON "AuditValues" BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END;

CREATE TRIGGER "TR_Search_ActivityLogs_Delete" AFTER DELETE ON "ActivityLogs" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'log', OLD."Id" FROM "SearchState" WHERE "Part" IN ('log'); END;

CREATE TRIGGER "TR_Search_ActivityLogs_Insert" AFTER INSERT ON "ActivityLogs" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'log', NEW."Id" FROM "SearchState" WHERE "Part" IN ('log'); END;

CREATE TRIGGER "TR_Search_ActivityLogs_Update" AFTER UPDATE OF "Username", "Details" ON "ActivityLogs" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'log', NEW."Id" FROM "SearchState" WHERE "Part" IN ('log'); END;

CREATE TRIGGER "TR_Search_Categories_Delete" AFTER DELETE ON "Categories" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'category', OLD."Id" FROM "SearchState" WHERE "Part" IN ('items'); END;

CREATE TRIGGER "TR_Search_Categories_Insert" AFTER INSERT ON "Categories" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'category', NEW."Id" FROM "SearchState" WHERE "Part" IN ('items'); END;

CREATE TRIGGER "TR_Search_Categories_Update" AFTER UPDATE OF "Name" ON "Categories" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'category', NEW."Id" FROM "SearchState" WHERE "Part" IN ('items'); END;

CREATE TRIGGER "TR_Search_CheckRecords_Delete" AFTER DELETE ON "CheckRecords" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'record', OLD."CheckoutRecordId" FROM "SearchState" WHERE "Part" IN ('items', 'checkouts'); END;

CREATE TRIGGER "TR_Search_CheckRecords_Insert" AFTER INSERT ON "CheckRecords" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'record', NEW."CheckoutRecordId" FROM "SearchState" WHERE "Part" IN ('items', 'checkouts'); END;

CREATE TRIGGER "TR_Search_CheckRecords_Update" AFTER UPDATE OF "LocationId" ON "CheckRecords" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'record', NEW."CheckoutRecordId" FROM "SearchState" WHERE "Part" IN ('items', 'checkouts'); END;

CREATE TRIGGER "TR_Search_CheckoutRecords_Delete" AFTER DELETE ON "CheckoutRecords" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'record', OLD."Id" FROM "SearchState" WHERE "Part" IN ('items', 'checkouts'); INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'item', OLD."InventoryItemId" FROM "SearchState" WHERE "Part" IN ('items'); END;

CREATE TRIGGER "TR_Search_CheckoutRecords_Insert" AFTER INSERT ON "CheckoutRecords" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'record', NEW."Id" FROM "SearchState" WHERE "Part" IN ('items', 'checkouts'); END;

CREATE TRIGGER "TR_Search_CheckoutRecords_Update" AFTER UPDATE OF "CheckedOutBy", "CheckedInAt", "IsLost", "Notes", "ClientId", "JobNumber", "WrittenOffAt" ON "CheckoutRecords" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'record', NEW."Id" FROM "SearchState" WHERE "Part" IN ('items', 'checkouts'); END;

CREATE TRIGGER "TR_Search_Clients_Delete" AFTER DELETE ON "Clients" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'client', OLD."Id" FROM "SearchState" WHERE "Part" IN ('items', 'checkouts'); END;

CREATE TRIGGER "TR_Search_Clients_Insert" AFTER INSERT ON "Clients" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'client', NEW."Id" FROM "SearchState" WHERE "Part" IN ('items', 'checkouts'); END;

CREATE TRIGGER "TR_Search_Clients_Update" AFTER UPDATE OF "FirstName", "LastName", "Number" ON "Clients" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'client', NEW."Id" FROM "SearchState" WHERE "Part" IN ('items', 'checkouts'); END;

CREATE TRIGGER "TR_Search_InventoryItemTags_Delete" AFTER DELETE ON "InventoryItemTags" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'item', OLD."InventoryItemId" FROM "SearchState" WHERE "Part" IN ('items'); END;

CREATE TRIGGER "TR_Search_InventoryItemTags_Insert" AFTER INSERT ON "InventoryItemTags" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'item', NEW."InventoryItemId" FROM "SearchState" WHERE "Part" IN ('items'); END;

CREATE TRIGGER "TR_Search_InventoryItemTags_Update" AFTER UPDATE OF "TagId" ON "InventoryItemTags" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'item', NEW."InventoryItemId" FROM "SearchState" WHERE "Part" IN ('items'); END;

CREATE TRIGGER "TR_Search_InventoryItems_Delete" AFTER DELETE ON "InventoryItems" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'item', OLD."Id" FROM "SearchState" WHERE "Part" IN ('items'); END;

CREATE TRIGGER "TR_Search_InventoryItems_Insert" AFTER INSERT ON "InventoryItems" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'item', NEW."Id" FROM "SearchState" WHERE "Part" IN ('items'); END;

CREATE TRIGGER "TR_Search_InventoryItems_Update" AFTER UPDATE OF "Name", "SKU", "Location", "Description", "CategoryId", "SelectedMetadataId", "ItemType" ON "InventoryItems" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'item', NEW."Id" FROM "SearchState" WHERE "Part" IN ('items'); END;

CREATE TRIGGER "TR_Search_ItemUnits_Delete" AFTER DELETE ON "ItemUnits" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'item', OLD."InventoryItemId" FROM "SearchState" WHERE "Part" IN ('items'); END;

CREATE TRIGGER "TR_Search_ItemUnits_Insert" AFTER INSERT ON "ItemUnits" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'item', NEW."InventoryItemId" FROM "SearchState" WHERE "Part" IN ('items'); END;

CREATE TRIGGER "TR_Search_ItemUnits_Update" AFTER UPDATE OF "SerialNumber", "LocationId", "RetiredAt" ON "ItemUnits" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'item', NEW."InventoryItemId" FROM "SearchState" WHERE "Part" IN ('items'); END;

CREATE TRIGGER "TR_Search_KitCheckouts_Delete" AFTER DELETE ON "KitCheckouts" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'item', OLD."KitItemId" FROM "SearchState" WHERE "Part" IN ('items'); END;

CREATE TRIGGER "TR_Search_KitCheckouts_Insert" AFTER INSERT ON "KitCheckouts" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'item', NEW."KitItemId" FROM "SearchState" WHERE "Part" IN ('items'); END;

CREATE TRIGGER "TR_Search_KitCheckouts_Update" AFTER UPDATE OF "CheckedOutBy", "CheckedInAt", "IsLost", "Notes", "ClientId", "JobNumber" ON "KitCheckouts" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'item', NEW."KitItemId" FROM "SearchState" WHERE "Part" IN ('items'); END;

CREATE TRIGGER "TR_Search_Locations_Delete" AFTER DELETE ON "Locations" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'location', OLD."Id" FROM "SearchState" WHERE "Part" IN ('items', 'checkouts'); END;

CREATE TRIGGER "TR_Search_Locations_Insert" AFTER INSERT ON "Locations" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'location', NEW."Id" FROM "SearchState" WHERE "Part" IN ('items', 'checkouts'); END;

CREATE TRIGGER "TR_Search_Locations_Update" AFTER UPDATE OF "Name" ON "Locations" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'location', NEW."Id" FROM "SearchState" WHERE "Part" IN ('items', 'checkouts'); END;

CREATE TRIGGER "TR_Search_ProductMetadata_Delete" AFTER DELETE ON "ProductMetadata" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'product', OLD."Id" FROM "SearchState" WHERE "Part" IN ('items'); END;

CREATE TRIGGER "TR_Search_ProductMetadata_Insert" AFTER INSERT ON "ProductMetadata" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'product', NEW."Id" FROM "SearchState" WHERE "Part" IN ('items'); END;

CREATE TRIGGER "TR_Search_ProductMetadata_Update" AFTER UPDATE OF "Name", "Brand", "Description" ON "ProductMetadata" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'product', NEW."Id" FROM "SearchState" WHERE "Part" IN ('items'); END;

CREATE TRIGGER "TR_Search_SafetyDataSheets_Delete" AFTER DELETE ON "SafetyDataSheets" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'item', OLD."InventoryItemId" FROM "SearchState" WHERE "Part" IN ('items'); END;

CREATE TRIGGER "TR_Search_SafetyDataSheets_Insert" AFTER INSERT ON "SafetyDataSheets" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'item', NEW."InventoryItemId" FROM "SearchState" WHERE "Part" IN ('items'); END;

CREATE TRIGGER "TR_Search_SafetyDataSheets_Update" AFTER UPDATE OF "ChemicalName", "CasNumber" ON "SafetyDataSheets" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'item', NEW."InventoryItemId" FROM "SearchState" WHERE "Part" IN ('items'); END;

CREATE TRIGGER "TR_Search_Tags_Delete" AFTER DELETE ON "Tags" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'tag', OLD."Id" FROM "SearchState" WHERE "Part" IN ('items'); END;

CREATE TRIGGER "TR_Search_Tags_Insert" AFTER INSERT ON "Tags" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'tag', NEW."Id" FROM "SearchState" WHERE "Part" IN ('items'); END;

CREATE TRIGGER "TR_Search_Tags_Update" AFTER UPDATE OF "Name" ON "Tags" BEGIN INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'tag', NEW."Id" FROM "SearchState" WHERE "Part" IN ('items'); END;
