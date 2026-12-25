// The first run (src/front/first-run.ts, #65 step 12): without an account every request goes to the setup page, but for
// what that page and the service worker need. The paths are those of the .NET server's recorded front door.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkFirstRun } from '../src/front/first-run.ts';
import { call, parts, route, seen, signIn } from './front-call-helpers.ts';
import { SAM, signinDb, write } from './signin-helpers.ts';

const TO_SETUP = { status: 302, location: '/Auth/Setup', body: '' };
const LEFT_ALONE = ['/Auth/Setup', '/auth/setup/', '/Auth/SetupX', '/%41uth/Setup', '/css/site.css', '/CSS/x', '/cssx', '/js/site.js', '/lib/a.js', '/library', '/i18n/de.js', '/fonts/Inter-latin.woff2', '/a/b.ico',
    '/a.ICO', '/manifest.webmanifest', '/Terminal.webmanifest', '/Offline', '/offline', '/health', '/Health', '/ca.crt', '/ca.pem', '/CA.crt', '/ca-new.crt'];
const SENT_ON = ['/', '/Reports', '/Public', '/Auth/Login', '/Auth/Setu', '/x/Auth/Setup', '/i18n', '/i18nx', '/fonts', '/fontsx', '/Offline/', '/health/', '/manifest.webmanifest/', '/Error', '/api/local/status',
    '/api/v1/consumables', '/language/de', '/UserGuide', '/nope', '/internal/health', '/.well-known/acme-challenge/x', '/x.icon', '/x/css', '/ico', '/ca.crt/', '/ca.crtx', '/ca.crt/x', '/ca', '/x/ca.crt', '/ca-new.pem', '/ca-new.crt/'];

test('without an account every path but those of the setup goes to the setup page, whatever the method', async (t) => {
    const file = signinDb(t);
    write(file, ['DELETE FROM Users']);
    const p = parts(file);
    for (const path of SENT_ON) assert.deepEqual(await seen(await checkFirstRun(call({ path }), p)), TO_SETUP, path);
    for (const path of LEFT_ALONE) assert.equal(await checkFirstRun(call({ path }), p), null, path);
    for (const method of ['POST', 'PUT', 'OPTIONS']) assert.deepEqual(await seen(await checkFirstRun(call({ path: '/Auth/Login', method }), p)), TO_SETUP, method);
    assert.deepEqual(await seen(await checkFirstRun(call({ match: route('POST /api/v1/consumables/{id:int}/consume') }), p)), TO_SETUP);
});

test('with an account every path goes on; the answer is never kept', async (t) => {
    const file = signinDb(t);
    const p = parts(file);
    const ask = async (): Promise<unknown> => seen(await checkFirstRun(call({ path: '/Reports' }), p));
    for (const path of [...SENT_ON, ...LEFT_ALONE]) assert.equal(await checkFirstRun(call({ path }), p), null, path);
    signIn(file, SAM);
    // A restored backup without an account, then the setup
    write(file, ['DELETE FROM Users WHERE Id <> ?', SAM.id]);
    assert.equal(await ask(), null);
    write(file, ['DELETE FROM Users']);
    assert.deepEqual(await ask(), TO_SETUP);
    write(file, ["INSERT INTO Users (Id, Username, PasswordHash, Role, IsActive, CreatedAt) VALUES (9, 'new', 'x', 0, 1, '2026-01-02 03:04:05')"]);
    assert.equal(await ask(), null);
});

test('when the database cannot tell, nothing passes but what the setup needs', async () => {
    assert.equal((await checkFirstRun(call({ path: '/Reports' }), parts(null)))?.status, 503);
    assert.equal(await checkFirstRun(call({ path: '/css/site.css' }), parts(null)), null);
    const broken = parts(null, { db: { read: () => { throw new Error('disk I/O error'); } } as never });
    assert.throws(() => checkFirstRun(call({ path: '/Reports' }), broken), /disk I\/O error/);
});
