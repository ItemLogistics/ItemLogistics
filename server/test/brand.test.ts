// The brand (docs/brand.md): the mark's helper, the contrast of the colours the style sheets set, that no page has the old
// blue any more, and that the old name of the app stands only where a program, stored data or the credit to the original
// project needs it.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { mark } from '../src/pages/brand.ts';
import { offlinePage } from '../src/pages/offline.ts';
import { texts } from './pages-helpers.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const source = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

test('the mark: inline, skipped by a screen reader, its colours from variables, every size on its grid', () => {
    for (const size of [28, 56, 84, 112] as const) {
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
    for (const path of [...images, 'docs/favicon.svg', 'server/wwwroot/favicon.svg']) {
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
const SITE = source('server/wwwroot/css/site.css'), FRAME = source('server/wwwroot/css/frame.css');
const CSS = ['site', 'frame', 'parts', 'print', 'windows', 'phone'].map((name) => source(`server/wwwroot/css/${name}.css`)).join('');
const TEXT = 4.5, SHAPE = 3;

test('contrast: text 4.5, icons and borders 3, in the light and in the dark theme', () => {
    const bar = SITE.match(/--topnav-bg:\s*(#[0-9a-f]{6})/)![1]!;
    // The grounds of a page: cards and windows, the page, a hovered or marked part
    for (const [selector, grounds] of [[':root, [data-bs-theme="light"]', ['#ffffff', '#f4f6f9', '#f8f9fa', '#e9ecef']],
        ['[data-bs-theme="dark"]', ['#212529', '#151b23', '#2b3035', '#343a40']]] as const) {
        const colour = block(SITE, selector);
        const get = (name: string): string | undefined => colour.get(name);
        for (const name of ['--brand-fill', '--brand-fill-hover', '--brand-fill-active', '--bs-primary']) atLeast(TEXT, name, get(name), ['#ffffff']);
        for (const name of ['--brand-accent', '--bs-link-color', '--bs-link-hover-color', '--bs-primary-text-emphasis']) atLeast(TEXT, name, get(name), grounds);
        atLeast(TEXT, '--bs-primary-text-emphasis', get('--bs-primary-text-emphasis'), [get('--bs-primary-bg-subtle')!]);
        for (const name of ['--brand-crate', '--brand-cat', '--brand-fill']) atLeast(SHAPE, name, get(name), grounds.slice(0, 2));
        // Bootstrap reads some colours as numbers: the same colours
        const numbers = (hex: string): string => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ');
        for (const name of ['--brand-accent', '--bs-primary', '--bs-link-color', '--bs-link-hover-color']) assert.equal(get(`${name}-rgb`), numbers(get(name)!), name);
    }
    const top = block(FRAME, '#topnav');
    for (const name of ['--brand-crate', '--brand-cat']) atLeast(SHAPE, name, top.get(name), [bar]);
    const active = SITE.match(/--topnav-active-bg:\s*(#[0-9a-f]{6})/)![1]!;
    atLeast(TEXT, 'the open page in the bar', '#ffffff', [active, bar]);
    atLeast(SHAPE, 'the open page in the bar', active, [bar]);
    // The kraft of the logo is no colour of the interface
    assert.equal(CSS.slice(CSS.indexOf('/* What Bootstrap')).replace(/#topnav \{[^}]*\}/, '').search(/--brand-cat|a8763e|d9a76c/i), -1);
});

test('contrast of the offline page and of the user guide, which have their own colours', () => {
    const page = offlinePage(texts).toString();
    const buttons = [...page.matchAll(/--button: (#[0-9a-f]{6})/g)].map((m) => m[1]!);
    assert.equal(buttons.length, 3);
    for (const colour of buttons) atLeast(TEXT, 'the button of the offline page', '#ffffff', [colour]);
    const guide = block(source('docs/site.css'), ':root');
    for (const name of ['--mk-primary', '--mk-primary-hover', '--mk-navy', '--mk-text']) atLeast(TEXT, name, guide.get(name), ['#ffffff', guide.get('--mk-tint')!, '#e9f0f1']);
    atLeast(SHAPE, '--mk-primary-bright', guide.get('--mk-primary-bright'), ['#ffffff', guide.get('--mk-tint')!]);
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
