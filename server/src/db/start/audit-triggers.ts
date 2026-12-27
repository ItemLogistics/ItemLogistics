// The triggers that let the audit history only be added to, written by hand once for each database: nine, and three more for TRUNCATE, which
// only PostgreSQL has and which passes by the triggers of the rows.
// What they allow: deleting lines up to a cut, whose entry (HistoryShortened) must be there first, and deleting the values of a line about
// a thing with a later entry ValuesErased about the same thing. The insert triggers keep the ways out that replace a row: INSERT OR REPLACE,
// which deletes the old row without a delete trigger, and ON CONFLICT DO UPDATE. They stop mistakes and simple edits; whoever may change the
// tables can drop them, and then the chain shows it.
//
// On PostgreSQL there are also the triggers that note what a write changes (db/postgres/noted.ts), which SQLite does by itself: AUDIT_NOTED.
import { TABLES } from './tables.ts';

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

/** What a transaction sets while the changed rows are noted: 'on' or, while the module is off, 'off'. Without it nothing is. */
export const AUDIT_SETTING = 'itemlogistics.audit';
const SET = `current_setting('${AUDIT_SETTING}', true)`;

/** The tables no entry of the history is about (audit/tables.ts). ActivityLogs is none of them, as its lines say what a change is called. */
const NOT_NOTED = new Set([...HISTORY, 'LookupCache', 'NodeState', 'NotificationDeliveries', 'Notifications', 'PasswordResetTokens', 'ScanRequests', 'SchemaMigrations', 'SearchQueue', 'SearchState', 'Sessions']);
/**
 * Those noted also while the module is off: its switch is in AppSettings, and switching it on is in the history too; and of a deleted row of the
 * others no value may stay in the history (audit/erase.ts). Every change of these, as a row can be made and deleted in one write.
 */
const ALWAYS = new Set(['AppSettings', 'ClientMachines', 'Clients', 'Users']);

const notes = (name: string, event: string, table: string, when: string): string =>
    `CREATE TRIGGER "TR_Audit_${name}" AFTER ${event} ON "${table}" FOR EACH ROW WHEN (${when}) EXECUTE FUNCTION "TR_Audit_Note"()`;
/**
 * The table of the changed rows, which only PostgreSQL has and which is empty after every write, so it needs no safety of its own
 * (UNLOGGED); one function; and its triggers. The last two are for the entry of a client, a machine or an account that is deleted while the
 * module is off: a line of the log names its action, and it says how many checkouts no longer point to it. No such line is about an item,
 * and those are what a booking writes, which costs nothing then.
 */
const AUDIT_NOTED: readonly string[] = [
    'CREATE UNLOGGED TABLE "AuditNoted" (\n    "Id" bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,\n    "Table" text COLLATE "C" NOT NULL,\n    "Old" text COLLATE "C" NULL,\n    "New" text COLLATE "C" NULL\n)',
    'CREATE FUNCTION "TR_Audit_Note"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO "AuditNoted" ("Table", "Old", "New") '
        + 'VALUES (TG_TABLE_NAME, CAST(row_to_json(OLD) AS text), CAST(row_to_json(NEW) AS text)); RETURN NULL; END $$',
    ...TABLES.filter(({ name }) => !NOT_NOTED.has(name)).map(({ name }) => notes(name, 'INSERT OR UPDATE OR DELETE', name, ALWAYS.has(name) ? `${SET} IN ('on', 'off')` : `${SET} = 'on'`)),
    notes('ActivityLogs_Named', 'INSERT', 'ActivityLogs', `${SET} = 'off' AND NEW."EntityType" IS DISTINCT FROM 'InventoryItem'`),
    notes('CheckoutRecords_Unlinked', 'UPDATE OF "ClientId", "InstalledInClientMachineId"', 'CheckoutRecords', `${SET} = 'off' AND (`
        + ['ClientId', 'InstalledInClientMachineId'].map((c) => `OLD."${c}" IS DISTINCT FROM NEW."${c}"`).join(' OR ') + ')'),
];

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
    ...AUDIT_NOTED,
];
