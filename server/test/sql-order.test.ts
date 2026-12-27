// Rows with equal values come in one order, by Id, and not as the database happens to read them (#50): PostgreSQL gives them in any
// order. PRAGMA reverse_unordered_selects lets SQLite read backwards wherever a statement leaves the order open.
// Runs on both databases: only SQLite can be told to read backwards
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { Db } from '../src/db/db.ts';
import { listClients } from '../src/modules/clients/store.ts';
import { jobHistory } from '../src/modules/jobs/job-history.ts';
import { listVendors, searchVendors, vendorByName } from '../src/modules/maintenance/vendors/store.ts';
import { clientCheckouts } from '../src/stock/checkouts.ts';
import { toJson } from '../src/lib/dotnet-json.ts';
import { itemStatus } from '../src/stock/status.ts';
import { execute, openDb, POSTGRES, type At } from './any-db.ts';
import { signinDb } from './signin-helpers.ts';
import { add, addClient, addItem, addRecord, AT, REUSABLE } from './stock-read-helpers.ts';

/** A connection that reads backwards wherever it may. */
function backwards(t: TestContext, file: At): Db {
    const db = openDb(file, { readOnly: true });
    t.after(() => db.close());
    // PostgreSQL has no such switch: it reads the rows as they were put in, which the tests do in another order
    if (!POSTGRES) execute(db, 'PRAGMA reverse_unordered_selects = ON');
    return db;
}
const ids = (rows: readonly unknown[]): unknown[] => rows.map((row) => { const { Id, id = Id } = row as { Id?: number; id?: number }; return id; });

test('vendors of the same name: the first one is found by its name, and lists have them by Id', (t) => {
    const file = signinDb(t);
    for (const [id, name] of [[3, 'Same'], [2, 'Same'], [1, 'Zeta'], [4, 'same']] as const) add(file, 'Vendors', { Id: id, Name: name, CreatedAt: AT, UpdatedAt: AT });
    const db = backwards(t, file);
    assert.deepEqual(ids(listVendors(db)), [2, 3, 1, 4]);
    assert.deepEqual(ids(searchVendors(db, 'same')), [2, 3, 4]);
    assert.equal(vendorByName(db, 'SAME')?.['Id'], 2);
});

test('three pieces booked in one list at one time: the item window, the page of the client and the jobs have them by Id', (t) => {
    const file = signinDb(t);
    addItem(file, 7, REUSABLE, { Quantity: 9, CheckedOutCount: 3, LostCount: 2 });
    addClient(file, 4, 'Ann', null);
    for (const [id, quantity] of [[3, 1], [1, 2], [2, 3]] as const) addRecord(file, id, 7, { Quantity: quantity, ClientId: 4, JobNumber: 'J-1' });
    for (const id of [6, 5]) addRecord(file, id, 7, { IsLost: 1, CheckedInAt: AT });
    const db = backwards(t, file);
    const status = JSON.parse(toJson(itemStatus(db, 7)!, 'relaxed')) as Record<string, readonly unknown[]>;
    assert.deepEqual(ids(status['activeCheckouts']!), [1, 2, 3]);
    assert.deepEqual(ids(status['lostCheckouts']!), [5, 6]);
    assert.deepEqual(ids(clientCheckouts(db, 4)), [1, 2, 3]);
    assert.deepEqual(jobHistory(db, 7).map((entry) => (entry as { quantity: number }).quantity), [2, 3, 1]);
});

test('clients of the same name are listed by Id, those without a last name first', (t) => {
    const file = signinDb(t);
    for (const [id, last] of [[5, 'Roe'], [2, 'Roe'], [4, null], [3, null]] as const) addClient(file, id, 'Ann', last);
    assert.deepEqual(ids(listClients(backwards(t, file))), [3, 4, 2, 5]);
});
