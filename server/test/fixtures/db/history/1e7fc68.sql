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

CREATE TABLE "AppSettings" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_AppSettings" PRIMARY KEY AUTOINCREMENT,
    "Key" TEXT NOT NULL,
    "Value" TEXT NULL,
    "UpdatedAt" TEXT NOT NULL
);

CREATE TABLE "Categories" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_Categories" PRIMARY KEY AUTOINCREMENT,
    "Name" TEXT NOT NULL,
    "Color" TEXT NULL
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
    "ClientId" INTEGER NULL
);

CREATE TABLE "Clients" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_Clients" PRIMARY KEY AUTOINCREMENT,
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
    "LastLoginAt" TEXT NULL
);

CREATE TABLE "InventoryItems" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_InventoryItems" PRIMARY KEY AUTOINCREMENT,
    "Name" TEXT NOT NULL,
    "Quantity" INTEGER NOT NULL,
    "Description" TEXT NULL,
    "Location" TEXT NULL,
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
    "CheckedOutCount" INTEGER NULL,
    "LostCount" INTEGER NULL,
    CONSTRAINT "FK_InventoryItems_Categories_CategoryId" FOREIGN KEY ("CategoryId") REFERENCES "Categories" ("Id") ON DELETE SET NULL,
    CONSTRAINT "FK_InventoryItems_ProductMetadata_SelectedMetadataId" FOREIGN KEY ("SelectedMetadataId") REFERENCES "ProductMetadata" ("Id") ON DELETE SET NULL
);

CREATE UNIQUE INDEX "IX_AppSettings_Key" ON "AppSettings" ("Key");

CREATE UNIQUE INDEX "IX_Categories_Name" ON "Categories" ("Name");

CREATE INDEX "IX_InventoryItems_CategoryId" ON "InventoryItems" ("CategoryId");

CREATE INDEX "IX_InventoryItems_SelectedMetadataId" ON "InventoryItems" ("SelectedMetadataId");

CREATE INDEX "IX_ProductMetadata_Barcode" ON "ProductMetadata" ("Barcode");

CREATE UNIQUE INDEX "IX_Users_Username" ON "Users" ("Username");
