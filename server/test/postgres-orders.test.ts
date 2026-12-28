// The migration of the prepared orders (#454) on the database of 1.0.0 in PostgreSQL, with the cases of order-cases.ts.
import test from 'node:test';
import { V1 } from './db-next-cases.ts';
import { heldPostgres } from './held-postgres.ts';
import { kept, wayBack } from './order-cases.ts';
import { onPostgres } from './postgres-helpers.ts';

test('the update of a 1.0.0 and of a 1.1.0 with data keeps every row', onPostgres, (t) => kept(heldPostgres(t)));
test('back in 1.1.0 it writes on, and the order is there when the new release returns', onPostgres, (t) => wayBack(heldPostgres(t)));
test('back in 1.0.0 the same holds', onPostgres, (t) => wayBack(heldPostgres(t), V1, 'v0002_asset_number,v0003_conditions,v0004_prepared_orders'));
