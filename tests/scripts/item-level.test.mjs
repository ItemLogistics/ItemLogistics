// The stock bar of the item window (server/wwwroot/js/item-level.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './script-page.mjs';

const page = load(['item-level.js']);
const status = (quantity, more = {}) => ({ quantity, availableQuantity: quantity, checkedOutCount: 0, outForMaintenanceCount: 0, lostCount: 0, minimumQuantity: 0, ...more });
const parts = s => { const level = page.levelParts(s); return level && [level.all, level.least, level.parts.map(p => p.join(' ')).join(', ')]; };
const boxes = html => [...html.matchAll(/<i class="il-level-(\w+)"(?: style="flex-grow:(\d+)")?>/g)].map(m => (m[2] ? `${m[1]}:${m[2]}` : m[1]));

test('each state is a part of its own, in the order of the numbers below the bar', () => {
    const s = status(10, { availableQuantity: 3, checkedOutCount: 4, inCheck: 1, outForMaintenanceCount: 2, lostCount: 1, minimumQuantity: 2 });
    assert.deepEqual(parts(s), [10, 2, 'on 3, out 3, check 1, maint 2, lost 1']);
    assert.deepEqual(boxes(page.levelHtml(s)), ['on', 'on', 'on', 'out', 'out', 'out', 'check', 'maint', 'maint', 'lost']);
    assert.match(page.levelHtml(s), /^<div class="il-level" aria-hidden="true">/);
    assert.match(page.levelHtml(s), /left:min\(calc\(20% - 1px\),calc\(100% - 2px\)\)/);
});

test('installed pieces are neither out nor in check', () => {
    const s = status(6, { availableQuantity: 1, checkedOutCount: 5, inCheck: 1, installed: 3 });
    assert.deepEqual(boxes(page.levelHtml(s)), ['on', 'out', 'check', 'inst', 'inst', 'inst']);
});

test('up to 12 pieces each has a box, above that each part has its share', () => {
    assert.deepEqual(parts(status(0)), [1, 0, 'none 1'], 'nothing at all: one empty box');
    assert.deepEqual(boxes(page.levelHtml(status(1))), ['on']);
    assert.equal(boxes(page.levelHtml(status(12))).length, 12);
    assert.deepEqual(boxes(page.levelHtml(status(13))), ['on:13']);
    assert.deepEqual(boxes(page.levelHtml(status(10000, { availableQuantity: 9999, lostCount: 1 }))), ['on:9999', 'lost:1']);
    assert.doesNotMatch(page.levelHtml(status(13)), /il-level-least/, 'no line without a minimum');
});

test('a minimum above the quantity: the rest is empty and the line stands at the end', () => {
    const s = status(2, { availableQuantity: 1, checkedOutCount: 1, minimumQuantity: 5 });
    assert.deepEqual(parts(s), [5, 5, 'on 1, out 1, none 3']);
    assert.match(page.levelHtml(s), /calc\(100% - 1px\)/);
    assert.deepEqual(boxes(page.levelHtml(status(3, { minimumQuantity: 20 }))), ['on:3', 'none:17']);
});

test('numbers that do not make up the quantity give no bar', () => {
    for (const s of [status(5, { availableQuantity: 4 }), status(2, { availableQuantity: 0, checkedOutCount: 3 }), status(3, { availableQuantity: 4, checkedOutCount: -1 }),
        status(4, { availableQuantity: 3, checkedOutCount: 1, inCheck: 2 })])
        assert.deepEqual([page.levelParts(s), page.levelHtml(s)], [null, '']);
});
