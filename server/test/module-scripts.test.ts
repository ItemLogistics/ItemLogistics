// The scripts of the modules (pages/module-scripts.ts): modules/<key>/js/x.js is served as /js/x.js in the repository, a
// web root without the sources beside it is read alone, links are left out, and a second script of one name is an error.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, parse } from 'node:path';
import { test, type TestContext } from 'node:test';
import { loadStaticFiles } from '../src/front/static.ts';
import { loadAssets } from '../src/pages/assets.ts';
import { moduleScripts } from '../src/pages/module-scripts.ts';
import { browserScripts, isBrowserScript, REPOSITORY_WEBROOT, webPath } from './pages-helpers.ts';

const none = (): void => assert.fail('no warning expected');

/** A folder with these files; wwwroot in it is the web root. */
function tree(t: TestContext, content: Record<string, string>): string {
    const dir = mkdtempSync(join(tmpdir(), 'module-scripts-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const [name, text] of Object.entries({ 'wwwroot/js/site.js': 'site', 'src/modules/registry.ts': '', ...content })) {
        mkdirSync(join(dir, name, '..'), { recursive: true });
        writeFileSync(join(dir, name), text);
    }
    return dir;
}

test('a script of a module has the address and the version of one in wwwroot/js, and shows a change in Development', (t) => {
    const dir = tree(t, { 'src/modules/a/js/reports.js': 'one', 'src/modules/a/view.ts': '', 'src/modules/b/routes.ts': '' }), web = join(dir, 'wwwroot');
    const files = loadStaticFiles(web, none, true), assets = loadAssets(web, none), file = join(dir, 'src/modules/a/js/reports.js');
    const version = (text: string): string => createHash('sha256').update(text).digest('base64url');
    assert.deepEqual(files.names, ['js/reports.js', 'js/site.js']);
    assert.equal(Buffer.from(files.get('js/reports.js')!.bytes).toString(), 'one');
    assert.equal(assets.asset('/js/reports.js'), `/js/reports.js?v=${version('one')}`);
    writeFileSync(file, 'two');
    utimesSync(file, 2_000, 2_000);
    assert.equal(Buffer.from(files.get('js/reports.js')!.bytes).toString(), 'two');
    assert.equal(assets.asset('/js/reports.js'), `/js/reports.js?v=${version('two')}`);
});

test('an installed server reads its web root alone', (t) => {
    const dir = tree(t, { 'src/modules/a/js/a.js': 'a' }), web = join(dir, 'wwwroot');
    rmSync(join(dir, 'src/modules/registry.ts'));
    assert.deepEqual([moduleScripts(web).size, loadStaticFiles(web, none).names], [0, ['js/site.js']]);
});

test('two scripts with one name are an error that names both', (t) => {
    for (const [content, names] of [
        [{ 'src/modules/a/js/x.js': '', 'src/modules/b/js/x.js': '' }, /two scripts have the name x\.js: .*\/modules\/[ab]\/js\/x\.js and .*\/modules\/[ab]\/js\/x\.js$/],
        [{ 'src/modules/a/js/site.js': '' }, /two scripts have the name site\.js: .*\/wwwroot\/js\/site\.js and .*\/modules\/a\/js\/site\.js$/],
    ] as const) {
        const web = join(tree(t, content), 'wwwroot');
        assert.throws(() => loadStaticFiles(web, none), names);
        assert.throws(() => loadAssets(web, none), names);
    }
});

test('links, hidden files, other kinds and deeper folders are left out', (t) => {
    const dir = tree(t, { 'src/modules/a/js/a.js': 'a', 'src/modules/a/js/.b.js': 'b', 'src/modules/a/js/c.txt': 'c', 'src/modules/a/js/deep/d.js': 'd', 'src/modules/b/b.ts': '', 'other/js/e.js': 'e' });
    symlinkSync(join(dir, 'other/js/e.js'), join(dir, 'src/modules/a/js/file.js'));
    symlinkSync(join(dir, 'other/js'), join(dir, 'src/modules/b/js'));
    symlinkSync(join(dir, 'other'), join(dir, 'src/modules/c'));
    assert.deepEqual(loadStaticFiles(join(dir, 'wwwroot'), none).names, ['js/a.js', 'js/site.js']);
});

test('a folder js of a module holds scripts and nothing else, as the package takes nothing else', () => {
    const modules = join(REPOSITORY_WEBROOT, '../src/modules');
    const found = readdirSync(modules).filter((key) => existsSync(join(modules, key, 'js')))
        .flatMap((key) => readdirSync(join(modules, key, 'js')).map((name) => [`js/${parse(name).name}.js`, join(modules, key, 'js', name)]));
    assert.deepEqual(found.sort(), [...browserScripts()].filter(([, path]) => path.startsWith(`${modules}/`)).sort());
    assert.ok(isBrowserScript(webPath('js/reports.js')));
    // What the tests of the server's own code leave out: by the folder, with any ending, from any folder on
    assert.deepEqual(['modules/a/js/a.ts', 'server/browser/site.ts', '/x/server/src/modules/a/js/a.js', 'modules/a/view.ts', 'modules/js/view.ts', 'pages/js/a.ts', 'src/browser/a.ts'].map(isBrowserScript),
        [true, true, true, false, false, false, false]);
});
