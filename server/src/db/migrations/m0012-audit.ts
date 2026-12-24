// m0012_audit (#236): the tables of the audit history, empty, and the triggers that let it only be added to. Nothing writes
// to it yet.
//   - AuditEntries: one line of the history, one user, one time, one thing. ValuesHash and Hash chain each line to the one
//     before; TakenFrom marks a line taken over from other data by a restore, whose Ids mean nothing here.
//   - AuditValues: what changed, old and new, as JSON. A table of its own, so that the values can go while the line stays.
//   - AuditCuts: where old lines were deleted, each with the entry that says so. A cut stays for good, but a later one deletes
//     its entry too, so EntryId is no foreign key; the insert trigger demands the entry.
// What a trigger allows: deleting lines up to a cut, whose entry (HistoryShortened) must be there first, and deleting the
// values of a line about a thing with a later entry ValuesErased about the same thing. The insert triggers keep INSERT OR
// REPLACE out, which deletes the old row without a delete trigger. They stop mistakes and simple edits; whoever writes to the
// file can drop them, and then the chain shows it.
// Each trigger is one line, as runScript splits at a semicolon at the end of a line. It adds no rows. Frozen: applied
// migrations never change.
import { runScript } from '../sqlite.ts';
import type { Migration, RowChanges } from './types.ts';

export const AUDIT_HISTORY = `
CREATE TABLE "AuditEntries" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_AuditEntries" PRIMARY KEY AUTOINCREMENT,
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
    "EntryId" INTEGER NOT NULL CONSTRAINT "PK_AuditValues" PRIMARY KEY,
    "Data" TEXT NOT NULL,
    CONSTRAINT "FK_AuditValues_AuditEntries_EntryId" FOREIGN KEY ("EntryId") REFERENCES "AuditEntries" ("Id")
);

CREATE TABLE "AuditCuts" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_AuditCuts" PRIMARY KEY AUTOINCREMENT,
    "EntryId" INTEGER NOT NULL,
    "StartHash" TEXT NOT NULL,
    "LastId" INTEGER NOT NULL,
    "LastHash" TEXT NOT NULL,
    "Entries" INTEGER NOT NULL,
    "At" TEXT NOT NULL
);

CREATE INDEX "IX_AuditEntries_At" ON "AuditEntries" ("At");

CREATE INDEX "IX_AuditEntries_EntityType_EntityId_At" ON "AuditEntries" ("EntityType", "EntityId", "At");

CREATE INDEX "IX_AuditEntries_UserId_At" ON "AuditEntries" ("UserId", "At");

CREATE TRIGGER "TR_AuditEntries_Insert" BEFORE INSERT ON "AuditEntries" WHEN EXISTS (SELECT 1 FROM "AuditEntries" WHERE "Id" = NEW."Id") BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END;
CREATE TRIGGER "TR_AuditEntries_Update" BEFORE UPDATE ON "AuditEntries" BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END;
CREATE TRIGGER "TR_AuditEntries_Delete" BEFORE DELETE ON "AuditEntries" WHEN OLD."Id" > ifnull((SELECT max("LastId") FROM "AuditCuts"), 0) BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END;
CREATE TRIGGER "TR_AuditValues_Insert" BEFORE INSERT ON "AuditValues" WHEN EXISTS (SELECT 1 FROM "AuditValues" WHERE "EntryId" = NEW."EntryId") BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END;
CREATE TRIGGER "TR_AuditValues_Update" BEFORE UPDATE ON "AuditValues" BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END;
CREATE TRIGGER "TR_AuditValues_Delete" BEFORE DELETE ON "AuditValues" WHEN OLD."EntryId" > ifnull((SELECT max("LastId") FROM "AuditCuts"), 0) AND NOT EXISTS (SELECT 1 FROM "AuditEntries" AS "o" INNER JOIN "AuditEntries" AS "e" ON "e"."EntityType" = "o"."EntityType" AND "e"."EntityId" = "o"."EntityId" WHERE "o"."Id" = OLD."EntryId" AND "o"."TakenFrom" IS NULL AND "e"."TakenFrom" IS NULL AND "e"."Action" = 'ValuesErased' AND "e"."Id" > "o"."Id") BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END;
CREATE TRIGGER "TR_AuditCuts_Insert" BEFORE INSERT ON "AuditCuts" WHEN EXISTS (SELECT 1 FROM "AuditCuts" WHERE "Id" = NEW."Id" OR "LastId" >= NEW."LastId") OR NOT EXISTS (SELECT 1 FROM "AuditEntries" WHERE "Id" = NEW."EntryId" AND "Id" > NEW."LastId" AND "Action" = 'HistoryShortened' AND "TakenFrom" IS NULL) BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END;
CREATE TRIGGER "TR_AuditCuts_Update" BEFORE UPDATE ON "AuditCuts" BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END;
CREATE TRIGGER "TR_AuditCuts_Delete" BEFORE DELETE ON "AuditCuts" BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END;
`;

export const m0012: Migration = {
    id: 'm0012_audit',
    run(db): RowChanges {
        runScript(db, AUDIT_HISTORY);
        return new Map();
    },
};
