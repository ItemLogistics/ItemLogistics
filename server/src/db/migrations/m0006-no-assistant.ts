// m0006_no_assistant: the AI assistant is gone (#65 step 7b), and with it what it kept: the conversations and messages
// (ChatConversations, ChatMessages, with their indexes) and its three settings, among them the key of the outside
// service in plain text ('module.ai.apiKey'). Without 'module.ai.enabled' a release before this one sees the module
// off after a keep-data rollback, so it never reads the missing tables.
// secure_delete zeroes the pages and cells this step frees. Text freed before (messages removed by the Users cascade,
// an earlier value of the key overwritten in place) can still sit in free space, so the migration asks for the wipe:
// after COMMIT the migrator rebuilds the file with VACUUM and empties the -wal file (wipe.ts). Only counts are logged,
// never content. The tables are declared drops, which the migrator's check accepts, and the keys declared settings:
// a release that makes the tables again (v26.1218.0849-il creates both at every start) or writes the keys again (any
// release before this one, when an admin switches the module on there and saves a key) has them dropped and deleted
// again by the migrator's older-release repair. Frozen once released: applied migrations never change.
import { run, scalar, type Db } from '../sqlite.ts';
import type { Migration, RowChanges } from './types.ts';

/** The tables of the assistant, messages first (they point at their conversation). */
export const REMOVED_TABLES = ['ChatMessages', 'ChatConversations'] as const;

/** Its settings, the key of the outside service among them. */
export const REMOVED_SETTINGS = ['module.ai.enabled', 'module.ai.apiKey', 'module.ai.model'] as const;

export const SECURE_DELETE = 'PRAGMA secure_delete = ON';
export const KEY_GET = `SELECT count(*) FROM "AppSettings" WHERE "Key" = 'module.ai.apiKey' AND trim("Value") <> ''`;

const hasTable = (db: Db, name: string): boolean =>
    scalar(db, "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = ?", name) === 1;

/** The rows of a table, 0 when it does not exist. */
export const rowsOf = (db: Db, table: string): number =>
    hasTable(db, table) ? Number(scalar(db, `SELECT count(*) FROM "${table}"`)) : 0;

/** Deletes the settings of these keys; the number of rows deleted. */
export const deleteSettings = (db: Db, keys: readonly string[]): number =>
    run(db, `DELETE FROM "AppSettings" WHERE "Key" IN (${keys.map(() => '?').join(', ')})`, ...keys);

/** Drops the tables that exist; the rows that went with each, for the migrator's count. */
export function dropTables(db: Db, tables: readonly string[]): RowChanges {
    const changes: RowChanges = new Map();
    for (const table of tables) {
        if (!hasTable(db, table)) continue;
        changes.set(table, -rowsOf(db, table));
        run(db, `DROP TABLE "${table}"`);
    }
    return changes;
}

export const m0006: Migration = {
    id: 'm0006_no_assistant',
    drops: REMOVED_TABLES,
    settings: REMOVED_SETTINGS,
    wipe: true,
    run(db, context): RowChanges {
        run(db, SECURE_DELETE);
        const key = Number(scalar(db, KEY_GET));
        const conversations = rowsOf(db, 'ChatConversations');
        const messages = rowsOf(db, 'ChatMessages');
        const settings = deleteSettings(db, REMOVED_SETTINGS);
        const changes = dropTables(db, REMOVED_TABLES);
        changes.set('AppSettings', -settings);
        context.note('assistant-removed', { conversations, messages, key: key > 0 ? 1 : 0, settings });
        return changes;
    },
};
