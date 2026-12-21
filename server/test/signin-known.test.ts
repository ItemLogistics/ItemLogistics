// The known-browser cookie of #65 step 8h (signin/known.ts): its attributes, its MAC over account, day and nonce, its
// age, and that only the one spelling it was issued in counts (no second counter from one cookie written another way).
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { ensureSecret, firstKnown, KNOWN_COOKIE, knownCookie, knownNonce, readSecret, SECRET_KEY } from '../src/signin/known.ts';
import { open, signinDb, spellings } from './signin-helpers.ts';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 21, 12);
const secret = randomBytes(32);
const valueOf = (setCookie: string): string => setCookie.slice(`${KNOWN_COOKIE}=`.length, setCookie.indexOf(';'));

test('the cookie: day, nonce and MAC, HttpOnly, SameSite=Lax, path /Auth, 180 days, Secure only under HTTPS', () => {
    const plain = knownCookie(secret, 'alex', NOW, false);
    assert.match(plain, /^inv_known=20808\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}; max-age=15552000; path=\/Auth; samesite=lax; httponly$/);
    assert.match(knownCookie(secret, 'alex', NOW, true), /; path=\/Auth; secure; samesite=lax; httponly$/);
    const value = valueOf(plain);
    assert.equal(knownNonce(secret, value, 'alex', NOW), value.split('.')[1]);
});

test('it counts for its account, for 180 days, with the secret it was made with', () => {
    const value = valueOf(knownCookie(secret, 'alex', NOW, false));
    assert.equal(knownNonce(secret, value, 'Alex', NOW), null, 'the name compared exactly');
    assert.equal(knownNonce(secret, value, 'sam', NOW), null);
    assert.equal(knownNonce(randomBytes(32), value, 'alex', NOW), null, 'a restored database brings its own secret');
    assert.equal(knownNonce(null, value, 'alex', NOW), null);
    assert.notEqual(knownNonce(secret, value, 'alex', NOW + 180 * DAY), null);
    assert.equal(knownNonce(secret, value, 'alex', NOW + 181 * DAY), null);
    assert.equal(knownNonce(secret, value, 'alex', NOW - DAY), null, 'a day in the future');
    assert.equal(knownNonce(secret, undefined, 'alex', NOW), null);
});

test('two cookies for one account on one day differ, so each has its own counter', () => {
    const [a, b] = [valueOf(knownCookie(secret, 'alex', NOW, false)), valueOf(knownCookie(secret, 'alex', NOW, false))];
    assert.notEqual(a, b);
    assert.notEqual(knownNonce(secret, a, 'alex', NOW), knownNonce(secret, b, 'alex', NOW));
});

test('only the issued spelling counts: changed bits, junk characters, a leading zero are no cookie', () => {
    const value = valueOf(knownCookie(secret, 'alex', NOW, false));
    for (const other of spellings(value)) assert.equal(knownNonce(secret, other, 'alex', NOW), null, other);
    assert.equal(Buffer.from(spellings(value)[4]!.split('.')[2]!, 'base64url').equals(Buffer.from(value.split('.')[2]!, 'base64url')), true,
        'the changed character gives the same bytes');
});

test('the first inv_known of the header only, as sent', () => {
    assert.equal(firstKnown('a=1; inv_known=first; inv_known=second'), 'first');
    assert.equal(firstKnown(' inv_known = x ;b=2'), 'x');
    assert.equal(firstKnown('INV_KNOWN=x'), undefined);
    assert.equal(firstKnown(undefined), undefined);
    assert.equal(firstKnown('a=1'), undefined);
});

test('the secret: none at first, made once inside a write, then read back', (t) => {
    const file = signinDb(t);
    const db = open(file);
    try {
        assert.equal(readSecret(db), null);
        const made = ensureSecret(db);
        assert.equal(made.length, 32);
        assert.ok(ensureSecret(db).equals(made));
        assert.ok(readSecret(db)!.equals(made));
        db.prepare('UPDATE NodeState SET Value = ? WHERE Key = ?').run('short', SECRET_KEY);
        assert.equal(readSecret(db), null, 'a value that is no secret is none');
    } finally {
        db.close();
    }
});
