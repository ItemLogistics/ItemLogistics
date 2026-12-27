// The triggers that let the audit history only be added to, written by hand once for each database: nine, and three more for TRUNCATE, which
// only PostgreSQL has and which passes by the triggers of the rows.
// What they allow: deleting lines up to a cut, whose entry (HistoryShortened) must be there first, and deleting the values of a line about
// a thing with a later entry ValuesErased about the same thing. The insert triggers keep the ways out that replace a row: INSERT OR REPLACE,
// which deletes the old row without a delete trigger, and ON CONFLICT DO UPDATE. They stop mistakes and simple edits; whoever may change the
// tables can drop them, and then the chain shows it.
export const AUDIT_SQLITE: readonly string[] = [
    `CREATE TRIGGER "TR_AuditEntries_Insert" BEFORE INSERT ON "AuditEntries" WHEN EXISTS (SELECT 1 FROM "AuditEntries" WHERE "Id" = NEW."Id") BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END`,
    `CREATE TRIGGER "TR_AuditEntries_Update" BEFORE UPDATE ON "AuditEntries" BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END`,
    `CREATE TRIGGER "TR_AuditEntries_Delete" BEFORE DELETE ON "AuditEntries" WHEN OLD."Id" > ifnull((SELECT max("LastId") FROM "AuditCuts"), 0) BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END`,
    `CREATE TRIGGER "TR_AuditValues_Insert" BEFORE INSERT ON "AuditValues" WHEN EXISTS (SELECT 1 FROM "AuditValues" WHERE "EntryId" = NEW."EntryId") BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END`,
    `CREATE TRIGGER "TR_AuditValues_Update" BEFORE UPDATE ON "AuditValues" BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END`,
    `CREATE TRIGGER "TR_AuditValues_Delete" BEFORE DELETE ON "AuditValues" WHEN OLD."EntryId" > ifnull((SELECT max("LastId") FROM "AuditCuts"), 0) AND NOT EXISTS (SELECT 1 FROM "AuditEntries" AS "o" INNER JOIN "AuditEntries" AS "e" ON "e"."EntityType" = "o"."EntityType" AND "e"."EntityId" = "o"."EntityId" WHERE "o"."Id" = OLD."EntryId" AND "o"."TakenFrom" IS NULL AND "e"."TakenFrom" IS NULL AND "e"."Action" = 'ValuesErased' AND "e"."Id" > "o"."Id") BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END`,
    `CREATE TRIGGER "TR_AuditCuts_Insert" BEFORE INSERT ON "AuditCuts" WHEN EXISTS (SELECT 1 FROM "AuditCuts" WHERE "Id" = NEW."Id" OR "LastId" >= NEW."LastId") OR NOT EXISTS (SELECT 1 FROM "AuditEntries" WHERE "Id" = NEW."EntryId" AND "Id" > NEW."LastId" AND "Action" = 'HistoryShortened' AND "TakenFrom" IS NULL) BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END`,
    `CREATE TRIGGER "TR_AuditCuts_Update" BEFORE UPDATE ON "AuditCuts" BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END`,
    `CREATE TRIGGER "TR_AuditCuts_Delete" BEFORE DELETE ON "AuditCuts" BEGIN SELECT RAISE(ABORT, 'the audit history is only added to'); END`,
];

const HISTORY = ['AuditEntries', 'AuditValues', 'AuditCuts'];
const REFUSE = `RAISE EXCEPTION 'the audit history is only added to';`;
const trigger = (name: string, event: string, table: string, does = name): string =>
    `CREATE TRIGGER "TR_${name}" BEFORE ${event} ON "${table}" FOR EACH ROW EXECUTE FUNCTION "TR_${does}"()`;
/** A trigger with a function of its own, which refuses the row in one case: a WHEN of PostgreSQL cannot read other rows. */
const refuseIf = (name: string, event: 'INSERT' | 'DELETE', table: string, condition: string): string[] => [
    `CREATE FUNCTION "TR_${name}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF ${condition} THEN ${REFUSE} END IF; RETURN ${event === 'INSERT' ? 'NEW' : 'OLD'}; END $$`,
    trigger(name, event, table),
];
const BEFORE_CUT = 'coalesce((SELECT max("LastId") FROM "AuditCuts"), 0)';

/** Each statement; a function comes before the first trigger that uses it. */
export const AUDIT_POSTGRES: readonly string[] = [
    `CREATE FUNCTION "TR_Audit_Refuse"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${REFUSE} END $$`,
    ...refuseIf('AuditEntries_Insert', 'INSERT', 'AuditEntries', 'EXISTS (SELECT 1 FROM "AuditEntries" WHERE "Id" = NEW."Id")'),
    trigger('AuditEntries_Update', 'UPDATE', 'AuditEntries', 'Audit_Refuse'),
    ...refuseIf('AuditEntries_Delete', 'DELETE', 'AuditEntries', `OLD."Id" > ${BEFORE_CUT}`),
    ...refuseIf('AuditValues_Insert', 'INSERT', 'AuditValues', 'EXISTS (SELECT 1 FROM "AuditValues" WHERE "EntryId" = NEW."EntryId")'),
    trigger('AuditValues_Update', 'UPDATE', 'AuditValues', 'Audit_Refuse'),
    ...refuseIf('AuditValues_Delete', 'DELETE', 'AuditValues', `OLD."EntryId" > ${BEFORE_CUT} AND NOT EXISTS (SELECT 1 FROM "AuditEntries" AS "o" `
        + 'INNER JOIN "AuditEntries" AS "e" ON "e"."EntityType" = "o"."EntityType" AND "e"."EntityId" = "o"."EntityId" WHERE "o"."Id" = OLD."EntryId" '
        + `AND "o"."TakenFrom" IS NULL AND "e"."TakenFrom" IS NULL AND "e"."Action" = 'ValuesErased' AND "e"."Id" > "o"."Id")`),
    ...refuseIf('AuditCuts_Insert', 'INSERT', 'AuditCuts', 'EXISTS (SELECT 1 FROM "AuditCuts" WHERE "Id" = NEW."Id" OR "LastId" >= NEW."LastId") '
        + 'OR NOT EXISTS (SELECT 1 FROM "AuditEntries" WHERE "Id" = NEW."EntryId" AND "Id" > NEW."LastId" '
        + `AND "Action" = 'HistoryShortened' AND "TakenFrom" IS NULL)`),
    trigger('AuditCuts_Update', 'UPDATE', 'AuditCuts', 'Audit_Refuse'),
    trigger('AuditCuts_Delete', 'DELETE', 'AuditCuts', 'Audit_Refuse'),
    ...HISTORY.map((table) => `CREATE TRIGGER "TR_${table}_Truncate" BEFORE TRUNCATE ON "${table}" FOR EACH STATEMENT EXECUTE FUNCTION "TR_Audit_Refuse"()`),
];
