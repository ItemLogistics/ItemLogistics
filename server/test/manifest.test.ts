// The app manifests against the contract test's records of the .NET app (tests/contract/expected/static.json), for
// every identity and language there. The front passes the language and the roles of a signed-in visitor on.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { CULTURE_HEADER, ROLES_HEADER } from '../src/app.ts';
import { terminalAllowed } from '../src/modules/app-manifest/manifest.ts';
import type { AssetPath } from '../src/pages/assets.ts';
import { assets, webPath } from './pages-helpers.ts';
import { contractRecords, forwarded } from './texts-helpers.ts';

// What the front hands on for each identity of the contract test: only a cookie sign-in has roles; the API key and the
// local API key (identity tray) are not a sign-in for the manifest.
const ROLES: Readonly<Record<string, string | undefined>> = {
    anonymous: undefined, admin: 'Admin', manager: 'Manager', staff: 'Staff', viewer: 'Viewer', apikey: undefined, tray: undefined,
};
const records = contractRecords('static');

test('every recorded manifest, member for member and in .NET order', async () => {
    const get = forwarded({ assets });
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
        // The record masks the versions of the icons.
        assert.equal((await res.text()).replace(/\?v=[\w-]{43}"/g, '?v=<v>"'), JSON.stringify(record.body), key);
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

// An installed app is known by its id: another id, start address or scope would make a second app, and the installed
// one would no longer be updated. Kept from the .NET tests (AppManifestTests) when its C# was deleted (#65 step 3g), so
// a new record of the contract cannot change these unnoticed.
test('id, start address and scope never change; the address of an icon carries its version, so an installed app takes a new icon; every shortcut has an icon and stays in the app', async () => {
    const get = forwarded({ assets });
    const versioned = (path: AssetPath): string => {
        const version = createHash('sha256').update(readFileSync(webPath(path))).digest('base64url');
        return `${path}?v=${version}`;
    };
    const icons = [`${versioned('/img/icon-192.png')} 192x192 any`, `${versioned('/img/icon-512.png')} 512x512 any`,
        `${versioned('/img/icon-maskable-192.png')} 192x192 maskable`, `${versioned('/img/icon-maskable-512.png')} 512x512 maskable`];
    type Manifest = { id: string; start_url: string; scope: string; display: string; short_name: string; name: string;
        icons: { src: string; sizes: string; purpose: string }[]; shortcuts?: { url: string; short_name: string; icons: unknown[] }[] };
    const read = async (path: string, headers: Record<string, string>): Promise<Manifest> =>
        JSON.parse(await (await get(path, headers)).text()) as Manifest;
    for (const [lang, roles] of [['en', undefined], ['de', undefined], ['de', 'Viewer']] as const) {
        const main = await read('/manifest.webmanifest', { [CULTURE_HEADER]: lang, ...(roles ? { [ROLES_HEADER]: roles } : {}) });
        assert.deepEqual([main.id, main.start_url, main.scope, main.display, main.name], ['/', '/', '/', 'standalone', 'ItemLogistics'], lang);
        assert.deepEqual(main.icons.map((i) => `${i.src} ${i.sizes} ${i.purpose}`), icons, lang);
        for (const shortcut of main.shortcuts ?? []) {
            assert.ok(shortcut.url.startsWith('/') && !shortcut.url.startsWith('//'), shortcut.url);
            assert.ok(shortcut.icons.length > 0 && shortcut.short_name.trim() !== '', shortcut.url);
        }
    }
    for (const [lang, name] of [['en', 'ItemLogistics Terminal'], ['de', 'ItemLogistics-Terminal']] as const) {
        const terminal = await read('/terminal.webmanifest', { [CULTURE_HEADER]: lang });
        assert.deepEqual([terminal.name, terminal.short_name, terminal.id, terminal.start_url, terminal.scope],
            [name, 'Terminal', '/Terminal', '/Terminal', '/'], lang);
        assert.equal(terminal.shortcuts, undefined, lang);
        assert.deepEqual(terminal.icons.map((i) => `${i.src} ${i.sizes} ${i.purpose}`), icons, lang);
    }
});
