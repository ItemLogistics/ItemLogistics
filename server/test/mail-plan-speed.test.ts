// How long the plan of the mails about events holds the write lock (notify/mail-plan.ts) with more rows and people than a site
// has. It measures time, so it runs alone (npm run test:timing).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { person, planHarness, statements } from './mail-helpers.ts';
import { MINUTE, setting, sql } from './notify-helpers.ts';

test('more than 2,000 rows: the rest at the next tick; for 50 people under 100 ms in the transaction', async (t) => {
    const h = await planHarness(t);
    setting(h.file, 'email.notify.checkout', 'true');
    for (let id = 100; id < 148; id++) person(h.file, id, 1, `user${id}@example.test`, id % 3 === 0 ? { off: 'lost' } : id % 3 === 1 ? { off: 'login' } : {});
    const times: number[] = [];
    // The quickest of up to 10 rounds: a machine that is busy or stands still for a while makes some of them slower
    for (let round = 1; round <= 10 && !(times.at(-1)! < 100); round++) {
        sql(h.file, `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2001) INSERT INTO Notifications (Kind, Name, Payload, Source, CreatedAt)
            SELECT 'notice', CASE i % 2 WHEN 0 THEN 'checkout' ELSE 'lost' END, json_object('item', 'Item ' || i, 'by', 'Sam', 'client', NULL, 'quantity', 1), 'dotnet', ? FROM n`, h.clock.now());
        h.clock.add(MINUTE);
        const seen = await statements(h.plan.tick);
        const [begin, commit] = [seen.find((s) => s.sql === 'BEGIN IMMEDIATE')!, seen.find((s) => s.sql === 'COMMIT')!];
        times.push(commit.at - begin.at);
        assert.equal(h.mails().length, round * 100 - 50 - (round - 1) * 16, 'a mail for each of the 50');
        await h.plan.tick();
        // The row left over is a lost one, which a third of the 48 turned off
        assert.equal(h.mails().length, round * 100 - round * 16);
    }
    assert.equal(h.mails()[0]!.text.split('\n')[200], '... and 1800 more');
    assert.ok(Math.min(...times) < 100, `took ${times.map(Math.round).join(', ')} ms`);
});
