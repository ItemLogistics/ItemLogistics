// The next free numbers of a template and the code on a location's label (#65 steps 10b and 10i, stock/numbers.ts and
// stock/location-label.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Db } from '../src/db/db.ts';
import { openDb } from '../src/db/sqlite.ts';
import { labelledId, locationLabel } from '../src/stock/location-label.ts';
import { allNumbersInUse, CLIENT_NUMBER, freeNumbers, isOn, ITEM_NUMBER, numberTemplates, takeMany, type NumberTemplate } from '../src/stock/numbers.ts';
import { signinDb } from './signin-helpers.ts';
import { setting } from './step7-helpers.ts';
import { refusal, rows, stock } from './stock-helpers.ts';
import { add, addClient, addItem, addUnit, AT, CONSUMABLE } from './stock-read-helpers.ts';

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

test('the serial number of a piece is left out too, also a removed one, which may still have its label', async (t) => {
    const s = stock(t), drill = s.reusable('Drill', 5);
    addUnit(s.file, drill, 'k-1');
    addUnit(s.file, drill, 'K-3', { RetiredAt: AT });
    addUnit(s.file, drill, 'ä-1');
    assert.deepEqual(s.access.read((db) => [numbers(db, template('K-', 1, 1), 2), numbers(db, template('Ä-', 1, 1)), [...allNumbersInUse(db)].sort()]), [['K-2', 'K-4'], ['Ä-2'], ['K-1', 'K-3', 'Ä-1']]);
});

test('numbers not saved yet are left out too, ignoring case', (t) => {
    const file = signinDb(t);
    addClient(file, 1, 'Ada', null, { Number: 'K-2' });
    const db = openDb(file, { readOnly: true });
    t.after(() => db.close());
    const free = (prefix: string, ...taken: string[]) => freeNumbers(db, template(prefix, 1, 1), 2, new Set(taken)).map((n) => n.number);
    assert.deepEqual(free('k-', 'K-1', 'K-4'), ['k-3', 'k-5']);
    assert.deepEqual(free('ü-', 'Ü-1'), ['ü-2', 'ü-3']);
    assert.deepEqual(free('N', ...Array.from({ length: 30 }, (_, i) => `N${i + 1}`)), ['N31', 'N32'], 'a whole look of them');
    // A look without a candidate left asks the database nothing
    const statements: string[] = [], prepare = db.prepare.bind(db);
    db.prepare = (sql: string) => { statements.push(sql); return prepare(sql); };
    assert.deepEqual(free('N', ...Array.from({ length: 24 }, (_, i) => `N${i + 1}`)), ['N25', 'N26']);
    assert.equal(statements.length, 3, 'clients, items and pieces, in the third look only');
    assert.deepEqual(statements.filter((q) => q.includes('IS NOT NULL')), []);
});

test('takeMany gives numbers away: the template goes on after the last one; nothing without a template, a count or the module', async (t) => {
    const s = stock(t);
    add(s.file, 'NumberTemplates', { Id: 1, Kind: CLIENT_NUMBER, Prefix: 'C-', NextNumber: 9, Digits: 2 });
    add(s.file, 'NumberTemplates', { Id: 2, Kind: ITEM_NUMBER, Prefix: 'I-', NextNumber: 1, Digits: 1 });
    const take = (id: number | null, count: number, kind = CLIENT_NUMBER) => s.book((change) => takeMany(change, id, kind, count));
    const next = () => rows(s.file, 'SELECT NextNumber FROM NumberTemplates ORDER BY Id').map((r) => r['NextNumber']);
    assert.equal(s.access.read(isOn), false);
    assert.deepEqual([await take(1, 2), next()], [[], [9, 1]], 'off');
    setting(s.file, 'module.numbers.enabled', 'true');
    assert.equal(s.access.read(isOn), true);
    s.client(1, 'c-10', 'Ada', null);
    assert.deepEqual([await take(1, 2), next()], [['C-09', 'C-11'], [12, 1]]);
    assert.deepEqual([await take(2, 1, ITEM_NUMBER), next()], [['I-1'], [12, 2]]);
    assert.deepEqual([await take(null, 5), await take(1, 0), await take(99, 0), next()], [[], [], [], [12, 2]]);
    for (const id of [2, 99]) assert.equal(await refusal(take(id, 1)), 'This number template no longer exists. Choose another one or type a number.');
    // A change that fails after all gives nothing away
    await refusal(s.book((change) => { takeMany(change, 1, CLIENT_NUMBER, 3); throw new Error('no'); }));
    assert.deepEqual(next(), [12, 2]);
});

test('takeMany with every number in use known gives the same numbers, also when one is there in another case', async (t) => {
    for (const prefix of ['K-', 'GERÄT-']) {
        const given: string[][] = [];
        for (const withSet of [false, true]) {
            const s = stock(t), lower = prefix.toLowerCase();
            setting(s.file, 'module.numbers.enabled', 'true');
            add(s.file, 'NumberTemplates', { Id: 1, Kind: ITEM_NUMBER, Prefix: prefix, NextNumber: 1, Digits: 4 });
            s.client(1, `${lower}0002`, 'Ada', null);
            addItem(s.file, 1, CONSUMABLE, { SKU: `${prefix}0001` });
            for (let i = 4; i < 20; i++) addItem(s.file, i, CONSUMABLE, { SKU: `${lower}${String(i).padStart(4, '0')}` });
            given.push(await s.book((c) => {
                const known = withSet ? allNumbersInUse(c.db) : undefined;
                assert.ok(known === undefined || (known.size === 18 && known.has(`${prefix}0002`)));
                return [1, 2, 3].flatMap((count) => {
                    const numbers = takeMany(c, 1, ITEM_NUMBER, count, new Set([`${prefix}0021`]), known);
                    numbers.forEach((n) => known?.add(n));
                    return numbers;
                });
            }));
            assert.deepEqual(rows(s.file, 'SELECT NextNumber AS n FROM NumberTemplates').map((r) => r['n']), [26]);
        }
        assert.deepEqual(given[0], ['0003', '0020', '0022', '0023', '0024', '0025'].map((n) => prefix + n));
        assert.deepEqual(given[1], given[0]);
    }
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
