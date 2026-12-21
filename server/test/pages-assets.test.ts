// The asset versions (pages/assets.ts) against what the .NET app wrote: every ?v= the contract test recorded
// (tests/contract/expected/assets.json) comes out the same, one per path; a missing file links without a version and
// warns once; a changed file gets its new version; the folder is found as the brief's order says.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ASSETS, loadAssets, webrootFolder, type AssetPath } from '../src/pages/assets.ts';
import { assets, REPOSITORY_WEBROOT, texts } from './pages-helpers.ts';

const recorded = JSON.parse(readFileSync(new URL('../../tests/contract/expected/assets.json', import.meta.url), 'utf8')) as Record<string, string>;

test('every recorded version comes out the same, and every recorded path is known', () => {
    const files = Object.keys(recorded).filter((p) => !p.startsWith('/i18n/'));
    assert.deepEqual([...ASSETS].sort(), files.sort());
    for (const path of ASSETS) assert.equal(assets.asset(path), `${path}?v=${recorded[path]}`, path);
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

test('the folder: --wwwroot, then ITEMLOGISTICS_NODE_WEBROOT, then ../wwwroot beside the package, then the repository', (t) => {
    const app = mkdtempSync(join(tmpdir(), 'itemlogistics-app-'));
    t.after(() => rmSync(app, { recursive: true, force: true }));
    const node = join(app, 'node');
    mkdirSync(node);
    assert.equal(webrootFolder('/given', { ITEMLOGISTICS_NODE_WEBROOT: '/env' }, node), '/given');
    assert.equal(webrootFolder(undefined, { ITEMLOGISTICS_NODE_WEBROOT: '/env' }, node), '/env');
    assert.equal(webrootFolder(undefined, { ITEMLOGISTICS_NODE_WEBROOT: 'rel' }, node), join(node, 'rel'));
    assert.equal(webrootFolder(undefined, {}, join(REPOSITORY_WEBROOT, '..', '..', '..', 'server', 'src')), REPOSITORY_WEBROOT);
    assert.equal(webrootFolder(undefined, { ITEMLOGISTICS_NODE_WEBROOT: '' }, join(REPOSITORY_WEBROOT, '..', '..', '..', 'server', 'dist')), REPOSITORY_WEBROOT);
    mkdirSync(join(app, 'wwwroot'));
    assert.equal(webrootFolder(undefined, {}, node), join(app, 'wwwroot'));
});
