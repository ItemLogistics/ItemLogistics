// The antiforgery masks of the pages (signin/csrf.ts) against the .NET app's (SessionCsrf.cs): Node unmasks the masks
// .NET wrote (tests/fixtures/csrf-masks.json), and .NET's check, ported here, unmasks Node's. Each mask has 86
// characters and is new on every render; an anonymous visitor gets the inv_csrf cookie once per request.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
import { test } from 'node:test';
import { Hono } from 'hono';
import { CSRF_COOKIE, csrfCookie, decodeRaw, mask, requestRaw } from '../src/signin/csrf.ts';
import { csrfToken } from '../src/signin/rules.ts';
import { context } from './pages-helpers.ts';
import { layout } from '../src/pages/layout/index.ts';
import { html } from '../src/pages/html.ts';

const fixtures = JSON.parse(readFileSync(new URL('../../tests/fixtures/csrf-masks.json', import.meta.url), 'utf8')) as {
    signedIn: { session: string; afToken: string; logoutToken: string };
    anonymous: { cookie: string; token: string };
};

// SessionCsrf.IsValidAsync: Decode(token, 64), then pad XOR masked half equals the raw token, in constant time
function dotnetValid(token: string | undefined, raw: Buffer): boolean {
    if (token === undefined || token.length !== 86 || !/^[A-Za-z0-9_-]+$/.test(token)) return false;
    const masked = Buffer.from(token, 'base64url');
    if (masked.length !== 64) return false;
    const unmasked = Buffer.from(masked.subarray(32).map((b, i) => b ^ masked[i]!));
    return timingSafeEqual(unmasked, raw);
}

const unmask = (token: string): Buffer => {
    const masked = Buffer.from(token, 'base64url');
    return Buffer.from(masked.subarray(32).map((b, i) => b ^ masked[i]!));
};

test('Node unmasks the masks .NET wrote, signed in and anonymous', () => {
    const signedRaw = decodeRaw(csrfToken(fixtures.signedIn.session))!;
    assert.ok(signedRaw !== null);
    assert.deepEqual(unmask(fixtures.signedIn.afToken), signedRaw);
    assert.deepEqual(unmask(fixtures.signedIn.logoutToken), signedRaw);
    assert.deepEqual(unmask(fixtures.anonymous.token), decodeRaw(fixtures.anonymous.cookie));
});

test('.NET unmasks the masks Node writes; each has 86 characters and differs from the last', () => {
    const raw = decodeRaw(fixtures.anonymous.cookie)!;
    const first = mask(raw), second = mask(raw);
    assert.equal(first.length, 86);
    assert.equal(second.length, 86);
    assert.notEqual(first, second);
    assert.ok(dotnetValid(first, raw));
    assert.ok(dotnetValid(second, raw));
    assert.ok(!dotnetValid(first, decodeRaw(csrfToken(fixtures.signedIn.session))!));
    assert.throws(() => mask(raw.subarray(1)), RangeError);
});

test('a raw token is exactly 32 bytes in 43 characters of base64url', () => {
    assert.equal(decodeRaw(fixtures.anonymous.cookie)?.length, 32);
    for (const bad of [undefined, null, '', fixtures.anonymous.cookie.slice(1), `${fixtures.anonymous.cookie}A`,
        fixtures.anonymous.cookie.replace(/.$/, '='), fixtures.anonymous.cookie.replace(/^./, '+')])
        assert.equal(decodeRaw(bad), null, String(bad));
});

test('a signed-in frame carries two different masks of the sign-in token', () => {
    const claim = csrfToken(fixtures.signedIn.session);
    const page = layout(context({ user: { csrf: claim }, roles: ['Viewer'] }), { title: 'X', active: null, body: html`` }).toString();
    const af = page.match(/id="af-token" value="([^"]*)"/)?.[1];
    const field = page.match(/name="__RequestVerificationToken" type="hidden" value="([^"]*)"/)?.[1];
    assert.ok(af !== undefined && field !== undefined);
    assert.notEqual(af, field);
    assert.ok(dotnetValid(af, decodeRaw(claim)!));
    assert.ok(dotnetValid(field, decodeRaw(claim)!));
    // A sign-in without a usable claim gets empty tokens, as .NET's GetTokens (fail-closed)
    const none = layout(context({ user: { csrf: 'nope' } }), { title: 'X', active: null, body: html`` }).toString();
    assert.match(none, /id="af-token" value=""/);
    assert.match(none, /name="__RequestVerificationToken" type="hidden" value=""/);
});

test('an anonymous request keeps a valid cookie, else gets one new cookie for the whole request', async () => {
    const app = new Hono();
    app.get('/', (c) => {
        const https = c.req.query('https') === '1';
        const a = requestRaw(c, { https, user: null });
        const b = requestRaw(c, { https, user: null });
        assert.deepEqual(a, b);
        return c.text(a === null ? '' : a.toString('base64url'));
    });
    const kept = await app.request('/', { headers: { Cookie: `${CSRF_COOKIE}=${fixtures.anonymous.cookie}` } });
    assert.equal(await kept.text(), fixtures.anonymous.cookie);
    assert.equal(kept.headers.get('Set-Cookie'), null);
    for (const cookie of [undefined, `${CSRF_COOKIE}=short`]) {
        const res = await app.request('/?https=1', { headers: cookie === undefined ? {} : { Cookie: cookie } });
        const made = await res.text();
        assert.deepEqual(res.headers.getSetCookie(), [csrfCookie(Buffer.from(made, 'base64url'), true)]);
        assert.match(res.headers.getSetCookie()[0]!, new RegExp(`^${CSRF_COOKIE}=[A-Za-z0-9_-]{43}; path=/; secure; samesite=lax; httponly$`));
    }
    const plain = await app.request('/');
    assert.doesNotMatch(plain.headers.getSetCookie()[0]!, /secure/);
});

test('signed in, the token is the claim of the shell context, never the cookie', async () => {
    const app = new Hono();
    app.get('/', (c) => c.text(requestRaw(c, { https: false, user: { csrf: csrfToken(fixtures.signedIn.session) } })?.toString('base64url') ?? 'none'));
    const res = await app.request('/', { headers: { Cookie: `${CSRF_COOKIE}=${fixtures.anonymous.cookie}` } });
    assert.equal(await res.text(), csrfToken(fixtures.signedIn.session));
    assert.equal(res.headers.get('Set-Cookie'), null);
});
