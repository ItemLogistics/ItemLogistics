// `server.mjs notify status|pause|resume` (src/notify/cli.ts): the brake and the state, in process and once through the bundle's entry
// (src/main.ts). On a file with --db; on PostgreSQL without it (more of that: postgres-commands.test.ts).
// Runs on both databases: how --db is used, and a file that is missing, are cases of a SQLite file
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chownSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { PAUSED, TARGETS } from '../src/db/notify-queue.ts';
import { notifyCommand, type CliIo } from '../src/notify/cli.ts';
import { alter, type At, commandFor, folderOf, POSTGRES } from './any-db.ts';
import { fact, notify, notifyDb, NOW, rows, sql } from './notify-helpers.ts';
import { signinDb } from './signin-helpers.ts';

const MAIN = fileURLToPath(new URL('../src/main.ts', import.meta.url));

function io(uid = 1000): CliIo & { readonly out_: string[]; readonly err_: string[] } {
    const out_: string[] = [];
    const err_: string[] = [];
    return { out_, err_, out: (s) => void out_.push(s), err: (s) => void err_.push(s), now: () => NOW, uid: () => uid };
}

/** The command on the database of a test; more: of its environment. */
function notified(at: At, command: string, on: CliIo, more: Record<string, string> = {}): number {
    const { args, env } = commandFor(at);
    return notifyCommand([command, ...args], on, { ...env, ...more });
}

test('pause and resume set and clear the brake; twice is no change', (t) => {
    const file = notifyDb(t);
    const a = io();
    assert.equal(notified(file, 'pause', a), 0);
    assert.equal(fact(file, PAUSED), '1');
    assert.equal(notified(file, 'pause', a), 0);
    assert.equal(notified(file, 'resume', a), 0);
    assert.equal(fact(file, PAUSED), undefined);
    assert.equal(notified(file, 'resume', a), 0);
    assert.deepEqual(a.out_.map((s) => JSON.parse(s)), [{ paused: true, changed: true }, { paused: true, changed: false },
        { paused: false, changed: true }, { paused: false, changed: false }]);
});

test('status: the brake, the mark, the waiting notifications, each target and the oldest open delivery', (t) => {
    const file = notifyDb(t);
    for (let i = 0; i < 3; i++) notify(file, 'event', 'item.checkout', {});
    sql(file, "UPDATE NodeState SET Value = '1' WHERE Key = 'notify.expanded-to'");
    let notification = 0;
    const add = (target: string, state: string, createdAt: number, doneAt: number | null, channel = 'webhook') =>
        sql(file, `INSERT INTO NotificationDeliveries (NotificationId, Key, Channel, Target, State, Attempts, NextAt, NotAfter, CreatedAt, DoneAt)
            VALUES (?, ?, ?, ?, ?, 0, 0, 0, ?, ?)`, ++notification, `${target}${state}${createdAt}`, channel, target, state, createdAt, doneAt);
    add('1', 'pending', NOW - 90_000, null);
    add('1', 'failed', NOW - 1_000, NOW - 1_000);
    add('2', 'failed', NOW - 2 * 86_400_000, NOW - 2 * 86_400_000);
    add('anna@Example.TEST', 'sending', NOW - 10_000, null, 'mail');
    sql(file, 'INSERT INTO NodeState (Key, Value) VALUES (?, ?)', TARGETS,
        JSON.stringify({ 'ntfy:ntfy': { state: 'paused', reason: 'auth', since: NOW - 60_000, retryAt: 0, step: 0, fingerprint: 'f' } }));
    const a = io();
    assert.equal(notified(file, 'status', a), 0);
    assert.deepEqual(JSON.parse(a.out_.join('')), {
        paused: false, mark: 1, waiting: 2,
        targets: {
            'ntfy:ntfy': { state: 'paused', reason: 'auth', since: new Date(NOW - 60_000).toISOString(), open: 0, failed24h: 0 },
            'webhook:1': { state: 'up', reason: null, since: null, open: 1, failed24h: 1 },
            'mail:server': { state: 'up', reason: null, since: null, open: 1, failed24h: 0 },
        },
        oldestOpen: { id: 1, target: 'webhook:1', createdAt: new Date(NOW - 90_000).toISOString(), ageS: 90 },
    });
    assert.ok(!a.out_.join('').includes('anna'), 'no address');
});

test('wrong use is 2; no file or no queue is 1; root on a folder it does not own is 2', (t) => {
    const file = notifyDb(t), path = join(folderOf(file), 'other.db'), { env } = commandFor(file);
    // Without --db it is the database the environment names, when there is one
    for (const args of [[], ...(POSTGRES ? [['stop'], ['status', path]] : [['status']]), ['stop', '--db', path], ['status', '--db', 'relative.db'], ['status', '--db'], ['status', '--db', path, 'x'], ['status', '-db', path]]) {
        const a = io();
        assert.equal(notifyCommand(args, a, env), 2, args.join(' '));
        assert.match(a.err_.join(''), /^usage: node server\.mjs notify status\|pause\|resume --db <absolute database file>/);
    }
    assert.equal(notifyCommand(['status', '--db', join(folderOf(file), 'missing.db')], io()), 1);
    const old = signinDb(t);
    alter(old, 'DROP TABLE "NotificationDeliveries"');
    const a = io();
    assert.equal(notified(old, 'pause', a), 1);
    assert.match(a.err_.join(''), /no notification tables/);
    // The folder belongs to whoever runs the tests; when that is root (CI in a container), it is given to nobody first
    if (process.getuid?.() === 0) chownSync(folderOf(file), 65534, 65534);
    const root = io(0);
    assert.equal(notified(file, 'pause', root, { ITEMLOGISTICS_DATA: folderOf(file) }), 2);
    assert.match(root.err_.join(''), /never as root/);
    assert.equal(rows(file, 'SELECT count(*) AS n FROM NodeState WHERE Key = ?', PAUSED)[0]!['n'], 0);
});

test('through the entry: `notify pause` exits 0 and the brake is set', (t) => {
    const file = notifyDb(t);
    const { args, env } = commandFor(file);
    const run = spawnSync(process.execPath, [MAIN, 'notify', 'pause', ...args], { encoding: 'utf8', env: { PATH: process.env['PATH'] ?? '', ...env, ITEMLOGISTICS_DATA: folderOf(file) } });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), { paused: true, changed: true });
    assert.equal(fact(file, PAUSED), '1');
    const usage = spawnSync(process.execPath, [MAIN, 'notify'], { encoding: 'utf8', env: { PATH: process.env['PATH'] ?? '' } });
    assert.equal(usage.status, 2);
});
