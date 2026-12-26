// The scripts outside the web root (pages/module-scripts.ts): browser/x.ts and modules/<key>/js/x.ts are served as /js/x.js in
// the repository, without their types, a web root without the sources beside it is read alone, links are left out, and a
// second script of one name is an error. In the repository every script of ours is one of these.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, parse, relative } from 'node:path';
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

test('a script of a module has the address and the version of a file in wwwroot/js, and shows a change in Development', (t) => {
    const dir = tree(t, { 'src/modules/a/js/reports.ts': 'one', 'src/modules/a/view.ts': '', 'src/modules/b/routes.ts': '' }), web = join(dir, 'wwwroot');
    const files = loadStaticFiles(web, none, true), assets = loadAssets(web, none), file = join(dir, 'src/modules/a/js/reports.ts');
    const version = (text: string): string => createHash('sha256').update(text).digest('base64url');
    assert.deepEqual(files.names, ['js/reports.js', 'js/site.js']);
    assert.equal(Buffer.from(files.get('js/reports.js')!.bytes).toString(), 'one');
    assert.equal(assets.asset('/js/reports.js'), `/js/reports.js?v=${version('one')}`);
    writeFileSync(file, 'two');
    utimesSync(file, 2_000, 2_000);
    assert.equal(Buffer.from(files.get('js/reports.js')!.bytes).toString(), 'two');
    assert.equal(assets.asset('/js/reports.js'), `/js/reports.js?v=${version('two')}`);
});

test('a script in TypeScript is served without its types under the address of JavaScript, the service worker as /sw.js', (t) => {
    const dir = tree(t, {
        'browser/shared.ts': 'let a: string;', 'browser/sw.ts': 'let b = 1 as number;', 'browser/old.js': '', 'browser/x.d.ts': '', 'browser/types/shared.d.ts': '', 'browser/typecheck.mjs': '',
        'src/modules/a/js/own.ts': 'let c!: number;', 'src/modules/a/js/own.d.ts': '', 'src/modules/a/js/old.js': '',
    }), web = join(dir, 'wwwroot'), files = loadStaticFiles(web, none), assets = loadAssets(web, none);
    assert.deepEqual([...moduleScripts(web)].sort(), [['js/own.js', join(dir, 'src/modules/a/js/own.ts')], ['js/shared.js', join(dir, 'browser/shared.ts')], ['sw.js', join(dir, 'browser/sw.ts')]]);
    assert.deepEqual(files.names, ['js/own.js', 'js/shared.js', 'js/site.js', 'sw.js']);
    assert.deepEqual(files.names.map((name) => [Buffer.from(files.get(name)!.bytes).toString(), files.get(name)!.type]),
        ['let c;', 'let a;', 'site', 'let b = 1;'].map((text) => [text, 'text/javascript']));
    // The version is the one of the bytes a browser gets (the names are two of ASSETS)
    writeFileSync(join(dir, 'browser/theme.ts'), 'let a: string;');
    assert.equal(loadAssets(web, none).asset('/js/theme.js'), `/js/theme.js?v=${createHash('sha256').update('let a;').digest('base64url')}`);
    assert.ok(assets.asset('/js/site.js').includes('?v='));
});

test('in Development a script in TypeScript is read again only when it changed; with a syntax error it answers 404 and is linked without a version, with one warning each', (t) => {
    const dir = tree(t, { 'browser/theme.ts': 'let a: string;' }), web = join(dir, 'wwwroot'), file = join(dir, 'browser/theme.ts'), warned: Readonly<Record<string, string>>[] = [];
    const warn = (_msg: string, fields: Readonly<Record<string, string>>): void => void warned.push(fields);
    const files = loadStaticFiles(web, warn, true), assets = loadAssets(web, warn), first = files.get('js/theme.js');
    let time = 1_000;
    const write = (text: string): void => { writeFileSync(file, text); utimesSync(file, ++time, time); };
    const served = (): string | undefined => { const now = files.get('js/theme.js'); return now && Buffer.from(now.bytes).toString(); };
    assert.equal(files.get('js/theme.js'), first, 'the same object: not read again');
    write('let b: string;');
    assert.equal(served(), 'let b;');
    write('let = ;');
    for (let i = 0; i < 3; i++) assert.deepEqual([served(), assets.asset('/js/theme.js')], [undefined, '/js/theme.js']);
    assert.deepEqual(warned.map((fields) => Object.keys(fields).sort()), [['file', 'reason'], ['file', 'reason']]);
    assert.ok(warned.every(({ file: name, reason }) => /theme\.[jt]s$/.test(name!) && reason !== ''));
    write('let c: string;');
    assert.equal(served(), 'let c;');
    assert.match(assets.asset('/js/theme.js'), /\?v=/);
    // Broken again: said again
    write('let = ;');
    assert.deepEqual([served(), assets.asset('/js/theme.js'), warned.length], [undefined, '/js/theme.js', 4]);
    // Broken at the start: left out with one warning and the rest is served, until it is repaired
    const later = loadStaticFiles(web, warn, true);
    assert.deepEqual([later.names, later.get('js/theme.js'), later.get('js/theme.js'), warned.length], [['js/site.js'], undefined, undefined, 5]);
    const installed = loadStaticFiles(web, warn);
    write('let d: string;');
    assert.deepEqual([later, installed].map((all) => all.get('js/theme.js')).map((now) => now && Buffer.from(now.bytes).toString()), ['let d;', undefined]);
    assert.equal(warned.length, 6);
});

test('an installed server reads its web root alone', (t) => {
    const dir = tree(t, { 'src/modules/a/js/a.ts': 'a', 'browser/b.ts': 'b' }), web = join(dir, 'wwwroot');
    rmSync(join(dir, 'src/modules/registry.ts'));
    assert.deepEqual([moduleScripts(web).size, loadStaticFiles(web, none).names], [0, ['js/site.js']]);
});

test('two scripts with one name are an error that names both', (t) => {
    for (const [content, names] of [
        [{ 'src/modules/a/js/x.ts': '', 'src/modules/b/js/x.ts': '' }, /two scripts have the name x\.js: .*\/modules\/[ab]\/js\/x\.ts and .*\/modules\/[ab]\/js\/x\.ts$/],
        [{ 'src/modules/a/js/site.ts': '' }, /two scripts have the name site\.js: .*\/wwwroot\/js\/site\.js and .*\/modules\/a\/js\/site\.ts$/],
        [{ 'browser/site.ts': '' }, /two scripts have the name site\.js: .*\/wwwroot\/js\/site\.js and .*\/browser\/site\.ts$/],
        [{ 'browser/x.ts': '', 'src/modules/a/js/x.ts': '' }, /two scripts have the name x\.js: .*\/browser\/x\.ts and .*\/a\/js\/x\.ts$/],
        [{ 'browser/sw.ts': '', 'wwwroot/sw.js': '' }, /two scripts have the name sw\.js: .*\/wwwroot\/sw\.js and .*\/browser\/sw\.ts$/],
    ] as const) {
        const web = join(tree(t, content), 'wwwroot');
        assert.throws(() => loadStaticFiles(web, none), names);
        assert.throws(() => loadAssets(web, none), names);
    }
});

test('links, hidden files, other kinds and deeper folders are left out', (t) => {
    const dir = tree(t, { 'src/modules/a/js/a.ts': 'a', 'src/modules/a/js/.b.ts': 'b', 'src/modules/a/js/c.txt': 'c', 'src/modules/a/js/deep/d.ts': 'd', 'src/modules/b/b.ts': '', 'other/js/e.ts': 'e' });
    symlinkSync(join(dir, 'other/js/e.ts'), join(dir, 'src/modules/a/js/file.ts'));
    symlinkSync(join(dir, 'other/js'), join(dir, 'src/modules/b/js'));
    symlinkSync(join(dir, 'other'), join(dir, 'src/modules/c'));
    mkdirSync(join(dir, 'browser'));
    symlinkSync(join(dir, 'other/js/e.ts'), join(dir, 'browser/f.ts'));
    assert.deepEqual(loadStaticFiles(join(dir, 'wwwroot'), none).names, ['js/a.js', 'js/site.js']);
});

test('every script of ours is TypeScript in server/browser or in the folder js of its module (#336)', () => {
    const server = join(REPOSITORY_WEBROOT, '..'), found: string[] = [];
    const look = (folder: string, wrong: (name: string) => boolean): void => {
        for (const entry of readdirSync(folder, { withFileTypes: true })) {
            const path = join(folder, entry.name), name = relative(server, path);
            // The libraries lie in wwwroot/lib as they came
            if (entry.isDirectory() && name !== 'wwwroot/lib') look(path, wrong);
            else if (!entry.isDirectory() && wrong(name)) found.push(name);
        }
    };
    // Nothing of a browser would look at the types of a .js, and a script in the web root is in no list of a page
    look(join(server, 'wwwroot'), (name) => /\.[cm]?[jt]sx?$/.test(name));
    look(join(server, 'src/modules'), (name) => /\/js\/.*\.[cm]?jsx?$/.test(name));
    look(join(server, 'browser'), (name) => /\.[cm]?jsx?$/.test(name) && name !== 'browser/typecheck.mjs');
    assert.deepEqual(found, []);
    const scripts = [...browserScripts()];
    assert.ok(scripts.length > 90 && scripts.every(([, path]) => path.endsWith('.ts') && isBrowserScript(path)), `${scripts.length} scripts`);
    assert.equal(webPath('sw.js'), join(server, 'browser/sw.ts'));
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
