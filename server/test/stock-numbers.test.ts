// The next free numbers of a template and the code on a location's label (#65 step 10b, stock/numbers.ts and
// stock/location-label.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDb, type Db } from '../src/db/sqlite.ts';
import { labelledId, locationLabel } from '../src/stock/location-label.ts';
import { CLIENT_NUMBER, freeNumbers, ITEM_NUMBER, numberTemplates, type NumberTemplate } from '../src/stock/numbers.ts';
import { signinDb } from './signin-helpers.ts';
import { add, addClient, addItem, CONSUMABLE } from './stock-read-helpers.ts';

const template = (prefix: string, next: number, digits: number): NumberTemplate => ({ id: 1, kind: ITEM_NUMBER, prefix, next, digits });
const numbers = (db: Db, t: NumberTemplate, count = 1): string[] => freeNumbers(db, t, count).map((n) => n.number);

test('a number is filled with zeros and grows past them', (t) => {
    const file = signinDb(t);
    const db = openDb(file, { readOnly: true });
    t.after(() => db.close());
    assert.deepEqual(numbers(db, template('K-', 99, 4), 2), ['K-0099', 'K-0100']);
    assert.deepEqual(numbers(db, template('', 9, 1), 2), ['9', '10']);
    assert.deepEqual(numbers(db, template('B', 999_999_999_999_999, 15)), ['B999999999999999']);
    assert.deepEqual(freeNumbers(db, template('K-', 7, 2), 1), [{ number: 'K-07', value: 7 }]);
});

test('numbers of clients and items are left out, ignoring case', (t) => {
    const file = signinDb(t);
    addClient(file, 1, 'Ada', null, { Number: 'k-1' });
    addItem(file, 1, CONSUMABLE, { SKU: 'K-2' });
    addItem(file, 2, CONSUMABLE, { SKU: 'ä-1' });
    addClient(file, 2, 'Ben', null, { Number: 'Ä-2' });
    // More taken in a row than one look asks about
    for (let i = 1; i <= 25; i++) addItem(file, 100 + i, CONSUMABLE, { SKU: `busy${i}` });
    // The first look of a request for one number asks about 11: here all of them are taken
    for (let i = 1; i <= 11; i++) addItem(file, 200 + i, CONSUMABLE, { SKU: `full${i}` });
    const db = openDb(file, { readOnly: true });
    t.after(() => db.close());
    assert.deepEqual(numbers(db, template('K-', 1, 1), 2), ['K-3', 'K-4']);
    assert.deepEqual(numbers(db, template('Ä-', 1, 1)), ['Ä-3'], 'letters beyond A to Z');
    assert.deepEqual(numbers(db, template('BUSY', 1, 1), 12), Array.from({ length: 12 }, (_, i) => `BUSY${26 + i}`));
    assert.deepEqual(numbers(db, template('FULL', 1, 1)), ['FULL12'], 'the first number of the second look');
});

test('the templates of the clients come first, each kind by Id', (t) => {
    const file = signinDb(t);
    for (const [Kind, Prefix] of [[ITEM_NUMBER, 'I'], [CLIENT_NUMBER, 'C'], [ITEM_NUMBER, 'A']] as const) add(file, 'NumberTemplates', { Kind, Prefix, NextNumber: 5, Digits: 2 });
    const db = openDb(file, { readOnly: true });
    t.after(() => db.close());
    assert.deepEqual(numberTemplates(db), [
        { id: 2, kind: CLIENT_NUMBER, prefix: 'C', next: 5, digits: 2 }, { id: 1, kind: ITEM_NUMBER, prefix: 'I', next: 5, digits: 2 },
        { id: 3, kind: ITEM_NUMBER, prefix: 'A', next: 5, digits: 2 },
    ]);
});

test('a location label is made from the Id, and only a real label is read as one', () => {
    assert.deepEqual([12, 123_456].map(locationLabel), ['LOC00012', 'LOC123456']);
    for (const [code, id] of [['LOC00012', 12], [' loc00012 ', 12], ['LOC123456', 123_456], ['LOC2147483647', 2_147_483_647], ['LOC2147483648', 0],
        ['LOC99999999999999', 0], ['LOC00000', 0], ['LOC12', null], ['LOC-00012', null], ['XLOC00012', null], ['LOC00012x', null], ['', null]] as const)
        assert.equal(labelledId(code), id, code);
});
