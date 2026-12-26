// The sign-ins the updater carries over a data rollback (#65 step 5b), as the migrator puts them in at a start
// (src/db/sessions-carry-file.ts): the file is the truth for Sessions; a file that is
// not exactly what the updater writes ends every live sign-in instead, and so does one a start was cut short applying;
// only a start on a database of this release touches it.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import test from 'node:test';
import { migrate, type Log } from '../src/db/migrator.ts';
import {
    applyCarry, CARRY_APPLYING, CARRY_FILE, CARRY_HEADER, carryText, parseCarry, type CarrySession,
} from '../src/db/sessions-carry-file.ts';
import { openDb, run } from '../src/db/sqlite.ts';
import { onDb, session, sid, signInDb, signInsOf, type Account } from './carry-helpers.ts';
import { tempFolder } from './db-helpers.ts';

const USERS: Account[] = [{ Id: 1, Username: 'alex', SecurityStamp: 'S1' }, { Id: 2, Username: 'sam', SecurityStamp: 'S2' }];

/** The restored data: two sign-ins of its own (one live, one ended) and a fact. */
function restored(t: { after(fn: () => void): void }): { file: string; carry: string } {
    const dir = tempFolder(t);
    const file = join(dir, 'inventory.db');
    signInDb(file, {
        users: USERS,
        sessions: [session('restored-live', 1, 'S1'), session('restored-ended', 2, 'S2', 4_000)],
        facts: { 'other.fact': 'stays' },
    });
    return { file, carry: join(dir, CARRY_FILE) };
}

/** migrate in-process; the exit code and its log lines. */
function start(file: string, mode: 'start' | 'restore' | 'check' = 'start'): { code: number; lines: Record<string, unknown>[] } {
    const lines: Record<string, unknown>[] = [];
    const log: Log = (level, event, fields = {}) => lines.push({ level, event, ...fields });
    return { code: migrate(file, { mode, log }), lines };
}

const NEWER: CarrySession[] = [
    session('kept-live', 1, 'S1'),
    { ...session('signed-out', 2, 'S2', 7_000), Persistent: 0 },
    session('of-a-user-the-restored-data-lacks', 99, 'S9'),
];

test('a start applies the carry file: it replaces Sessions, skips rows of missing users, and goes', (t) => {
    const { file, carry } = restored(t);
    writeFileSync(carry, carryText(NEWER), { mode: 0o600 });
    const { code, lines } = start(file);
    assert.equal(code, 0, JSON.stringify(lines.at(-1)));
    const carried = lines.find((l) => l.event === 'sessions-carried');
    assert.deepEqual([carried?.count, carried?.skipped], [2, 1]);
    const { sessions, facts } = signInsOf(file);
    // The file is the truth: the restored data's own rows are gone, the ended ones too.
    assert.deepEqual(sessions, NEWER.slice(0, 2).sort((a, b) => a.Id.localeCompare(b.Id)));
    assert.deepEqual(facts, { 'other.fact': 'stays' });
    assert.equal(existsSync(carry), false);
    // The next start has nothing to carry.
    assert.ok(!start(file).lines.some((l) => String(l.event).startsWith('sessions-carr')));

    writeFileSync(carry, carryText([]));
    assert.equal(start(file).code, 0);
    assert.deepEqual(signInsOf(file), { sessions: [], facts: { 'other.fact': 'stays' } });
});

const BROKEN: Record<string, string | Buffer> = {
    'an empty file': '',
    'another header': `${CARRY_HEADER.replace('1', '2')}\n`,
    'no line break at the end (cut short)': CARRY_HEADER,
    'a line that is not JSON': `${CARRY_HEADER}\n{"Sessions":\n`,
    'an Id that is not 64 hex digits': carryText([{ ...session('x', 1, 'S1'), Id: sid('x').toUpperCase() }]),
    'Persistent 2': carryText([{ ...session('x', 1, 'S1'), Persistent: 2 }]),
    'a time beyond the safe integers': carryText([{ ...session('x', 1, 'S1'), ExpiresAt: 2 ** 53 }]),
    'a time as text': carryText([session('x', 1, 'S1')]).replace('"CreatedAt":1000', '"CreatedAt":"1000"'),
    'a column more': carryText([session('x', 1, 'S1')]).replace('"EndedAt":null', '"EndedAt":null,"Token":"t"'),
    'a column less': carryText([session('x', 1, 'S1')]).replace(',"EndedAt":null', ''),
    'the same Id twice': carryText([session('x', 1, 'S1'), session('x', 2, 'S2')]),
    'a row of another table': carryText([]) + '{"NodeState":{"Key":"other.fact","Value":"x"}}\n',
    'an empty line': `${carryText([session('x', 1, 'S1')])}\n`,
    'bytes that are not UTF-8': Buffer.concat([Buffer.from(`${CARRY_HEADER}\n`), Buffer.from([0xff, 0x0a])]),
};

test('a carry file that is not exactly what the updater writes ends every live sign-in instead, and goes', (t) => {
    for (const [what, content] of [...Object.entries(BROKEN), ['a link', null] as const]) {
        const { file, carry } = restored(t);
        if (content === null) symlinkSync(join(file, '..', 'elsewhere.json'), carry);
        else writeFileSync(carry, content);
        const before = Date.now();
        const { code, lines } = start(file);
        assert.equal(code, 0, what);
        const refused = lines.find((l) => l.event === 'sessions-carry-refused');
        assert.equal(refused?.level, 'error', what);
        assert.equal(refused?.ended, 1, what);
        const { sessions, facts } = signInsOf(file);
        const byId = Object.fromEntries(sessions.map((s) => [s.Id, s.EndedAt]));
        assert.ok(Number(byId[sid('restored-live')]) >= before, `${what}: the live sign-in ended now`);
        assert.equal(byId[sid('restored-ended')], 4_000, `${what}: an ended one keeps its time`);
        assert.equal(sessions.length, 2, `${what}: nothing added, nothing deleted`);
        assert.deepEqual(facts, { 'other.fact': 'stays' }, what);
        assert.equal(existsSync(carry), false, what);
    }
});

test('--check and --for-restore leave the carry file alone, and so does a start on a database of a newer release', (t) => {
    for (const mode of ['check', 'restore'] as const) {
        const { file, carry } = restored(t);
        writeFileSync(carry, carryText(NEWER));
        const { code, lines } = start(file, mode);
        assert.equal(code, 0, `${mode}: ${JSON.stringify(lines.at(-1))}`);
        assert.ok(!lines.some((l) => String(l.event).startsWith('sessions-carr')), mode);
        assert.equal(readFileSync(carry, 'utf8'), carryText(NEWER), mode);
        assert.ok(signInsOf(file).sessions.some((s) => s.Id === sid('restored-live')), mode);
    }
    const { file, carry } = restored(t);
    onDb(file, (db) => run(db, "INSERT INTO SchemaMigrations (Id, AppliedAt) VALUES ('v9999_future', '2030-01-01 00:00:00')"));
    writeFileSync(carry, carryText(NEWER));
    const { code, lines } = start(file);
    assert.equal(code, 0);
    assert.ok(lines.some((l) => l.event === 'newer'));
    assert.ok(!lines.some((l) => String(l.event).startsWith('sessions-carr')));
    assert.equal(readFileSync(carry, 'utf8'), carryText(NEWER));
    assert.equal(signInsOf(file).sessions.find((s) => s.Id === sid('restored-live'))?.EndedAt, null);
});

test('the file\'s text: a header line, one JSON line per row in the columns\' order, read back exactly', () => {
    const text = carryText(NEWER);
    const lines = text.split('\n');
    assert.equal(lines[0], CARRY_HEADER);
    assert.equal(lines.at(-1), '');
    assert.equal(lines[1], `{"Sessions":{"Id":"${sid('kept-live')}","UserId":1,"UserCreatedAt":"2026-01-02 03:04:05","Stamp":"S1",`
        + '"Persistent":1,"CreatedAt":1000,"ExpiresAt":9000000000000,"RenewedAt":1000,"EndedAt":null}}');
    assert.equal(lines.length, 5);
    assert.deepEqual(parseCarry(text), NEWER);
    assert.deepEqual(parseCarry(`${CARRY_HEADER}\n`), []);
});

test('a carry file a start was cut short applying ends every live sign-in at the next start, and goes', (t) => {
    for (const waiting of [false, true]) {
        const { file, carry } = restored(t);
        writeFileSync(join(file, '..', CARRY_APPLYING), carryText(NEWER), { mode: 0o600 });
        if (waiting) writeFileSync(carry, carryText([NEWER[1]!]), { mode: 0o600 });
        const before = Date.now();
        const { code, lines } = start(file);
        assert.equal(code, 0, JSON.stringify(lines.at(-1)));
        const { sessions } = signInsOf(file);
        if (waiting) {
            // A carry file written after it is still the truth.
            assert.deepEqual(sessions, [NEWER[1]]);
        } else {
            const byId = Object.fromEntries(sessions.map((s) => [s.Id, s.EndedAt]));
            assert.ok(Number(byId[sid('restored-live')]) >= before, 'the live sign-in ended now');
            assert.equal(byId[sid('restored-ended')], 4_000);
            assert.equal(sessions.length, 2);
        }
        assert.equal(existsSync(join(file, '..', CARRY_APPLYING)), false);
        assert.equal(existsSync(carry), false);
        const cut = lines.find((l) => l.event === 'sessions-carry-cut-short');
        assert.deepEqual([cut?.level, cut?.ended], ['error', 1]);
    }
});

/** The connection with every statement `fails` names failing as on a full disk. */
function failing(db: DatabaseSync, fails: (sql: string) => boolean): DatabaseSync {
    return new Proxy(db, {
        get(target, name) {
            if (name === 'prepare') {
                return (sql: string) => {
                    if (fails(sql)) throw Object.assign(new Error('database or disk is full'), { errcode: 13 });
                    return target.prepare(sql);
                };
            }
            const value: unknown = Reflect.get(target, name, target);
            return typeof value === 'function' ? value.bind(target) : value;
        },
    });
}

test('when COMMIT and the fallback both fail, the file is still there and the next start ends every live sign-in', (t) => {
    const { file, carry } = restored(t);
    writeFileSync(carry, carryText(NEWER), { mode: 0o600 });
    const lines: Record<string, unknown>[] = [];
    const log: Log = (level, event, fields = {}) => lines.push({ level, event, ...fields });
    const db = openDb(file);
    try {
        const full = failing(db, (sql) => sql === 'COMMIT' || sql.startsWith('UPDATE Sessions SET EndedAt'));
        assert.throws(() => applyCarry(full, join(file, '..'), log), /disk is full/);
    } finally {
        db.close();
    }
    assert.equal(signInsOf(file).sessions.find((s) => s.Id === sid('restored-live'))?.EndedAt, null, 'nothing was committed');
    assert.ok(existsSync(join(file, '..', CARRY_APPLYING)) || existsSync(carry), 'the file was not lost before its rows went in');
    const next = start(file);
    assert.equal(next.code, 0, JSON.stringify(next.lines.at(-1)));
    assert.deepEqual(signInsOf(file).sessions.filter((s) => s.EndedAt === null), [], 'no sign-in of the restored data counts again');
    assert.equal(existsSync(join(file, '..', CARRY_APPLYING)), false);
});
