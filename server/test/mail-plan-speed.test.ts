// How long the plan of the mails about events holds the write lock (notify/mail-plan.ts) with more rows and people than a site
// has. It measures time, so it runs alone (npm run test:timing).
//
// With PostgreSQL a busy computer gets as much more time as it needs for the plain look at the rows before each round. What asks once for each of the
// people is what takes the time there, and that is counted, whatever the computer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { POSTGRES, workTime } from './any-db.ts';
import { person, planHarness, statements } from './mail-helpers.ts';
import { MINUTE, setting, sql } from './notify-helpers.ts';
import { plainReads } from './plain-reads.ts';

/** The 2,000 rows of a round, read a few times, and what that takes PostgreSQL on a fast computer that does nothing else. */
const PLAIN = 'SELECT * FROM "Notifications" ORDER BY "Id" DESC LIMIT 2000', PLAIN_ROUNDS = 5, PLAIN_MS = 22;

test('more than 2,000 rows: the rest at the next tick; for 50 people under 100 ms in the transaction', async (t) => {
    const h = await planHarness(t);
    setting(h.file, 'email.notify.checkout', 'true');
    for (let id = 100; id < 148; id++) person(h.file, id, 1, `user${id}@example.test`, id % 3 === 0 ? { off: 'lost' } : id % 3 === 1 ? { off: 'login' } : {});
    const times: number[] = [], plain: number[] = [], look = plainReads(h.file);
    const best = (): number => Math.min(...times) / (POSTGRES ? Math.max(1, Math.min(...plain) / PLAIN_MS) : 1);
    // The quickest of up to 10 rounds: a machine that is busy or stands still for a while makes some of them slower
    for (let round = 1; round <= 10 && !(best() < 100); round++) {
        sql(h.file, `WITH RECURSIVE "n" ("i") AS (SELECT 1 UNION ALL SELECT "i" + 1 FROM "n" WHERE "i" < 2001) INSERT INTO Notifications (Kind, Name, Payload, CreatedAt)
            SELECT 'notice', CASE "i" % 2 WHEN 0 THEN 'checkout' ELSE 'lost' END, '{"item":"Item ' || "i" || '","by":"Sam","client":null,"quantity":1}', ? FROM "n"`, h.clock.now());
        h.clock.add(MINUTE);
        // The first look also opens the connection, and none is quick while it is new
        for (let i = 0; round === 1 && i < PLAIN_ROUNDS; i++) look.read(PLAIN);
        const before = workTime();
        for (let i = 0; i < PLAIN_ROUNDS; i++) assert.equal(look.read(PLAIN), 2000);
        plain.push(workTime() - before);
        const seen = await statements(h.plan.tick);
        const [begin, commit] = [seen.find((s) => s.sql === 'BEGIN IMMEDIATE')!, seen.find((s) => s.sql === 'COMMIT')!];
        times.push(commit.at - begin.at);
        // With SQLite each of the 50 people is asked for by itself, which costs next to nothing there
        const inside = seen.indexOf(commit) - seen.indexOf(begin);
        if (POSTGRES) assert.ok(inside < 25, `${inside} statements in the transaction`);
        assert.equal(h.mails().length, round * 100 - 50 - (round - 1) * 16, 'a mail for each of the 50');
        await h.plan.tick();
        // The row left over is a lost one, which a third of the 48 turned off
        assert.equal(h.mails().length, round * 100 - round * 16);
    }
    assert.equal(h.mails()[0]!.text.split('\n')[200], '... and 1800 more');
    look.close();
    const said = `${best().toFixed(1)} ms (measured ${times.map(Math.round).join(', ')}, the plain look ${plain.map(Math.round).join(', ')})`;
    t.diagnostic(said);
    assert.ok(best() < 100, `took ${said}`);
});
