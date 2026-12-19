// The session store (src/signin/store.ts) on a database file of this release: start, check with renewal, keep, end,
// the bridge for old cookies, the cap, the clean-up, and what another program holding the lock does to it.
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { BRIDGE_UNTIL_KEY, displayName, MAX_LIVE_PER_USER, newToken, sessionId } from '../src/signin/rules.ts';
import { createSessionStore, isBusy, LateStart, openSessionStore, scheduleCleanUp, type BridgeInput } from '../src/signin/store.ts';
import { tempFolder } from './db-helpers.ts';
import { addSession, ALEX, clock, DAY, HOUR, holdLock, KIM, nodeState, NOW, open, SAM, sessions, signinDb, write } from './signin-helpers.ts';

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
    assert.deepEqual(Object.keys(checked!), ['sid', 'userId', 'username', 'name', 'role', 'createdAt', 'persistent', 'csrf']);
    assert.deepEqual({ ...checked, csrf: '' }, {
        sid: sessionId(token), userId: 1, username: 'alex', name: 'Alex Admin', role: 'Admin', createdAt: ALEX.createdAt, persistent: false, csrf: '',
    });
    assert.match(checked!.csrf, /^[A-Za-z0-9_-]{43}$/);

    // An account without stamp and without a name: the stamp is '', the name is the username, the date as stored
    const sams = store.start({ userId: SAM.id, username: 'sam', persistent: true, replaces: [] })!;
    assert.equal(row(file, sams)!.Stamp, '');
    assert.equal(row(file, sams)!.ExpiresAt, NOW + 30 * DAY);
    assert.deepEqual({ ...store.check(sams), csrf: '', sid: '' },
        { sid: '', userId: 2, username: 'sam', name: 'sam', role: 'Staff', createdAt: SAM.createdAt, persistent: true, csrf: '' });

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

test('end is idempotent and keeps the first end', (t) => {
    const { file, store, time } = setUp(t);
    const token = store.start({ userId: 1, username: 'alex', persistent: false, replaces: [] })!;
    assert.equal(store.end([]), 0);
    assert.equal(store.end([token, token, newToken()]), 1);
    time.add(HOUR);
    assert.equal(store.end([token]), 0);
    assert.equal(row(file, token)!.EndedAt, NOW);
});

const ticket = (over: Partial<BridgeInput> = {}): BridgeInput => ({
    token: 'b'.repeat(43), userId: 1, username: 'alex', stamp: 'S1', persistent: false, issued: NOW - HOUR, expires: NOW + 7 * HOUR, ...over,
});

test('the bridge swaps an old sign-in for one session, once, and records its first use once', (t) => {
    const { file, store, time } = setUp(t);
    const signedIn = store.bridge(ticket());
    assert.deepEqual({ ...signedIn, csrf: '' }, {
        sid: sessionId('b'.repeat(43)), userId: 1, username: 'alex', name: 'Alex Admin', role: 'Admin', createdAt: ALEX.createdAt,
        persistent: false, csrf: '',
    });
    assert.deepEqual({ ...row(file, 'b'.repeat(43)) }, {
        Id: sessionId('b'.repeat(43)), UserId: 1, UserCreatedAt: ALEX.createdAt, Stamp: 'S1', Persistent: 0, CreatedAt: NOW,
        ExpiresAt: NOW + 7 * HOUR, RenewedAt: NOW - HOUR, EndedAt: null, Bridged: 1,
    });
    assert.deepEqual(nodeState(file), { [BRIDGE_UNTIL_KEY]: String(NOW) });

    // Another connection (another tab, a lost answer): the same row, not a second one
    time.add(MIN);
    const again = createSessionStore(file, { now: time.now }).bridge(ticket());
    assert.equal(again!.sid, signedIn!.sid);
    assert.equal(sessions(file).length, 1);

    // A second old cookie later does not move the first use
    time.add(HOUR);
    assert.notEqual(store.bridge(ticket({ token: 'c'.repeat(43), issued: NOW - 2 * HOUR, expires: NOW + 6 * HOUR })), null);
    assert.deepEqual(nodeState(file), { [BRIDGE_UNTIL_KEY]: String(NOW) });

    // Ended: refused, and never made again
    store.end(['b'.repeat(43)]);
    assert.equal(store.bridge(ticket()), null);
    assert.equal(sessions(file, "Id = '" + sessionId('b'.repeat(43)) + "'").length, 1);
    // A row of another account is not this one
    assert.equal(store.bridge(ticket({ token: 'c'.repeat(43), userId: 2, username: 'sam', stamp: null })), null);
});

test('the bridge renews at once when the old cookie was due, as the old cookie would have been', (t) => {
    const { file, store } = setUp(t);
    assert.notEqual(store.bridge(ticket({ issued: NOW - 5 * HOUR, expires: NOW + 3 * HOUR })), null);
    assert.deepEqual([row(file, 'b'.repeat(43))!.RenewedAt, row(file, 'b'.repeat(43))!.ExpiresAt], [NOW, NOW + 8 * HOUR]);
    assert.notEqual(store.bridge(ticket({ token: 'd'.repeat(43), persistent: true, issued: NOW - 30 * MIN, expires: NOW + 30 * DAY - 30 * MIN })), null);
    assert.deepEqual([row(file, 'd'.repeat(43))!.RenewedAt, row(file, 'd'.repeat(43))!.ExpiresAt, row(file, 'd'.repeat(43))!.Persistent],
        [NOW - 30 * MIN, NOW + 30 * DAY - 30 * MIN, 1]);
});

test('the bridge refuses another account, another stamp and a ticket beyond its bounds', (t) => {
    const { file, store, time } = setUp(t);
    const refused: [string, Partial<BridgeInput>][] = [
        ['another username', { username: 'Alex' }],
        ['a missing account', { userId: 99 }],
        ['a suspended account', { userId: KIM.id, username: 'kim', stamp: 'K1' }],
        ['another stamp', { stamp: 'S0' }],
        ['no stamp for an account with one', { stamp: null }],
        ['an empty stamp for an account with one', { stamp: '' }],
        ['a far expiry', { expires: NOW - HOUR + 8 * HOUR + MIN + 1 }],
        ['a session ticket as long as a lasting one', { expires: NOW + 29 * DAY }],
        ['an issue in the future', { issued: NOW + MIN + 1, expires: NOW + 8 * HOUR }],
        ['an expired ticket', { issued: NOW - 8 * HOUR, expires: NOW }],
    ];
    for (const [why, over] of refused) assert.equal(store.bridge(ticket(over)), null, why);
    assert.deepEqual(sessions(file), []);
    assert.deepEqual(nodeState(file), {});

    // An account without stamp: no stamp and the empty one are the same
    assert.notEqual(store.bridge(ticket({ token: 'n'.repeat(43), userId: 2, username: 'sam', stamp: null })), null);
    assert.notEqual(store.bridge(ticket({ token: 'm'.repeat(43), userId: 2, username: 'sam', stamp: '' })), null);

    // Issued after the bridge's first use (plus a minute): refused, so the bridge closes itself
    time.set(NOW + 2 * DAY);
    assert.equal(store.bridge(ticket({ token: 'o'.repeat(43), persistent: true, issued: NOW + MIN + 1, expires: NOW + 20 * DAY })), null);
    assert.notEqual(store.bridge(ticket({ token: 'p'.repeat(43), persistent: true, issued: NOW + MIN, expires: NOW + 20 * DAY })), null);
});

test('the window of the bridge starts at the first sign-in under this release, so a ticket issued later is refused', (t) => {
    const { file, store, time } = setUp(t);
    // Nothing signed in or bridged yet (step 5b, while the .NET app still issues old cookies): the window stays open
    assert.equal(store.check(newToken()), null);
    assert.equal(store.keep(newToken(), 'S1'), false);
    assert.equal(store.end([newToken()]), 0);
    assert.equal(store.start({ userId: 1, username: 'Alex', persistent: false, replaces: [] }), null);
    store.cleanUp();
    assert.deepEqual(nodeState(file), {});

    assert.notEqual(store.start({ userId: 1, username: 'alex', persistent: false, replaces: [] }), null);
    assert.deepEqual(nodeState(file), { [BRIDGE_UNTIL_KEY]: String(NOW) });
    time.set(NOW + DAY);
    assert.notEqual(store.start({ userId: 2, username: 'sam', persistent: false, replaces: [] }), null);
    assert.deepEqual(nodeState(file), { [BRIDGE_UNTIL_KEY]: String(NOW) }, 'a later sign-in does not move it');

    // An old cookie issued before the first sign-in is still swapped; one issued after it is refused
    time.set(NOW + 2 * DAY);
    assert.notEqual(store.bridge(ticket({ persistent: true, issued: NOW - HOUR, expires: NOW + 29 * DAY })), null);
    assert.equal(store.bridge(ticket({ token: 'c'.repeat(43), persistent: true, issued: NOW + 2 * DAY, expires: NOW + 32 * DAY })), null);
    // A ticket forged with stolen keys a month later, issued "now": refused, and no row is made for it
    time.set(NOW + 31 * DAY);
    const forged = ticket({ token: 'f'.repeat(43), persistent: true, issued: NOW + 31 * DAY, expires: NOW + 61 * DAY });
    assert.equal(store.bridge(forged), null);
    assert.equal(row(file, 'f'.repeat(43)), undefined);
    assert.deepEqual(nodeState(file), { [BRIDGE_UNTIL_KEY]: String(NOW) });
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

    // A bridged sign-in renewed long ago is never the one its own insert ends
    assert.notEqual(store.bridge(ticket({ persistent: true, issued: NOW - 20 * DAY, expires: NOW + 10 * DAY })), null);
    assert.equal(row(file, 'b'.repeat(43))!.EndedAt, null);
    assert.equal(sessions(file, `UserId = 1 AND EndedAt IS NULL AND ExpiresAt > ${NOW}`).length, MAX_LIVE_PER_USER);
});

test('deleting an account deletes its sign-ins (foreign keys on, as EF deletes)', (t) => {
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
    for (let i = 0; i < 200 && sessions(file).length > 0; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(sessions(file), []);
    assert.deepEqual(lines[0], { level: 'info', msg: 'sessions cleaned up', fields: { event: 'sessions-cleaned', deleted: 1, batches: 1 } });
});

test('while another program holds the write lock, a check counts without renewing and the clean-up waits', (t) => {
    const { file, store } = setUp(t);
    const token = store.start({ userId: 1, username: 'alex', persistent: false, replaces: [] })!;
    addSession(file, { Id: 'old', UserId: 1, EndedAt: NOW - 2 * DAY });
    const other = open(file);
    other.prepare('BEGIN IMMEDIATE').run();
    try {
        const late = createSessionStore(file, { now: () => NOW + 5 * HOUR });
        const began = performance.now();
        assert.notEqual(late.check(token), null);
        const took = performance.now() - began;
        assert.ok(took >= 40 && took < 1_000, `the check took ${took} ms`);
        assert.equal(late.cleanUp().busy, true);
    } finally {
        other.prepare('ROLLBACK').run();
        other.close();
    }
    assert.equal(row(file, token)!.RenewedAt, NOW);
    assert.equal(sessions(file, "Id = 'old'").length, 1);
});

test('while another program holds the write lock, start, end, keep and bridge give up after the 2 s busy timeout and write nothing', (t) => {
    const { file, store } = setUp(t);
    const token = store.start({ userId: 1, username: 'alex', persistent: false, replaces: [] })!;
    const other = open(file);
    other.prepare('BEGIN IMMEDIATE').run();
    try {
        const writes: [string, () => unknown][] = [
            ['start', () => store.start({ userId: 1, username: 'alex', persistent: false, replaces: [token] })],
            ['end', () => store.end([token])],
            ['keep', () => store.keep(token, 'S1')],
            ['bridge', () => store.bridge(ticket({ token: 'k'.repeat(43) }))],
        ];
        for (const [name, write] of writes) {
            const began = performance.now();
            assert.throws(write, (error) => isBusy(error), name);
            const took = performance.now() - began;
            assert.ok(took >= 1_500 && took < 3_000, `${name} took ${took} ms`);
        }
    } finally {
        other.prepare('ROLLBACK').run();
        other.close();
    }
    assert.deepEqual(sessions(file).map((r) => [r.Id, r.EndedAt]), [[sessionId(token), null]]);
});

// The .NET app waits 3 s for start (NodeSessions.cs): a sign-in that commits later would go unseen, its login push not
test('a start that got the lock only after its deadline commits nothing and queues no login notice', async (t) => {
    const { file, store } = setUp(t);
    const notices = (): number => Number(open(file).prepare('SELECT count(*) AS n FROM Notifications').get()!['n']);
    // The lock is held 1 s (the busy timeout is 2 s): the start gets it, but after the deadline 200 ms from now
    const { gone } = await holdLock(file, 1_000);
    const began = performance.now();
    assert.throws(() => store.start({ userId: 1, username: 'alex', persistent: false, replaces: [], login: true }, began + 200),
        (error) => error instanceof LateStart);
    assert.ok(performance.now() - began >= 200, `the start gave up after ${performance.now() - began} ms`);
    await gone;
    assert.deepEqual([sessions(file).length, notices()], [0, 0]);
    // Within its deadline the same start commits, with its notice
    assert.notEqual(store.start({ userId: 1, username: 'alex', persistent: false, replaces: [], login: true }, performance.now() + 60_000), null);
    assert.deepEqual([sessions(file).length, notices()], [1, 1]);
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
