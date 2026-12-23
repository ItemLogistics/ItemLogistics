// The routes that moved first (#65 step 3): the translation files, the language switch and the two app manifests, as their
// .NET handlers answered them (tests/fixtures/moved-routes.json, recorded before they were deleted), in every odd spelling
// of the address, with the language of the browser and of the cookie, not signed in, as an admin and as a viewer. The
// status, the headers a browser acts on and the SHA-256 of the body. The German translation file changes with every text:
// it is <texts de> when it has the version the pages link (the first 12 hex characters of the SHA-256 of its JSON), as a
// browser would keep an old one for a year. On the fresh app of run-fresh.sh. RECORD_MOVED=1 tests/contract/run-fresh.sh
// records the answers to the same requests again: needed only when a manifest text or a header is meant to change.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { USERS } from '../lib/fixtures.mjs';
import { signIn } from '../lib/identities.mjs';

const { BASE_URL: base, DATA_DIR: data } = process.env;
const RECORDED = new URL('../../fixtures/moved-routes.json', import.meta.url);
const recorded = JSON.parse(readFileSync(RECORDED, 'utf8'));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
// The name of the server is recorded (tests/node-host reads the file too) and not compared: only .NET sends it
const names = list => list.filter(n => n !== 'server');

const jars = {};
test.before(async () => {
    // The viewer: the admin's row (so its password) under another name and role
    const db = new DatabaseSync(join(data, 'inventory-dev.db'), { timeout: 5000 });
    try {
        const { Id: _, ...admin } = db.prepare('SELECT * FROM Users WHERE Username = ?').get(USERS.admin.username);
        const viewer = { ...admin, Username: USERS.viewer.username, Email: null, Role: USERS.viewer.role };
        const columns = Object.keys(viewer);
        db.prepare(`INSERT INTO Users (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...Object.values(viewer));
    } finally {
        db.close();
    }
    for (const who of ['admin', 'viewer']) jars[who] = await signIn(base, USERS[who].username);
});

test('the translation files, the language switch and the manifests answer as recorded from the .NET handlers', async () => {
    const page = await (await fetch(`${base}/Terminal`, { headers: { 'Accept-Language': 'de', Cookie: jars.admin.header } })).text();
    const version = page.match(/src="\/i18n\/de\.js\?v=([0-9a-f]{12})"/)?.[1];
    assert.ok(version, 'the Terminal links the German texts');
    assert.ok(Object.keys(recorded).length >= 130);
    const answers = {};
    for (const key of Object.keys(recorded)) {
        const [, path, identity, headers] = key.match(/^(\S+) (\w+) (\{.*\})$/);
        const cookie = jars[identity] ? { Cookie: jars[identity].header } : {};
        const res = await fetch(base + path, { headers: { ...JSON.parse(headers), ...cookie }, redirect: 'manual' });
        const bytes = Buffer.from(await res.arrayBuffer());
        const texts = res.status === 200 && res.headers.get('content-type')?.startsWith('text/javascript')
            && sha256(bytes.toString().match(/^window\.I18N = (\{.*\});$/s)?.[1] ?? '').slice(0, 12) === version;
        answers[key] = {
            status: res.status, contentType: res.headers.get('content-type'), length: texts ? '<texts>' : res.headers.get('content-length'),
            cacheControl: res.headers.get('cache-control'), vary: res.headers.get('vary'), location: res.headers.get('location'),
            setCookie: res.headers.getSetCookie(), body: texts ? 'window.I18N = <texts de>;' : sha256(bytes),
            names: [...res.headers.keys()].filter(n => !['date', 'connection', 'keep-alive'].includes(n)).sort(),
        };
    }
    if (process.env.RECORD_MOVED) {
        writeFileSync(RECORDED, `{\n${Object.entries(answers).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n}\n`);
        return;
    }
    for (const [key, want] of Object.entries(recorded))
        assert.deepEqual({ ...answers[key], names: names(answers[key].names) }, { ...want, names: names(want.names) }, key);
});

// A Viewer would lose the Terminal shortcut
test('a client cannot pass roles on', async () => {
    const res = await fetch(`${base}/manifest.webmanifest`, { headers: { 'X-Internal-Roles': 'Viewer' } });
    assert.ok((await res.json()).shortcuts.some(s => s.url === '/Terminal'), 'not signed in: the Terminal is there');
});
