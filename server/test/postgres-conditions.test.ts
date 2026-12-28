// The migration of the conditions (#455) on the database of 1.0.0 in PostgreSQL, with the cases of condition-cases.ts.
import test from 'node:test';
import { kept, wayBack, wayBackToNumbers } from './condition-cases.ts';
import { heldPostgres } from './held-postgres.ts';
import { onPostgres } from './postgres-helpers.ts';

test('the update of a 1.0.0 with data keeps every row', onPostgres, (t) => kept(heldPostgres(t)));
test('back in 1.0.0 it writes on, and the conditions are there when the new release returns', onPostgres, (t) => wayBack(heldPostgres(t)));
test('back in the release with the additional number alone the same holds', onPostgres, (t) => wayBackToNumbers(heldPostgres(t)));
