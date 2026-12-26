// The stored product data (#65 step 7f, brief 9.2), the explorer of the inventory page:
//   - the list: every ProductMetadata row by Barcode, then Source, with the number of items linked to it;
//   - refresh: only the row's own source asked again (decision 51; .NET asked all three and kept the match), past the
//     cache, as the one probe of a service that is down; the row updated with what it found, the saved answer of that
//     source and barcode deleted (found) or saved again (miss);
//   - delete: in one BEGIN IMMEDIATE the items unlinked (SelectedMetadataId NULL, IsMetadataMatched 0, UpdatedAt as
//     it was, as EF did), the row and the saved answer of its source and barcode deleted.
// The items' link columns are the only stock-table columns Node writes here (tests/scripts/stock-writes-node-allowed.json).
import type { Json } from '../../lib/dotnet-json.ts';
import { apiDate } from '../../lib/answers.ts';
import { all, efDate, get, int, run, type Db, type Row } from '../../db/sqlite.ts';
import { CacheLog, deleteCache, MISS_DAYS, writeCache } from './cache.ts';
import type { Product } from './sources.ts';

const COLUMNS = 'Id, Barcode, Source, Name, Description, ImageUrl, Brand, Category, Size, Weight, FetchedAt';

/** A row as the explorer shows it. */
export const metadataJson = (r: Row, linkedCount: number): Json => ({
    id: Number(r['Id']), barcode: r['Barcode'] as string, source: r['Source'] as string, name: r['Name'] as string,
    description: r['Description'] as string | null, imageUrl: r['ImageUrl'] as string | null, brand: r['Brand'] as string | null,
    category: r['Category'] as string | null, size: r['Size'] as string | null, weight: r['Weight'] as string | null,
    fetchedAt: apiDate(r['FetchedAt']), linkedCount,
});

export function listMetadata(db: Db): Json[] {
    const rows = all(db, `SELECT ${COLUMNS} FROM ProductMetadata ORDER BY Barcode, Source, Id`);
    const counts = new Map(all(db, 'SELECT SelectedMetadataId AS Id, COUNT(*) AS "Count" FROM InventoryItems '
        + 'WHERE SelectedMetadataId IS NOT NULL GROUP BY SelectedMetadataId -- any order').map((r) => [Number(r['Id']), Number(r['Count'])]));
    return rows.map((r) => metadataJson(r, counts.get(Number(r['Id'])) ?? 0));
}

export const metadataById = (db: Db, id: number): Row | undefined => get(db, `SELECT ${COLUMNS} FROM ProductMetadata WHERE Id = ?`, int(id));

const linkedCount = (db: Db, id: number): number =>
    Number(get(db, 'SELECT COUNT(*) AS n FROM InventoryItems WHERE SelectedMetadataId = ?', int(id))!['n']);

/** Writes what the source found into the row; its answer, or undefined when the row is gone meanwhile. */
export function updateMetadata(db: Db, id: number, p: Product, at: Date, cacheLog: CacheLog): Json | undefined {
    const row = metadataById(db, id);
    if (row === undefined) return undefined;
    run(db, 'UPDATE ProductMetadata SET Name = ?, Description = ?, ImageUrl = ?, Brand = ?, Category = ?, Size = ?, Weight = ?, FetchedAt = ? '
        + 'WHERE Id = ?', p.name, p.description, p.imageUrl, p.brand, p.category, p.size, p.weight, efDate(at), int(id));
    deleteCache(db, p.source, String(row['Barcode']), cacheLog);
    return metadataJson(metadataById(db, id)!, linkedCount(db, id));
}

/** Saves the source's miss of a refreshed row's barcode. */
export function saveRefreshMiss(db: Db, product: { source: Product['source']; barcode: string }, at: Date, cacheLog: CacheLog): void {
    writeCache(db, [{ service: product.source, query: product.barcode, outcome: 'miss', result: null, days: MISS_DAYS }], at, cacheLog);
}

/** Deletes a row, unlinks its items and deletes the saved answer of its source; the items unlinked, or undefined without the row. */
export function deleteMetadata(db: Db, id: number, service: Product['source'] | undefined, cacheLog: CacheLog): number | undefined {
    const row = metadataById(db, id);
    if (row === undefined) return undefined;
    const unlinked = run(db, 'UPDATE InventoryItems SET SelectedMetadataId = NULL, IsMetadataMatched = 0 WHERE SelectedMetadataId = ?', int(id));
    run(db, 'DELETE FROM ProductMetadata WHERE Id = ?', int(id));
    if (service !== undefined) deleteCache(db, service, String(row['Barcode']), cacheLog);
    return unlinked;
}
