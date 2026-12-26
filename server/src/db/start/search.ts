// The full-text search of the start schema (modules/search). Everything in its tables is made from the other tables and can be made
// again at any time; without a row in SearchState nothing is kept.
//   - SearchItems: a row for each item, with its Id as rowid; SearchCheckouts: one for each checkout that ended; SearchLog: one for each
//     entry of the activity log. In SQLite virtual tables of FTS5, whose tokenizer trigram finds any part of a word of at least three
//     characters; in PostgreSQL ordinary tables. The app writes the texts folded (modules/search/fold.ts), so they are compared as they are.
//   - The triggers write into SearchQueue whose rows are no longer right, in the transaction of the change and whoever makes it; the app
//     takes the rows out again, mostly before the same COMMIT.
// SearchState and SearchQueue are ordinary tables in both databases (tables.ts).
import { quoted } from './tables.ts';

/** The columns of the three tables, by their name. */
export const SEARCH_TABLES = {
    SearchItems: ['Name', 'Sku', 'More', 'Product', 'Hazard', 'Serials', 'Who', 'Job', 'Notes'],
    SearchCheckouts: ['Who', 'Job', 'Notes'],
    SearchLog: ['Entry'],
} as const;

const fts = (name: keyof typeof SEARCH_TABLES): string =>
    `CREATE VIRTUAL TABLE ${quoted(name)} USING fts5(${SEARCH_TABLES[name].map(quoted).join(', ')}, tokenize = 'trigram case_sensitive 1')`;
/** The three virtual tables of SQLite. */
export const SEARCH_INDEXES = { SearchItems: fts('SearchItems'), SearchCheckouts: fts('SearchCheckouts'), SearchLog: fts('SearchLog') } as const;

export interface Watched {
    readonly table: string;
    /** What the row in the queue is about. */
    readonly kind: string;
    /** The column with its Id. No update changes it: no row ever goes over to another item or record. */
    readonly id: string;
    /** The parts of the search it is in. */
    readonly parts: readonly string[];
    /** The columns an update counts for. */
    readonly columns: readonly string[];
}

const BOTH = ['items', 'checkouts'];
const watch = (table: string, kind: string, id: string, parts: readonly string[], columns: string): Watched => ({ table, kind, id, parts, columns: columns.split(' ') });

/** The tables whose rows are in the search. */
export const WATCHED: readonly Watched[] = [
    watch('InventoryItems', 'item', 'Id', ['items'], 'Name SKU Location Description CategoryId SelectedMetadataId ItemType'),
    watch('InventoryItemTags', 'item', 'InventoryItemId', ['items'], 'TagId'),
    watch('ItemUnits', 'item', 'InventoryItemId', ['items'], 'SerialNumber LocationId RetiredAt'),
    watch('SafetyDataSheets', 'item', 'InventoryItemId', ['items'], 'ChemicalName CasNumber'),
    watch('KitCheckouts', 'item', 'KitItemId', ['items'], 'CheckedOutBy CheckedInAt IsLost Notes ClientId JobNumber'),
    watch('CheckoutRecords', 'record', 'Id', BOTH, 'CheckedOutBy CheckedInAt IsLost Notes ClientId JobNumber WrittenOffAt'),
    watch('CheckRecords', 'record', 'CheckoutRecordId', BOTH, 'LocationId'),
    watch('Clients', 'client', 'Id', BOTH, 'FirstName LastName Number'),
    watch('Categories', 'category', 'Id', ['items'], 'Name'),
    watch('Tags', 'tag', 'Id', ['items'], 'Name'),
    watch('Locations', 'location', 'Id', BOTH, 'Name'),
    watch('ProductMetadata', 'product', 'Id', ['items'], 'Name Brand Description'),
    watch('ActivityLogs', 'log', 'Id', ['log'], 'Username Details'),
];

interface Trigger {
    readonly name: string;
    readonly table: string;
    readonly event: string;
    /** The INSERTs into the queue, the same in both databases. */
    readonly body: string;
}

/** The three triggers of a table; a record that is deleted takes its item along, which nothing else names any more. */
function triggers({ table, kind, id, parts, columns }: Watched): Trigger[] {
    const events = [['Insert', 'INSERT', 'NEW'], ['Update', `UPDATE OF ${columns.map(quoted).join(', ')}`, 'NEW'], ['Delete', 'DELETE', 'OLD']] as const;
    return events.map(([name, event, row]) => {
        const add = (what: string, column: string, which: readonly string[]): string => 'INSERT INTO "SearchQueue" ("Part", "Kind", "Of") '
            + `SELECT "Part", '${what}', ${row}.${quoted(column)} FROM "SearchState" WHERE "Part" IN (${which.map((p) => `'${p}'`).join(', ')});`;
        const item = table === 'CheckoutRecords' && name === 'Delete' ? ` ${add('item', 'InventoryItemId', ['items'])}` : '';
        return { name: quoted(`TR_Search_${table}_${name}`), table: quoted(table), event, body: add(kind, id, parts) + item };
    });
}

const ALL = WATCHED.flatMap(triggers);

export const SEARCH_SQLITE: readonly string[] = ALL.map(({ name, table, event, body }) => `CREATE TRIGGER ${name} AFTER ${event} ON ${table} BEGIN ${body} END`);

/** Each trigger with a function of the same name, as PostgreSQL wants one. */
export const SEARCH_POSTGRES: readonly string[] = ALL.flatMap(({ name, table, event, body }) => [
    `CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${body} RETURN NULL; END $$`,
    `CREATE TRIGGER ${name} AFTER ${event} ON ${table} FOR EACH ROW EXECUTE FUNCTION ${name}()`,
]);
