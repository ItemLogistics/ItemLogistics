// The helpers the case files use to build their lists (lib/cases.mjs). Needs no server:
// node --test tests/contract/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { expand, refusedBy, withoutCsrf, wrongCsrf } from './lib/cases.mjs';

test('refusedBy keeps the order of the identities', () => {
    assert.deepEqual(refusedBy(['admin']), ['anonymous', 'manager', 'viewer', 'staff', 'apikey', 'tray']);
    assert.deepEqual(refusedBy(['tray', 'admin', 'manager', 'viewer', 'staff']), ['anonymous', 'apikey']);
});

test('withoutCsrf adds the request without token right after it, for the signed-in identities only', () => {
    const post = { name: 'p', method: 'POST', path: '/api/x', json: {} };
    const get = { name: 'g', path: '/api/x' };
    const apikeyOnly = { name: 'k', method: 'POST', path: '/api/v1/x', identities: ['apikey'] };
    const some = { name: 's', method: 'DELETE', path: '/api/x/1', identities: ['tray', 'staff', 'admin'] };
    assert.deepEqual(withoutCsrf([get, post, apikeyOnly, some]), [
        get,
        post,
        { ...post, name: 'p-no-csrf', identities: ['admin', 'manager', 'viewer', 'staff'], csrf: false },
        apikeyOnly,
        some,
        { ...some, name: 's-no-csrf', identities: ['staff', 'admin'], csrf: false },
    ]);
    // The keys follow the order of the identities, not the order in the case.
    assert.deepEqual(expand({ ...some, name: 's-no-csrf', identities: ['staff', 'admin'], csrf: false }).map(k => k.key),
        ['s-no-csrf|admin|de', 's-no-csrf|admin|en', 's-no-csrf|staff|de', 's-no-csrf|staff|en']);
});

test('withoutCsrf sends to the identities in noCsrfAs instead, and leaves cases without token as they are', () => {
    const refused = { name: 'r', method: 'POST', path: '/Settings?handler=X', identities: ['anonymous', 'viewer'], noCsrfAs: ['staff', 'admin'] };
    const { noCsrfAs: _, ...sent } = refused;
    const bare = { name: 'b', method: 'POST', path: '/Auth/Login', identities: ['anonymous'], csrf: false };
    assert.deepEqual(withoutCsrf([refused, bare]), [
        sent,
        { ...sent, name: 'r-no-csrf', identities: ['admin', 'staff'], csrf: false },
        bare,
    ]);
});

test('wrongCsrf sends the request again with the token of another sign-in, never the case\'s own', () => {
    const post = { name: 'p', method: 'POST', path: '/api/x', json: {}, identities: ['admin', 'staff'] };
    assert.deepEqual(wrongCsrf(post, 'viewer'), { ...post, name: 'p-wrong-csrf', tokenOf: 'viewer' });
    assert.throws(() => wrongCsrf(post, 'staff'), /not that of another sign-in/);
    assert.throws(() => wrongCsrf(post, 'apikey'), /not that of another sign-in/);
    assert.throws(() => wrongCsrf({ ...post, identities: undefined }, 'viewer'), /not that of another sign-in/);
});
