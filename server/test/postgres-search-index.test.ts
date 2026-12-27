// How the tables of the full-text search (#237) are kept on PostgreSQL (#50): the tests of search-index.test.ts once more, but for what only
// SQLite has, and what is another way here.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findItems } from '../src/modules/search/find.ts';
import { openDb } from './any-db.ts';
import { onPostgres } from './postgres-helpers.ts';
import { onPostgresNow, searchDb } from './search-helpers.ts';
import { rows } from './step7-helpers.ts';

if (onPostgres.skip === false) {
    onPostgresNow();
    await import('./search-index.test.ts');
}

test('an error of a table of the search is a fault: it is seen, and nothing is saved or made anew', onPostgres, async (t) => {
    const { file, db, write } = await searchDb(t);
    const own = (text: string): void => { const d = openDb(file); try { d.postgres!.own(text).run(); } finally { d.close(); } };
    own('ALTER TABLE "SearchItems" RENAME TO "Elsewhere"');
    const fault = { code: '42P01' };
    assert.throws(() => db.read((d) => findItems(d, 'zebraname')), fault);
    await assert.rejects(write("UPDATE InventoryItems SET Name = 'Never' WHERE Id = 1"), fault);
    own('ALTER TABLE "Elsewhere" RENAME TO "SearchItems"');
    assert.deepEqual([rows(file, 'SELECT Name FROM InventoryItems WHERE Id = 1')[0]!['Name'], rows(file, 'SELECT count(*) AS n FROM "SearchItems"')[0]!['n']], ['Zebraname Überkabel, 5 m²', 15]);
});
