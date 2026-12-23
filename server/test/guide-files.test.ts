// The user guide's files (modules/guide/files.ts and copy.ts, #65 step 8f): the list is exactly what the .NET app
// embedded, every source is there, every type is known, nothing is a dotfile; copy.ts lays the package's node/guide/ out
// and refuses links, dotfiles and missing sources; the files read from the package's layout are those read from docs/,
// byte for byte; the page and the files equal what the .NET app served (tests/fixtures/guide-files.json, recorded
// from it) while their sources are unchanged.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { copyGuide } from '../src/modules/guide/copy.ts';
import { GUIDE_FILES, GUIDE_PAGE, GUIDE_TYPES, guideFolder, guideType, loadGuide } from '../src/modules/guide/files.ts';

const DOCS = fileURLToPath(new URL('../../docs', import.meta.url));
const COPY = fileURLToPath(new URL('../src/modules/guide/copy.ts', import.meta.url));
const FIXTURE = JSON.parse(readFileSync(new URL('../../tests/fixtures/guide-files.json', import.meta.url), 'utf8')) as {
    sources: Record<string, string>;
    files: Record<string, { status: number; type: string; length: number; sha256: string }>;
};
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function temp(t: { after(fn: () => void): void }): string {
    const dir = mkdtempSync(join(tmpdir(), 'guide-files-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

const files = (dir: string): string[] => readdirSync(join(DOCS, dir), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(DOCS.length + 1).split('\\').join('/'));

test('the list is what the .NET app embedded: the page, three files beside it, fonts/** and the two Font Awesome folders', () => {
    const globs = ['user-guide.html', 'theme.css', 'site.css', 'favicon.svg', ...files('fonts'),
        ...readdirSync(join(DOCS, 'lib/fontawesome/css')).map((f) => `lib/fontawesome/css/${f}`),
        ...readdirSync(join(DOCS, 'lib/fontawesome/webfonts')).map((f) => `lib/fontawesome/webfonts/${f}`)];
    assert.deepEqual(GUIDE_FILES.map((f) => f.source).sort(), globs.sort(), 'a new file under docs/ is listed in files.ts, the fixture and here');
    assert.equal(GUIDE_FILES.length, 12);
    assert.equal(new Set(GUIDE_FILES.map((f) => f.served)).size, 12);
    // The served path is the docs path, but the page's
    for (const { served, source } of GUIDE_FILES) assert.equal(served, source === 'user-guide.html' ? GUIDE_PAGE : source);
    assert.deepEqual(Object.keys(FIXTURE.files).sort(), GUIDE_FILES.map((f) => f.served).sort());
});

test('no listed name is a dotfile, and every listed extension has its type', () => {
    for (const { served, source } of GUIDE_FILES) {
        for (const part of [...served.split('/'), ...source.split('/')]) assert.ok(part !== '' && !part.startsWith('.'), part);
        assert.ok(extname(served).toLowerCase() in GUIDE_TYPES, served);
    }
    assert.deepEqual([guideType('a.css'), guideType('a.svg'), guideType('a.woff2'), guideType('a.txt'), guideType('a.html'), guideType('a.ttf'),
        guideType('a')], ['text/css', 'image/svg+xml', 'font/woff2', 'text/plain', 'text/html', 'text/plain', 'text/plain']);
});

test('read from docs/: every file, the page as the .NET app served it while the sources are unchanged', async () => {
    const warnings: string[] = [];
    const guide = await loadGuide(guideFolder(fileURLToPath(new URL('../src', import.meta.url))), (msg) => warnings.push(msg));
    assert.equal(guide.folder, DOCS);
    assert.deepEqual(warnings, []);
    assert.equal(guide.files.size, 12);
    assert.ok(guide.bytes > 100_000 && guide.bytes < 5_000_000, String(guide.bytes));
    for (const { served, source } of GUIDE_FILES) {
        const bytes = guide.files.get(served)!;
        const now = readFileSync(join(DOCS, source));
        if (sha256(now) !== FIXTURE.sources[served]) continue; // edited since the record: tests/contract/live/fresh-guide.test.mjs
        assert.deepEqual([bytes.byteLength, sha256(bytes)], [FIXTURE.files[served]!.length, FIXTURE.files[served]!.sha256], served);
    }
});

test('copy.ts lays out node/guide/ under the docs paths; read from there, the same bytes', async (t) => {
    const dir = temp(t);
    const target = join(dir, 'guide');
    // As node-folder.sh runs it: the pinned Node, types stripped, no build step
    const run = spawnSync(process.execPath, [COPY, DOCS, target], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /^user guide: 12 files, \d+ bytes in /);
    assert.deepEqual(readdirSync(target, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).length, 12);
    assert.ok(readdirSync(target).includes('user-guide.html') && !readdirSync(target).includes('index.html'));
    const fromDocs = await loadGuide(DOCS, () => assert.fail('a warning'));
    const fromPackage = await loadGuide(target, () => assert.fail('a warning'));
    assert.deepEqual([...fromPackage.files.keys()], [...fromDocs.files.keys()]);
    for (const [path, bytes] of fromDocs.files) assert.ok(Buffer.from(bytes).equals(fromPackage.files.get(path)!), path);
    // The package's server file finds guide/ beside it
    assert.equal(guideFolder(dir), target);
    // A target that exists is refused, so a build never mixes two copies
    assert.equal(spawnSync(process.execPath, [COPY, DOCS, target], { encoding: 'utf8' }).status, 1);
    assert.equal(spawnSync(process.execPath, [COPY, DOCS], { encoding: 'utf8' }).status, 2);
});

/** A docs folder of the listed files only, to break one of them. */
async function docsCopy(dir: string): Promise<string> {
    const docs = join(dir, 'docs');
    await copyGuide(DOCS, docs);
    return docs;
}

test('copy.ts refuses a link, a linked folder, a dotfile and a missing source', async (t) => {
    const dir = temp(t);
    const outside = join(dir, 'secret.txt');
    writeFileSync(outside, 'not part of the guide');
    const cases: [string, (docs: string) => void, RegExp][] = [
        ['a link', (docs) => { rmSync(join(docs, 'theme.css')); symlinkSync(outside, join(docs, 'theme.css')); }, /theme\.css/],
        ['a linked folder', (docs) => { rmSync(join(docs, 'fonts'), { recursive: true }); symlinkSync(join(DOCS, 'fonts'), join(docs, 'fonts')); }, /fonts/],
        ['a missing source', (docs) => rmSync(join(docs, 'site.css')), /site\.css .*missing/],
        ['a folder in place of a file', (docs) => { rmSync(join(docs, 'favicon.svg')); mkdirSync(join(docs, 'favicon.svg')); }, /favicon\.svg/],
    ];
    for (const [name, breakIt, reason] of cases) {
        const docs = await docsCopy(mkdtempSync(join(dir, 'case-')));
        breakIt(docs);
        await assert.rejects(copyGuide(docs, join(docs, '..', 'out')), reason, name);
    }
    await assert.rejects(copyGuide(DOCS, join(dir, 'dot'), [{ served: '.hidden', source: '.hidden' }]), /not a plain name/);
    await assert.rejects(copyGuide(DOCS, join(dir, 'up'), [{ served: 'x', source: '../README.md' }]), /not a plain name/);
});

test('read at start: a link, a linked folder or a missing file is left out with one warning; the rest is served', async (t) => {
    const dir = temp(t);
    const docs = await docsCopy(dir);
    const outside = join(dir, 'secret.txt');
    writeFileSync(outside, 'not part of the guide');
    rmSync(join(docs, 'theme.css'));
    symlinkSync(outside, join(docs, 'theme.css'));
    rmSync(join(docs, 'fonts'), { recursive: true });
    symlinkSync(join(DOCS, 'fonts'), join(docs, 'fonts'));
    rmSync(join(docs, 'user-guide.html'));
    const warnings: string[] = [];
    const guide = await loadGuide(docs, (msg, fields) => warnings.push(`${msg} ${fields['file']}`));
    const gone = ['theme.css', 'fonts/Inter-latin.woff2', 'fonts/Inter-OFL.txt', 'fonts/Manrope-latin.woff2', 'fonts/Manrope-OFL.txt', GUIDE_PAGE];
    assert.deepEqual([...guide.files.keys()].sort(), GUIDE_FILES.map((f) => f.served).filter((s) => !gone.includes(s)).sort());
    assert.equal(warnings.length, 6);
    assert.ok(warnings.every((w) => w.startsWith('a file of the user guide is left out: its path answers 404 ')), warnings.join('\n'));
    // No folder at all: every file left out, nothing thrown
    const none = await loadGuide(join(dir, 'nothing'), () => {});
    assert.deepEqual([none.files.size, none.bytes], [0, 0]);
});
