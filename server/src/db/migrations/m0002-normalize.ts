// m0002_normalize: one shape for every database. A database the C# code made new and one it upgraded from an older
// release differ in their tables (columns added by ALTER at the end and without their foreign keys, NOT NULL and
// DEFAULT that EF does not write, the unused InventoryItems.MetadataSource) and indexes. After this step every table
// and index has exactly the CREATE text of EF's create script (m0001-ef-schema.ts), plus three indexes EF cannot
// write (COLLATE NOCASE) or did not have, written the way EF writes. Rows, ids and sequences stay as they are;
// values in the four foreign keys the upgraded databases lacked that point at no row are set to NULL (logged).
// Frozen: applied migrations never change. A later change of an EF table rebuilds it the same way, to EF's new text.
import { readSchema } from '../schema.ts';
import { converge, type Target } from '../rebuild.ts';
import { openDb, runScript } from '../sqlite.ts';
import { EF_SCHEMA } from './m0001-ef-schema.ts';
import type { Migration, RowChanges } from './types.ts';

/** Indexes of the C# initializer that EF's model has not got, in EF's quoting. */
export const EXTRA_INDEXES = [
    'CREATE INDEX "IX_CheckoutRecords_InventoryItemId" ON "CheckoutRecords" ("InventoryItemId")',
    // A number template asks whether its next numbers are taken, ignoring the case of the letters A to Z
    'CREATE INDEX "IX_Clients_Number" ON "Clients" ("Number" COLLATE NOCASE)',
    'CREATE INDEX "IX_InventoryItems_SKU" ON "InventoryItems" ("SKU" COLLATE NOCASE)',
];

/** Added by the C# initializer to every database, never in the model and never written (#65 step 4, decision B). */
export const MAY_DROP: ReadonlySet<string> = new Set(['InventoryItems.MetadataSource']);

/** The foreign keys upgraded databases lacked. SET NULL is what the key does; for KitCheckoutId (CASCADE) deleting the
 * checkout record would change the stock counters' records, so it is set to NULL too. */
export const ORPHANS_TO_NULL: ReadonlySet<string> = new Set(['InventoryItems.CategoryId', 'InventoryItems.SelectedMetadataId',
    'MaintenanceVisits.VendorId', 'CheckoutRecords.KitCheckoutId']);

let shape: Target | undefined;

/** The target shape, read back from an in-memory database, so the texts are exactly what SQLite stores. */
export function normalTarget(): Target {
    if (shape) return shape;
    const db = openDb(':memory:');
    try {
        runScript(db, EF_SCHEMA);
        for (const sql of EXTRA_INDEXES) runScript(db, sql);
        const objects = readSchema(db);
        shape = { tables: objects.filter((o) => o.type === 'table'), indexes: objects.filter((o) => o.type === 'index') };
        return shape;
    } finally {
        db.close();
    }
}

export const m0002: Migration = {
    id: 'm0002_normalize',
    run(db, context): RowChanges {
        const done = converge(db, normalTarget(), { mayDrop: MAY_DROP, orphansToNull: ORPHANS_TO_NULL, note: context.note });
        context.note('normalized', { tables: done.rebuilt.length, indexes: done.indexes.length });
        return new Map();
    },
};
