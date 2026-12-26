// GET /api/cost/valuation in Node (#65 step 7e) against the answers .NET gave on the 7c fixtures
// (tests/contract/expected/writes-reads.json, the rows of tests/contract/lib/api-fixtures.mjs): the items and costs of
// the record put into a database, and the answer compared as the contract compares it, every number lexeme in order
// (the scale and the 16th digit) and the purchase dates masked, in English and in German.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { At } from './any-db.ts';
import { addItem, NOW, rows, setting, sql, stepApp, stepDb } from './step7-helpers.ts';

const records = JSON.parse(readFileSync(new URL('../../tests/contract/expected/writes-reads.json', import.meta.url), 'utf8'));
const fixtures = await import(new URL('../../tests/contract/lib/api-fixtures.mjs', import.meta.url).href);

interface Item { id: number; name: string; quantity: number; unitCost: number; purchaseDate: string | null; usefulLifeMonths: number | null; category: string }

/** As tests/contract/lib/writes.mjs numberLexemes: the numbers of a JSON text, outside its strings, as written. */
const lexemes = (text: string): string[] =>
    [...text.matchAll(/"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)].map((m) => m[0]).filter((m) => m[0] !== '"');

/** The 1st of the month n months before NOW, as the fixtures write a purchase date. */
const monthStart = (n: number): string => new Date(Date.UTC(new Date(NOW).getUTCFullYear(), new Date(NOW).getUTCMonth() - n, 1)).toISOString().slice(0, 10);

/** A database with the record's items and costs, by the fixture rows; the base items (no fixture row) as they answer. */
function seed(file: At, record: { answer: { body: { items: Item[]; byCategory: unknown[] } }; numbers: string[] }): void {
    // [name key, unit cost, months ago, life, quantity, category] by item id; the type says which items depreciate
    const rowsById = new Map<number, { key: string; months: number | null; noCategory: boolean }>(
        (fixtures.COSTS({}, 0, 0) as [string, string, number | null, number | null, number, unknown][]).map(([key, , months, , , category]) =>
            [fixtures.A.item[key] as number, { key, months, noCategory: category === null }]));
    const numbers = [...record.numbers];
    numbers.splice(0, 3 + record.answer.body.byCategory.length); // the totals, itemsCosted and the categories
    // The unit cost lexemes, in the record's order (by line value), then the rows in id order
    const unitCosts = new Map(record.answer.body.items.map((item) => [item.id, numbers.splice(0, item.usefulLifeMonths === null ? 5 : 6)[2]!]));
    const categories = new Map<string, number>();
    for (const item of [...record.answer.body.items].sort((a, b) => a.id - b.id)) {
        const fixture = rowsById.get(item.id);
        const type = fixture === undefined ? 0 : (fixtures.ITEMS[fixture.key] as unknown[])[1] as number;
        let category: number | null = null;
        if (fixture?.noCategory !== true) {
            if (!categories.has(item.category)) {
                sql(file, 'INSERT INTO Categories (Name, LocationRequired) VALUES (?, 0)', item.category);
                categories.set(item.category, Number(rows(file, 'SELECT max(Id) AS Id FROM Categories')[0]!['Id']));
            }
            category = categories.get(item.category)!;
        }
        // The record's ids, so equal values keep their order
        sql(file, "DELETE FROM sqlite_sequence WHERE name = 'InventoryItems'");
        sql(file, "INSERT INTO sqlite_sequence (name, seq) VALUES ('InventoryItems', ?)", item.id - 1);
        assert.equal(addItem(file, item.name, { quantity: item.quantity, type, category }), item.id);
        const date = item.purchaseDate === null ? null : monthStart(fixture!.months!);
        sql(file, "INSERT INTO ItemCosts (InventoryItemId, UnitCost, PurchaseDate, UsefulLifeMonths, UpdatedAt) VALUES (?, ?, ?, ?, '2026-01-01 00:00:00')",
            item.id, unitCosts.get(item.id)!, date, item.usefulLifeMonths);
    }
}

for (const [key, culture] of [['valuation|manager|en', 'en'], ['valuation-de|manager|de', 'de']] as const) {
    test(`the valuation of the 7c record ${key}, number for number`, async (t) => {
        const record = records[key];
        const file = stepDb(t, 'cost');
        setting(file, 'module.cost.currency', record.answer.body.currency);
        seed(file, record);
        const { call } = stepApp(file);
        const res = await call('/api/cost/valuation', { roles: 'Manager', culture });
        assert.deepEqual([res.status, res.headers.get('content-type')], [200, record.answer.type === 'application/json' ? 'application/json; charset=utf-8' : record.answer.type]);
        const text = await res.text();
        const body = JSON.parse(text) as { items: Item[] };
        for (const item of body.items) if (item.purchaseDate !== null) item.purchaseDate = '<ts>';
        assert.deepEqual(body, record.answer.body);
        assert.deepEqual(lexemes(text), record.numbers);
    });
}
