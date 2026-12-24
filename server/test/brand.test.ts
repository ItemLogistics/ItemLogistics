// The brand (docs/brand.md): the mark's helper, the contrast of the colours the style sheets set, that no page has the old
// blue any more, and that the old name of the app stands only where a program, stored data or the credit to the original
// project needs it.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ACCENTS } from '../src/accounts/accent.ts';
import { mark } from '../src/pages/brand.ts';
import { errorBody } from '../src/pages/error-page.ts';
import { notFoundPage } from '../src/pages/not-found.ts';
import { offlinePage } from '../src/pages/offline.ts';
import { forgotBody, loginBody, resetBody, setupBody } from '../src/signin/pages/views.ts';
import { context, texts } from './pages-helpers.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const source = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

test('the mark: inline, skipped by a screen reader, its colours from variables, every size on its grid', () => {
    for (const size of [28, 42, 56, 84, 112] as const) {
        const svg = mark(size).toString();
        assert.ok(svg.startsWith(`<svg class="brand-mark" width="${size}" height="${size}" viewBox="4 4 56 56" aria-hidden="true"`), svg);
        assert.deepEqual([...svg.matchAll(/fill="([^"]+)"/g)].map((m) => m[1]), ['var(--brand-crate, #0f5561)', 'var(--brand-cat, #a8763e)']);
        assert.ok(size % 14 === 0 && !/<style|<script|href=|url\(/.test(svg));
    }
    // The same paths as the file the documents show
    const file = source('docs/images/mark.svg');
    for (const [, path] of mark(28).toString().matchAll(/ d="([^"]+)"/g)) assert.ok(file.includes(`d="${path}"`), path);
});

test('every colour of the logo files is in the table of docs/brand.md', () => {
    const table = new Set([...source('docs/brand.md').matchAll(/^\|[^|]+\| `(#[0-9A-F]{6})` \|/gm)].map((m) => m[1]!.toLowerCase()));
    const images = readdirSync(join(ROOT, 'docs/images')).filter((name) => name.endsWith('.svg') && !name.includes('mono')).map((name) => `docs/images/${name}`);
    assert.equal(images.length, 4);
    for (const path of [...images, 'docs/favicon.svg', ...['', ...ACCENTS.slice(1).map((accent) => `-${accent}`)].map((name) => `server/wwwroot/favicon${name}.svg`)]) {
        for (const [colour] of source(path).matchAll(/#[0-9a-f]{3,6}\b/gi)) assert.ok(table.has(colour.toLowerCase().replace(/^#fff$/, '#ffffff')), `${path}: ${colour}`);
    }
});

type Colours = ReadonlyMap<string, string>;
/** The #rrggbb variables of the first block that starts with this selector. */
function block(css: string, selector: string): Colours {
    const at = css.indexOf(`${selector} {`);
    assert.notEqual(at, -1, selector);
    const body = css.slice(at, css.indexOf('}', at));
    return new Map([...body.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6}|\d+, \d+, \d+);/gi)].map((m) => [m[1]!, m[2]!.toLowerCase()]));
}
const luminance = (hex: string): number => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string): number => {
    const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
    return (light + 0.05) / (dark + 0.05);
};
function atLeast(least: number, what: string, colour: string | undefined, grounds: readonly string[]): void {
    assert.match(colour ?? '', /^#[0-9a-f]{6}$/, what);
    for (const ground of grounds) assert.ok(contrast(colour!, ground) >= least, `${what} ${colour} on ${ground}: ${contrast(colour!, ground).toFixed(2)}, wanted ${least}`);
}
const NAMES = ['site', 'accents', 'frame', 'parts', 'print', 'windows', 'ui', 'desk', 'item', 'phone', 'reports', 'settings'] as const;
const CSS = Object.fromEntries(NAMES.map((name) => [name, source(`server/wwwroot/css/${name}.css`)])) as Record<(typeof NAMES)[number], string>;
const THEMES = { light: block(CSS.site, ':root, [data-bs-theme="light"]'), dark: block(CSS.site, '[data-bs-theme="dark"]') };
/** The two blocks of an accent colour; the light one also has the colours of the desk, which is dark in both themes. */
const ofAccent = (accent: string) => ({ light: block(CSS.accents, `\n[data-accent="${accent}"]`), dark: block(CSS.accents, `\n${darkOf(accent)}`) });
const darkOf = (accent: string): string => `[data-bs-theme="dark"][data-accent="${accent}"], [data-bs-theme="dark"] [data-accent="${accent}"]`;
/** The colours of a page: the theme's, and those of the account's accent over them. */
const pageColours = (theme: 'light' | 'dark', accent: string): Colours =>
    new Map([...block(CSS.site, ':root, [data-bs-theme]'), ...THEMES[theme], ...ofAccent(accent).light, ...(theme === 'dark' ? ofAccent(accent).dark : [])]);
const DESK_NAMES = ['--il-desk-on', '--il-desk-ring'];
const TEXT = 4.5, SHAPE = 3;

test('the accent colours: each has its two blocks with the same names, petrol is what site.css has, and no other rule sets one', () => {
    const names = [...ofAccent('petrol').dark.keys()];
    assert.equal(names.length, 15);
    for (const accent of ACCENTS) {
        const { light, dark } = ofAccent(accent);
        assert.deepEqual([...dark.keys()], names, `${accent}, dark`);
        assert.deepEqual([...light.keys()].filter((name) => !DESK_NAMES.includes(name)), names, `${accent}, light`);
        for (const name of DESK_NAMES) assert.equal(light.get(name), dark.get(name === '--il-desk-on' ? '--il-fill' : '--il-accent'), `${accent} ${name}`);
        // The crate: the main colour on light ground, the light one on dark ground
        assert.deepEqual([light.get('--brand-crate'), dark.get('--brand-crate')], [light.get('--il-fill'), dark.get('--il-accent')], accent);
    }
    const base = block(CSS.site, ':root, [data-bs-theme]');
    for (const theme of ['light', 'dark'] as const) for (const [name, colour] of ofAccent('petrol')[theme]) assert.equal(colour, THEMES[theme].get(name) ?? base.get(name), `petrol, ${theme} ${name}`);
    // Nothing else is in the file: these blocks, for the screen only, so that a printed page is petrol
    const rules = CSS.accents.replace(/\/\*[\s\S]*?\*\//g, '').trim();
    assert.ok(rules.startsWith('@media screen {') && rules.endsWith('}'));
    assert.deepEqual([...rules.slice('@media screen {'.length).matchAll(/([^{}]+)\{/g)].map((m) => m[1]!.trim()), ACCENTS.flatMap((accent) => [`[data-accent="${accent}"]`, darkOf(accent)]));
    // Paper has white grounds, and the desk the colours for dark ground (the crate and the ring), but its field is white and its
    // hits are a sheet; no other file sets one of them
    const allowed = ['print --il-pick', 'frame --il-ring', 'frame --brand-crate', 'desk --il-ring'];
    const elsewhere = NAMES.filter((n) => n !== 'site' && n !== 'accents').flatMap((n) => [...names, ...DESK_NAMES].filter((name) => new RegExp(`${name}\\s*:`).test(CSS[n])).map((name) => `${n} ${name}`));
    assert.deepEqual(elsewhere.sort(), allowed.sort());
});

test('contrast: text 4.5, icons and borders 3, in the light and in the dark theme', () => {
    assert.deepEqual([...THEMES.light.keys()], [...THEMES.dark.keys()], 'both themes set the same names');
    for (const theme of ['light', 'dark'] as const) for (const accent of ACCENTS) {
        const colour = pageColours(theme, accent);
        const get = (name: string): string | undefined => colour.get(name);
        // The page, cards and windows, notes and heads of tables, the chosen row
        const [ground, sheet, sunk, pick] = ['--il-ground', '--il-sheet', '--il-sunk', '--il-pick'].map((name) => get(name)!) as [string, string, string, string];
        const grounds = [ground, sheet, sunk, pick];
        for (const name of ['--il-ink', '--il-mute', '--il-accent', '--il-ok', '--il-warn', '--il-bad', '--il-info', '--bs-link-hover-color', '--bs-primary-text-emphasis']) atLeast(TEXT, `${theme} ${accent} ${name}`, get(name), grounds);
        for (const name of ['--il-fill', '--il-fill-hover', '--il-fill-active']) atLeast(TEXT, `${theme} ${accent} white on ${name}`, get(name), ['#ffffff']);
        atLeast(TEXT, `${theme} ${accent} --bs-primary-text-emphasis`, get('--bs-primary-text-emphasis'), [get('--bs-primary-bg-subtle')!]);
        // On the chosen row the border is --il-ink, and there and on --il-sunk a filled part in the dark has one in --il-accent
        atLeast(SHAPE, `${theme} ${accent} --il-edge`, get('--il-edge'), [ground, sheet, sunk]);
        atLeast(SHAPE, `${theme} ${accent} --il-ring`, get('--il-ring'), grounds);
        for (const name of ['--brand-crate', '--brand-cat', '--il-fill']) atLeast(SHAPE, `${theme} ${accent} ${name}`, get(name), [ground, sheet]);
        // The desk field is white in both themes: its icon, and the ring of its buttons, black at 7 and 14 % on it
        atLeast(SHAPE, `${theme} ${accent} --il-fill in the desk field`, get('--il-fill'), ['#ffffff', '#ededed', '#dbdbdb']);
        // The desk and the phone bar
        const desk = [get('--il-desk')!, get('--il-desk-2')!];
        atLeast(TEXT, `${theme} ${accent} --il-desk-text`, get('--il-desk-text'), desk);
        atLeast(TEXT, `${theme} ${accent} white on the desk`, '#ffffff', desk);
        const [on, ring] = DESK_NAMES.map(get);
        atLeast(TEXT, `${theme} ${accent} the scan button of the phone bar`, '#ffffff', [on!]);
        atLeast(SHAPE, `${theme} ${accent} the scan button of the phone bar`, on, [desk[0]!]);
        atLeast(TEXT, `${theme} ${accent} --il-desk-ring`, ring, desk);
        assert.match(CSS.frame, /#topnav \.dropdown-menu \{ --il-ring: var\(--il-accent\); \}/, 'the user menu is a sheet, with the ring of a sheet');
        const top = block(CSS.frame, '\n#topnav');
        assert.match(CSS.frame, /\n#topnav \{\n    --brand-crate: var\(--il-desk-ring\);/);
        for (const [name, on] of [['--brand-crate', ring], ['--brand-cat', top.get('--brand-cat')]] as const) atLeast(SHAPE, `${theme} ${accent} ${name} on the desk`, on, [desk[0]!]);
        // Bootstrap reads some colours as numbers: the same colours
        const numbers = (hex: string): string => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ');
        for (const [name, of] of [['--il-accent', '--il-accent'], ['--bs-primary', '--il-fill'], ['--bs-link-color', '--il-accent'], ['--bs-link-hover-color', '--bs-link-hover-color'],
            ['--bs-body-bg', '--il-ground'], ['--bs-body-color', '--il-ink'], ['--bs-secondary-color', '--il-mute'], ['--bs-secondary-bg', '--il-sunk'], ['--bs-tertiary-bg', '--il-sunk']] as const) {
            assert.equal(get(`${name}-rgb`), numbers(get(of)!), `${theme} ${accent} ${name}-rgb`);
            if (name !== of) assert.match(CSS.site, new RegExp(`${name}:\\s+var\\(${of}\\);`), name);
        }
    }
});

test('every coloured row or head of a table that a page uses has a ground of ours, or it stays light in the dark theme', () => {
    const used = new Set(['server/src', 'server/wwwroot/js'].flatMap(files).filter((path) => /\.[tj]s$/.test(path))
        .flatMap((path) => [...source(path).matchAll(/\btable-(primary|secondary|success|info|warning|danger|light|dark|active)\b/g)].map((m) => m[1]!)));
    assert.ok(used.has('light') && used.has('warning'));
    for (const name of used) {
        const rules = [...CSS.site.matchAll(new RegExp(`(?:^|\\n)[^{}\\n]*\\.table-${name}\\b[^{}]*\\{([^}]*)\\}`, 'g'))].map((m) => m[1]).join('');
        assert.match(rules, /--bs-table-bg:\s*var\(--/, `.table-${name}`);
        assert.match(rules, /--bs-table-color:\s*var\(--il-ink\)/, `.table-${name}`);
    }
});

test('the colours stand in site.css: accents.css has ours in the others to choose from, the rest have black and white, the cat on the desk and what is printed', () => {
    const PAPER = /#(?:999|bbb)\b/;
    for (const name of NAMES.filter((n) => n !== 'site' && n !== 'accents')) {
        const css = CSS[name].replace(/\/\*[\s\S]*?\*\//g, '').replace(/--brand-(?:crate|cat):[^;]*;/g, '');
        const left = [...css.matchAll(/#[0-9a-f]{3,8}\b|\b(?:rgb|hsl)a?\([^v)][^)]*\)/gi)].map((m) => m[0])
            .filter((c) => !/^#(?:fff|000)$|^rgba?\((?:0, ?0, ?0|255, ?255, ?255)\b/i.test(c) && !(name === 'print' && PAPER.test(c)));
        assert.deepEqual(left, [], `${name}.css`);
    }
    // The kraft of the logo is no colour of the interface, and the old names are gone
    const all = Object.values(CSS).join('');
    assert.equal([...all.matchAll(/a8763e|d9a76c/gi)].length, 3);
    assert.doesNotMatch(all, /var\(--brand-|--brand-(?!crate|cat)/);
    // Every name that is read is set somewhere
    const set = new Set([...all.matchAll(/(--il-[\w-]+)\s*:/g)].map((m) => m[1]));
    for (const [, name] of all.matchAll(/var\((--il-[\w-]+)/g)) assert.ok(set.has(name), name);
});

test('contrast of the offline page and of the user guide, which have their own colours', () => {
    const page = offlinePage(texts).toString();
    const buttons = [...page.matchAll(/--button: (#[0-9a-f]{6})/g)].map((m) => m[1]!);
    assert.equal(buttons.length, 3);
    for (const colour of buttons) atLeast(TEXT, 'the button of the offline page', '#ffffff', [colour]);
    // It loads no style sheet, so it repeats the colours of site.css: light, dark by the device, dark by the choice in the app
    const sets = [...page.matchAll(/\{[^{}]*--ground:[^{}]*\}/g)].map((m) => new Map([...m[0].matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map((c) => [c[1]!, c[2]!])));
    assert.equal(sets.length, 3);
    for (const [i, set] of sets.entries()) {
        const theme = i === 0 ? THEMES.light : THEMES.dark;
        assert.deepEqual([...set], Object.entries({ ground: 'ground', sheet: 'sheet', line: 'line', ink: 'ink', mute: 'mute', button: 'fill', 'button-hover': 'fill-hover', ring: 'ring' })
            .map(([name, of]) => [name, theme.get(`--il-${of}`)]));
    }
    assert.deepEqual([...page.matchAll(/#[0-9a-f]{3,8}\b/gi)].map((m) => m[0]).filter((c) => c !== '#fff' && !sets.some((set) => [...set.values()].includes(c))), []);
    const guide = block(source('docs/site.css'), ':root');
    for (const name of ['--mk-primary', '--mk-primary-hover', '--mk-navy', '--mk-text']) atLeast(TEXT, name, guide.get(name), ['#ffffff', guide.get('--mk-tint')!, '#e9f0f1']);
    atLeast(SHAPE, '--mk-primary-bright', guide.get('--mk-primary-bright'), ['#ffffff', guide.get('--mk-tint')!]);
});

test('the pages before the sign-in and those with one message: one sheet, one heading, one main button, the cat only where it is at home', () => {
    const ctx = context(), admin = context({ user: {}, roles: ['Admin'], modules: { reports: false } });
    const field = { value: null, error: null }, token = 'x';
    const count = (text: string, part: string): number => text.split(part).length - 1;
    // Page: its body, how often the mark stands in it, and its main buttons
    const pages: Record<string, [body: string, marks: number, buttons: number]> = {
        login: [loginBody(ctx, { success: null, returnUrl: null, forgotLink: true, token }).toString(), 1, 1],
        forgot: [forgotBody(ctx, { submitted: false, warning: null, field, token }).toString(), 1, 1],
        sent: [forgotBody(ctx, { submitted: true, warning: null, field, token }).toString(), 1, 0],
        reset: [resetBody(ctx, { invalid: false, error: null, token: field, password: field, confirm: field, antiforgery: token }).toString(), 1, 1],
        invalid: [resetBody(ctx, { invalid: true, error: null, token: field, password: field, confirm: field, antiforgery: token }).toString(), 1, 0],
        setup: [setupBody(ctx, { error: null, firstName: field, lastName: field, username: field, email: field, password: field, confirm: field,
            zones: [], zone: null, antiforgery: token }).toString(), 1, 1],
        error: [errorBody(ctx).toString(), 0, 1],
        'error, signed in': [errorBody(admin).toString(), 0, 1],
    };
    for (const key of [null, 'reports']) {
        const page = notFoundPage(admin, key).toString(), at = page.indexOf('id="page-not-found"');
        pages[`not found ${key}`] = [page.slice(page.lastIndexOf('<div', at), page.indexOf('</main>')), 1, 1];
    }
    for (const [name, [body, marks, buttons]] of Object.entries(pages)) {
        assert.deepEqual([/class="il-sheet[ "]/g, /<h1>/g, /class="brand-mark"/g, /\bil-btn-go\b/g].map((part) => (body.match(part) ?? []).length), [1, 1, marks, buttons], name);
        // Nothing of the look before, and above the sheet the name, beside the mark if there is one; signed in, the bar has it
        assert.doesNotMatch(body, /class="(?:card|btn btn-primary)|\bshadow|style="/, name);
        const above = /<div class="il-gate(?: il-gate-wide)?">\s*<p class="il-gate-name">(<svg [\s\S]*?<\/svg>)?ItemLogistics<\/p>\s*<div class="il-sheet/.exec(body);
        assert.deepEqual([above !== null, above?.[1] !== undefined], [!/signed in|not found/.test(name), !name.includes('error') && !name.includes('not found')], name);
    }
    const offline = offlinePage(texts).toString();
    assert.equal(count(offline, '<p class="name">ItemLogistics</p>'), count(offline, '<main lang='));
    assert.ok(!offline.includes('brand-mark'));
});

const READ = new Set(['.ts', '.js', '.json', '.css', '.html', '.md', '.svg']);
function files(folder: string): string[] {
    return readdirSync(join(ROOT, folder), { withFileTypes: true }).flatMap((e) => {
        const path = join(folder, e.name);
        // Bootstrap, Font Awesome and the other libraries, and the parts of the API page we do not write
        if (e.isDirectory()) return e.name === 'lib' || e.name === 'fonts' ? [] : files(path);
        return READ.has(extname(e.name)) && !e.name.startsWith('swagger-ui') ? [path] : [];
    });
}
const SOURCES = ['server/src', 'server/texts', 'server/wwwroot', 'server/api-docs', 'docs'].flatMap(files).concat('README.md', 'server/README.md')
    .map((path) => ({ path: relative('.', path), lines: source(path).split('\n') }));

test('the old blue is gone; where a colour is chosen for a category, a tag or a person, it is one of many', () => {
    const PALETTES = /#0d6efd'?,\s*'#(?:198754|6610f2)'/;
    const left = SOURCES.filter(({ path }) => path !== 'docs/theme.css').flatMap(({ path, lines }) => lines
        .filter((line) => /#(?:2563eb|1d4ed8|0d6efd|0b5ed7|0a58ca|86b7fe)\b|\b13, ?110, ?253\b/i.test(line) && !PALETTES.test(line)).map((line) => `${path}: ${line.trim().slice(0, 120)}`));
    // The state "Out" of an item in the user guide is light blue
    assert.deepEqual(left, ['docs/user-guide.html: .badge-blue   { background: #dbeafe; color: #1d4ed8; }']);
});

test('nobody reads the old name of the app: it is left in technical names and in the credit to the original project', () => {
    const TECHNICAL = [
        /InventoryStore\.App\b/g, // the start script of the package
        /InventoryStore\/1\.0\b/g, // the User-Agent
        /X-InventoryStore-[\w*-]+/g, // the headers of a webhook
        /\/usr\/share\/InventoryStore\b/g, // the data folder when none is set
        /'inventory-store-' \+ VERSION/g, // the cache of the service worker
        /\binventory-store-plus\b/g, // the package of the releases
        /JTCozart\/inventory-store\b/g, // the original project
        /\bINVENTORYSTORE_[A-Z_*]+/g, // the settings
        // The log folder, and the unit, the user and the folders of an install by the old steps; not the web address inventorystore.app
        /\binventorystore\b(?!\.(?!service\b|log\b|timer\b)\w)/g,
        /InventoryStore\.Infrastructure\/Data\/DatabaseInitializer\.cs/g, // where the first migration comes from
    ];
    const CREDIT = [
        'docs/user-guide.html: <li><a href="https://github.com/JTCozart/inventory-store">Inventory Store</a></li>',
        'docs/user-guide.html: <span>&copy; <span id="year">2026</span> Inventory Store. Designed and built by <a href="https://cozartconsulting.com/">Cozart Consulting</a>, Knoxville, TN.</span>',
    ];
    const old = (line: string): boolean => /inventory[ -]store|InventoryStore/i.test(TECHNICAL.reduce((text, name) => text.replace(name, ''), line));
    for (const line of ['<link rel="canonical" href="https://inventorystore.app/user-guide.html" />', 'https://www.inventorystore.app', 'help@inventorystore.app.']) assert.ok(old(line), line);
    const found = SOURCES.flatMap(({ path, lines }) => lines
        .filter(old)
        .map((line) => `${path}: ${line.trim()}`));
    assert.deepEqual(found, CREDIT);
    // The name is one word everywhere, and a German compound has a hyphen
    for (const [key, value] of texts.catalog('de')!) {
        assert.doesNotMatch(`${key} ${value}`, /Item[ -]Logistics|Itemlogistics/);
        assert.doesNotMatch(value, /ItemLogistics (?:Konto|Terminal|Server)/);
    }
});
