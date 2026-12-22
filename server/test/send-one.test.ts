// One mail at once (#65 step 8i, notify/send-one.ts), as the test mail and the forgot page send it: the recipients
// refused before anything is sent, Mailjet's answer, the cut-off of the forgot page's budget, and the one log line of
// a failure with the recipient masked.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sendOne } from '../src/notify/send-one.ts';
import type { MailSettings } from '../src/notify/settings.ts';
import { receiver, SECOND, type LogLine } from './notify-helpers.ts';

const READY: MailSettings = { transport: 'mailjet', apiKey: 'k', secretKey: 's', fromAddress: 'inventory@example.test', fromName: null };
const MAIL = { to: 'anna@example.test', subject: 'S', html: '<p>H</p>', text: 'H' };

async function setUp(t: { after(fn: () => Promise<void> | void): void }, replies: Parameters<typeof receiver>[1] = []) {
    const r = await receiver(t, replies);
    const lines: LogLine[] = [];
    const log = (level: string, msg: string, fields = {}) => void lines.push({ level, msg, ...fields });
    const ctx = { second: SECOND, outbound: 'loopback' as const, mailUrl: `${r.base}/v3.1/send` };
    return { r, lines, send: (mail = MAIL, settings = READY, timeoutMs?: number) => sendOne(ctx, settings, mail, log, timeoutMs) };
}

test('a blank, long or second recipient is refused before anything is sent, once mail is set up', async (t) => {
    const { r, lines, send } = await setUp(t);
    for (const to of ['a@b.test\r\nBcc: x@y.test', 'a@b.test\n', 'a@b.test,c@d.test', 'a@b.test;c@d.test', '', ' \u0085', `${'a'.repeat(314)}@b.test`])
        assert.equal((await send({ ...MAIL, to })).reason, 'refused', JSON.stringify(to));
    assert.equal((await send({ ...MAIL, to: '' }, { ...READY, apiKey: null })).reason, 'not-configured');
    assert.equal(r.got.length, 0);
    assert.equal((await send({ ...MAIL, to: `${'a'.repeat(313)}@b.test` })).reason, 'sent', '320 characters go to Mailjet');
    assert.deepEqual(lines.map((l) => [l.level, l.msg, l['reason']]), [...Array(7).fill(['error', 'mail-failed', 'refused']),
        ['error', 'mail-failed', 'not-configured']]);
});

test('Mailjet\'s message comes back whole; the log line masks the recipient', async (t) => {
    const { lines, send } = await setUp(t, [{ status: 400, body: JSON.stringify({ Messages: [{ Status: 'error', Errors: [
        { ErrorMessage: '"anna@example.test" is an invalid email address.', ErrorRelatedTo: ['To[0].Email'] }] }] }) }]);
    const result = await send();
    assert.deepEqual(result, { reason: 'rejected', status: 400, message: '"anna@example.test" is an invalid email address.', field: 'To[0].Email' });
    assert.deepEqual(lines, [{ level: 'error', msg: 'mail-failed', event: 'mail-failed', reason: 'rejected', status: 400,
        message: '"<recipient>" is an invalid email address.', field: 'To[0].Email' }]);
});

test('the forgot page\'s limit cuts a send that hangs off as a timeout', async (t) => {
    const { lines, send } = await setUp(t, [{ hang: true }]);
    const started = performance.now();
    const result = await send(MAIL, READY, 300);
    const took = performance.now() - started;
    assert.equal(result.reason, 'timeout');
    assert.ok(took >= 250 && took < 3_000, `cut off after ${took} ms`);
    assert.equal(lines[0]?.['reason'], 'timeout');
});
