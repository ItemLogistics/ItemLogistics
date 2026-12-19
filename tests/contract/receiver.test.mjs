// What phase B keeps of the webhook deliveries and ntfy pushes (lib/receiver.mjs, keepSent in lib/writes.mjs), without
// the app: record and verify run the same functions, so a wrong field here would pass both unnoticed.
// node --test tests/contract/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { recordDelivery, recordPush, startReceiver } from './lib/receiver.mjs';
import { keepSent } from './lib/writes.mjs';
import { W } from './lib/write-fixtures.mjs';
import { N } from './lib/notify-fixtures.mjs';

const delivery = (timestamp, more = {}) => {
    const body = JSON.stringify({ event: 'item.checkout', timestamp, data: { itemId: 1 } });
    return {
        method: 'POST', path: '/hook', body,
        headers: {
            'content-type': 'application/json; charset=utf-8', 'x-inventorystore-event': 'item.checkout',
            'x-inventorystore-signature': `sha256=${createHmac('sha256', W.webhookSecret).update(body).digest('hex')}`, ...more,
        },
    };
};
const push = headers => ({ method: 'POST', path: `/${N.ntfy.topic}`, headers, body: 'Bob Builder checked out N Drill' });

test('recordDelivery: timestampForm is true for the UTC forms of .NET and of Date.toISOString, false for others', () => {
    const form = timestamp => recordDelivery(delivery(timestamp), W.webhookSecret).timestampForm;
    assert.equal(form('2026-12-19T10:00:00.1234567Z'), true, '.NET, 7 digits');
    assert.equal(form('2026-12-19T10:00:00.12Z'), true, '.NET, trailing zeros trimmed');
    assert.equal(form('2026-12-19T10:00:00Z'), true, '.NET, whole seconds');
    assert.equal(form('2026-12-19T10:00:00.123Z'), true, 'Node, 3 digits');
    assert.equal(form('2026-12-19T10:00:00.123+00:00'), false, 'an offset instead of Z');
    assert.equal(form('2026-12-19T10:00:00.12345678Z'), false, 'more than 7 digits');
    assert.equal(form('2026-12-19 10:00:00Z'), false, 'a space instead of T');
    assert.equal(form(1766138400000), null, 'a number');
    assert.equal(recordDelivery({ ...delivery('x'), body: 'not json' }, W.webhookSecret).timestampForm, null, 'no JSON');
});

test('recordDelivery: the content type without its charset, the event, and whether the signature fits the secret', () => {
    const got = recordDelivery(delivery('2026-12-19T10:00:00Z'), W.webhookSecret);
    assert.equal(got.contentType, 'application/json');
    assert.equal(got.event, 'item.checkout');
    assert.equal(got.signatureValid, true);
    assert.equal(recordDelivery(delivery('2026-12-19T10:00:00Z'), 'other').signatureValid, false);
    const unsigned = delivery('2026-12-19T10:00:00Z');
    delete unsigned.headers['x-inventorystore-signature'];
    assert.equal(recordDelivery(unsigned, W.webhookSecret).signatureValid, null);
});

test('recordPush: Title, Priority and Tags as sent or null, the token only as "Bearer <token>", the text unmasked', () => {
    const full = recordPush(push({
        'content-type': 'text/plain;charset=UTF-8', title: 'Item Checked Out', priority: 'default', tags: 'arrow_up',
        authorization: `Bearer ${N.ntfy.token}`, 'user-agent': 'node',
    }), N.ntfy.token);
    assert.deepEqual(full, {
        method: 'POST', path: `/${N.ntfy.topic}`, contentType: 'text/plain', title: 'Item Checked Out', priority: 'default',
        tags: 'arrow_up', bearerToken: true, body: 'Bob Builder checked out N Drill',
    });
    const bare = recordPush(push({}), N.ntfy.token);
    assert.deepEqual([bare.contentType, bare.title, bare.priority, bare.tags, bare.bearerToken], ['', null, null, null, false]);
    assert.equal(recordPush(push({ authorization: N.ntfy.token }), N.ntfy.token).bearerToken, false, 'no Bearer');
    assert.equal(recordPush(push({ authorization: 'Bearer other' }), N.ntfy.token).bearerToken, false, 'another token');
});

test('startReceiver: /hook is a delivery, any other path a push; settle waits for each count', async () => {
    const receiver = await startReceiver();
    try {
        assert.equal(receiver.url, `${receiver.base}/hook`);
        const sending = Promise.all([
            fetch(receiver.url, { method: 'POST', body: '{}' }),
            fetch(`${receiver.base}/topic`, { method: 'POST', body: 'one' }),
            new Promise(r => setTimeout(r, 200)).then(() => fetch(`${receiver.base}/topic`, { method: 'POST', body: 'two' })),
        ]);
        receiver.mark();
        await receiver.settle({ webhook: 1, push: 2, quiet: 100, timeout: 5000 });
        await sending;
        const { deliveries, pushes } = receiver.take();
        assert.deepEqual(deliveries.map(d => d.path), ['/hook']);
        assert.deepEqual(pushes.map(p => p.body).sort(), ['one', 'two']);
        assert.deepEqual(receiver.take(), { deliveries: [], pushes: [] }, 'take forgets');
    } finally {
        await receiver.close();
    }
});

test('keepSent: kept where counted, and where something came that the case does not count; late ones apart', () => {
    const none = { deliveries: [], pushes: [] };
    const one = { deliveries: [], pushes: [push({ title: 'Item Checked Out' })] };
    assert.deepEqual(keepSent({}, {}, none, none), {}, 'nothing counted, nothing came');
    assert.deepEqual(Object.keys(keepSent({}, { webhook: 0, push: 0 }, none, none)), ['deliveries', 'pushes']);
    const stray = keepSent({}, {}, one, none);
    assert.equal(stray.pushes.length, 1, 'a push in a case that counts none');
    assert.equal(stray.deliveries, undefined);
    const late = keepSent({}, { push: 1 }, none, one);
    assert.deepEqual(late.pushes, []);
    assert.equal(late.late.pushes[0].title, 'Item Checked Out', 'after the case before was recorded');
});
