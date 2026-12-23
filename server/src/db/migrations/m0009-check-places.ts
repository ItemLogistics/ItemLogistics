// m0009_check_places (#9): the check places, where returned items wait until somebody says they are fine. Two tables of
// Node's own, so the tables of locations and checkouts stay as they are and a release before this one leaves them alone.
//   - CheckPlaces: a location with a row here is a check place.
//   - CheckRecords: a checkout record with a row here is held by a check place instead of a person. LocationId is NULL when that
//     location is gone. The row stays when the pieces are back in stock, as history.
// It adds no rows. Frozen: applied migrations never change.
import { runScript } from '../sqlite.ts';
import type { Migration, RowChanges } from './types.ts';

export const CHECK_TABLES = `
CREATE TABLE "CheckPlaces" (
    "LocationId" INTEGER NOT NULL CONSTRAINT "PK_CheckPlaces" PRIMARY KEY,
    CONSTRAINT "FK_CheckPlaces_Locations_LocationId" FOREIGN KEY ("LocationId") REFERENCES "Locations" ("Id") ON DELETE CASCADE
);

CREATE TABLE "CheckRecords" (
    "CheckoutRecordId" INTEGER NOT NULL CONSTRAINT "PK_CheckRecords" PRIMARY KEY,
    "LocationId" INTEGER NULL,
    CONSTRAINT "FK_CheckRecords_CheckoutRecords_CheckoutRecordId" FOREIGN KEY ("CheckoutRecordId") REFERENCES "CheckoutRecords" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_CheckRecords_Locations_LocationId" FOREIGN KEY ("LocationId") REFERENCES "Locations" ("Id") ON DELETE SET NULL
);

CREATE INDEX "IX_CheckRecords_LocationId" ON "CheckRecords" ("LocationId");
`;

export const m0009: Migration = {
    id: 'm0009_check_places',
    run(db): RowChanges {
        runScript(db, CHECK_TABLES);
        return new Map();
    },
};
