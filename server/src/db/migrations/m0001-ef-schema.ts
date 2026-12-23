// EF Core's create script for the model of 98ccc00 (db.Database.GenerateCreateScript(), EF Core 11.0.1), frozen: the
// tables an empty database got from EnsureCreated in the C# DatabaseInitializer, and the shape m0002_normalize
// rebuilds every table to. Applied migrations never change (db-schema-file.test.ts pins this text); a later model
// change is a new migration.
export const EF_SCHEMA = `
CREATE TABLE "ActivityLogs" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_ActivityLogs" PRIMARY KEY AUTOINCREMENT,
    "UserId" INTEGER NULL,
    "Username" TEXT NOT NULL,
    "Action" TEXT NOT NULL,
    "EntityType" TEXT NULL,
    "EntityId" INTEGER NULL,
    "Details" TEXT NULL,
    "Timestamp" TEXT NOT NULL
);


CREATE TABLE "ApiKeys" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_ApiKeys" PRIMARY KEY AUTOINCREMENT,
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
    "Id" INTEGER NOT NULL CONSTRAINT "PK_AppSettings" PRIMARY KEY AUTOINCREMENT,
    "Key" TEXT NOT NULL,
    "Value" TEXT NULL,
    "UpdatedAt" TEXT NOT NULL
);


CREATE TABLE "Categories" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_Categories" PRIMARY KEY AUTOINCREMENT,
    "Name" TEXT NOT NULL,
    "Color" TEXT NULL,
    "LocationRequired" INTEGER NOT NULL,
    "NumberTemplateId" INTEGER NULL
);


CREATE TABLE "ChatConversations" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_ChatConversations" PRIMARY KEY AUTOINCREMENT,
    "CreatedAt" TEXT NOT NULL,
    "LastMessageAt" TEXT NOT NULL
);


CREATE TABLE "Clients" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_Clients" PRIMARY KEY AUTOINCREMENT,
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


CREATE TABLE "KitCheckouts" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_KitCheckouts" PRIMARY KEY AUTOINCREMENT,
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


CREATE TABLE "Locations" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_Locations" PRIMARY KEY AUTOINCREMENT,
    "Name" TEXT NOT NULL
);


CREATE TABLE "NumberTemplates" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_NumberTemplates" PRIMARY KEY AUTOINCREMENT,
    "Kind" INTEGER NOT NULL,
    "Prefix" TEXT NOT NULL,
    "NextNumber" INTEGER NOT NULL,
    "Digits" INTEGER NOT NULL
);


CREATE TABLE "ProductMetadata" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_ProductMetadata" PRIMARY KEY AUTOINCREMENT,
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


CREATE TABLE "ScanRequests" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_ScanRequests" PRIMARY KEY AUTOINCREMENT,
    "UserId" INTEGER NOT NULL,
    "RequestId" TEXT NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    "Result" TEXT NOT NULL,
    "Discarded" INTEGER NOT NULL
);


CREATE TABLE "Tags" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_Tags" PRIMARY KEY AUTOINCREMENT,
    "Name" TEXT NOT NULL
);


CREATE TABLE "Users" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_Users" PRIMARY KEY AUTOINCREMENT,
    "Username" TEXT NOT NULL,
    "FirstName" TEXT NULL,
    "LastName" TEXT NULL,
    "Email" TEXT NULL,
    "PasswordHash" TEXT NOT NULL,
    "Role" INTEGER NOT NULL,
    "IsActive" INTEGER NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    "LastLoginAt" TEXT NULL,
    "SecurityStamp" TEXT NULL
);


CREATE TABLE "Vendors" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_Vendors" PRIMARY KEY AUTOINCREMENT,
    "Name" TEXT NOT NULL,
    "Phone" TEXT NULL,
    "Email" TEXT NULL,
    "Address" TEXT NULL,
    "Notes" TEXT NULL,
    "CreatedAt" TEXT NOT NULL,
    "UpdatedAt" TEXT NOT NULL
);


CREATE TABLE "WebhookEndpoints" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_WebhookEndpoints" PRIMARY KEY AUTOINCREMENT,
    "Url" TEXT NOT NULL,
    "Events" TEXT NOT NULL,
    "Secret" TEXT NULL,
    "Enabled" INTEGER NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    "LastStatus" TEXT NULL,
    "LastSentAt" TEXT NULL
);


CREATE TABLE "ChatMessages" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_ChatMessages" PRIMARY KEY AUTOINCREMENT,
    "ConversationId" INTEGER NOT NULL,
    "Role" INTEGER NOT NULL,
    "Content" TEXT NOT NULL,
    "ToolTrace" TEXT NULL,
    "CreatedAt" TEXT NOT NULL,
    CONSTRAINT "FK_ChatMessages_ChatConversations_ConversationId" FOREIGN KEY ("ConversationId") REFERENCES "ChatConversations" ("Id") ON DELETE CASCADE
);


CREATE TABLE "CheckoutRecords" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_CheckoutRecords" PRIMARY KEY AUTOINCREMENT,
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
    CONSTRAINT "FK_CheckoutRecords_KitCheckouts_KitCheckoutId" FOREIGN KEY ("KitCheckoutId") REFERENCES "KitCheckouts" ("Id") ON DELETE CASCADE
);


CREATE TABLE "KitConsumableAllocations" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_KitConsumableAllocations" PRIMARY KEY AUTOINCREMENT,
    "KitCheckoutId" INTEGER NOT NULL,
    "ConsumableItemId" INTEGER NOT NULL,
    "AllocatedQuantity" INTEGER NOT NULL,
    "UsedQuantity" INTEGER NOT NULL,
    "ReconciledAt" TEXT NULL,
    CONSTRAINT "FK_KitConsumableAllocations_KitCheckouts_KitCheckoutId" FOREIGN KEY ("KitCheckoutId") REFERENCES "KitCheckouts" ("Id") ON DELETE CASCADE
);


CREATE TABLE "InventoryItems" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_InventoryItems" PRIMARY KEY AUTOINCREMENT,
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
    CONSTRAINT "FK_InventoryItems_Categories_CategoryId" FOREIGN KEY ("CategoryId") REFERENCES "Categories" ("Id") ON DELETE SET NULL,
    CONSTRAINT "FK_InventoryItems_ProductMetadata_SelectedMetadataId" FOREIGN KEY ("SelectedMetadataId") REFERENCES "ProductMetadata" ("Id") ON DELETE SET NULL
);


CREATE TABLE "PasswordResetTokens" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_PasswordResetTokens" PRIMARY KEY AUTOINCREMENT,
    "UserId" INTEGER NOT NULL,
    "TokenHash" TEXT NOT NULL,
    "ExpiresAt" TEXT NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    "UsedAt" TEXT NULL,
    CONSTRAINT "FK_PasswordResetTokens_Users_UserId" FOREIGN KEY ("UserId") REFERENCES "Users" ("Id") ON DELETE CASCADE
);


CREATE TABLE "InventoryItemTags" (
    "InventoryItemId" INTEGER NOT NULL,
    "TagId" INTEGER NOT NULL,
    CONSTRAINT "PK_InventoryItemTags" PRIMARY KEY ("InventoryItemId", "TagId"),
    CONSTRAINT "FK_InventoryItemTags_InventoryItems_InventoryItemId" FOREIGN KEY ("InventoryItemId") REFERENCES "InventoryItems" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_InventoryItemTags_Tags_TagId" FOREIGN KEY ("TagId") REFERENCES "Tags" ("Id") ON DELETE CASCADE
);


CREATE TABLE "ItemCosts" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_ItemCosts" PRIMARY KEY AUTOINCREMENT,
    "InventoryItemId" INTEGER NOT NULL,
    "UnitCost" TEXT NOT NULL,
    "PurchaseDate" TEXT NULL,
    "UsefulLifeMonths" INTEGER NULL,
    "UpdatedAt" TEXT NOT NULL,
    CONSTRAINT "FK_ItemCosts_InventoryItems_InventoryItemId" FOREIGN KEY ("InventoryItemId") REFERENCES "InventoryItems" ("Id") ON DELETE CASCADE
);


CREATE TABLE "KitComponents" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_KitComponents" PRIMARY KEY AUTOINCREMENT,
    "KitItemId" INTEGER NOT NULL,
    "ComponentItemId" INTEGER NOT NULL,
    "Quantity" INTEGER NOT NULL,
    CONSTRAINT "FK_KitComponents_InventoryItems_ComponentItemId" FOREIGN KEY ("ComponentItemId") REFERENCES "InventoryItems" ("Id") ON DELETE RESTRICT,
    CONSTRAINT "FK_KitComponents_InventoryItems_KitItemId" FOREIGN KEY ("KitItemId") REFERENCES "InventoryItems" ("Id") ON DELETE CASCADE
);


CREATE TABLE "MaintenanceSchedules" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_MaintenanceSchedules" PRIMARY KEY AUTOINCREMENT,
    "InventoryItemId" INTEGER NOT NULL,
    "LastMaintainedDate" TEXT NULL,
    "IntervalValue" INTEGER NOT NULL,
    "IntervalUnit" INTEGER NOT NULL,
    "Notes" TEXT NULL,
    "UpdatedAt" TEXT NOT NULL,
    CONSTRAINT "FK_MaintenanceSchedules_InventoryItems_InventoryItemId" FOREIGN KEY ("InventoryItemId") REFERENCES "InventoryItems" ("Id") ON DELETE CASCADE
);


CREATE TABLE "MaintenanceVisits" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_MaintenanceVisits" PRIMARY KEY AUTOINCREMENT,
    "InventoryItemId" INTEGER NOT NULL,
    "Quantity" INTEGER NOT NULL,
    "VendorId" INTEGER NULL,
    "OutForMaintenanceAt" TEXT NOT NULL,
    "ReturnedAt" TEXT NULL,
    "Notes" TEXT NULL,
    CONSTRAINT "FK_MaintenanceVisits_InventoryItems_InventoryItemId" FOREIGN KEY ("InventoryItemId") REFERENCES "InventoryItems" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_MaintenanceVisits_Vendors_VendorId" FOREIGN KEY ("VendorId") REFERENCES "Vendors" ("Id") ON DELETE SET NULL
);


CREATE TABLE "SafetyDataSheets" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_SafetyDataSheets" PRIMARY KEY AUTOINCREMENT,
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
    CONSTRAINT "FK_SafetyDataSheets_InventoryItems_InventoryItemId" FOREIGN KEY ("InventoryItemId") REFERENCES "InventoryItems" ("Id") ON DELETE CASCADE
);


CREATE TABLE "StockMovements" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_StockMovements" PRIMARY KEY AUTOINCREMENT,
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
    CONSTRAINT "FK_StockMovements_InventoryItems_InventoryItemId" FOREIGN KEY ("InventoryItemId") REFERENCES "InventoryItems" ("Id") ON DELETE CASCADE
);


CREATE UNIQUE INDEX "IX_ApiKeys_KeyHash" ON "ApiKeys" ("KeyHash");


CREATE UNIQUE INDEX "IX_AppSettings_Key" ON "AppSettings" ("Key");


CREATE UNIQUE INDEX "IX_Categories_Name" ON "Categories" ("Name");


CREATE INDEX "IX_ChatMessages_ConversationId" ON "ChatMessages" ("ConversationId");


CREATE INDEX "IX_CheckoutRecords_KitCheckoutId" ON "CheckoutRecords" ("KitCheckoutId");


CREATE INDEX "IX_InventoryItems_CategoryId" ON "InventoryItems" ("CategoryId");


CREATE INDEX "IX_InventoryItems_SelectedMetadataId" ON "InventoryItems" ("SelectedMetadataId");


CREATE INDEX "IX_InventoryItemTags_TagId" ON "InventoryItemTags" ("TagId");


CREATE UNIQUE INDEX "IX_ItemCosts_InventoryItemId" ON "ItemCosts" ("InventoryItemId");


CREATE INDEX "IX_KitCheckouts_KitItemId" ON "KitCheckouts" ("KitItemId");


CREATE INDEX "IX_KitComponents_ComponentItemId" ON "KitComponents" ("ComponentItemId");


CREATE INDEX "IX_KitComponents_KitItemId" ON "KitComponents" ("KitItemId");


CREATE INDEX "IX_KitConsumableAllocations_ConsumableItemId" ON "KitConsumableAllocations" ("ConsumableItemId");


CREATE INDEX "IX_KitConsumableAllocations_KitCheckoutId" ON "KitConsumableAllocations" ("KitCheckoutId");


CREATE UNIQUE INDEX "IX_Locations_Name" ON "Locations" ("Name");


CREATE UNIQUE INDEX "IX_MaintenanceSchedules_InventoryItemId" ON "MaintenanceSchedules" ("InventoryItemId");


CREATE INDEX "IX_MaintenanceVisits_InventoryItemId" ON "MaintenanceVisits" ("InventoryItemId");


CREATE INDEX "IX_MaintenanceVisits_VendorId" ON "MaintenanceVisits" ("VendorId");


CREATE UNIQUE INDEX "IX_PasswordResetTokens_TokenHash" ON "PasswordResetTokens" ("TokenHash");


CREATE INDEX "IX_PasswordResetTokens_UserId" ON "PasswordResetTokens" ("UserId");


CREATE INDEX "IX_ProductMetadata_Barcode" ON "ProductMetadata" ("Barcode");


CREATE INDEX "IX_SafetyDataSheets_InventoryItemId" ON "SafetyDataSheets" ("InventoryItemId");


CREATE INDEX "IX_ScanRequests_CreatedAt" ON "ScanRequests" ("CreatedAt");


CREATE UNIQUE INDEX "IX_ScanRequests_UserId_RequestId" ON "ScanRequests" ("UserId", "RequestId");


CREATE INDEX "IX_StockMovements_InventoryItemId" ON "StockMovements" ("InventoryItemId");


CREATE INDEX "IX_StockMovements_Timestamp" ON "StockMovements" ("Timestamp");


CREATE UNIQUE INDEX "IX_Tags_Name" ON "Tags" ("Name");


CREATE UNIQUE INDEX "IX_Users_Username" ON "Users" ("Username");


`;
