// m0014_location_parent (#23): a location can be inside another one, as a box on a shelf. ParentId is the Id of the location it
// is in; NULL: it is in none, as every location is after this. Only the location holds it, so moving a box writes no item.
// Foreign keys are off on the server's connections, so src/stock/locations.ts does the SET NULL by hand. An older release
// ignores the column and may delete a location with others in it, so every read takes an unknown ParentId as none; its Id is
// never given again. ALTER TABLE adds the column in place. It adds no rows. Frozen: applied migrations never change.
import { runScript } from '../sqlite.ts';
import type { Migration, RowChanges } from './types.ts';

export const LOCATION_PARENT = `
ALTER TABLE "Locations" ADD COLUMN "ParentId" INTEGER NULL REFERENCES "Locations" ("Id") ON DELETE SET NULL;

CREATE INDEX "IX_Locations_ParentId" ON "Locations" ("ParentId");
`;

export const m0014: Migration = {
    id: 'm0014_location_parent',
    run(db): RowChanges {
        runScript(db, LOCATION_PARENT);
        return new Map();
    },
};
