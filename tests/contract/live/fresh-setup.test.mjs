// The first-run setup page on a fresh database (#65 step 8j), first in run-fresh.sh, whose later files sign in as the
// admin this one makes:
//   - a page open to everybody sends to it while there is no account
//   - its time zones are those of server/data/zones.json, in that order
//   - after the setup with a zone, the app's pages carry the zone at once (the JSON block app-config.js reads, APP_TZ),
//     without a restart, and no internal header reaches the client
//   - a second setup: 302 to /, no sign-in, nothing changed
// The page itself and its refusals: expected/first-run.json (first-admin.mjs) and server/test/signin-setup.test.ts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dbFile, openAppDb } from '../lib/app-db.mjs';
import { PASSWORD, USERS } from '../lib/fixtures.mjs';
import { Jar, afToken, send } from '../lib/http.mjs';

const { BASE_URL: base, DATA_DIR: data } = process.env;
const ZONES = new URL('../../../server/data/zones.json', import.meta.url);

const decode = text => text.replace(/&#x([0-9a-f]+);|&#(\d+);/gi, (_, hex, dec) => String.fromCodePoint(hex ? parseInt(hex, 16) : Number(dec)))
    .replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
const appTz = html => JSON.parse(html.match(/<script type="application\/json" id="app-config">([^<]*)<\/script>/)?.[1] ?? 'null')?.tz;
const count = sql => {
    const db = openAppDb(dbFile(data), { readOnly: true });
    try { return db.prepare(sql).get().n; } finally { db.close(); }
};

test('the setup page offers the app\'s zones, and the zone it stores counts at once', async () => {
    for (const path of ['/Auth/Login', '/Public']) {
        const sent = await send(base, { path, jar: new Jar() });
        assert.deepEqual([sent.status, sent.headers.get('location')], [302, '/Auth/Setup'], path);
    }

    const jar = new Jar();
    const page = await send(base, { path: '/Auth/Setup', jar });
    assert.equal(page.status, 200);
    assert.equal(appTz(page.text), '', 'no zone before the setup');
    const zones = JSON.parse(readFileSync(ZONES, 'utf8')).map(({ id, display }) => ({ id, display })); // de: the names of a German page
    assert.ok(zones.length > 100, `${zones.length} zones in zones.json`);
    const options = [...page.text.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)<\/option>/g)].map(([, id, display]) => ({ id: decode(id), display: decode(display) }));
    assert.deepEqual(options[0], { id: '', display: "Use each viewer's device time zone" });
    assert.deepEqual(options.slice(1), zones, 'the options are zones.json, in its order');
    const zone = zones.find(z => z.id === 'Pacific/Chatham') ?? zones.at(-1);

    const res = await send(base, {
        method: 'POST', path: '/Auth/Setup', jar, form: {
            'Input.Username': USERS.admin.username, 'Input.Password': PASSWORD, 'Input.ConfirmPassword': PASSWORD, 'Input.TimeZoneId': zone.id,
            __RequestVerificationToken: afToken(page.text),
        },
    });
    assert.deepEqual([res.status, res.headers.get('location')], [302, '/']);
    assert.ok(jar.cookies.has('inv_session'), 'signed in');
    assert.deepEqual([...res.headers.keys()].filter(h => h.startsWith('x-internal-')), [], 'no internal header reaches the client');
    // Every page has the zone just stored
    for (const path of ['/', '/Settings']) {
        const shown = await send(base, { path, jar });
        assert.equal(shown.status, 200, path);
        assert.equal(appTz(shown.text), zone.id, `${path} shows the zone without a restart`);
    }

    const again = new Jar();
    const second = await send(base, { path: '/Auth/Setup', jar: again });
    assert.deepEqual([second.status, second.headers.get('location')], [302, '/']);
    const post = await send(base, {
        method: 'POST', path: '/Auth/Setup', jar: again, form: {
            'Input.Username': 'second-admin', 'Input.Password': PASSWORD, 'Input.ConfirmPassword': PASSWORD, 'Input.TimeZoneId': zones[0].id,
            __RequestVerificationToken: afToken((await send(base, { path: '/Auth/Login', jar: again })).text),
        },
    });
    assert.deepEqual([post.status, post.headers.get('location'), post.headers.getSetCookie().filter(c => c.startsWith('inv_session='))], [302, '/', []]);
    assert.deepEqual([count('SELECT count(*) AS n FROM Users'), count("SELECT count(*) AS n FROM AppSettings WHERE Key = 'general.timezone' AND Value = '"
        + zone.id.replaceAll("'", "''") + "'")], [1, 1]);
});
