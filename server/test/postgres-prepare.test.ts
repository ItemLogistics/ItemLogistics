// Every statement of the source is one PostgreSQL takes on the tables of version 1.0.0 (#50), but for those a later pull request changes or
// that are for SQLite only (tests/scripts/sql-both.mjs). Run with tests/postgres/run.sh.
import assert from 'node:assert/strict';
import test from 'node:test';
import { NAMES } from '../src/db/postgres/client.ts';
import { translate } from '../src/db/postgres/translate.ts';
import { POSTGRES_START } from '../src/db/start/postgres.ts';
import { headNames, onPostgres, sourceTexts, testServer } from './postgres-helpers.ts';

test('the translator knows the names of every table and column', () => {
    assert.deepEqual([...headNames()].filter((name) => !NAMES.has(name)), []);
});

test('PostgreSQL prepares every statement of the source', onPostgres, async (t) => {
    const db = testServer(t).server.open({ limits: 'command' }), { tables, indexes, triggers, rows } = POSTGRES_START;
    db.own([...tables, ...indexes, ...triggers, ...rows].join(';\n')).run();
    const version = String(db.own('SHOW server_version').get()!['server_version']);
    // Two parts of the source can give the same text; it counts as soon as one of them is ready
    const texts = new Map((await sourceTexts()).sort((a, b) => Number(b.later) - Number(a.later)).map((s) => [s.sql, s])), refused: string[] = [], left = { later: 0, open: 0, words: 0 };
    let ready = 0;
    for (const { place, sql, later } of texts.values()) {
        if (later) { left.later++; continue; }
        // Parts only a running server knows; READ_BY_HAND of sql-both.mjs has them, and no other
        if (sql.includes('"open"')) { left.open++; continue; }
        // BEGIN, SAVEPOINT and so on cannot be prepared
        if (/^\s*(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)\b/.test(sql)) { left.words++; continue; }
        try {
            db.own(`PREPARE s AS ${translate(sql, NAMES).text}`).run();
            db.own('DEALLOCATE s').run();
            ready++;
        } catch (error) { refused.push(`${place} ${(error as Error).message}\n${sql}`); }
    }
    assert.deepEqual(refused, []);
    assert.ok(ready > 450, `only ${ready} statements were prepared`);
    t.diagnostic(`PostgreSQL ${version}: ${ready} statements prepared; left out: ${left.later} for SQLite only or not ready, ${left.open} with an open part, ${left.words} that begin or end a transaction`);
});
