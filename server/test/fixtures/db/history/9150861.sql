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

CREATE TABLE "CheckoutRecords" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_CheckoutRecords" PRIMARY KEY AUTOINCREMENT,
    "InventoryItemId" INTEGER NOT NULL,
    "CheckedOutBy" TEXT NOT NULL,
    "Quantity" INTEGER NOT NULL,
    "CheckedOutAt" TEXT NOT NULL,
    "CheckedInAt" TEXT NULL,
    "IsLost" INTEGER NOT NULL,
    "Notes" TEXT NULL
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
    "CreatedAt" TEXT NOT NULL,
    "UpdatedAt" TEXT NOT NULL,
    "CreatedByUserId" INTEGER NOT NULL,
    "ItemType" INTEGER NOT NULL,
    "CheckedOutCount" INTEGER NULL,
    "LostCount" INTEGER NULL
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

CREATE UNIQUE INDEX "IX_AppSettings_Key" ON "AppSettings" ("Key");

CREATE UNIQUE INDEX "IX_Users_Username" ON "Users" ("Username");
