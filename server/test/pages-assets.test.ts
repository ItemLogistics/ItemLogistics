// The asset versions (pages/assets.ts) against what the .NET app wrote: every ?v= the contract test recorded
// (tests/contract/expected/assets.json) comes out the same, one per path; a missing file links without a version and
// warns once; a changed file gets its new version; the folder is found in the order assets.ts names.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ACCENT_ICONS, ASSETS, loadAssets, MANIFEST_ICONS, webrootFolder, type AssetPath } from '../src/pages/assets.ts';
import { assets, REPOSITORY_WEBROOT, texts } from './pages-helpers.ts';

const recorded = JSON.parse(readFileSync(new URL('../../tests/contract/expected/assets.json', import.meta.url), 'utf8')) as Record<string, string>;

test('every recorded version comes out the same, and every recorded path is known', () => {
    const files = Object.keys(recorded).filter((p) => !p.startsWith('/i18n/'));
    // The records are made on a server that cannot install updates, so without the two scripts of the update from files
    // (#103; settings-update.test.ts), and without HTTPS, so without the one of the certificate for the devices (settings-certificates.test.ts). No page links the icons of the manifests, so the contract test records them with the
    // manifests; its accounts chose no colour, so no page of theirs has the icon of one (accent.test.ts)
    const elsewhere: readonly string[] = [...MANIFEST_ICONS, ...ACCENT_ICONS, '/js/settings-certificates.js', '/js/settings-update.js', '/js/update-notice.js', '/js/update-wait.js'];
    const linked = ASSETS.filter((p) => !elsewhere.includes(p));
    assert.deepEqual([...linked].sort(), files.sort());
    for (const path of linked) assert.equal(assets.asset(path), `${path}?v=${recorded[path]}`, path);
    // The translation file's version is the catalog's (the texts route, /i18n/<code>.js?v=)
    for (const [path, version] of Object.entries(recorded).filter(([p]) => p.startsWith('/i18n/')))
        assert.equal(texts.version(path.slice('/i18n/'.length, -'.js'.length)), version, path);
});

test('only the known paths, never one from a request', () => {
    assert.throws(() => assets.asset('/js/../appsettings.json' as AssetPath), RangeError);
    assert.throws(() => assets.asset('/js/nothing.js' as AssetPath), RangeError);
});

test('a missing file links without a version and warns once; a changed file gets its new version', (t) => {
    const folder = mkdtempSync(join(tmpdir(), 'itemlogistics-assets-'));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    const warnings: string[] = [];
    const own = loadAssets(folder, (msg, fields) => warnings.push(`${msg} ${fields['path']}`));
    assert.equal(own.asset('/js/site.js'), '/js/site.js');
    assert.equal(own.asset('/js/site.js'), '/js/site.js');
    assert.equal(warnings.length, 1);
    mkdirSync(join(folder, 'js'));
    const file = join(folder, 'js', 'site.js');
    writeFileSync(file, 'one');
    utimesSync(file, 1_000, 1_000);
    const first = own.asset('/js/site.js');
    const version = (text: string): string => createHash('sha256').update(text).digest('base64url');
    assert.equal(first, `/js/site.js?v=${version('one')}`);
    writeFileSync(file, 'two');
    utimesSync(file, 2_000, 2_000);
    assert.notEqual(own.asset('/js/site.js'), first);
    assert.equal(own.asset('/js/site.js'), `/js/site.js?v=${version('two')}`);
    assert.equal(warnings.length, 1);
});

test('the folder: ITEMLOGISTICS_NODE_WEBROOT, then ../wwwroot, as in the package and in the repository', (t) => {
    const app = mkdtempSync(join(tmpdir(), 'itemlogistics-app-'));
    t.after(() => rmSync(app, { recursive: true, force: true }));
    const node = join(app, 'node');
    mkdirSync(node);
    assert.equal(webrootFolder({ ITEMLOGISTICS_NODE_WEBROOT: '/env' }, node), '/env');
    assert.equal(webrootFolder({ ITEMLOGISTICS_NODE_WEBROOT: 'rel' }, node), join(node, 'rel'));
    assert.equal(webrootFolder({}, join(REPOSITORY_WEBROOT, '..', 'src')), REPOSITORY_WEBROOT);
    assert.equal(webrootFolder({ ITEMLOGISTICS_NODE_WEBROOT: '' }, join(REPOSITORY_WEBROOT, '..', 'dist')), REPOSITORY_WEBROOT);
    assert.equal(webrootFolder({}, node), join(app, 'wwwroot'));
});
