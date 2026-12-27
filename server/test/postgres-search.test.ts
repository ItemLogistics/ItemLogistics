// The full-text search (#237) on PostgreSQL (#50): every test of search.test.ts once more, with the same expected answers and orders.
import { onPostgres } from './postgres-helpers.ts';
import { onPostgresNow } from './search-helpers.ts';

if (onPostgres.skip === false) {
    onPostgresNow();
    await import('./search.test.ts');
}
