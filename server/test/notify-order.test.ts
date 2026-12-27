// The mark (#65 step 6, server/README.md "Notifications"): notifications are fanned out in the order of their ids, and
// an id can never appear below the mark after the mark passed it, because every writer inserts in BEGIN IMMEDIATE
// (one writer at a time, ids handed out in commit order). Two other processes insert 10,000 rows in transactions of
// random size while this one fans out and runs retention: every id is fanned out exactly once.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { withImmediate } from '../src/db/db.ts';
import { cleanUpBatch, fanOut, markOf, type Plan } from '../src/db/notify-queue.ts';
import { type At, folderOf, openDb } from './any-db.ts';
import { notifyDb, NOW, rows } from './notify-helpers.ts';

const TOTAL = 10_000;
const plan = (): Plan => ({ deliveries: [{ channel: 'webhook', target: '1', body: 'b', notAfter: NOW + 3_600_000 }] });

// A writer: `count` notifications in transactions of 1 to 40 rows, each in BEGIN IMMEDIATE, as .NET's and the session
// store's writes are.
const WRITER = `
    import { joinPlace, openDb } from ${JSON.stringify(new URL('./any-db.ts', import.meta.url).href)};
    const [text, folder, count] = process.argv.slice(2), place = JSON.parse(text);
    joinPlace(place, folder);
    const db = openDb(place, { timeoutMs: 30_000 });
    const insert = db.prepare("INSERT INTO Notifications (Kind, Name, Payload, CreatedAt) VALUES ('event', 'x', '{}', 0)");
    for (let left = Number(count); left > 0;) {
        const n = Math.min(left, 1 + Math.floor(Math.random() * 40));
        db.prepare('BEGIN IMMEDIATE').run();
        for (let i = 0; i < n; i++) insert.run();
        db.prepare('COMMIT').run();
        left -= n;
    }
    db.close();`;

function writer(file: At, count: number): Promise<number | null> {
    // From a file, as the thread for PostgreSQL does not start below --input-type
    const program = join(folderOf(file), 'writer.mjs');
    writeFileSync(program, WRITER);
    const child = spawn(process.execPath, [program, JSON.stringify(file), folderOf(file), String(count)], { stdio: 'inherit' });
    return new Promise((resolve) => child.on('exit', (code) => resolve(code)));
}

test('two writers and the fan-out interleave: every id is fanned out exactly once, also with retention', async (t) => {
    const file = notifyDb(t);
    const db = openDb(file, { timeoutMs: 30_000 });
    t.after(() => db.close());
    let done = false;
    const writers = Promise.all([writer(file, TOTAL / 2), writer(file, TOTAL / 2)]).then((codes) => {
        done = true;
        return codes;
    });
    let rounds = 0;
    let deleted = 0;
    for (;;) {
        const finished = done;
        const read = withImmediate(db, () => fanOut(db, NOW, plan, 200, Number.MAX_SAFE_INTEGER), 5).read;
        rounds += 1;
        // Retention deletes notifications at and below the mark as they come (CreatedAt 0 is old)
        if (rounds % 3 === 0) deleted += withImmediate(db, () => cleanUpBatch(db, { sent: 0, failed: 0, notifications: NOW }, 500), 5);
        if (finished && read === 0) break;
        await new Promise((resolve) => setImmediate(resolve));
    }
    assert.deepEqual(await writers, [0, 0]);
    const ids = rows(file, 'SELECT NotificationId AS id FROM NotificationDeliveries ORDER BY NotificationId').map((r) => Number(r['id']));
    assert.equal(ids.length, TOTAL, 'one delivery per notification');
    assert.deepEqual([ids[0], ids.at(-1), new Set(ids).size], [1, TOTAL, TOTAL], 'every id from 1 to 10,000, none twice');
    assert.equal(markOf(db), TOTAL);
    assert.ok(rounds > 10 && deleted > 0, `${rounds} fan-outs, ${deleted} deleted while the writers ran`);
    t.diagnostic(`${rounds} fan-outs, ${deleted} notifications deleted by retention meanwhile`);

    // A second fan-out of the same rows (the mark set back) adds nothing: INSERT OR IGNORE on (NotificationId, Channel, Target)
    const left = Number(rows(file, 'SELECT count(*) AS n FROM Notifications')[0]!['n']);
    db.prepare("UPDATE NodeState SET Value = '0' WHERE Key = 'notify.expanded-to'").run();
    const again = withImmediate(db, () => fanOut(db, NOW, plan, TOTAL, Number.MAX_SAFE_INTEGER));
    assert.deepEqual([again.read, again.inserted], [left, 0]);
    assert.equal(rows(file, 'SELECT count(*) AS n FROM NotificationDeliveries')[0]!['n'], TOTAL);
});
