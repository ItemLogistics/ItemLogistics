// The message to systemd that the server is ready (hosting/ready.ts, #65 step 12g), with stand-ins for systemd-notify: one that
// works, one that fails, one that hangs, and none at all.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { readyMessage, type Times } from '../src/hosting/ready.ts';
import { tempFolder } from './db-helpers.ts';
import type { LogLine } from './front-call-helpers.ts';

const SOCKET = '/run/systemd/notify';
const FAST: Times = { totalMs: 180_000, tryMs: 60_000, pauseMs: 10 };

/** A folder with a systemd-notify that writes one line per call, then does the rest of the script. */
function standIn(t: TestContext, script: string | null, times: Times = FAST, more: Record<string, string> = {}) {
    const folder = tempFolder(t);
    const calls = join(folder, 'calls');
    if (script !== null) {
        writeFileSync(join(folder, 'systemd-notify'), `#!/bin/sh\necho "$*|$(/usr/bin/env | /usr/bin/sort | /usr/bin/tr '\\n' ' ')" >>'${calls}'\n${script}\n`);
        chmodSync(join(folder, 'systemd-notify'), 0o755);
    }
    const lines: LogLine[] = [];
    const env: Record<string, string | undefined> = { PATH: folder, NOTIFY_SOCKET: SOCKET, SECRET: 'x', ...more };
    const ready = readyMessage(env, (level, msg, fields = {}) => void lines.push({ level, msg, fields }), times);
    return { env, ready, lines, folder, calls: () => (existsSync(calls) ? readFileSync(calls, 'utf8').split('\n').slice(0, -1) : []) };
}

test('without NOTIFY_SOCKET nobody waits: true, and nothing is started', async (t) => {
    const { ready, calls, lines } = standIn(t, 'exit 1', FAST, { NOTIFY_SOCKET: '' });
    assert.equal(await ready(), true);
    assert.deepEqual([calls(), lines], [[], []]);
});

test('one call with --ready; the socket is out of the environment before, and the program sees nothing else of it', async (t) => {
    const { env, ready, calls, lines, folder } = standIn(t, 'exit 0');
    assert.deepEqual(env, { PATH: folder, SECRET: 'x' }, 'at once, before the message is sent');
    assert.equal(await ready(), true);
    const [call, ...others] = calls();
    assert.deepEqual([others, lines], [[], []]);
    const [args, seen] = call!.split('|') as [string, string];
    assert.equal(args, '--ready');
    assert.ok(seen.includes(`NOTIFY_SOCKET=${SOCKET} `) && seen.includes(`PATH=${folder} `), seen);
    assert.ok(!seen.includes('SECRET'), seen);
});

test('it works on the third try', async (t) => {
    const folder = tempFolder(t);
    const { ready, calls, lines } = standIn(t, `[ -e '${folder}/2' ] && exit 0\n[ -e '${folder}/1' ] && : >'${folder}/2'\n: >'${folder}/1'\nexit 1`);
    assert.equal(await ready(), true);
    assert.deepEqual([calls().length, lines], [3, []]);
});

test('three failures: false and one error line', async (t) => {
    const { ready, calls, lines } = standIn(t, 'exit 7');
    assert.equal(await ready(), false);
    assert.equal(calls().length, 3);
    assert.deepEqual(lines.map(({ level, fields }) => [level, fields]), [['error', { tries: 3, error: 'it ended with exit code 7' }]]);
});

test('no such program: the same', async (t) => {
    const { ready, lines } = standIn(t, null);
    assert.equal(await ready(), false);
    assert.equal(lines.length, 1);
    assert.match(String(lines[0]!.fields['error']), /ENOENT/);
});

test('a program that hangs is ended, and all tries together stay within the time', async (t) => {
    const { ready, calls, lines } = standIn(t, 'exec /bin/sleep 60', { totalMs: 1_000, tryMs: 600, pauseMs: 10 });
    const begin = performance.now();
    assert.equal(await ready(), false);
    const took = performance.now() - begin;
    assert.ok(took >= 900 && took < 50_000, `${took} ms`); // a program that is not ended takes 60 s
    assert.ok(calls().length <= 2, 'the second one had the rest of the time');
    assert.equal(lines.length, 1);
    const { tries, error } = lines[0]!.fields;
    const given = /^no answer within (\d+) ms$/.exec(String(error));
    assert.ok(given, String(error));
    // On a very slow computer the first try alone may use up the time
    assert.ok(tries === 1 || Number(given[1]) <= 410, `try ${tries} had ${given[1]} ms, but only the rest of the 1000 was left`);
});
