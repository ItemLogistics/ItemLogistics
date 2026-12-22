// The settings of HTTPS and of the tunnels (hosting/settings.ts) on a database of this release, and the checks of the
// front that are not built yet: nothing passes them.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { openDb, run, runScript, type Db } from '../src/db/sqlite.ts';
import { matcher } from '../src/front/match.ts';
import type { FrontCall, FrontParts } from '../src/front/pipeline.ts';
import { checkToken } from '../src/front/token.ts';
import { checkVisitor } from '../src/front/visitor.ts';
import { HTTPS_OFF, httpsSettings, loadHttpsSettings, tunnelSettings } from '../src/hosting/settings.ts';
import { FORWARDED } from '../src/routes/forwarded.ts';
import { HOSTING } from '../src/routes/hosting.ts';
import { CURRENT_SQL, tempFolder } from './db-helpers.ts';

function current(t: TestContext, file = ':memory:'): Db {
    const db = openDb(file);
    runScript(db, readFileSync(CURRENT_SQL, 'utf8'));
    t.after(() => db.close());
    return db;
}
function set(db: Db, values: Record<string, string | null>): void {
    for (const [key, value] of Object.entries(values)) {
        run(db, 'DELETE FROM AppSettings WHERE Key = ?', key);
        run(db, 'INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, ?)', key, value, '2026-01-01 00:00:00');
    }
}

test('HTTPS: the defaults without rows and with NULL values, and every value', (t) => {
    const db = current(t);
    assert.deepEqual(httpsSettings(db), HTTPS_OFF);
    set(db, { 'https.enabled': null, 'https.mode': null, 'https.port': null, 'https.cert.password': null, 'https.domain': null,
        'https.letsencrypt.email': null, 'https.letsencrypt.tos': null });
    assert.deepEqual(httpsSettings(db), HTTPS_OFF);
    set(db, { 'https.enabled': 'true', 'https.mode': 'letsencrypt', 'https.port': '8443', 'https.cert.password': ' p ', 'https.domain': 'stock.example',
        'https.letsencrypt.email': 'a@stock.example', 'https.letsencrypt.tos': 'true' });
    assert.deepEqual(httpsSettings(db), { enabled: true, mode: 'letsencrypt', port: 8443, certPassword: ' p ', domain: 'stock.example',
        letsencrypt: { email: 'a@stock.example', tos: true } });
});

test('HTTPS: only "true" is on; a port that is none is 443', (t) => {
    const db = current(t);
    for (const value of ['True', '1', ' true', '', 'false']) {
        set(db, { 'https.enabled': value, 'https.letsencrypt.tos': value });
        assert.deepEqual(httpsSettings(db), HTTPS_OFF, value);
    }
    for (const [value, port] of [['1', 1], [' 444 ', 444], ['65535', 65_535], ['', 443], ['x', 443], ['443.0', 443], ['0', 443], ['-1', 443], ['65536', 443],
        ['99999999999', 443]] as const) {
        set(db, { 'https.port': value });
        assert.equal(httpsSettings(db).port, port, value);
    }
});

test('tunnels: none without rows; each kind of the automatic start, and no other', (t) => {
    const db = current(t);
    assert.deepEqual(tunnelSettings(db), { autostart: null, token: null, url: null, localtunnelSubdomain: null, serveoSubdomain: null });
    set(db, { 'tunnel.token': 'tok', 'tunnel.url': 'https://a.example', 'tunnel.lt.subdomain': 'lt', 'tunnel.serveo.subdomain': 'so' });
    for (const kind of ['quick', 'named', 'localtunnel', 'serveo']) {
        set(db, { 'tunnel.autostart': kind });
        assert.deepEqual(tunnelSettings(db), { autostart: kind, token: 'tok', url: 'https://a.example', localtunnelSubdomain: 'lt', serveoSubdomain: 'so' });
    }
    for (const value of ['', 'none', 'Quick', null]) {
        set(db, { 'tunnel.autostart': value });
        assert.equal(tunnelSettings(db).autostart, null, String(value));
    }
});

test('the start reads the file; one that cannot be read turns HTTPS off with one warning', (t) => {
    const dir = tempFolder(t);
    const lines: string[] = [];
    const log = (level: string, msg: string): void => void lines.push(`${level} ${msg}`);
    const file = join(dir, 'inventory.db');
    set(current(t, file), { 'https.enabled': 'true', 'https.port': '444' });
    assert.deepEqual(loadHttpsSettings(file, log), { ...HTTPS_OFF, enabled: true, port: 444 });
    assert.deepEqual(lines, []);
    writeFileSync(join(dir, 'broken.db'), 'no database'.repeat(100));
    for (const name of ['broken.db', 'missing.db']) {
        lines.length = 0;
        assert.deepEqual(loadHttpsSettings(join(dir, name), log), HTTPS_OFF);
        assert.deepEqual(lines, ['warn the HTTPS settings cannot be read: HTTPS is off'], name);
    }
});

test('what the front does not have yet lets nothing through', async () => {
    const match = matcher([...FORWARDED, ...HOSTING]);
    assert.deepEqual(match('GET', '/'), { kind: 'none' });
    for (const step of [checkVisitor, checkToken])
        assert.equal((await step({} as FrontCall, {} as FrontParts))?.status, 503);
});
