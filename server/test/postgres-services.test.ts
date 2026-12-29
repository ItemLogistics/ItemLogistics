// The migration of the contracts (#461) on the database of 1.0.0 in PostgreSQL, with the cases of service-cases.ts.
import test from 'node:test';
import { V1 } from './db-next-cases.ts';
import { heldPostgres } from './held-postgres.ts';
import { NOW as WITH_ORDERS } from './order-cases.ts';
import { onPostgres } from './postgres-helpers.ts';
import { kept, wayBack } from './service-cases.ts';

test('the update of each earlier release with data keeps every row', onPostgres, (t) => kept(heldPostgres(t)));
test('back in 1.1.0 it writes on, and the entries and links are there when the new release returns', onPostgres, (t) => wayBack(heldPostgres(t)));
test('back in 1.0.0 the same holds', onPostgres, (t) => wayBack(heldPostgres(t), V1, 'v0002_asset_number,v0003_conditions,v0004_prepared_orders,v0005_client_services'));
test('back in the release with the prepared orders the same holds', onPostgres, (t) => wayBack(heldPostgres(t), WITH_ORDERS, 'v0005_client_services'));
