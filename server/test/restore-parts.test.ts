// Single parts of a restore and a backup (src/restore, #65 step 11): the safety copy while other programs write (copy.ts), how
// the children are started (children.ts), and downloads one after the other (download.ts).
import assert from 'node:assert/strict';
import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { closeSync, existsSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { asSqlite, openDb } from '../src/db/sqlite.ts';
import { runner, spawnServer, type Run } from '../src/restore/children.ts';
import { keepPrevious } from '../src/restore/copy.ts';
import { makeBackup } from '../src/restore/download.ts';
import { fileOf } from './any-db.ts';
import { intact, site, value } from './restore-helpers.ts';
import { open } from './signin-helpers.ts';

const ADD = "INSERT INTO ActivityLogs (Action, Username, Timestamp) VALUES ('Other', 'other', '2026-01-01 00:00:00')";
const OTHERS = "SELECT COUNT(*) FROM ActivityLogs WHERE Action = 'Other'";

test('a row of another program written during the safety copy: the copy is made again and has it', async (t) => {
    const s = site(t);
    const [db, other] = [openDb(fileOf(s.live)), open(s.live)];
    try {
        const kept = keepPrevious(db, fileOf(s.live), s.log);
        // The first copy is under way or done, and has not been looked at yet
        asSqlite(other).exec(ADD);
        await kept;
        assert.equal(value(`${fileOf(s.live)}.bak.new`, OTHERS), 1);
        assert.equal(s.event('restore-copy-late'), undefined);
    } finally {
        db.close();
        other.close();
    }
});

test('another program that never stops writing: the safety copy ends after the third time, with one warning', async (t) => {
    const s = site(t);
    const [db, other] = [openDb(fileOf(s.live)), open(s.live)];
    try {
        let done = false, turns = 0;
        const kept = keepPrevious(db, fileOf(s.live), s.log).finally(() => (done = true));
        // A row in every turn of the event loop, so at least one during each copy
        for (const until = performance.now() + 20_000; !done && performance.now() < until; turns++) {
            asSqlite(other).exec(ADD);
            await new Promise((resolve) => setImmediate(resolve));
        }
        assert.ok(done, 'it ends while the other one still writes');
        await kept;
        assert.ok(turns >= 3);
        assert.deepEqual(s.lines.map((l) => [l.level, l['event']]), [['warn', 'restore-copy-late']]);
        intact(`${fileOf(s.live)}.bak.new`);
        assert.ok(!existsSync(`${fileOf(s.live)}.bak.tmp`));
    } finally {
        db.close();
        other.close();
    }
});

test('a child gets the folder of the upload for the temporary files of SQLite; one that cannot be started is a failure', async (t) => {
    const s = site(t);
    let folder: string | undefined;
    const ran = await runner(s.log, (args, env) => {
        folder = env['SQLITE_TMPDIR'];
        return spawnServer(args, env);
    })(['backup'], '/data/backups/transfer/x', 30_000);
    assert.equal(folder, '/data/backups/transfer/x');
    assert.equal(ran.code, 2);
    // As with too many open files: no pid, no pipes, and only 'error' comes
    const none = await runner(s.log, () => {
        const child = new EventEmitter();
        process.nextTick(() => child.emit('error', new Error('spawn EMFILE')));
        return child as ChildProcess;
    })(['restore'], '/x', 30_000);
    assert.deepEqual(none, { code: null, timedOut: false, lines: [] });
    assert.equal(s.event('restore-child')!['error'], 'spawn EMFILE');
});

test('downloads are made one after the other, also after one that failed', async (t) => {
    const s = site(t);
    let now = 0, most = 0, n = 0;
    const run: Run = async (args) => {
        most = Math.max(most, ++now);
        await sleep(30);
        now--;
        if (++n === 1) throw new Error('i/o error');
        writeFileSync(args.at(-1)!, 'a backup');
        return { code: 0, timedOut: false, lines: [] };
    };
    const all = await Promise.all([1, 2, 3].map(() => makeBackup(fileOf(s.live), new AbortController().signal, { log: s.log, run })));
    assert.equal(most, 1);
    assert.equal(all[0], 'failed');
    for (const made of all.slice(1)) {
        assert.ok(typeof made === 'object' && 'fd' in made && made.bytes === 8);
        closeSync(made.fd);
    }
});
