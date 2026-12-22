// The first-run setup page in Node (#65 step 8j), as processes: the app on a fresh database of its own, run by run.sh
// after the other files; Linux only.
//   - a page open to everybody sends to it while there is no account (FirstRunMiddleware stays in the app)
//   - its time zones are the list the app wrote to zones.json beside the database, in that order
//   - after the setup with a zone, the app's pages carry the zone at once (the JSON block app-config.js reads, APP_TZ),
//     without a restart: Node's answer has the app read it again (X-Internal-Reload), which never reaches the client
//   - a second setup: 302 to /, no sign-in, nothing changed
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Jar, afToken, send } from '../contract/lib/http.mjs';

const root = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const port = process.env.PORT ?? '7155';
const base = `http://127.0.0.1:${port}`;
const data = join(root, 'tests/e2e/.data', port);
const PASSWORD = 'Setup-Host-Only-42!';

function app(command, env = {}, ...rest) {
    const run = spawnSync(join(root, 'tests/e2e/app.sh'), [command, ...(command === 'start' ? [root, port, ...rest] : [port])],
        { env: { ...process.env, ...env }, encoding: 'utf8' });
    assert.equal(run.status, 0, `app.sh ${command}: ${run.stdout}${run.stderr}`);
}

const decode = text => text.replace(/&#x([0-9a-f]+);|&#(\d+);/gi, (_, hex, dec) => String.fromCodePoint(hex ? parseInt(hex, 16) : Number(dec)))
    .replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
const appTz = html => JSON.parse(html.match(/<script type="application\/json" id="app-config">([^<]*)<\/script>/)?.[1] ?? 'null')?.tz;
const count = sql => {
    const db = new DatabaseSync(join(data, 'inventory-dev.db'), { readOnly: true, timeout: 5000 });
    try { return db.prepare(sql).get().n; } finally { db.close(); }
};

test.after(() => app('stop'));

test('the setup page offers the app\'s zones, and the zone it stores counts at once', async () => {
    app('start', {}, 'fresh');
    for (const path of ['/Auth/Login', '/Public']) {
        const sent = await send(base, { path, jar: new Jar() });
        assert.deepEqual([sent.status, sent.headers.get('location')], [302, '/Auth/Setup'], path);
    }

    const jar = new Jar();
    const page = await send(base, { path: '/Auth/Setup', jar });
    assert.equal(page.status, 200);
    assert.equal(appTz(page.text), '', 'no zone before the setup');
    const zones = JSON.parse(readFileSync(join(data, 'zones.json'), 'utf8'));
    assert.ok(zones.length > 100, `${zones.length} zones in zones.json`);
    const options = [...page.text.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)<\/option>/g)].map(([, id, display]) => ({ id: decode(id), display: decode(display) }));
    assert.deepEqual(options[0], { id: '', display: "Use each viewer's device time zone" });
    assert.deepEqual(options.slice(1), zones, 'the options are zones.json, in its order');
    const zone = zones.find(z => z.id === 'Pacific/Chatham') ?? zones.at(-1);

    const res = await send(base, {
        method: 'POST', path: '/Auth/Setup', jar, form: {
            'Input.Username': 'setup-admin', 'Input.Password': PASSWORD, 'Input.ConfirmPassword': PASSWORD, 'Input.TimeZoneId': zone.id,
            __RequestVerificationToken: afToken(page.text),
        },
    });
    assert.deepEqual([res.status, res.headers.get('location')], [302, '/']);
    assert.ok(jar.cookies.has('inv_session'), 'signed in');
    assert.deepEqual([...res.headers.keys()].filter(h => h.startsWith('x-internal-')), [], 'no internal header reaches the client');
    // Node's page and a page .NET renders in Node's frame, both with the zone just stored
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
