// The Public API in Node (#65 step 7h) on a test database: keys added as the .NET app stored them, consumables, and the
// app of step7-helpers.ts with the api module on.
import { createHash } from 'node:crypto';
import type { At } from './any-db.ts';
import { addItem, rows, sql, stepApp, stepDb } from './step7-helpers.ts';

export { addItem, rows, sql, stepApp, stepDb };
export const STAMP = '2026-01-01 00:00:00';
export const MISSING = { error: { code: 'MISSING_API_KEY', message: 'No API key supplied. Send it in the X-Api-Key header or as a Bearer token.' } };
export const INVALID = { error: { code: 'INVALID_API_KEY', message: 'The API key is not valid. It may have been rotated or deleted.' } };
export const DISABLED = { error: { code: 'API_KEY_DISABLED', message: 'This API key has been disabled by an administrator.' } };
export const OFF = {
    error: { code: 'API_DISABLED', message: 'The Public API is turned off. An administrator can enable it under Settings > Modules.' },
};

/** OFF as the minimal API's relaxed encoder writes it: as JSON.stringify does (">" stays) */
export const OFF_TEXT = JSON.stringify(OFF);

const sha = (key: string): string => createHash('sha256').update(key, 'utf8').digest('hex');

/** A key row as EF wrote it; the key is `inv_` and the name, padded. */
export function addKey(file: At, name: string, more: { enabled?: boolean; previous?: string; expires?: string; lastUsedAt?: string } = {}) {
    const key = `inv_${name.padEnd(43, 'x')}`;
    sql(file, `INSERT INTO ApiKeys (Name, KeyHash, Prefix, Enabled, CreatedAt, LastUsedAt, RotatedAt, PreviousKeyHash, PreviousKeyExpiresAt)
        VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`, name, sha(key), key.slice(0, 8), more.enabled === false ? 0 : 1, STAMP, more.lastUsedAt ?? null,
    more.previous === undefined ? null : sha(more.previous), more.expires ?? null);
    const id = Number(rows(file, 'SELECT max(Id) AS Id FROM ApiKeys')[0]!['Id']);
    return { id, key, hash: sha(key) };
}

export const keyRow = (file: At, id: number) => rows(file, 'SELECT * FROM ApiKeys WHERE Id = ?', id)[0];

/** A consumable with the fields of the API. */
export function addConsumable(file: At, name: string, more: { sku?: string | null; location?: string | null; quantity?: number; minimum?: number;
    type?: number; category?: number | null; expiry?: string | null } = {}): number {
    const id = addItem(file, name, { quantity: more.quantity ?? 5, type: more.type ?? 0, category: more.category ?? null });
    sql(file, 'UPDATE InventoryItems SET SKU = ?, Location = ?, MinimumQuantity = ?, ExpiryDate = ? WHERE Id = ?', more.sku ?? null,
        more.location ?? null, more.minimum ?? 0, more.expiry ?? null, id);
    return id;
}
