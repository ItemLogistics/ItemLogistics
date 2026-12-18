// The sign-ins the updater carries over a data rollback (#65 step 5b), as the migrator puts them in at a start
// (src/db/sessions-carry-file.ts): the file is the truth for Sessions and the carried NodeState keys; a file that is
// not exactly what the updater writes ends every live sign-in instead; only a start on a database of this release
// touches it.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { migrate, type Log } from '../src/db/migrator.ts';
import { CARRY_FILE, CARRY_HEADER, carryText, parseCarry, type Carry } from '../src/db/sessions-carry-file.ts';
import { run } from '../src/db/sqlite.ts';
import { onDb, session, sid, signInDb, signInsOf, type Account } from './carry-helpers.ts';
import { tempFolder } from './db-helpers.ts';

const USERS: Account[] = [{ Id: 1, Username: 'alex', SecurityStamp: 'S1' }, { Id: 2, Username: 'sam', SecurityStamp: 'S2' }];

/** The restored data: two sign-ins of its own (one live, one ended), its own bridge date and another fact. */
function restored(t: { after(fn: () => void): void }): { file: string; carry: string } {
    const dir = tempFolder(t);
    const file = join(dir, 'inventory.db');
    signInDb(file, {
        users: USERS,
        sessions: [session('restored-live', 1, 'S1'), session('restored-ended', 2, 'S2', 4_000)],
        facts: { 'signin.bridge-until': '1000', 'other.fact': 'stays' },
    });
    return { file, carry: join(dir, CARRY_FILE) };
}

/** migrate in-process; the exit code and its log lines. */
function start(file: string, mode: 'start' | 'restore' | 'check' = 'start'): { code: number; lines: Record<string, unknown>[] } {
    const lines: Record<string, unknown>[] = [];
    const log: Log = (level, event, fields = {}) => lines.push({ level, event, ...fields });
    return { code: migrate(file, { mode, log }), lines };
}

const NEWER: Carry = {
    sessions: [
        session('kept-live', 1, 'S1'),
        { ...session('signed-out', 2, 'S2', 7_000), Bridged: 1, Persistent: 0 },
        session('of-a-user-the-restored-data-lacks', 99, 'S9'),
    ],
    facts: [{ Key: 'signin.bridge-until', Value: '2000' }],
};

test('a start applies the carry file: it replaces Sessions and the carried keys, skips rows of missing users, and goes', (t) => {
    const { file, carry } = restored(t);
    writeFileSync(carry, carryText(NEWER), { mode: 0o600 });
    const { code, lines } = start(file);
    assert.equal(code, 0, JSON.stringify(lines.at(-1)));
    const carried = lines.find((l) => l.event === 'sessions-carried');
    assert.deepEqual([carried?.count, carried?.skipped], [2, 1]);
    const { sessions, facts } = signInsOf(file);
    // The file is the truth: the restored data's own rows are gone, the ended ones too.
    assert.deepEqual(sessions, NEWER.sessions.slice(0, 2).sort((a, b) => a.Id.localeCompare(b.Id)));
    assert.deepEqual(facts, { 'other.fact': 'stays', 'signin.bridge-until': '2000' });
    assert.equal(existsSync(carry), false);
    // The next start has nothing to carry.
    assert.ok(!start(file).lines.some((l) => String(l.event).startsWith('sessions-carr')));

    // A file without the carried key removes the restored data's one (it restarts with the next bridge).
    writeFileSync(carry, carryText({ sessions: [], facts: [] }));
    assert.equal(start(file).code, 0);
    assert.deepEqual(signInsOf(file), { sessions: [], facts: { 'other.fact': 'stays' } });
});

const BROKEN: Record<string, string | Buffer> = {
    'an empty file': '',
    'another header': `${CARRY_HEADER.replace('1', '2')}\n`,
    'no line break at the end (cut short)': CARRY_HEADER,
    'a line that is not JSON': `${CARRY_HEADER}\n{"Sessions":\n`,
    'an Id that is not 64 hex digits': carryText({ sessions: [{ ...session('x', 1, 'S1'), Id: sid('x').toUpperCase() }], facts: [] }),
    'Persistent 2': carryText({ sessions: [{ ...session('x', 1, 'S1'), Persistent: 2 }], facts: [] }),
    'a time beyond the safe integers': carryText({ sessions: [{ ...session('x', 1, 'S1'), ExpiresAt: 2 ** 53 }], facts: [] }),
    'a time as text': carryText({ sessions: [session('x', 1, 'S1')], facts: [] }).replace('"CreatedAt":1000', '"CreatedAt":"1000"'),
    'a column more': carryText({ sessions: [session('x', 1, 'S1')], facts: [] }).replace('"Bridged":0', '"Bridged":0,"Token":"t"'),
    'a column less': carryText({ sessions: [session('x', 1, 'S1')], facts: [] }).replace(',"Bridged":0', ''),
    'the same Id twice': carryText({ sessions: [session('x', 1, 'S1'), session('x', 2, 'S2')], facts: [] }),
    'a NodeState key that is not carried': carryText({ sessions: [], facts: [] }) + '{"NodeState":{"Key":"other.fact","Value":"x"}}\n',
    'an empty line': `${carryText({ sessions: [session('x', 1, 'S1')], facts: [] })}\n`,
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
        assert.deepEqual(facts, { 'other.fact': 'stays', 'signin.bridge-until': '1000' }, what);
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
    onDb(file, (db) => run(db, "INSERT INTO SchemaMigrations (Id, AppliedAt) VALUES ('m9999_future', '2030-01-01 00:00:00')"));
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
        + '"Persistent":1,"CreatedAt":1000,"ExpiresAt":9000000000000,"RenewedAt":1000,"EndedAt":null,"Bridged":0}}');
    assert.equal(lines[4], '{"NodeState":{"Key":"signin.bridge-until","Value":"2000"}}');
    assert.deepEqual(parseCarry(text), NEWER);
    assert.deepEqual(parseCarry(`${CARRY_HEADER}\n`), { sessions: [], facts: [] });
});
