// The settings with a new name and the rule for their old names (update/setting-names.ts, #344): what the drop-ins of a
// site set, as systemd reads them, and under which name a running service reads a setting.
import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { servicePort, type Systemctl } from '../src/update/service.ts';
import { dropIns, filesOf, oldNames, ownOldNames, ownSettings, renameText, settingFiles, settingIn, siteRefusal, wayBackRefusal } from '../src/update/setting-names.ts';
import { tempFolder } from './db-helpers.ts';

const UNIT = 'itemlogistics.service';
const ETC = `etc/systemd/system/${UNIT}.d`;

/** A root with these files. */
function site(t: { after(fn: () => void): void }, files: Record<string, string>): string {
    const root = tempFolder(t);
    for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), text);
    }
    return root;
}
const refusal = (t: { after(fn: () => void): void }, files: Record<string, string>): string | null => siteRefusal(site(t, files), UNIT);

test('the three cases of a name: only the new one, both, only the old one', () => {
    const of = (...set: string[]) => oldNames((name) => set.includes(name));
    assert.deepEqual(of('ITEMLOGISTICS_DATA', 'Proxy__Port'), { alone: [], beside: [] });
    assert.deepEqual(of('INVENTORYSTORE_DATA', 'ITEMLOGISTICS_DATA'), { alone: [], beside: ['INVENTORYSTORE_DATA'] });
    assert.deepEqual(of('INVENTORYSTORE_DATA', 'ITEMLOGISTICS_DATA', 'COZART_LOG_DIR'), { alone: ['COZART_LOG_DIR'], beside: ['INVENTORYSTORE_DATA'] });
    const renamed = ['DATA', 'PROXY_ENABLED', 'PROXY_PORT', 'PROXY_TRUSTED_PROXIES', 'PROXY_REDIRECT_TO_TLS'].map((name) => `INVENTORYSTORE_${name}`);
    assert.deepEqual(of(...renamed, 'COZART_LOG_DIR').alone, [...renamed, 'COZART_LOG_DIR']);
    for (const name of renamed) assert.equal(renameText([name], new Map([[name, '/x.conf']])),
        `the setting ${name} has a new name: write ${name.replace('INVENTORYSTORE', 'ITEMLOGISTICS')} with the same value beside it in /x.conf`
            + '. Keep each old line, which a release from before the change still reads, and run sudo systemctl daemon-reload');
});

test('a site is refused for a drop-in with an old name alone, whatever way it is written', (t) => {
    assert.equal(refusal(t, {}), null);
    assert.equal(refusal(t, { [`${ETC}/hosted.conf`]: '[Service]\nEnvironment=Proxy__Port=8080\n' }), null);
    for (const line of ['Environment=INVENTORYSTORE_PROXY_PORT=8080', ' Environment = "INVENTORYSTORE_PROXY_PORT=8080"',
        "Environment=A=1 'INVENTORYSTORE_PROXY_PORT=80 80' B=2", 'Environment=A=1 \\\n  # a comment between\n  INVENTORYSTORE_PROXY_PORT=8080', 'Environment=INVENTORYSTORE_PROXY_PORT=',
        // A comment ends with its line, also after a backslash; two backslashes are one, and no line goes on after them
        '# Environment=A=1 \\\nEnvironment=INVENTORYSTORE_PROXY_PORT=8080', 'Environment=A=1\\\\\nEnvironment=INVENTORYSTORE_PROXY_PORT=8080'])
        assert.match(refusal(t, { [`${ETC}/hosted.conf`]: `# x\n[Service]\n${line}\n` }) ?? '',
            /^the setting INVENTORYSTORE_PROXY_PORT has a new name: write ITEMLOGISTICS_PROXY_PORT with the same value beside it in \/.*\/itemlogistics\.service\.d\/hosted\.conf\. Keep each old line/, line);
    // Not a setting of the service
    for (const text of ['[Service]\n#Environment=INVENTORYSTORE_PROXY_PORT=8080\n', '[Unit]\nEnvironment=INVENTORYSTORE_PROXY_PORT=8080\n',
        '[Service]\nEnvironment=INVENTORYSTORE_PROXY_PORT=8080\nEnvironment=\n', '[Service]\nExecStartPre=true \\\nEnvironment=INVENTORYSTORE_PROXY_PORT=8080\n', '[Service]\nEnvironment=NOTE=INVENTORYSTORE_PROXY_PORT=8080\n'])
        assert.equal(refusal(t, { [`${ETC}/hosted.conf`]: text }), null, text);
    // The unit is replaced by the update, so its old names do not count, and neither does a file that is no drop-in
    assert.equal(refusal(t, { [`etc/systemd/system/${UNIT}`]: '[Service]\nEnvironment=INVENTORYSTORE_DATA=/x\n', [`${ETC}/hosted.conf.bak`]: '[Service]\nEnvironment=INVENTORYSTORE_DATA=/x\n' }), null);
});

test('the new name may stand in another drop-in or in a file of settings', (t) => {
    const old = { [`${ETC}/hosted.conf`]: '[Service]\nEnvironment=INVENTORYSTORE_PROXY_PORT=8080\n' };
    assert.equal(refusal(t, { ...old, [`${ETC}/a.conf`]: '[Service]\nEnvironment=ITEMLOGISTICS_PROXY_PORT=8080\n' }), null);
    assert.equal(refusal(t, { ...old, 'run/systemd/system/service.d/all.conf': '[Service]\nEnvironment=ITEMLOGISTICS_PROXY_PORT=8080\n' }), null);
    const listed = { [`${ETC}/z.conf`]: '[Service]\nEnvironmentFile=-/etc/default/shop\n' };
    assert.equal(refusal(t, { ...old, ...listed, 'etc/default/shop': '# x\nITEMLOGISTICS_PROXY_PORT=8080\n' }), null);
    assert.match(refusal(t, { ...listed, 'etc/default/shop': 'INVENTORYSTORE_PROXY_PORT="8080"\n' }) ?? '', /beside it in \/.*\/etc\/default\/shop\./);
    assert.equal(refusal(t, listed), null, 'a file that is not there');
});

test('the drop-ins in the order of systemd: by name, /etc before /usr, one linked to nothing sets nothing', (t) => {
    const usr = `usr/lib/systemd/system/${UNIT}.d`;
    const text = '[Service]\nEnvironment=COZART_LOG_DIR=/x\n';
    const root = site(t, { [`${ETC}/20.conf`]: '', [`${usr}/10.conf`]: text, [`${usr}/20.conf`]: text, 'taken/20.conf': text, 'taken/30.conf': text });
    assert.deepEqual(dropIns(root, UNIT), [join(root, usr, '10.conf'), join(root, ETC, '20.conf')]);
    assert.deepEqual(dropIns(root, UNIT, join(root, 'taken')).slice(1), [join(root, ETC, '20.conf'), join(root, 'taken/30.conf')]);
    symlinkSync('/dev/null', join(root, ETC, '10.conf'));
    assert.equal(siteRefusal(root, UNIT), null);
    assert.match(siteRefusal(root, UNIT, join(root, 'taken')) ?? '', /taken\/30\.conf/);
});

test('a start names the file of its own unit, and none when systemd did not start it', (t) => {
    const root = site(t, {
        'etc/systemd/system/inventar.service': '[Service]\nEnvironment=INVENTORYSTORE_DATA=/var/lib/inventar\nEnvironment=COZART_LOG_DIR=/a\n',
        'etc/systemd/system/inventar.service.d/log.conf': '[Service]\nEnvironment=COZART_LOG_DIR=/b\n',
        cgroup: '0::/system.slice/inventar.service\n', shell: '0::/user.slice/user-1000.slice/session-3.scope\n',
    });
    assert.deepEqual([...filesOf(ownSettings(root, join(root, 'cgroup')))], [
        ['INVENTORYSTORE_DATA', join(root, 'etc/systemd/system/inventar.service')], ['COZART_LOG_DIR', join(root, 'etc/systemd/system/inventar.service.d/log.conf')],
    ]);
    for (const none of ['shell', 'none']) assert.equal(filesOf(ownSettings(root, join(root, none))).size, 0);
    assert.equal(settingFiles(root, [join(root, 'none')]).size, 0);
});

test('the app itself: an old name in a drop-in is alone when only the unit has the new one', (t) => {
    const unit = '[Service]\nEnvironment=ITEMLOGISTICS_DATA=/d\nEnvironment=ITEMLOGISTICS_LOG_DIR=/d/logs\n';
    /** The old names of a service with this unit and this drop-in, whose environment is the one systemd makes of them. */
    const of = (main: string, dropIn: string, env: Record<string, string>) => {
        const root = site(t, { [`etc/systemd/system/${UNIT}`]: main, [`${ETC}/site.conf`]: dropIn, cgroup: `0::/system.slice/${UNIT}\n` });
        return ownOldNames(env, ownSettings(root, join(root, 'cgroup')));
    };
    const env = { ITEMLOGISTICS_DATA: '/d', ITEMLOGISTICS_LOG_DIR: '/d/logs' };
    assert.deepEqual(of(unit, '[Service]\nEnvironment=INVENTORYSTORE_DATA=/srv/shop COZART_LOG_DIR=/log\n', { ...env, INVENTORYSTORE_DATA: '/srv/shop', COZART_LOG_DIR: '/log' }),
        { alone: ['INVENTORYSTORE_DATA', 'COZART_LOG_DIR'], beside: [] });
    const both = { ITEMLOGISTICS_DATA: '/srv/shop', INVENTORYSTORE_DATA: '/srv/shop' };
    assert.deepEqual(of(unit, '[Service]\nEnvironment=INVENTORYSTORE_DATA=/srv/shop ITEMLOGISTICS_DATA=/srv/shop\n', { ...env, ...both }), { alone: [], beside: ['INVENTORYSTORE_DATA'] });
    // A unit of the site's own with both names, as that of the test server
    assert.deepEqual(of('[Service]\nEnvironment=INVENTORYSTORE_DATA=/srv/shop ITEMLOGISTICS_DATA=/srv/shop\n', '', both), { alone: [], beside: ['INVENTORYSTORE_DATA'] });
    // A drop-in the app may not read: the values tell
    assert.deepEqual(of(unit, '', { ...env, INVENTORYSTORE_DATA: '/srv/shop' }), { alone: ['INVENTORYSTORE_DATA'], beside: [] });
    assert.deepEqual(of(unit, '', { ...env, ...both }), { alone: [], beside: ['INVENTORYSTORE_DATA'] });
    // The old name in a drop-in, the new one in a file only root may read: one value, nothing is lost
    assert.deepEqual(of(unit, '[Service]\nEnvironment=INVENTORYSTORE_DATA=/srv/shop\nEnvironmentFile=/etc/default/shop\n', { ...env, ...both }), { alone: [], beside: ['INVENTORYSTORE_DATA'] });
    // No service: only the environment counts
    assert.deepEqual(ownOldNames({ ...env, INVENTORYSTORE_DATA: '/x', INVENTORYSTORE_PROXY_PORT: '1' }, { unit: new Map(), site: new Map() }),
        { alone: ['INVENTORYSTORE_PROXY_PORT'], beside: ['INVENTORYSTORE_DATA'] });
});

test('the way back to a release that reads the old names is refused for a drop-in with a new name alone or with another value', (t) => {
    const refused = (shipped: string, dropIn: string): string | null => {
        const root = site(t, { 'release.service': `[Service]\nEnvironment=${shipped}\n`, [`${ETC}/hosted.conf`]: `[Service]\n${dropIn}\n` });
        return wayBackRefusal(root, UNIT, join(root, 'release.service'));
    };
    const [before, since] = ['INVENTORYSTORE_DATA=/d', 'ITEMLOGISTICS_DATA=/d'];
    assert.match(refused(before, 'Environment=ITEMLOGISTICS_PROXY_PORT=8080') ?? '',
        /^it does not know the setting ITEMLOGISTICS_PROXY_PORT: write INVENTORYSTORE_PROXY_PORT with the same value beside it in \/.*\/hosted\.conf\. Then run sudo systemctl daemon-reload$/);
    assert.equal(refused(before, 'Environment=ITEMLOGISTICS_PROXY_PORT=8080 INVENTORYSTORE_PROXY_PORT=8080'), null);
    // Another value than the old line, which nothing has read since the update; quotes make no other value
    assert.match(refused(before, 'Environment=ITEMLOGISTICS_PROXY_PORT=9090 INVENTORYSTORE_PROXY_PORT=8080') ?? '',
        /^it does not know the setting ITEMLOGISTICS_PROXY_PORT: INVENTORYSTORE_PROXY_PORT has another value in \/.*\/hosted\.conf, give it the one of ITEMLOGISTICS_PROXY_PORT in \/.*\/hosted\.conf\. Then run/);
    assert.equal(refused(before, `Environment="ITEMLOGISTICS_PROXY_PORT=8080"\nEnvironment=INVENTORYSTORE_PROXY_PORT='8080'`), null);
    assert.equal(refused(before, 'Environment=Proxy__Port=8080'), null);
    assert.equal(refused(since, 'Environment=ITEMLOGISTICS_PROXY_PORT=8080'), null);
});

test('from outside, a setting is read under the name that the running release reads', async () => {
    const port = async (environment: string): Promise<number> => servicePort((async () => ({ code: 0, stdout: `${environment}\n`, stderr: '' })) satisfies Systemctl);
    assert.equal(await port('ITEMLOGISTICS_DATA=/d ITEMLOGISTICS_PROXY_PORT=8080'), 8080);
    assert.equal(await port('INVENTORYSTORE_DATA=/d INVENTORYSTORE_PROXY_PORT=8080'), 8080, 'the release before #344');
    // A site between the two: each release its own name
    const both = 'INVENTORYSTORE_PROXY_PORT=8080 ITEMLOGISTICS_PROXY_PORT=8081';
    assert.equal(await port(`INVENTORYSTORE_DATA=/d ${both}`), 8080);
    assert.equal(await port(`ITEMLOGISTICS_DATA=/d ${both}`), 8081);
    assert.equal(await port('INVENTORYSTORE_DATA=/d ITEMLOGISTICS_PROXY_PORT=8081'), 5050, 'the old release does not know the new name');
    assert.equal(await port('ITEMLOGISTICS_DATA=/d Proxy__Port=8082'), 8082);
    assert.equal(await port(''), 5050);
    assert.deepEqual(settingIn('"A=x ITEMLOGISTICS_PROXY_PORT=1" ITEMLOGISTICS_PROXY_PORT=2 ITEMLOGISTICS_PROXY_PORT=3', 'ITEMLOGISTICS_PROXY_PORT'), { name: 'ITEMLOGISTICS_PROXY_PORT', value: '3' });
});
