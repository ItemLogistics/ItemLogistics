// The tab "App Info" of the Settings page (modules/settings/info.ts, #65 step 11) against the recorded page of every role that
// opens it; where updates are installed; what the server knows about itself; the address of this computer.
import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { isIPv4 } from 'node:net';
import type { NetworkInterfaceInfo } from 'node:os';
import { test } from 'node:test';
import { placeAt } from '../src/db/place.ts';
import type { HostState } from '../src/hosting/host-state.ts';
import type { UpdaterState } from '../src/hosting/updater.ts';
import type { AppInfo } from '../src/lib/app-info.ts';
import { localAddress, serverUrl } from '../src/lib/local-address.ts';
import { COPYRIGHT_HOLDER } from '../src/pages/brand.ts';
import { type At, folderOf } from './any-db.ts';
import { recorded } from './contract-records.ts';
import { NO_HOST } from '../src/modules/settings/index.ts';
import { assets, fingerprintLib } from './pages-helpers.ts';
import { settingsApp } from './settings-helpers.ts';

const APP: AppInfo = { version: 'dev', proxy: { enabled: true, redirectToTls: false }, httpPort: 7190, supervised: false };
const hostOf = (app: AppInfo): HostState => ({ ...NO_HOST, app });
/** What the page says of the database in use */
function named(at: At): string {
    const place = placeAt(at);
    return place.kind === 'sqlite' ? place.file : `PostgreSQL: ${place.database} (${place.host}:${place.port})`;
}
const READERS = { admin: 'Admin', manager: 'Manager', viewer: 'Viewer' } as const;

test('the page of every role is the recorded one, with the database file that is open', async (t) => {
    const { file, ask } = settingsApp(t, { host: hostOf(APP) });
    for (const [identity, roles] of Object.entries(READERS)) for (const lang of ['en', 'de']) {
        const page = await (await ask('?tab=info', { roles, lang })).text();
        // As in the contract run, whose file has the name of a development app
        const { record } = fingerprintLib.fingerprint(page.replace(named(file), `${folderOf(file)}/inventory-dev.db`), { dataDir: folderOf(file) });
        const want = recorded('fingerprints', `settings-info|${identity}|${lang}`).fingerprint as unknown as { body: string; scripts: string };
        assert.deepEqual([record.body, record.scripts], [want.body, want.scripts], `${identity} ${lang}`);
        assert.equal(page.includes(named(file)), identity === 'admin', 'the path is for admins');
    }
});

test('where updates are installed: one line for admins, with the restart when only that is missing', async (t) => {
    const LINES: Record<UpdaterState, readonly [string, string] | null> = {
        dev: null, ready: null,
        none: ['Updates are not installed here but where this server is managed.', 'Updates werden nicht hier eingespielt, sondern dort, wo dieser Server verwaltet wird.'],
        restart: ['After the next restart of the service, updates can be installed here.', 'Nach dem nächsten Neustart des Dienstes lassen sich Updates hier einspielen.'],
        terminal: ['Updates are installed at the server:', 'Updates werden am Server eingespielt:'],
    };
    const plain = settingsApp(t, { host: hostOf(APP) });
    const tab = (page: string): string => page.slice(page.indexOf('<dl class="il-kv">'), page.indexOf('</main>'));
    let state: UpdaterState = 'dev';
    const host = { ...hostOf({ ...APP, supervised: true }), updates: () => state };
    // The page of each request asks anew
    const told = settingsApp(t, { host });
    for (state of Object.keys(LINES) as UpdaterState[]) for (const roles of Object.values(READERS)) for (const [i, lang] of (['en', 'de'] as const).entries()) {
        const page = await (await told.ask('?tab=info', { roles, lang, shell: { https: true } })).text(), what = `${state} ${roles} ${lang}`;
        const line = roles === 'Admin' ? LINES[state] : null;
        for (const pair of Object.values(LINES)) if (pair !== null) assert.equal(page.includes(pair[i]!), pair === line, what);
        assert.equal(page.includes('<code>sudo itemlogistics-update apply &lt;file&gt;</code>'), line !== null && state === 'terminal', what);
        const restart = line !== null && state === 'restart';
        assert.deepEqual(['onclick="restartService()"', 'id="restart-status"', assets.asset('/js/settings-network.js')].map((part) => page.includes(part)), [restart, restart, restart], what);
        // Where they can be installed here, the form is below for an admin (settings-update.test.ts)
        if (line === null && !(state === 'ready' && roles === 'Admin')) assert.equal(tab(page).replace(named(told.file), ''), tab(await (await plain.ask('?tab=info', { roles, lang })).text()).replace(named(plain.file), ''), `${what}: as before`);
    }
});

test('no button for a restart where nothing starts the server again', async (t) => {
    const { ask } = settingsApp(t, { host: { ...hostOf(APP), updates: () => 'restart' } });
    const page = await (await ask('?tab=info')).text();
    assert.ok(page.includes('After the next restart of the service, updates can be installed here.'));
    assert.ok(!page.includes('restartService') && !page.includes('settings-network.js'));
});

test('the version and the port of the server; the version is written as text', async (t) => {
    const { ask } = settingsApp(t, { host: hostOf({ ...APP, version: '1.0.0<b>', httpPort: 8080 }) });
    const page = await (await ask('?tab=info')).text();
    assert.ok(page.includes('<dd>v1.0.0&lt;b&gt;</dd>'));
    const links = [...page.matchAll(/<a href="(http:[^"]*)" target="_blank">([^<]*)<\/a>/g)].map((m) => [m[1], m[2]]);
    const network = serverUrl(await localAddress(), 8080);
    assert.deepEqual(links, [['http://localhost:8080', 'http://localhost:8080'], [network, network]]);
});

test('the project: plain links in new tabs with their address as text, for every role, and the file of the licences', async (t) => {
    const { ask } = settingsApp(t, { host: hostOf(APP) });
    const github = 'https://github.com/ItemLogistics/ItemLogistics', repo = new URL('../../', import.meta.url);
    for (const [roles, lang] of [['Admin', 'en'], ['Manager', 'de'], ['Viewer', 'de']] as const) {
        const page = await (await ask('?tab=info', { roles, lang })).text();
        const links = [...page.matchAll(/<a href="https:\/\/([^"]*)" target="_blank" rel="noopener">([^<]*)<\/a>/g)].map((m) => [`https://${m[1]}`, `https://${m[2]}`]);
        const want = [github, `${github}/releases`, `${github}/issues/new/choose`, 'https://forgejo.skyfar.de/SkyfaR/ItemLogistics', `${github}/blob/master/LICENSE`, `${github}/blob/master/NOTICES.md`];
        assert.deepEqual(links, want.map((url) => [url, url]), roles);
    }
    for (const name of ['LICENSE', 'NOTICES.md']) assert.ok(existsSync(new URL(name, repo)), name);
    const licence = readFileSync(new URL('LICENSE', repo), 'utf8');
    assert.ok(licence.startsWith('MIT License') && licence.includes(`Copyright (c) 2026 ${COPYRIGHT_HOLDER}`), 'as the foot of the pages says');
});

test('the address of this computer: found without sending anything, "localhost" without a way there', async (t) => {
    const target = createSocket('udp4');
    t.after(() => target.close());
    let received = 0;
    target.on('message', () => received++);
    target.bind(0, '127.0.0.1');
    await once(target, 'listening');
    assert.equal(await localAddress('127.0.0.1', target.address().port), '127.0.0.1');
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(received, 0);
    // The system refuses the broadcast address, as it refuses any address without a route
    const card = (address: string, internal = false) => [{ address: 'fe80::1', family: 'IPv6', internal }, { address, family: 'IPv4', internal }] as NetworkInterfaceInfo[];
    const without = (cards: Record<string, NetworkInterfaceInfo[]>) => localAddress('255.255.255.255', 80, () => cards);
    assert.equal(await without({ lo: card('127.0.0.1', true) }), 'localhost');
    // A network without a gateway: the address of the card, not one of a container network or one that the computer gave itself
    assert.equal(await without({ lo: card('127.0.0.1', true), docker0: card('172.17.0.1'), eno2: card('169.254.7.7'), eno1: card('192.168.178.20') }), '192.168.178.20');
    const own = await localAddress();
    assert.ok(own === 'localhost' || isIPv4(own), own);
});
