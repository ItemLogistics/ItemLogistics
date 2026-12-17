// The app manifests against the contract test's records of the .NET app (tests/contract/expected/static.json), for
// every identity and language there. The .NET app passes the language and the roles of a signed-in visitor on.

import test from 'node:test';
import assert from 'node:assert/strict';
import { CULTURE_HEADER, ROLES_HEADER } from '../src/app.ts';
import { terminalAllowed } from '../src/modules/app-manifest/manifest.ts';
import { contractRecords, forwarded } from './texts-helpers.ts';

// What the .NET app sends for each identity of the contract test: only a cookie sign-in has roles; the API key and the
// local API key (identity tray) are not a sign-in for the manifest.
const ROLES: Readonly<Record<string, string | undefined>> = {
    anonymous: undefined, admin: 'Admin', manager: 'Manager', staff: 'Staff', viewer: 'Viewer', apikey: undefined, tray: undefined,
};
const records = contractRecords('static');

test('every recorded manifest, member for member and in .NET order', async () => {
    const get = forwarded();
    const keys = Object.keys(records).filter((k) => /^(manifest|terminal-manifest)\|/.test(k));
    assert.equal(keys.length, 28);
    for (const key of keys) {
        const [name, identity, lang] = key.split('|') as [string, string, string];
        const roles = ROLES[identity];
        assert.ok(identity in ROLES, identity);
        const headers: Record<string, string> = { [CULTURE_HEADER]: lang, ...(roles === undefined ? {} : { [ROLES_HEADER]: roles }) };
        const res = await get(name === 'manifest' ? '/manifest.webmanifest' : '/terminal.webmanifest', headers);
        const record = records[key]!;
        assert.equal(res.status, record.status, key);
        assert.equal(res.headers.get('content-type'), `${record.type}; charset=utf-8`, key);
        assert.equal(res.headers.get('cache-control'), 'no-cache', key);
        assert.equal(res.headers.get('vary'), 'Cookie, Accept-Language', key);
        // These texts need no escaping in either writer, so the record written by JSON.stringify is the same text.
        assert.equal(await res.text(), JSON.stringify(record.body), key);
    }
});

test('the Terminal shortcut: not signed in, Admin, Manager and Staff; not Viewer or a sign-in without those roles', () => {
    assert.equal(terminalAllowed(null), true);
    for (const roles of [['Admin'], ['Manager'], ['Staff'], ['Viewer', 'Staff']]) assert.equal(terminalAllowed(roles), true, roles.join());
    for (const roles of [[], ['Viewer'], ['admin'], ['Administrator']]) assert.equal(terminalAllowed(roles), false, roles.join());
});

test('an empty roles header is a sign-in without roles; an unknown language is English', async () => {
    const get = forwarded();
    const shortcuts = async (headers: Record<string, string>): Promise<string[]> => {
        const body = JSON.parse(await (await get('/manifest.webmanifest', headers)).text()) as { shortcuts: { url: string }[]; lang: string };
        return [body.lang, ...body.shortcuts.map((s) => s.url)];
    };
    assert.deepEqual(await shortcuts({ [ROLES_HEADER]: '' }), ['en', '/?scan=1', '/Inventory']);
    assert.deepEqual(await shortcuts({ [ROLES_HEADER]: 'Viewer, Staff' }), ['en', '/?scan=1', '/Terminal', '/Inventory']);
    assert.deepEqual(await shortcuts({ [CULTURE_HEADER]: 'fr' }), ['en', '/?scan=1', '/Terminal', '/Inventory']);
    assert.deepEqual(await shortcuts({}), ['en', '/?scan=1', '/Terminal', '/Inventory']);
});
