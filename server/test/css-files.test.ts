// The app's own style sheets (server/wwwroot/css): none grows over 500 lines, every one is linked, and every page that
// links them does it in the same order, so that a rule wins on one page over the same rules as on the next.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { terminalPage } from '../src/modules/terminal/view.ts';
import { ASSETS } from '../src/pages/assets.ts';
import { html } from '../src/pages/html.ts';
import { layout } from '../src/pages/layout/index.ts';
import { context, isBrowserScript, REPOSITORY_WEBROOT } from './pages-helpers.ts';

const ORDER = ['site.css', 'accents.css', 'frame.css', 'parts.css', 'print.css', 'windows.css', 'ui.css', 'desk.css', 'item.css', 'phone.css'];
/** Loaded by its own pages only, at the start of their body and so after the others (pages/sheet.ts, the pages of the reports, of the overview, of the inventory, the user guide and the Terminal) */
const OWN = ['dashboard.css', 'guide.css', 'inventory.css', 'reports.css', 'settings.css', 'terminal.css'];
const files = readdirSync(join(REPOSITORY_WEBROOT, 'css')).sort();

test('no style sheet has more than 500 lines', () => {
    for (const name of files) {
        const lines = readFileSync(join(REPOSITORY_WEBROOT, 'css', name), 'utf8').split('\n').length - 1;
        assert.ok(lines <= 500, `${name}: ${lines}`);
    }
});

test('no text of the screen is below 12.5 px, also on a phone, where a rem is 14 px', () => {
    const REM = 14;
    let seen = 0;
    for (const name of files) {
        const css = readFileSync(join(REPOSITORY_WEBROOT, 'css', name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        const paper = css.indexOf('@media print {'), screen = paper === -1 ? css : css.slice(0, paper);
        if (paper !== -1) assert.match(css.slice(paper), /^[^\n]*\n(?: [^\n]*\n|\n)*\}\s*$/, `${name}: the rules for paper are its last block`);
        for (const [rule, size, unit] of screen.matchAll(/font(?:-size)?:[^;{}]*?(\d*\.?\d+)(px|rem)\b/g)) {
            seen++;
            assert.ok(Number(size) * (unit === 'rem' ? REM : 1) >= 12.5, `${name}: ${rule}`);
        }
    }
    assert.ok(seen > 30, String(seen));
});

test('every style sheet is linked, with its version, in one order: the colours first, the phone last', () => {
    assert.deepEqual([...ORDER, ...OWN].toSorted(), files);
    assert.deepEqual(ASSETS.filter((path) => path.startsWith('/css/')).toSorted(), files.map((name) => `/css/${name}`));
    const pages = {
        'signed in': layout(context({ user: {}, roles: ['Admin'] }), { title: 'x', active: null, body: html`` }),
        anonymous: layout(context(), { title: 'x', active: null, body: html`` }),
        terminal: terminalPage(context({ user: {}, roles: ['Admin'] })),
    };
    for (const [name, page] of Object.entries(pages)) {
        const linked = [...page.toString().matchAll(/<link rel="stylesheet" href="([^"?]+)(\?v=[\w-]{43})?" \/>/g)];
        assert.deepEqual(linked.map((m) => m[1]).filter((path) => !path!.startsWith('/lib/')), [...ORDER, ...(name === 'terminal' ? ['terminal.css'] : [])].map((name) => `/css/${name}`), name);
        for (const m of linked) assert.equal(m[2] !== undefined, !m[1]!.startsWith('/lib/'), `${name}: ${m[0]}`);
        const early = [...page.toString().matchAll(/<link rel="preload" href="([^"]+)" as="font" type="font\/woff2" crossorigin \/>/g)].map((m) => m[1]);
        assert.deepEqual(early, ['/fonts/Inter-latin.woff2'], name);
    }
});

test('the sheet of the overview, which names its parts without a page before them, is linked by the overview only', () => {
    const src = fileURLToPath(new URL('../src/', import.meta.url));
    const by = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts') && !isBrowserScript(name) && readFileSync(join(src, name), 'utf8').includes("asset('/css/dashboard.css')"));
    assert.deepEqual(by, [join('modules', 'dashboard', 'view', 'page.ts')]);
});

test('the fonts come from here: each file the style sheets name is there, with its licence', () => {
    const named = files.flatMap((name) => [...readFileSync(join(REPOSITORY_WEBROOT, 'css', name), 'utf8').matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]!))
        .filter((url) => !url.startsWith('data:'));
    assert.deepEqual(named, ['../fonts/Inter-latin.woff2', '../fonts/Manrope-latin.woff2']);
    const fonts = readdirSync(join(REPOSITORY_WEBROOT, 'fonts')).sort();
    assert.deepEqual(fonts, ['Inter-OFL.txt', 'Inter-latin.woff2', 'Manrope-OFL.txt', 'Manrope-latin.woff2']);
    for (const name of fonts.filter((n) => n.endsWith('.txt'))) assert.match(readFileSync(join(REPOSITORY_WEBROOT, 'fonts', name), 'utf8'), /SIL OPEN FONT LICENSE Version 1\.1/, name);
});
