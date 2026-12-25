// m0018_installed_for (#11): CheckoutRecords.InstalledForClientId, the client an answer "comes back" was given for. Before, that was
// read from the older records each time, and those change: a client's machine is deleted or given to somebody else, a loan is lost.
//   - An answer of a part that is still in a machine, or lost there, gets the client who has had that machine since the part went in,
//     also when it is at home by now, as its return can be undone. Of a client's machine only the client of today is known.
//   - Was the machine with several since, the answer did not count any more. It says so itself from now on: ComesBack is 0. Somebody who is
//     no client is one of them, and so is a client or a machine that is gone by now, as nothing says any more who that was. In check is at home.
//   - With one alone who is no client, or gone, the column stays NULL, and only the time decides, as before.
// It has no reference, as a client may be deleted later (stock/clients.ts): its Id is never given again. ALTER TABLE adds the column in
// place, so no row is copied. An older release ignores it, and leaves it NULL. Frozen: applied migrations never change.
import { runScript } from '../sqlite.ts';
import type { Migration, RowChanges } from './types.ts';

// "stay": the records of numbered pieces. A lost one has the time it was lost, and nobody had the piece after that; one written off ends
// then, as its number can be entered again.
// "way": from each such part to its machine, by the records that one was on in the same time, and so on; "Until" NULL: up to now. UNION
// ends on a circle.
export const INSTALLED_FOR = `
ALTER TABLE "CheckoutRecords" ADD COLUMN "InstalledForClientId" INTEGER NULL;

WITH RECURSIVE "stay" ("Unit", "Start", "End", "Own", "Theirs", "Client", "Check") AS (
    SELECT "UnitId", "CheckedOutAt", CASE WHEN NOT "IsLost" THEN coalesce("WrittenOffAt", "CheckedInAt") END, "InstalledInUnitId", "InstalledInClientMachineId", "ClientId",
        EXISTS (SELECT 1 FROM "CheckRecords" WHERE "CheckoutRecordId" = "CheckoutRecords"."Id")
        FROM "CheckoutRecords" WHERE "UnitId" IS NOT NULL
), "way" ("Id", "From", "Until", "Own", "Theirs", "Client", "Check") AS (
    SELECT "Id", "CheckedOutAt", NULL, "InstalledInUnitId", "InstalledInClientMachineId", NULL, 0 FROM "CheckoutRecords"
        WHERE "ComesBack" = 1 AND ("CheckedInAt" IS NULL OR "IsLost") AND ("InstalledInUnitId" IS NOT NULL OR "InstalledInClientMachineId" IS NOT NULL)
    UNION SELECT "way"."Id", max("way"."From", "stay"."Start"), coalesce(min("way"."Until", "stay"."End"), "way"."Until", "stay"."End"), "stay"."Own", "stay"."Theirs", "stay"."Client", "stay"."Check"
        FROM "way" INNER JOIN "stay" ON "stay"."Unit" = "way"."Own"
        WHERE ("stay"."End" IS NULL OR "stay"."End" > "way"."From") AND ("way"."Until" IS NULL OR "stay"."Start" < "way"."Until")
), "found" ("Id", "Client", "Several") AS (
    SELECT "way"."Id", max("c"."Id"), count(DISTINCT CASE WHEN "c"."Id" IS NOT NULL THEN "c"."Id" WHEN "way"."Theirs" IS NOT NULL THEN 'machine ' || "way"."Theirs" ELSE '' END) > 1
        FROM "way" LEFT JOIN "ClientMachines" AS "m" ON "m"."Id" = "way"."Theirs" LEFT JOIN "Clients" AS "c" ON "c"."Id" = coalesce("m"."ClientId", "way"."Client")
        WHERE "way"."Own" IS NULL AND NOT "way"."Check" GROUP BY "way"."Id"
)
UPDATE "CheckoutRecords" SET "InstalledForClientId" = CASE WHEN "found"."Several" THEN NULL ELSE "found"."Client" END, "ComesBack" = NOT "found"."Several"
    FROM "found" WHERE "found"."Id" = "CheckoutRecords"."Id";
`;

export const m0018: Migration = {
    id: 'm0018_installed_for',
    run(db): RowChanges {
        runScript(db, INSTALLED_FOR);
        return new Map();
    },
};
