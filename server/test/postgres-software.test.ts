// The migration of the software and the licences (#459) on the database of 1.0.0 in PostgreSQL, with the cases of software-cases.ts.
import test from 'node:test';
import { heldPostgres } from './held-postgres.ts';
import { onPostgres } from './postgres-helpers.ts';
import { EARLIER, kept, wayBack } from './software-cases.ts';

test('the update of each earlier release with data keeps every row', onPostgres, (t) => kept(heldPostgres(t)));
for (const earlier of EARLIER) test(`back in ${earlier.version} it writes on, and the entries and what they are on are there when the new release returns`, onPostgres, (t) => wayBack(heldPostgres(t), earlier));
