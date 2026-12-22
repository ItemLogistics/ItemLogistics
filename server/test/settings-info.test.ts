// The tab "App Info" of the Settings page (modules/settings/info.ts, #65 step 11) against the recorded page of every role that
// opens it; the button of the update check with and without a repository, its switch on and off; what the server knows about
// itself; the address of this computer.
import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { isIPv4 } from 'node:net';
import { hostUnderDotnet } from '../src/hosting/under-dotnet.ts';
import type { AppInfo } from '../src/lib/app-info.ts';
import { localAddress, serverUrl } from '../src/lib/local-address.ts';
import { waitingReloads } from '../src/lib/reload.ts';
import { UPDATES_KEY } from '../src/lib/update-check.ts';
import { contract, recorded } from './contract-records.ts';
import { setting } from './notify-helpers.ts';
import { assets, fingerprintLib } from './pages-helpers.ts';
import { settingsApp } from './settings-helpers.ts';

const APP: AppInfo = { version: 'dev', repository: 'someone/app', proxy: { enabled: true, redirectToTls: false }, httpPort: 7190, supervised: false };
const READERS = { admin: 'Admin', manager: 'Manager', viewer: 'Viewer' } as const;
const BUTTON = 'id="btn-check-updates"';

test('the page of every role is the recorded one, with the database file that is open', async (t) => {
    const { file, ask } = settingsApp(t, { host: hostUnderDotnet(APP) });
    const change = (await contract('changes-settings.mjs')).default
        .find(({ id }: { id: string }) => id === 'info-database-path').answers as Record<string, { fingerprint: { body: string } }>;
    for (const [identity, roles] of Object.entries(READERS)) for (const lang of ['en', 'de']) {
        const page = await (await ask('?tab=info', { roles, lang })).text();
        // As in the contract run, whose file has the name of a development app
        const { record } = fingerprintLib.fingerprint(page.replace(file, `${dirname(file)}/inventory-dev.db`), { dataDir: dirname(file) });
        const old = recorded('fingerprints', `settings-info|${identity}|${lang}`).fingerprint as unknown as { body: string; scripts: string };
        const body = change[`fingerprints|settings-info|${identity}|${lang}`]?.fingerprint.body ?? old.body;
        assert.deepEqual([record.body, record.scripts], [body, old.scripts], `${identity} ${lang}`);
        assert.equal(page.includes(file), identity === 'admin', 'the path is for admins');
        assert.ok(page.includes(assets.asset('/js/settings-info.js')));
    }
});

test('the button is there with a repository and the switch on; a package has no repository', async (t) => {
    const button = async (repository: string, stored: string | null): Promise<boolean> => {
        const { file, ask } = settingsApp(t, { host: hostUnderDotnet({ ...APP, repository }) });
        if (stored !== null) setting(file, UPDATES_KEY, stored);
        return (await (await ask('?tab=info')).text()).includes(BUTTON);
    };
    assert.deepEqual([await button('someone/app', null), await button('someone/app', 'true'), await button('someone/app', 'false')], [true, true, false]);
    assert.deepEqual([await button('', null), await button('', 'true'), await button('', 'false')], [false, false, false]);
});

test('the version and the port of --app; the version is written as text', async (t) => {
    const { ask } = settingsApp(t, { host: hostUnderDotnet({ ...APP, version: '26.1222.0735-il<b>', httpPort: 8080 }) });
    const page = await (await ask('?tab=info')).text();
    assert.ok(page.includes('<dd class="col-7">v26.1222.0735-il&lt;b&gt;</dd>'));
    const links = [...page.matchAll(/<a href="(http:[^"]*)" target="_blank">([^<]*)<\/a>/g)].map((m) => [m[1], m[2]]);
    const network = serverUrl(await localAddress(), 8080);
    assert.deepEqual(links, [['http://localhost:8080', 'http://localhost:8080'], [network, network]]);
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
    assert.equal(await localAddress('255.255.255.255'), 'localhost');
    const own = await localAddress();
    assert.ok(own === 'localhost' || isIPv4(own), own);
});

test('under .NET the tunnel is not known here, and stopping it is told with the next answer', async () => {
    const host = hostUnderDotnet(APP);
    assert.equal(host.app, APP);
    assert.deepEqual(host.tunnel(), { state: 'Stopped', url: null, error: null });
    assert.ok(!waitingReloads().includes('tunnels'));
    await host.stopTunnel();
    assert.ok(waitingReloads().includes('tunnels'));
});
