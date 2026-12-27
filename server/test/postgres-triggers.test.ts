// What the triggers of the start schema do on PostgreSQL (#50): the same cases as on SQLite (db-start.test.ts), in a database that `migrate` made.
import test, { type TestContext } from 'node:test';
import { HISTORY_CASES, play, SEARCH_CASES, type Case } from './db-start-cases.ts';
import { headDatabase, onPostgres } from './postgres-helpers.ts';

function played(t: TestContext, cases: readonly Case[]): void {
    const db = headDatabase(t).open();
    play((sql) => db.own(sql).all(), cases);
    db.close();
}
test('the history of the start schema is only added to on PostgreSQL too, but for a cut and for erased values', onPostgres, (t) => played(t, HISTORY_CASES));
test('each change of a watched row comes into the queue of the search on PostgreSQL too', onPostgres, (t) => played(t, SEARCH_CASES));
