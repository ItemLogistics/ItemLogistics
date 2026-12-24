// m0015_search (#237): the tables of the full-text search (modules/search), empty. Everything in them is made from the other
// tables and can be made again at any time; without a row in SearchState nothing is kept.
//   - SearchItems: a row for each item, with its Id as rowid; SearchCheckouts: one for each checkout that ended; SearchLog: one for
//     each entry of the activity log. Virtual tables of SQLite's FTS5, whose tokenizer trigram finds any part of a word of at
//     least three characters. The app writes the texts folded (modules/search/fold.ts), so they are compared as they are.
//   - SearchState: which of the three parts are kept, and by which version of the app's rules.
//   - SearchQueue: whose rows are no longer right. The triggers write it in the transaction of the change, whoever makes the
//     change, a release before this one too; the app takes the rows out again, mostly before the same COMMIT.
// SQLite makes the tables behind a virtual table itself (SearchItems_data and so on); schema.ts leaves them out of the shape.
// Each trigger is one line, as runScript splits at a semicolon at the end of a line. It adds no rows. Frozen: applied
// migrations never change.
import { runScript } from '../sqlite.ts';
import type { Migration, RowChanges } from './types.ts';

const TOKENS = "tokenize = 'trigram case_sensitive 1'";
/** The three virtual tables, by their name: resetSearch (search-index.ts) makes them again. */
export const SEARCH_INDEXES = {
    SearchItems: `CREATE VIRTUAL TABLE "SearchItems" USING fts5("Name", "Sku", "More", "Product", "Hazard", "Serials", "Who", "Job", "Notes", ${TOKENS})`,
    SearchCheckouts: `CREATE VIRTUAL TABLE "SearchCheckouts" USING fts5("Who", "Job", "Notes", ${TOKENS})`,
    SearchLog: `CREATE VIRTUAL TABLE "SearchLog" USING fts5("Entry", ${TOKENS})`,
} as const;

const BOTH = ['items', 'checkouts'] as const;
/**
 * Table, what the row in the queue is about, the column with its Id, the parts it is in, and the columns an update counts for. None of
 * them is that Id: no row ever goes over to another item or record.
 */
const WATCHED: readonly (readonly [table: string, kind: string, id: string, parts: readonly string[], columns: string])[] = [
    ['InventoryItems', 'item', 'Id', ['items'], 'Name SKU Location Description CategoryId SelectedMetadataId ItemType'],
    ['InventoryItemTags', 'item', 'InventoryItemId', ['items'], 'TagId'],
    ['ItemUnits', 'item', 'InventoryItemId', ['items'], 'SerialNumber LocationId RetiredAt'],
    ['SafetyDataSheets', 'item', 'InventoryItemId', ['items'], 'ChemicalName CasNumber'],
    ['KitCheckouts', 'item', 'KitItemId', ['items'], 'CheckedOutBy CheckedInAt IsLost Notes ClientId JobNumber'],
    ['CheckoutRecords', 'record', 'Id', BOTH, 'CheckedOutBy CheckedInAt IsLost Notes ClientId JobNumber WrittenOffAt'],
    ['CheckRecords', 'record', 'CheckoutRecordId', BOTH, 'LocationId'],
    ['Clients', 'client', 'Id', BOTH, 'FirstName LastName Number'],
    ['Categories', 'category', 'Id', ['items'], 'Name'],
    ['Tags', 'tag', 'Id', ['items'], 'Name'],
    ['Locations', 'location', 'Id', BOTH, 'Name'],
    ['ProductMetadata', 'product', 'Id', ['items'], 'Name Brand Description'],
    ['ActivityLogs', 'log', 'Id', ['log'], 'Username Details'],
];

/** The three triggers of a table; a record that is deleted takes its item along, which nothing else names any more. */
function triggers([table, kind, id, parts, columns]: (typeof WATCHED)[number]): string[] {
    const events = [['Insert', 'INSERT', 'NEW'], ['Update', `UPDATE OF ${columns.split(' ').map((c) => `"${c}"`).join(', ')}`, 'NEW'], ['Delete', 'DELETE', 'OLD']] as const;
    return events.map(([name, event, row]) => {
        const add = (what: string, column: string, which: readonly string[]): string => `INSERT INTO "SearchQueue" ("Part", "Kind", "Of") `
            + `SELECT "Part", '${what}', ${row}."${column}" FROM "SearchState" WHERE "Part" IN (${which.map((p) => `'${p}'`).join(', ')});`;
        const item = table === 'CheckoutRecords' && name === 'Delete' ? ` ${add('item', 'InventoryItemId', ['items'])}` : '';
        return `CREATE TRIGGER "TR_Search_${table}_${name}" AFTER ${event} ON "${table}" BEGIN ${add(kind, id, parts)}${item} END;`;
    });
}

export const SEARCH_TABLES = `
CREATE TABLE "SearchState" (
    "Part" TEXT NOT NULL CONSTRAINT "PK_SearchState" PRIMARY KEY,
    "Version" INTEGER NOT NULL
);

CREATE TABLE "SearchQueue" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_SearchQueue" PRIMARY KEY,
    "Part" TEXT NOT NULL,
    "Kind" TEXT NOT NULL,
    "Of" INTEGER NOT NULL
);

CREATE INDEX "IX_SearchQueue_Part" ON "SearchQueue" ("Part");

${Object.values(SEARCH_INDEXES).map((sql) => `${sql};`).join('\n\n')}

${WATCHED.flatMap(triggers).join('\n')}
`;

export const m0015: Migration = {
    id: 'm0015_search',
    run(db): RowChanges {
        runScript(db, SEARCH_TABLES);
        return new Map();
    },
};
