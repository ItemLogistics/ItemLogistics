// The offline page (#65 step 8f) against what the contract test recorded: its whole fingerprint with its six texts in every
// language; it is the same for everyone, from memory, with no context, no database and no headers of its own.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { LANGUAGES } from '../src/modules/texts/catalog.ts';
import { offlinePage } from '../src/pages/offline.ts';
import { ownHeaders } from './contract-records.ts';
import { fingerprintLib, texts, type FingerprintRecord } from './pages-helpers.ts';

const EXPECTED = new URL('../../tests/contract/expected/', import.meta.url);
const records = JSON.parse(readFileSync(new URL('fingerprints.json', EXPECTED), 'utf8')) as Record<string, { fingerprint: FingerprintRecord }>;
const headers = JSON.parse(readFileSync(new URL('headers.json', EXPECTED), 'utf8')) as Record<string, { names: string[]; cacheControl: string | null }>;
const KEY = 'pages-test-'.padEnd(43, 'k');

test('the offline page equals the recorded whole page, with its six texts in every language', () => {
    const page = offlinePage(texts).toString();
    const shellOf = (key: string) => records[key]!.fingerprint.shell;
    assert.equal(fingerprintLib.fingerprint(page, { whole: true }).record.shell, shellOf('offline|anonymous|en'));
    assert.equal(shellOf('offline|admin|de'), shellOf('offline|anonymous|en'));
    assert.equal([...page.matchAll(/<main lang="([a-z]+)" hidden>/g)].map((m) => m[1]).join(), LANGUAGES.join());
    for (const text of ['Keine Verbindung', 'Die Verbindung ist wieder da.', 'Erneut versuchen', 'No connection', 'Open the start page'])
        assert.ok(page.includes(`>${text}<`), text);
    assert.ok(page.startsWith('<!DOCTYPE html>\n<html lang="en">'));
});

test('GET /Offline: the same page for everyone, without context, database or headers of its own', async () => {
    const app = createApp(KEY, texts, () => {});
    const page = offlinePage(texts).toString();
    for (const values of [{}, { [ROLES_HEADER]: 'Admin' }, { [CULTURE_HEADER]: 'de' }]) {
        const res = await app.request(new Request('http://node/Offline', { headers: { [KEY_HEADER]: KEY, ...values } }));
        assert.equal(res.status, 200);
        assert.deepEqual([...res.headers.keys()], ['content-type']);
        assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');
        assert.equal(await res.text(), page);
    }
    assert.deepEqual(ownHeaders(headers['offline|anonymous|en']!.names), ['content-type']);
    const head = await app.request(new Request('http://node/Offline', { method: 'HEAD', headers: { [KEY_HEADER]: KEY } }));
    assert.equal(head.status, 200);
});
