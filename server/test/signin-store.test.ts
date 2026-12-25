// The session store (src/signin/store.ts) on a database file of this release: start, check with renewal, keep, end,
// the cap, the clean-up, and what another program holding the lock does to it.
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { BRIDGE_UNTIL_KEY, displayName, MAX_LIVE_PER_USER, newToken, sessionId } from '../src/signin/rules.ts';
import { createSessionStore, isBusy, openSessionStore, scheduleCleanUp } from '../src/signin/store.ts';
import { tempFolder } from './db-helpers.ts';
import { timed } from './helpers.ts';
import { until } from './notify-helpers.ts';
import { addSession, ALEX, clock, DAY, HOUR, KIM, nodeState, NOW, open, SAM, sessions, signinDb, write } from './signin-helpers.ts';

const MIN = 60_000;

function setUp(t: { after(fn: () => void): void }) {
    const file = signinDb(t);
    const time = clock();
    return { file, time, store: createSessionStore(file, { now: time.now }) };
}

const row = (file: string, token: string) => sessions(file, `Id = '${sessionId(token)}'`)[0];

test('a new sign-in is a row of hashes and counts at once, with the account as it is now', (t) => {
    const { file, store } = setUp(t);
    const token = store.start({ userId: ALEX.id, username: 'alex', persistent: false, replaces: [] })!;
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.deepEqual({ ...row(file, token) }, {
        Id: sessionId(token), UserId: 1, UserCreatedAt: ALEX.createdAt, Stamp: 'S1', Persistent: 0, CreatedAt: NOW,
        ExpiresAt: NOW + 8 * HOUR, RenewedAt: NOW, EndedAt: null, Bridged: 0,
    });
    const checked = store.check(token);
    assert.deepEqual(Object.keys(checked!), ['sid', 'userId', 'username', 'name', 'role', 'createdAt', 'persistent', 'csrf', 'accent']);
    assert.deepEqual({ ...checked, csrf: '' }, {
        sid: sessionId(token), userId: 1, username: 'alex', name: 'Alex Admin', role: 'Admin', createdAt: ALEX.createdAt, persistent: false, csrf: '', accent: 'petrol',
    });
    assert.match(checked!.csrf, /^[A-Za-z0-9_-]{43}$/);

    // An account without stamp and without a name: the stamp is '', the name is the username, the date as stored
    const sams = store.start({ userId: SAM.id, username: 'sam', persistent: true, replaces: [] })!;
    assert.equal(row(file, sams)!.Stamp, '');
    assert.equal(row(file, sams)!.ExpiresAt, NOW + 30 * DAY);
    assert.deepEqual({ ...store.check(sams), csrf: '', sid: '' },
        { sid: '', userId: 2, username: 'sam', name: 'sam', role: 'Staff', createdAt: SAM.createdAt, persistent: true, csrf: '', accent: 'petrol' });

    // A changed name or role counts at the next check, without a new sign-in
    write(file, ["UPDATE Users SET LastName = 'Smith', Role = 1 WHERE Id = 1"]);
    assert.equal(store.check(token)!.name, 'Alex Smith');
    assert.equal(store.check(token)!.role, 'Manager');
    assert.equal(store.check(newToken()), null);
});

test('start refuses another username, a missing and a suspended account, and writes nothing then', (t) => {
    const { file, store } = setUp(t);
    for (const [userId, username] of [[1, 'Alex'], [1, 'alex '], [1, 'sam'], [99, 'alex'], [KIM.id, 'kim']] as const)
        assert.equal(store.start({ userId, username, persistent: false, replaces: [] }), null, `${userId} ${username}`);
    assert.deepEqual(sessions(file), []);
});

// #65 step 6: a sign-in on the login page queues the "User Login" push in the same transaction as the session.
test('start with login writes exactly one notice/login with the display name; without it, or refused, none', (t) => {
    const { file, store } = setUp(t);
    const notices = () => open(file).prepare('SELECT Kind, Name, Payload, Source, CreatedAt FROM Notifications ORDER BY Id').all().map((r) => ({ ...r }));
    store.start({ userId: 1, username: 'alex', persistent: false, replaces: [] });
    store.start({ userId: 1, username: 'alex', persistent: false, replaces: [], login: false });
    assert.deepEqual(notices(), []);
    store.start({ userId: 1, username: 'alex', persistent: false, replaces: [], login: true });
    store.start({ userId: 2, username: 'sam', persistent: false, replaces: [], login: true });
    for (const [userId, username] of [[1, 'Alex'], [99, 'alex'], [KIM.id, 'kim']] as const)
        assert.equal(store.start({ userId, username, persistent: false, replaces: [], login: true }), null);
    assert.deepEqual(notices(), [
        { Kind: 'notice', Name: 'login', Payload: '{"user":"Alex Admin"}', Source: 'node', CreatedAt: NOW },
        { Kind: 'notice', Name: 'login', Payload: '{"user":"sam"}', Source: 'node', CreatedAt: NOW },
    ]);
    assert.equal(sessions(file).length, 4);
});

test('the display name of the login push uses .NET\'s white space: U+0085 is blank, U+FEFF is not', () => {
    const user = (FirstName: string | null, LastName: string | null) => ({ Username: 'anna', FirstName, LastName });
    assert.equal(displayName(user('\u0085', null)), 'anna', 'string.IsNullOrWhiteSpace counts U+0085');
    assert.equal(displayName(user('\ufeffAnna', '\u0085')), '\ufeffAnna', 'string.Trim() takes U+0085, keeps U+FEFF');
    assert.equal(displayName(user('\ufeff', null)), '\ufeff');
    assert.equal(displayName(user(' Anna ', ' Berg\u00a0')), 'Anna   Berg');
});

test('start ends the sign-ins it replaces, and nothing else', (t) => {
    const { file, store, time } = setUp(t);
    const first = store.start({ userId: 1, username: 'alex', persistent: false, replaces: [] })!;
    const other = store.start({ userId: 2, username: 'sam', persistent: false, replaces: [] })!;
    time.add(MIN);
    const second = store.start({ userId: 1, username: 'alex', persistent: false, replaces: [first, newToken(), first] })!;
    assert.equal(store.check(first), null);
    assert.equal(row(file, first)!.EndedAt, NOW + MIN);
    assert.notEqual(store.check(second), null);
    assert.notEqual(store.check(other), null);
});

test('the renewal moves ExpiresAt forward only, when due, and never revives a row', (t) => {
    const { file, store, time } = setUp(t);
    const session = store.start({ userId: 1, username: 'alex', persistent: false, replaces: [] })!;
    const stay = store.start({ userId: 1, username: 'alex', persistent: true, replaces: [] })!;
    time.set(NOW + 59 * MIN);
    store.check(stay);
    assert.equal(row(file, stay)!.RenewedAt, NOW);
    time.set(NOW + HOUR);
    store.check(stay);
    assert.deepEqual([row(file, stay)!.RenewedAt, row(file, stay)!.ExpiresAt], [NOW + HOUR, NOW + HOUR + 30 * DAY]);
    time.set(NOW + 4 * HOUR - 1);
    store.check(session);
    assert.equal(row(file, session)!.RenewedAt, NOW);
    time.set(NOW + 4 * HOUR);
    store.check(session);
    assert.deepEqual([row(file, session)!.RenewedAt, row(file, session)!.ExpiresAt], [NOW + 4 * HOUR, NOW + 12 * HOUR]);

    // Ended or expired: not counted, not renewed, not revived
    store.end([session]);
    time.set(NOW + 9 * HOUR);
    assert.equal(store.check(session), null);
    assert.deepEqual([row(file, session)!.RenewedAt, row(file, session)!.EndedAt], [NOW + 4 * HOUR, NOW + 4 * HOUR]);
    addSession(file, { Id: sessionId('e'.repeat(43)), UserId: 1, RenewedAt: NOW - 8 * HOUR, ExpiresAt: NOW + 9 * HOUR });
    assert.equal(store.check('e'.repeat(43)), null);
    assert.equal(row(file, 'e'.repeat(43))!.RenewedAt, NOW - 8 * HOUR);

    // An expiry beyond the lifetime (a bridged ticket, a renewal of a lasting row) is never moved back
    addSession(file, { Id: sessionId('f'.repeat(43)), UserId: 1, RenewedAt: NOW + 4 * HOUR, ExpiresAt: NOW + 40 * HOUR });
    assert.notEqual(store.check('f'.repeat(43)), null);
    assert.deepEqual([row(file, 'f'.repeat(43))!.RenewedAt, row(file, 'f'.repeat(43))!.ExpiresAt], [NOW + 9 * HOUR, NOW + 40 * HOUR]);
});

test('keep moves a sign-in to the current stamp only', (t) => {
    const { file, store, time } = setUp(t);
    const token = store.start({ userId: 1, username: 'alex', persistent: false, replaces: [] })!;
    const elsewhere = store.start({ userId: 1, username: 'alex', persistent: false, replaces: [] })!;
    write(file, ["UPDATE Users SET SecurityStamp = 'S2' WHERE Id = 1"]);
    assert.equal(store.check(token), null);
    assert.equal(store.keep(token, 'S1'), false, 'the stamp is no longer the account\'s');
    assert.equal(store.keep(token, 's2'), false);
    assert.equal(store.keep(token, 'S2'), true);
    assert.equal(row(file, token)!.Stamp, 'S2');
    assert.notEqual(store.check(token), null);
    assert.equal(store.check(elsewhere), null, 'the other device stays signed out');

    // A later change by somebody else wins; an ended, expired or suspended sign-in is not kept
    write(file, ["UPDATE Users SET SecurityStamp = 'S3' WHERE Id = 1"]);
    assert.equal(store.keep(token, 'S2'), false);
    store.end([elsewhere]);
    assert.equal(store.keep(elsewhere, 'S3'), false);
    time.set(NOW + 8 * HOUR);
    assert.equal(store.keep(token, 'S3'), false);
    time.set(NOW);
    write(file, ['UPDATE Users SET IsActive = 0 WHERE Id = 1']);
    assert.equal(store.keep(token, 'S3'), false);
    assert.equal(row(file, token)!.Stamp, 'S2');

    // An account without stamp: the empty stamp
    const sam = store.start({ userId: 2, username: 'sam', persistent: false, replaces: [] })!;
    assert.equal(store.keep(sam, ''), true);
    assert.equal(store.keep(newToken(), ''), false);
});

test('end is idempotent, keeps the first end and names each account whose sign-in still counted', (t) => {
    const { file, store, time } = setUp(t);
    const token = store.start({ userId: 1, username: 'alex', persistent: false, replaces: [] })!;
    assert.deepEqual(store.end([]), []);
    assert.deepEqual(store.end([token, token, newToken()]), [{ userId: 1, username: 'alex' }]);
    time.add(HOUR);
    assert.deepEqual(store.end([token]), []);
    assert.equal(row(file, token)!.EndedAt, NOW);
    const both = [1, 1, 2].map((userId) => store.start({ userId, username: ['alex', 'sam'][userId - 1]!, persistent: false, replaces: [] })!);
    assert.deepEqual(store.end(both), [{ userId: 1, username: 'alex' }, { userId: 2, username: 'sam' }]);
    const old = store.start({ userId: 1, username: 'alex', persistent: false, replaces: [] })!;
    time.add(9 * HOUR);
    assert.deepEqual(store.end([old]), [], 'over by itself');
    assert.notEqual(row(file, old)!.EndedAt, null);
});

// A release with .NET, which an update can go back to, refuses every old cookie issued after this moment
test('the first sign-in, and nothing before it, records from when on no old cookie counts', (t) => {
    const { file, store, time } = setUp(t);
    assert.equal(store.check(newToken()), null);
    assert.equal(store.keep(newToken(), 'S1'), false);
    assert.deepEqual(store.end([newToken()]), []);
    assert.equal(store.start({ userId: 1, username: 'Alex', persistent: false, replaces: [] }), null);
    store.cleanUp();
    assert.deepEqual(nodeState(file), {});

    assert.notEqual(store.start({ userId: 1, username: 'alex', persistent: false, replaces: [] }), null);
    assert.deepEqual(nodeState(file), { [BRIDGE_UNTIL_KEY]: String(NOW) });
    time.set(NOW + DAY);
    assert.notEqual(store.start({ userId: 2, username: 'sam', persistent: false, replaces: [] }), null);
    assert.deepEqual(nodeState(file), { [BRIDGE_UNTIL_KEY]: String(NOW) }, 'a later sign-in does not move it');
});

test(`the cap ends the least recently renewed of more than ${MAX_LIVE_PER_USER} live sign-ins`, (t) => {
    const { file, store } = setUp(t);
    for (let i = 1; i <= MAX_LIVE_PER_USER; i++)
        addSession(file, { Id: `live-${String(i).padStart(3, '0')}`, UserId: 1, RenewedAt: NOW - i * MIN });
    addSession(file, { Id: 'ended', UserId: 1, RenewedAt: NOW - DAY, EndedAt: NOW - HOUR });
    addSession(file, { Id: 'expired', UserId: 1, RenewedAt: NOW - DAY, ExpiresAt: NOW - HOUR });
    addSession(file, { Id: 'sams', UserId: 2, RenewedAt: NOW - DAY, ExpiresAt: NOW + HOUR });
    const token = store.start({ userId: 1, username: 'alex', persistent: false, replaces: [] })!;
    const live = sessions(file, `UserId = 1 AND EndedAt IS NULL AND ExpiresAt > ${NOW}`).map((r) => r.Id);
    assert.equal(live.length, MAX_LIVE_PER_USER);
    assert.ok(live.includes(sessionId(token)));
    assert.ok(!live.includes(`live-${MAX_LIVE_PER_USER}`));
    assert.equal(sessions(file, `Id = 'live-${MAX_LIVE_PER_USER}'`)[0]!.EndedAt, NOW);
    assert.equal(sessions(file, "Id = 'ended'")[0]!.EndedAt, NOW - HOUR);
    assert.equal(sessions(file, "Id = 'expired'")[0]!.EndedAt, null);
    assert.equal(sessions(file, "Id = 'sams'")[0]!.EndedAt, null);
});

test('deleting an account deletes its sign-ins (foreign keys on)', (t) => {
    const { file, store } = setUp(t);
    store.start({ userId: 1, username: 'alex', persistent: false, replaces: [] });
    const sam = store.start({ userId: 2, username: 'sam', persistent: false, replaces: [] })!;
    const db = open(file, true);
    try {
        db.prepare('DELETE FROM Users WHERE Id = 1').run();
    } finally {
        db.close();
    }
    assert.deepEqual(sessions(file).map((r) => r.Id), [sessionId(sam)]);
});

test('the clean-up deletes in batches what can never count again, and keeps bridged tombstones', (t) => {
    const { file, store } = setUp(t);
    const rows: [string, number, number, number | null, boolean][] = [
        // id, bridged, ExpiresAt, EndedAt, kept
        ['ended-25h', 0, NOW + HOUR, NOW - 25 * HOUR, false],
        ['ended-23h', 0, NOW + HOUR, NOW - 23 * HOUR, true],
        ['expired-32d', 0, NOW - 32 * DAY, null, false],
        ['expired-30d', 0, NOW - 30 * DAY, null, true],
        ['live', 0, NOW + HOUR, null, true],
        ['bridged-ended-2d', 1, NOW - DAY, NOW - 2 * DAY, true],
        ['bridged-expired-32d', 1, NOW - 32 * DAY, null, false],
        ['bridged-expired-32d-ended-20d', 1, NOW - 32 * DAY, NOW - 20 * DAY, true],
        ['bridged-expired-32d-ended-32d', 1, NOW - 32 * DAY, NOW - 32 * DAY, false],
        ['bridged-expired-30d-ended-40d', 1, NOW - 30 * DAY, NOW - 40 * DAY, true],
    ];
    for (const [Id, Bridged, ExpiresAt, EndedAt] of rows) addSession(file, { Id, UserId: 1, Bridged, ExpiresAt, EndedAt, RenewedAt: NOW - 40 * DAY });
    const db = open(file);
    try {
        const add = db.prepare("INSERT INTO Sessions (Id, UserId, UserCreatedAt, Stamp, Persistent, CreatedAt, ExpiresAt, RenewedAt, EndedAt, Bridged) "
            + "VALUES (?, 2, 'x', '', 0, 0, 0, 0, 1, 0)");
        for (let i = 0; i < 1_200; i++) add.run(`old-${i}`);
    } finally {
        db.close();
    }
    assert.deepEqual(store.cleanUp(), { deleted: 1_204, batches: 3, busy: false });
    assert.deepEqual(sessions(file).map((r) => r.Id).sort(), rows.filter((r) => r[4]).map((r) => r[0]).sort());
    assert.deepEqual(store.cleanUp(), { deleted: 0, batches: 1, busy: false });
});

test('the clean-up runs on its timers and logs what it deleted', async (t) => {
    const { file, store } = setUp(t);
    addSession(file, { Id: 'old', UserId: 1, EndedAt: NOW - 2 * DAY });
    const lines: { level: string; msg: string; fields: unknown }[] = [];
    const stop = scheduleCleanUp(store, (level, msg, fields) => lines.push({ level, msg, fields }), { firstMs: 5, everyMs: 5 });
    t.after(stop);
    await until(() => sessions(file).length === 0);
    assert.deepEqual(lines[0], { level: 'info', msg: 'sessions cleaned up', fields: { event: 'sessions-cleaned', deleted: 1, batches: 1 } });
});

test('while another program holds the write lock, a check counts without renewing and the clean-up waits', async (t) => {
    const { file, store } = setUp(t);
    const token = store.start({ userId: 1, username: 'alex', persistent: false, replaces: [] })!;
    addSession(file, { Id: 'old', UserId: 1, EndedAt: NOW - 2 * DAY });
    const other = open(file);
    other.prepare('BEGIN IMMEDIATE').run();
    try {
        const late = createSessionStore(file, { now: () => NOW + 5 * HOUR });
        const took = await timed(1_000, () => assert.notEqual(late.check(token), null));
        assert.ok(took.every((ms) => ms >= 40) && took.at(-1)! < 1_000, `the check took ${took.join(', ')} ms`);
        assert.equal(late.cleanUp().busy, true);
    } finally {
        other.prepare('ROLLBACK').run();
        other.close();
    }
    assert.equal(row(file, token)!.RenewedAt, NOW);
    assert.equal(sessions(file, "Id = 'old'").length, 1);
});

test('while another program holds the write lock, start, end and keep give up after the 2 s busy timeout and write nothing', async (t) => {
    const { file, store } = setUp(t);
    const token = store.start({ userId: 1, username: 'alex', persistent: false, replaces: [] })!;
    const other = open(file);
    other.prepare('BEGIN IMMEDIATE').run();
    try {
        const writes: [string, () => unknown][] = [
            ['start', () => store.start({ userId: 1, username: 'alex', persistent: false, replaces: [token] })],
            ['end', () => store.end([token])],
            ['keep', () => store.keep(token, 'S1')],
        ];
        for (const [name, write] of writes) {
            const took = await timed(3_000, () => assert.throws(write, (error) => isBusy(error), name));
            assert.ok(took.every((ms) => ms >= 1_500) && took.at(-1)! < 3_000, `${name} took ${took.join(', ')} ms`);
        }
    } finally {
        other.prepare('ROLLBACK').run();
        other.close();
    }
    assert.deepEqual(sessions(file).map((r) => [r.Id, r.EndedAt]), [[sessionId(token), null]]);
});

test('the store opens only a database with the Sessions table, and warns unless it is in WAL mode', (t) => {
    const lines: [string, string, unknown][] = [];
    const log = (level: string, msg: string, fields?: unknown): void => void lines.push([level, msg, fields]);
    assert.equal(openSessionStore(undefined, log), null);
    const missing = join(tempFolder(t), 'missing.db');
    assert.equal(openSessionStore(missing, log), null);
    assert.equal(existsSync(missing), false, 'no file is made');
    assert.equal(openSessionStore(signinDb(t, { sessions: false }), log), null);
    const garbage = join(tempFolder(t), 'garbage.db');
    writeFileSync(garbage, 'not a database, just some text that is long enough to be read as a header'.repeat(20));
    assert.equal(openSessionStore(garbage, log), null);
    assert.deepEqual(lines.map(([level]) => level), ['error', 'error', 'error', 'error']);
    assert.ok(lines.every(([, msg]) => /answer 503/.test(msg)));

    lines.length = 0;
    assert.notEqual(openSessionStore(signinDb(t), log), null);
    assert.equal(lines.length, 0);
    const rollback = signinDb(t, { wal: false });
    assert.notEqual(openSessionStore(rollback, log), null);
    assert.deepEqual(lines.map(([level, msg]) => [level, msg]), [['warn', 'the database is not in WAL mode']]);
    assert.equal((lines[0]![2] as Record<string, unknown>)['journalMode'], 'delete');
});
