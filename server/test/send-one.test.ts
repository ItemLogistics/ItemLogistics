// One mail at once (#65 step 8i, notify/send-one.ts), as the test mail and the forgot page send it: the recipients
// refused before anything is sent, the mail server's answer, the cut-off of the forgot page's budget, and the one log
// line of a failure with the recipient masked.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sendOne } from '../src/notify/send-one.ts';
import { SECOND, type LogLine } from './notify-helpers.ts';
import { smtpServer, smtpSettings, type SmtpOptions } from './smtp-helpers.ts';

const MAIL = { to: 'anna@example.test', subject: 'S', html: '<p>H</p>', text: 'H' };

// Ten times the usual limit of a mail, 150 s: only the test of the cut-off is about a limit
async function setUp(t: { after(fn: () => Promise<void> | void): void }, on: SmtpOptions['on'] = {}) {
    const server = await smtpServer(t, { on });
    const lines: LogLine[] = [];
    const log = (level: string, msg: string, fields = {}) => void lines.push({ level, msg, ...fields });
    const ready = smtpSettings({ port: server.port });
    return { server, lines, ready, send: (mail = MAIL, settings = ready, timeoutMs?: number) => sendOne({ second: 10 * SECOND, outbound: 'loopback' }, settings, mail, log, timeoutMs) };
}

test('a blank, long or second recipient is refused before anything is sent, once mail is set up', async (t) => {
    const { server, lines, ready, send } = await setUp(t);
    for (const to of ['a@b.test\r\nBcc: x@y.test', 'a@b.test\n', 'a@b.test,c@d.test', 'a@b.test;c@d.test', '', ' \u0085', `${'a'.repeat(314)}@b.test`])
        assert.equal((await send({ ...MAIL, to })).reason, 'refused', JSON.stringify(to));
    assert.equal((await send({ ...MAIL, to: '' }, { ...ready, fromAddress: null })).reason, 'not-configured');
    assert.equal(server.seen.connections, 0);
    assert.equal((await send({ ...MAIL, to: `${'a'.repeat(313)}@b.test` })).reason, 'sent', '320 characters go to the mail server');
    assert.deepEqual(lines.map((l) => [l.level, l.msg, l['reason']]), [...Array(7).fill(['error', 'mail-failed', 'refused']),
        ['error', 'mail-failed', 'not-configured']]);
});

test('the server\'s words come back without the recipient, and so does the log line; each mail has its own Message-ID', async (t) => {
    const { server, lines, send } = await setUp(t, { RCPT: '550 5.1.1 <anna@example.test> is unknown' });
    const failed = { reason: 'rejected', status: 550, message: '550 5.1.1 <<recipient>> is unknown', code: 'recipient' };
    assert.deepEqual(await send(), failed);
    assert.deepEqual(lines, [{ level: 'error', msg: 'mail-failed', event: 'mail-failed', ...failed }]);
    server.on = {};
    await send();
    await send();
    assert.equal(new Set(server.mails.map((m) => /^Message-ID: (.*)$/m.exec(m.text)![1])).size, 2);
});

test('the forgot page\'s limit cuts a send that hangs off as a timeout', async (t) => {
    const { lines, ready, send } = await setUp(t, { greeting: 'hang' });
    const started = performance.now();
    const result = await send(MAIL, ready, 300);
    const took = performance.now() - started;
    assert.equal(result.reason, 'timeout');
    assert.ok(took >= 250 && took < 100_000, `cut off after ${took} ms`);
    assert.equal(lines[0]?.['reason'], 'timeout');
});
