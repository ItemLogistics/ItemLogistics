// The public stock page in Node (#65 step 8g, modules/public-view) against what the contract test recorded: the items of
// each recorded page are read back from its record, put in another order and rendered again; the page must give the same
// whole fingerprint, so the groups come in the recorded order (the language's collation, the items without a category
// last), with every row, label and class. Its own style (#199). The route: for everybody,
// switched on only by exactly "true", the items marked public by name (binary, then Id), a kit with what its parts allow, the headers of
// the record (a frame on any site, no token, no cache headers), 503 without the database, the error page after a failure.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { groupByCategory, publicPage, stamp, type PublicItem } from '../src/modules/public-view/view.ts';
import { CONSUMABLE, KIT, REUSABLE, type ItemType } from '../src/stock/items.ts';
import { accessTo, type At } from './any-db.ts';
import { ownHeaders } from './contract-records.ts';
import { assets, context, fingerprintLib, shell, texts } from './pages-helpers.ts';
import { rows, setting, sql } from './notify-helpers.ts';
import { signinDb } from './signin-helpers.ts';
import { addUnit } from './stock-read-helpers.ts';

const EXPECTED = new URL('../../tests/contract/expected/', import.meta.url);
type Recorded = { fingerprint?: { shell: string }; answer?: { fingerprint?: { shell: string } } };
const json = (name: string) => JSON.parse(readFileSync(new URL(name, EXPECTED), 'utf8')) as Record<string, Recorded>;
const headers = JSON.parse(readFileSync(new URL('headers.json', EXPECTED), 'utf8')) as Record<string, { names: string[] }>;
// The recorded pages: the seed's (phase A) and the data fixtures' (pages-data, times masked)
const RECORDS = [
    ...['en', 'de'].map((lang) => ({ lang, shell: json('fingerprints.json')[`public|anonymous|${lang}`]!.fingerprint!.shell, maskTimes: false })),
    ...[['en', 'public|anonymous|en'], ['de', 'public-de|anonymous|de']].map(([lang, key]) =>
        ({ lang: lang!, shell: json('writes-pages-data.json')[key!]!.answer!.fingerprint!.shell, maskTimes: true })),
];
const TYPES: Readonly<Record<string, ItemType>> = { Reusable: REUSABLE, Mehrweg: REUSABLE, Consumable: CONSUMABLE, Verbrauch: CONSUMABLE, Kit: KIT };

/** The items of a recorded page, in its order, from the lines of its shell. */
function recordedItems(lines: string[]): PublicItem[] {
    const items: PublicItem[] = [];
    const attr = (line: string, name: string) => {
        const m = line.match(new RegExp(` ${name}=("(?:[^"\\\\]|\\\\.)*")`));
        return m === null ? null : (JSON.parse(m[1]!) as string);
    };
    let group = { name: null as string | null, color: null as string | null };
    let item: { name: string; type: ItemType; location: string | null } | null = null;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        const next = () => JSON.parse(lines[++i]!) as string;
        if (line === '<h2 class="category-label">') {
            group = { name: null, color: null };
            if (lines[i + 1]!.startsWith('<span class="cat-swatch"')) {
                group.color = attr(lines[i + 1]!, 'style')!.replace(/^background:/, '');
                i += 2;
            }
            if (lines[i + 1]!.startsWith('"')) group.name = next();
        } else if (/^<i class="bi bi-[a-z-]+ item-type"/.test(line) && lines[i - 1] === '<div class="item-row">') {
            item = { name: '', type: TYPES[attr(line, 'title')!]!, location: null };
        } else if (line.startsWith('<div class="item-name"') && item !== null) item.name = next();
        else if (line === '<i aria-hidden="true" class="bi bi-geo-alt">' && item !== null) {
            i++;
            item.location = next();
        } else if (line.startsWith('<div class="qty ') && item !== null) {
            const cls = attr(line, 'class')!;
            i += 3; // the icon and the text's <div>
            items.push({ ...item, available: Number(next().match(/^-?\d+/)![0]), low: cls.endsWith('qty-low'),
                categoryName: group.name, categoryColor: group.color });
            item = null;
        }
    }
    return items;
}

test('the public page equals each recorded one, whole, its groups in the recorded order from any order of the items', () => {
    assert.equal(RECORDS.length, 4);
    for (const record of RECORDS) {
        const lines = readFileSync(new URL(`shells/${record.shell}.txt`, EXPECTED), 'utf8').trimEnd().split('\n');
        const items = recordedItems(lines);
        assert.ok(items.length > 0, record.shell);
        // The groups reversed, the items of each kept in their order
        const shuffled = groupByCategory(items, record.lang).reverse().flatMap((g) => g.items);
        const ctx = context({ lang: record.lang, returnUrl: '%2FPublic', tz: 'Europe/Berlin' });
        const page = publicPage(ctx, shuffled, new Date(Date.UTC(2026, 11, 21, 9, 8, 7, 654))).toString();
        assert.equal(fingerprintLib.fingerprint(page, { whole: true, maskTimes: record.maskTimes }).record.shell, record.shell,
            `${record.lang} ${record.shell}`);
    }
    // The data fixtures' categories, as .NET ordered them in both languages; the swatch is the colour of the group's first item
    const fixtures = recordedItems(readFileSync(new URL(`shells/${RECORDS[2]!.shell}.txt`, EXPECTED), 'utf8').split('\n'));
    for (const lang of ['en', 'de'])
        assert.deepEqual(groupByCategory([...fixtures].reverse(), lang).map((g) => g.key).slice(1),
            ['Äpfel', 'apple', 'Cables', 'Werkzeug', 'Zange', 'Zubehör', '']);
});

test('the time of the page: seven digits of the second in datetime, the "u" form as its text', () => {
    assert.deepEqual(stamp(new Date(Date.UTC(2026, 0, 2, 3, 4, 5, 60))), { round: '2026-01-02T03:04:05.0600000Z', universal: '2026-01-02 03:04:05Z' });
    const page = publicPage(context(), [], new Date(Date.UTC(2026, 0, 2, 3, 4, 5, 60))).toString();
    assert.match(page, /Updated <time class="js-dt" datetime="2026-01-02T03:04:05\.0600000Z" data-fmt="datetime-short">2026-01-02 03:04:05Z<\/time>/);
});

test('the page has its own style: the colours of the light theme of site.css, and no theme script or other style sheet of the app', () => {
    const one: PublicItem = { name: 'A', type: KIT, location: null, available: 0, low: false, categoryName: null, categoryColor: null };
    const site = readFileSync(new URL('../wwwroot/css/site.css', import.meta.url), 'utf8');
    // The light theme's block, then what both themes share
    const start = site.indexOf(':root, [data-bs-theme="light"] {'), shared = site.indexOf(':root, [data-bs-theme] {');
    assert.ok(start > 0 && shared > start);
    const colours = (css: string) => new Map([...css.matchAll(/(--(?:il|brand)-[\w-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1]!, m[2]!]));
    const light = new Map([...colours(site.slice(start, site.indexOf('}', start))), ...colours(site.slice(shared, site.indexOf('}', shared)))]);
    for (const list of [null, [], [one]]) {
        const page = publicPage(context(), list, new Date(0)).toString();
        const style = page.slice(page.indexOf('<style>'), page.indexOf('</style>')), body = page.slice(page.indexOf('<body>'));
        const own = new Map([...colours(style)].filter(([name]) => name.startsWith('--il-')));
        assert.ok(own.size > 10);
        for (const [name, colour] of own) assert.equal(colour, light.get(name), name);
        for (const [, name] of style.matchAll(/var\((--[\w-]+)/g)) assert.ok(own.has(name!), name);
        // Beside them only white on the bar and the two colours of the mark on dark ground (docs/brand.md)
        assert.deepEqual([...style.matchAll(/(?<!--il-[\w-]+: )#[0-9a-f]{3,8}\b/g)].map((m) => m[0]), ['#fff', '#7dbbc6', '#d9a76c']);
        for (const [, size] of style.matchAll(/font-size: ([\d.]+)px/g)) assert.ok(Number(size) >= 12.5, size);
        assert.doesNotMatch(style, /text-transform|prefers-color-scheme/);
        assert.doesNotMatch(body, /style="/);
        assert.doesNotMatch(page, /theme\.js|data-bs-theme/);
        assert.deepEqual([...page.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]),
            ['/lib/bootstrap/css/bootstrap.min.css', '/lib/bootstrap-icons/font/bootstrap-icons.min.css']);
        assert.equal([...body.matchAll(/<h1[ >]/g)].length, 1);
    }
});

const KEY = 'public-test-'.padEnd(43, 'k');
const NOW = Date.UTC(2026, 11, 21, 12);

function request(values: { lang?: string; roles?: string | null; shell?: string | null; method?: string } = {}) {
    const h: Record<string, string> = { [KEY_HEADER]: KEY, [CULTURE_HEADER]: values.lang ?? 'en' };
    if (values.roles !== undefined && values.roles !== null) h[ROLES_HEADER] = values.roles;
    if (values.shell !== null) h[SHELL_HEADER] = values.shell ?? encodeShell(shell({ path: '/Public', returnUrl: '%2FPublic' }));
    return new Request('http://node/Public', { headers: h, method: values.method ?? 'GET' });
}

function addItem(file: At, name: string, v: { type?: number; quantity?: number; minimum?: number; isPublic?: boolean; category?: number | null } = {}) {
    sql(file, `INSERT INTO InventoryItems (Name, Quantity, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, CreatedAt, UpdatedAt,
        CreatedByUserId, ItemType, CategoryId, CheckedOutCount, LostCount, OutForMaintenanceCount) VALUES (?, ?, 0, ?, ?, 0, '2026-01-01', '2026-01-01', 1, ?, ?, ?, 0, 0)`,
    name, v.quantity ?? 5, v.minimum ?? 0, v.isPublic === false ? 0 : 1, v.type ?? CONSUMABLE, v.category ?? null, v.type === REUSABLE ? 2 : null);
    return Number(rows(file, 'SELECT max(Id) AS Id FROM InventoryItems')[0]!['Id']);
}

test('GET /Public: switched on only by "true", the public items by name, with the recorded headers', async (t) => {
    const file = signinDb(t);
    sql(file, `INSERT INTO Categories (Id, Name, Color, LocationRequired) VALUES (1, 'Tools', '#123456', 0), (2, 'Bags', NULL, 0)`);
    const stakes = addItem(file, 'Stakes', { quantity: 7, category: 1 });
    const kit = addItem(file, 'Camp Kit', { type: KIT, quantity: 0, category: 1 });
    sql(file, 'INSERT INTO KitComponents (KitItemId, ComponentItemId, Quantity) VALUES (?, ?, 1)', kit, stakes);
    addItem(file, 'Drill', { type: REUSABLE, quantity: 3, minimum: 1, category: 2 });
    addItem(file, 'Loose', { quantity: -2 });
    addItem(file, 'Hidden', { isPublic: false, category: 2 });
    addItem(file, 'Bag', { quantity: 1, minimum: 4, category: 2 });
    const app = createApp(KEY, texts, () => {}, { assets, db: accessTo(file), now: () => NOW });
    const page = async (values: Parameters<typeof request>[0] = {}) => {
        const res = await app.request(request(values));
        assert.equal(res.status, 200);
        assert.deepEqual([...res.headers.keys()].sort(), ownHeaders(headers['public-view|anonymous|en']!.names));
        assert.deepEqual([res.headers.get('x-frame-options'), res.headers.get('content-security-policy')], ['ALLOWALL', 'frame-ancestors *']);
        return res.text();
    };
    for (const value of [null, 'True', 'true ', 'yes']) {
        setting(file, 'public.view.enabled', value);
        assert.match(await page(), /Public view is not enabled\./, String(value));
    }
    setting(file, 'public.view.enabled', 'true');
    const on = await page({ roles: 'Admin' });
    const shown = [...on.matchAll(/<div class="item-name" title="([^"]*)">/g)].map((m) => m[1]);
    // Bags (Bag, Drill), then Tools (Camp Kit, Stakes), then the item without a category
    assert.deepEqual(shown, ['Bag', 'Drill', 'Camp Kit', 'Stakes', 'Loose']);
    // Each state has its colour, its own icon and its words
    const states = (html: string) => [...html.matchAll(/<div class="qty (qty-[a-z]+)"><i class="bi (bi-[a-z-]+)" aria-hidden="true"><\/i><div>([^<]*)(?:<div>([^<]*)<\/div>)?<\/div><\/div>/g)]
        .map((m) => m.slice(1).filter((part) => part !== undefined).join(' '));
    assert.deepEqual(states(on), ['qty-low bi-exclamation-triangle 1 in stock Low Stock', 'qty-low bi-exclamation-triangle 1 available Low Stock',
        'qty-ok bi-check-circle 7 available', 'qty-ok bi-check-circle 7 in stock', 'qty-ok bi-check-circle -2 in stock']);
    const types = (html: string) => [...html.matchAll(/<i class="bi (bi-[a-z-]+) item-type" role="img" title="([^"]*)"><\/i>/g)].map((m) => `${m[1]} ${m[2]}`);
    // The rows, then the footer that explains the icons
    assert.deepEqual(types(on), ['bi-box Consumable', 'bi-arrow-repeat Reusable', 'bi-box-seam Kit', 'bi-box Consumable', 'bi-box Consumable',
        'bi-arrow-repeat Reusable', 'bi-box Consumable', 'bi-box-seam Kit']);
    assert.match(on, /<span class="cat-swatch" style="background:#123456"><\/span>\s*Tools/);
    // A stored value that is no colour, as from a backup of before the rule, does not reach the style
    sql(file, "UPDATE Categories SET Color = '#123456;position:fixed;inset:0' WHERE Id = 1");
    const plain = await page();
    assert.ok(!plain.includes('cat-swatch" style') && !plain.includes('inset:0') && /<div class="item-name" title="Stakes">/.test(plain));
    sql(file, "UPDATE Categories SET Color = '#123456' WHERE Id = 1");
    assert.match(on, /<span>5 items<\/span>/);
    const de = await page({ lang: 'de' });
    assert.ok(states(de).includes('qty-low bi-exclamation-triangle 1 verfügbar Knapp'));
    assert.match(de, /title="Verbrauch"/);
    // Without a kit the footer does not name one
    sql(file, 'UPDATE InventoryItems SET IsPublic = 0 WHERE Id = ?', kit);
    assert.doesNotMatch(await page(), /box-seam/);
    sql(file, 'UPDATE InventoryItems SET IsPublic = 0');
    assert.match(await page(), /No items are marked as public yet\./);
});

test('GET /Public: a part in a machine (#11) counts as checked out, as if a person had it', async (t) => {
    const file = signinDb(t);
    setting(file, 'public.view.enabled', 'true');
    const ram = addItem(file, 'RAM', { type: REUSABLE, quantity: 5 }), laptop = addUnit(file, addItem(file, 'Laptop', { type: REUSABLE, isPublic: false }), 'L1');
    sql(file, "INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost) VALUES (?, 'Laptop (S/N L1)', 2, '2026-01-02', 0)", ram);
    const app = createApp(KEY, texts, () => {}, { assets, db: accessTo(file), now: () => NOW });
    const page = async () => (await app.request(request())).text(), lent = await page();
    assert.match(lent, /<div>3 available<\/div>/);
    sql(file, 'UPDATE CheckoutRecords SET InstalledInUnitId = ?', laptop);
    assert.equal(await page(), lent);
});

test('GET /Public: a kit shows how many can be put together from its parts, which need not be public', async (t) => {
    const file = signinDb(t);
    setting(file, 'public.view.enabled', 'true');
    const lamp = addItem(file, 'Lamp', { type: REUSABLE, quantity: 9, isPublic: false }), fuse = addItem(file, 'Fuse', { quantity: 7, isPublic: false });
    const part = (kit: number, item: number, quantity: number): void =>
        sql(file, 'INSERT INTO KitComponents (KitItemId, ComponentItemId, Quantity) VALUES (?, ?, ?)', kit, item, quantity);
    const light = addItem(file, 'Light Kit', { type: KIT, quantity: 0, minimum: 3 });
    part(light, lamp, 1);
    part(light, fuse, 2);
    // A file changed by hand can have a kit in a kit
    const stage = addItem(file, 'Stage Kit', { type: KIT, quantity: 0 });
    part(stage, addItem(file, 'Inner Kit', { type: KIT, quantity: 0, isPublic: false }), 1);
    part(stage + 1, fuse, 1);
    addItem(file, 'Empty Kit', { type: KIT, quantity: 4 });
    const app = createApp(KEY, texts, () => {}, { assets, db: accessTo(file), now: () => NOW });
    const shown = async () => [...(await (await app.request(request())).text())
        .matchAll(/<div class="item-name" title="([^"]*)">[^]*?<div class="qty (qty-[a-z]+)"><i [^>]*><\/i><div>([^<]*)/g)].map((m) => m.slice(1).join(' '));
    assert.deepEqual(await shown(), ['Empty Kit qty-zero 0 available', 'Light Kit qty-low 3 available', 'Stage Kit qty-ok 7 available']);
    sql(file, 'UPDATE InventoryItems SET Quantity = 1 WHERE Id = ?', fuse);
    assert.deepEqual(await shown(), ['Empty Kit qty-zero 0 available', 'Light Kit qty-zero 0 available', 'Stage Kit qty-ok 1 available']);
});

test('GET /Public: a serial number is not shown, and an item with single pieces looks as without', async (t) => {
    const file = signinDb(t);
    setting(file, 'public.view.enabled', 'true');
    const drill = addItem(file, 'Drill', { type: REUSABLE, quantity: 3 });
    const app = createApp(KEY, texts, () => {}, { assets, db: accessTo(file), now: () => NOW });
    const page = async () => (await app.request(request())).text();
    const before = await page();
    addUnit(file, drill, 'FXCBLTOXZ');
    const after = await page();
    assert.ok(after.includes('Drill') && !after.includes('FXCBLTOXZ'));
    assert.equal(after, before);
});

test('GET /Public: a location inside another one (#23) is named alone', async (t) => {
    const file = signinDb(t);
    setting(file, 'public.view.enabled', 'true');
    sql(file, "UPDATE InventoryItems SET Location = 'Box 7' WHERE Id = ?", addItem(file, 'Drill'));
    sql(file, "INSERT INTO Locations (Id, Name) VALUES (1, 'Shelf A'), (2, 'Box 7')");
    const app = createApp(KEY, texts, () => {}, { assets, db: accessTo(file), now: () => NOW });
    const page = async () => (await app.request(request())).text();
    const before = await page();
    sql(file, 'UPDATE Locations SET ParentId = 1 WHERE Id = 2');
    assert.equal(await page(), before);
    assert.match(before, /<div class="item-location"><i class="bi bi-geo-alt" aria-hidden="true"><\/i> Box 7<\/div>/);
});

test('GET /Public: every public item is read, also past the first page of 1,000, and put by name', async (t) => {
    const file = signinDb(t);
    setting(file, 'public.view.enabled', 'true');
    sql(file, `WITH RECURSIVE "n" ("i") AS (SELECT 1 UNION ALL SELECT "i" + 1 FROM "n" WHERE "i" < 2500)
        INSERT INTO InventoryItems (Name, Quantity, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, CreatedAt, UpdatedAt,
        CreatedByUserId, ItemType) SELECT 'item ' || substr(CAST(12501 - "i" AS TEXT), 2), 1, 0, 0, CASE WHEN "i" % 500 = 0 THEN 0 ELSE 1 END, 0, '2026-01-01', '2026-01-01', 1, 0 FROM "n"`);
    const res = await createApp(KEY, texts, () => {}, { assets, db: accessTo(file), now: () => NOW }).request(request());
    const shown = [...(await res.text()).matchAll(/<div class="item-name" title="([^"]*)">/g)].map((m) => m[1]!);
    assert.equal(shown.length, 2495);
    assert.deepEqual([shown[0], shown[2494]], ['item 0002', 'item 2500']);
    assert.deepEqual(shown, [...shown].sort());
});

test('GET /Public: 503 without the database, 500 without a shell context, the error page after the context is read', async (t) => {
    const lines: string[] = [];
    assert.equal((await createApp(KEY, texts, () => {}, { assets }).request(request())).status, 503);
    const file = signinDb(t);
    setting(file, 'public.view.enabled', 'true');
    addItem(file, 'Broken', { type: 9 });
    const app = createApp(KEY, texts, (level, msg) => lines.push(`${level} ${msg}`), { assets, db: accessTo(file) });
    assert.deepEqual([(await app.request(request({ shell: null }))).status, lines.length], [500, 1]);
    const res = await app.request(request({ lang: 'de' }));
    assert.deepEqual([res.status, res.headers.get('content-type')], [500, 'text/html; charset=utf-8']);
    assert.match(await res.text(), /<title>Fehler - ItemLogistics<\/title>/);
    const head = await app.request(request({ method: 'HEAD' }));
    assert.deepEqual([head.status, await head.text()], [500, '']);
    assert.deepEqual(lines, Array<string>(3).fill('error request failed'));
});
