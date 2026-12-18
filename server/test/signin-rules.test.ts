// The rules of a sign-in kept in the database (src/signin/rules.ts) on the cases of tests/fixtures/signin-rules.json:
// the C# rule tests restated for rows of Sessions, the windows of the browser test rv-regression-age, the canonical
// form of Users.CreatedAt, the bounds of an old cookie's ticket, and fixed vectors of the derived values.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
    bridgeToken, canonDate, counts, csrfToken, isToken, lifeMs, newToken, renewDue, RENEW_SESSION_MS, RENEW_STAY_MS, SESSION_MS,
    sessionId, STAY_COOKIE_MS, STAY_MS, ticketAllowed, type SessionRow, type Ticket, type UserRow,
} from '../src/signin/rules.ts';

const HOUR = 3_600_000;

interface CountsCase {
    case: string;
    stay: boolean;
    hoursOld: number;
    row?: Partial<SessionRow> & { endedHoursAgo?: number; expiresInHours?: number };
    account?: Partial<UserRow> | null;
    expect: 'keep' | 'renew' | 'out';
}
interface TicketCase {
    case: string;
    persistent: boolean;
    issuedMs: number | null;
    expiresMs: number | null;
    bridgeUntilMs: number | null;
    allowed: boolean;
}
interface Fixture {
    now: string;
    account: UserRow;
    counts: CountsCase[];
    canonDate: { text: string; canon: string; case: string }[];
    tickets: TicketCase[];
    derive: {
        tokens: { token: string; sessionId: string; csrf: string }[];
        bridge: { oldCookie: string; token: string }[];
        notTokens: unknown[];
    };
}

const fixture = JSON.parse(readFileSync(new URL('../../tests/fixtures/signin-rules.json', import.meta.url), 'utf8')) as Fixture;
const now = Date.parse(fixture.now);

function rowOf(c: CountsCase): SessionRow {
    const renewed = Math.round(now - c.hoursOld * HOUR);
    const { endedHoursAgo, expiresInHours, ...row } = c.row ?? {};
    return {
        Id: 'x'.repeat(64), UserId: fixture.account.Id, UserCreatedAt: fixture.account.CreatedAt, Stamp: fixture.account.SecurityStamp ?? '',
        Persistent: c.stay ? 1 : 0, CreatedAt: renewed, RenewedAt: renewed,
        ExpiresAt: expiresInHours === undefined ? renewed + lifeMs(c.stay) : Math.round(now + expiresInHours * HOUR),
        EndedAt: endedHoursAgo === undefined ? null : Math.round(now - endedHoursAgo * HOUR), Bridged: 0,
        ...row,
    };
}

test('the fixture has the cases it should', () => {
    assert.ok(fixture.counts.length >= 55, `${fixture.counts.length} counts cases`);
    assert.equal(new Set(fixture.counts.map((c) => c.case)).size, fixture.counts.length, 'case names are unique');
    for (const expect of ['keep', 'renew', 'out']) assert.ok(fixture.counts.some((c) => c.expect === expect), expect);
});

test('the lifetimes are those of the C# SignInRules', () => {
    assert.equal(SESSION_MS, 8 * HOUR);
    assert.equal(RENEW_SESSION_MS, 4 * HOUR);
    assert.equal(STAY_MS, 30 * 24 * HOUR);
    assert.equal(RENEW_STAY_MS, HOUR);
    assert.equal(STAY_COOKIE_MS, 400 * 24 * HOUR);
});

for (const c of fixture.counts) {
    test(`counts: ${c.case}`, () => {
        const row = rowOf(c);
        const account = c.account === null ? undefined : { ...fixture.account, ...c.account };
        const counted = counts(row, account, now);
        const got = !counted ? 'out' : renewDue(row, now) ? 'renew' : 'keep';
        assert.equal(got, c.expect);
    });
}

test('canonDate: the shapes EF and .NET write become one, anything else stays as it is', () => {
    for (const c of fixture.canonDate) assert.equal(canonDate(c.text), c.canon, c.case);
    // Two texts of the same moment are equal only in canonical form
    assert.equal(canonDate('2026-03-01T08:30:00.25Z'), canonDate('2026-03-01 08:30:00.2500000'));
    assert.notEqual(canonDate('2026-03-01 08:30:00.25'), canonDate('2026-03-01 08:30:00.025'));
});

for (const c of fixture.tickets) {
    test(`ticket: ${c.case}`, () => {
        const ticket = {
            issued: c.issuedMs === null ? null : now + c.issuedMs,
            expires: c.expiresMs === null ? null : now + c.expiresMs,
            persistent: c.persistent,
        } as unknown as Ticket;
        assert.equal(ticketAllowed(ticket, c.bridgeUntilMs === null ? null : now + c.bridgeUntilMs, now), c.allowed);
    });
}

test('the row id and the CSRF token are derived from the token (fixed vectors)', () => {
    for (const v of fixture.derive.tokens) {
        assert.equal(isToken(v.token), true);
        assert.equal(sessionId(v.token), v.sessionId);
        assert.equal(csrfToken(v.token), v.csrf);
        assert.match(csrfToken(v.token), /^[A-Za-z0-9_-]{43}$/);
    }
});

test('the token of an old cookie is derived from its whole value (fixed vectors)', () => {
    for (const v of fixture.derive.bridge) {
        assert.equal(bridgeToken(v.oldCookie), v.token);
        assert.equal(isToken(v.token), true);
    }
    assert.notEqual(bridgeToken('a'), bridgeToken('a '));
});

test('only 43 base64url characters are a token', () => {
    for (const value of fixture.derive.notTokens) assert.equal(isToken(value), false, JSON.stringify(value));
    const tokens = new Set(Array.from({ length: 50 }, newToken));
    assert.equal(tokens.size, 50);
    for (const token of tokens) assert.equal(isToken(token), true);
});
