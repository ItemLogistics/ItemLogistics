// m0016_installed_parts (#11): parts that are installed in a machine. An installed part is an open checkout record with a link to
// its machine, so the counters of its item stay the sum of the open records and a release before this one works by count.
//   - ClientMachines: a machine of a client that is not in the inventory. NumberKey is its number in upper case as the app
//     compares it; two clients may have machines with the same number, one client may not.
//   - CheckoutRecords.InstalledInUnitId or InstalledInClientMachineId, never both: the numbered piece or the client's machine
//     the pieces of the record are in. The link stays when the record ends, as its history. ComesBack: what was said about a
//     part in a machine that is with a client; NULL: nobody was asked.
// No reference cascades: foreign keys are off on the server's connections, so src/stock refuses to delete a machine with parts
// inside and clears the links of ended records by hand. An older release ignores all this and shows installed parts as checked
// out to "Laptop T14 (S/N ...)", the text in CheckedOutBy; it can leave a link to a machine that is gone, so every read falls back
// to that text. ALTER TABLE adds the columns in place, so no row of the checkouts is copied. It adds no rows. Frozen: applied
// migrations never change.
import { runScript } from '../sqlite.ts';
import type { Migration, RowChanges } from './types.ts';

export const INSTALLED_PARTS = `
CREATE TABLE "ClientMachines" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_ClientMachines" PRIMARY KEY AUTOINCREMENT,
    "ClientId" INTEGER NOT NULL,
    "Name" TEXT NOT NULL,
    "Number" TEXT NOT NULL,
    "NumberKey" TEXT NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    CONSTRAINT "FK_ClientMachines_Clients_ClientId" FOREIGN KEY ("ClientId") REFERENCES "Clients" ("Id")
);

CREATE UNIQUE INDEX "IX_ClientMachines_ClientId_NumberKey" ON "ClientMachines" ("ClientId", "NumberKey");

CREATE INDEX "IX_ClientMachines_NumberKey" ON "ClientMachines" ("NumberKey");

ALTER TABLE "CheckoutRecords" ADD COLUMN "InstalledInUnitId" INTEGER NULL REFERENCES "ItemUnits" ("Id");

ALTER TABLE "CheckoutRecords" ADD COLUMN "InstalledInClientMachineId" INTEGER NULL REFERENCES "ClientMachines" ("Id");

ALTER TABLE "CheckoutRecords" ADD COLUMN "ComesBack" INTEGER NULL;

CREATE INDEX "IX_CheckoutRecords_InstalledInUnitId" ON "CheckoutRecords" ("InstalledInUnitId") WHERE "InstalledInUnitId" IS NOT NULL;

CREATE INDEX "IX_CheckoutRecords_InstalledInClientMachineId" ON "CheckoutRecords" ("InstalledInClientMachineId") WHERE "InstalledInClientMachineId" IS NOT NULL;
`;

export const m0016: Migration = {
    id: 'm0016_installed_parts',
    run(db): RowChanges {
        runScript(db, INSTALLED_PARTS);
        return new Map();
    },
};
