// The text of the user guide (#200, modules/guide/text/): each section says the same in both languages, as far as a reader
// would miss it (its headings, tables, steps, commands, notes, links and the names of buttons), names every button as the app
// does, and every address people have still leads to its place.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { guideParts, sectionsOf, titlesOf, type SectionText } from '../src/modules/guide/parts.ts';
import { CHAPTERS } from '../src/modules/guide/sections.ts';
import { de, en, LEAD } from '../src/modules/guide/text/index.ts';
import { MODULES } from '../src/modules/registry.ts';
import { GUIDE_PICTURES, PICTURE_SIZES, type PictureName } from '../src/pages/assets.ts';
import { html } from '../src/pages/html.ts';
import { pageTexts } from '../src/pages/texts.ts';
import { brokenHtml, differences, record, wrongGerman, wrongMarkup } from './guide-helpers.ts';
import { allOn, assets, REPOSITORY_WEBROOT } from './pages-helpers.ts';
import { REPOSITORY, repositoryTexts, usedTexts } from './texts-helpers.ts';

/** The addresses of the guide of one file, and the parts with one. */
const ADDRESSES = ['installation', 'first-login', 'phone-app', 'dashboard', 'inventory-page', 'item-types', 'categories', 'tags', 'locations', 'adding-items', 'editing-items',
    'serial-numbers', 'expiry-dates', 'clients', 'checkout', 'consumables', 'barcode-scanning', 'terminal', 'product-lookup', 'modules', 'safety-data-sheets', 'cost-valuation',
    'forecasting', 'job-numbers', 'number-templates', 'webhooks', 'public-api', 'kits', 'csv', 'reports', 'manage-categories', 'manage-locations', 'users', 'remote-access', 'custom-https',
    'public-view', 'notifications', 'my-account', 'password-reset', 'dark-mode', 'database', 'internet', 'updates', 'admin-reset', 'roles', 'status-badges',
    'audit-history', 'changing-type', 'pick-client', 'location-labels', 'scan-several', 'product-lookup-off', 'nested-locations', 'check-places', 'email-notifications'];

const { node, scripts, used } = usedTexts();
/** The texts of the app. What only the guide itself uses does not count, nor what only the list of stored values has: "Restock"
 *  there is an entry of the activity log, "Aufgefüllt", and no button. Nor what the audit history calls a setting: "Modul". */
const NO_NAMES = ['server/src/modules/texts/stored.ts', 'server/src/modules/audit/setting-names.ts'];
const names = new Set([...used].filter(([, files]) => files.some((file) => !file.startsWith('server/src/modules/guide/') && !NO_NAMES.includes(file))).map(([text]) => text));
const german = new Set([...names].map((text) => repositoryTexts().translator('de')(text)));
const places = new Set([...titlesOf(en).keys()]);
const texts = [
    ...sectionsOf(en).map((section) => ({ ...section, lang: 'en' })),
    ...sectionsOf(de).map((section) => ({ ...section, lang: 'de' })),
];
const each = (check: (section: { readonly id: string; readonly lang: string; readonly text: SectionText }) => readonly string[]): string[] =>
    texts.flatMap((section) => check(section).map((found) => `${section.lang} ${section.id}: ${found}`));

test('every address people have leads to a section or a part', () => {
    assert.equal(new Set(ADDRESSES).size, 55);
    assert.deepEqual(ADDRESSES.filter((id) => !places.has(id)), []);
    const linked = [...node, ...scripts].flatMap((file) => [...readFileSync(join(REPOSITORY, file), 'utf8').replace(/^\s*(?:\/\/|\/?\*).*$/gm, '').matchAll(/\/UserGuide#([\w-]+)/g)]
        .map(([, id]) => ({ file, id: id! })));
    assert.ok(linked.length > 0, 'the pages link to the guide');
    assert.deepEqual(linked.filter(({ id }) => !places.has(id)), []);
});

test('the installation names each question of the installer, in its words and order, and no other', () => {
    const asked = [...readFileSync(join(REPOSITORY, 'linux/system/install.sh'), 'utf8').matchAll(/^\s*printf '([A-Z][^'(\[]*?):? [(\[][^']*'$/gm)].map((m) => m[1]);
    assert.equal(asked.length, 3);
    for (const lang of ['en', 'de']) {
        const text = readFileSync(join(REPOSITORY, `server/src/modules/guide/text/${lang}/server.ts`), 'utf8');
        assert.deepEqual([...text.matchAll(/<li><strong>([A-Z][^<]*)<\/strong>/g)].map((m) => m[1]).filter((name) => /clients|\?$/.test(name!)), asked, lang);
    }
});

test('the list of sections: no id twice, its modules and icons exist, its parts are in the text', () => {
    const sections = CHAPTERS.flatMap((chapter) => chapter.sections);
    const ids = sections.flatMap(({ id, parts = [] }) => [id, ...parts]);
    assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
    assert.deepEqual(sections.flatMap(({ modules = [] }) => modules).filter((key) => !MODULES.some((m) => m.key === key)), []);
    const icons = readFileSync(join(REPOSITORY, 'server/wwwroot/lib/bootstrap-icons/font/bootstrap-icons.min.css'), 'utf8');
    assert.deepEqual(sections.map(({ icon }) => icon).filter((icon) => !icons.includes(`.${icon}::before`)), []);
    const parts = new Map(sections.map(({ id, parts = [] }) => [id, [...parts]]));
    assert.deepEqual(each(({ id, text }) => {
        const found = record(text.body).parts.filter((part) => part !== '-');
        return JSON.stringify(found) === JSON.stringify(parts.get(id)) ? [] : [`${found} is not ${parts.get(id)}`];
    }), []);
});

test('both languages have the same headings, tables, steps, commands, notes, links and names of the app', () => {
    const texts = new Map(sectionsOf(de).map(({ id, text }) => [id, text]));
    assert.deepEqual(sectionsOf(en).flatMap(({ id, text }) => differences(record(text.body), record(texts.get(id)!.body)).map((found) => `${id}: ${found}`)), []);
});

test('a link leads to a place of the guide, a name is a text of the app, a module exists', () => {
    assert.deepEqual(each(({ text }) => {
        const { see, words, off } = record(text.body);
        return [...see.filter((id) => !places.has(id)), ...words.filter((word) => !names.has(word)), ...off.filter((key) => !MODULES.some((m) => m.key === key))];
    }), []);
    assert.deepEqual(['Consume', 'Restock', 'Consume (use stock)', 'Restock (add stock)', 'Refill'].filter((word) => names.has(word)), ['Consume (use stock)', 'Restock (add stock)', 'Refill']);
});

test('no text writes by hand what parts.ts writes, nor the name of a button', () => {
    assert.deepEqual(each(({ lang, text }) => wrongMarkup(record(text.body), lang === 'de' ? names.union(german) : names)), []);
});

test('the German text is neutral and short', () => {
    assert.deepEqual(texts.filter(({ lang }) => lang === 'de').flatMap(({ id, text }) => wrongGerman(text.title, record(text.body).markup).map((found) => `${id}: ${found}`)), []);
    assert.deepEqual([...CHAPTERS.map(({ key }) => de[key].title), LEAD.de].flatMap((title) => wrongGerman(title, '')), []);
});

test('each section is whole HTML, with every module on and with all of them off', () => {
    for (const [lang, guide] of [['en', en], ['de', de]] as const) for (const modules of [allOn(), Object.fromEntries(MODULES.map(({ key }) => [key, false]))]) {
        const g = guideParts(pageTexts(repositoryTexts(), lang), modules, titlesOf(guide), assets);
        for (const { id, text } of sectionsOf(guide)) assert.equal(brokenHtml(text.body(g).toString()), null, `${lang} ${id}`);
    }
});

test('each picture is in the guide once, its files are those of the list, and each has a text of its own in both languages', () => {
    const used = (lang: string) => texts.filter((section) => section.lang === lang).map(({ text }) => record(text.body));
    const names = used('en').flatMap(({ pictures }) => pictures), alts = ['en', 'de'].map((lang) => used(lang).flatMap(({ alts }) => alts));
    assert.deepEqual(names.toSorted(), Object.keys(PICTURE_SIZES).toSorted());
    assert.equal(new Set(alts.flat().filter((alt) => alt.trim() !== '')).size, 2 * names.length, 'a text for each, none twice');
    const folder = join(REPOSITORY_WEBROOT, 'img/guide');
    assert.deepEqual(readdirSync(folder).map((file) => `/img/guide/${file}`).toSorted(), [...GUIDE_PICTURES].toSorted());
    // A picture has 256 colours (pngquant), so it stays small; the server keeps all of them in memory
    let all = 0;
    for (const file of readdirSync(folder)) {
        const png = readFileSync(join(folder, file));
        assert.equal(png.toString('latin1', 1, 4), 'PNG', file);
        assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], PICTURE_SIZES[file.split('-')[0] as PictureName], `${file}: the size of PICTURE_SIZES`);
        assert.ok(png.length <= 100 * 1024, `${file} has ${png.length} bytes`);
        all += png.length;
    }
    assert.ok(all <= 2.6 * 1024 * 1024, `all have ${all} bytes`);
});

test('what the parts write', () => {
    const titles = titlesOf(en);
    const g = guideParts(pageTexts(repositoryTexts(), 'de'), allOn('email'), titles, assets);
    const written = (text: unknown): string => String(text);
    assert.equal(written(g.w('Check out to {0}', 'A & B')), '<b class="il-word">Ausleihen an A &amp; B</b>');
    assert.equal(written(g.path('Settings', 'Modules')), '<b class="il-word">Einstellungen</b> → <b class="il-word">Module</b>');
    assert.equal(written(g.file('Reusable')), '<code>Reusable</code>');
    assert.equal(written(g.see('check-places')), '<a href="#check-places">Check places</a>');
    assert.equal(written(g.see('kits', g.w('Save'))), '<a href="#kits"><b class="il-word">Speichern</b></a>');
    assert.equal(written(g.part('check-places', 'A < B')) + written(g.part(null, 'C')), '<h3 id="check-places">A &lt; B</h3><h3>C</h3>');
    assert.equal(written(g.steps(['a & b', html`<strong>c</strong>`])), '<ol><li>a &amp; b</li><li><strong>c</strong></li></ol>');
    assert.match(written(g.table(['', 'B'], [['a', g.yes], ['b', g.no]])), /<thead><tr><td><\/td><th scope="col">B<\/th><\/tr><\/thead><tbody><tr><td>a<\/td><td>.*✓.*ja.*<\/td><\/tr><tr><td>b<\/td><td>.*nein.*<\/td><\/tr><\/tbody>/);
    assert.match(written(g.code('a <b>\nc')), /<pre><code>a &lt;b&gt;\nc<\/code><\/pre><button type="button"[^>]*>Kopieren<\/button>/);
    assert.match(written(g.note('x')), /^<div class="il-note">/);
    assert.match(written(g.warn('x')), /^<div class="il-note il-note-alarm">/);
    const picture = written(g.picture('phone', 'A "phone"'));
    assert.match(picture, /^<div class="guide-picture guide-picture-tall"><img class="guide-light" src="\/img\/guide\/phone-de-light\.png\?v=[\w-]{43}" width="780" height="1688" alt="A &quot;phone&quot;"><img class="guide-dark" src="\/img\/guide\/phone-de-dark\.png\?v=[\w-]{43}" width="780" height="1688" alt="[^"]+" loading="lazy"><\/div>$/);
    assert.match(written(g.picture('desk', 'x')), /^<div class="guide-picture"><img [^>]*desk-de-light/);
    assert.equal(written(g.moduleOff('kits')), '');
    assert.match(written(g.moduleOff('email')), /Das Modul „E-Mail-Versand“ ist deaktiviert\. Ein Administrator kann das Modul aktivieren\. <a href="#modules">/);
    assert.throws(() => g.moduleOff('nothing'), RangeError);
});

test('the comparison finds what one language leaves out', () => {
    const whole: SectionText['body'] = (g) => html`${g.part('check-places', 'A')}${g.part(null, 'B')}<p>${g.w('Save')} ${g.path('Settings', 'Users')} ${g.see('kits')} ${g.file('Name')}</p>
${g.steps(['a', 'b'])}${g.table(['a', 'b'], [['x', g.yes], ['y', g.no]])}${g.note('n')}${g.warn('w')}${g.code('ls  # list\ncd')}${g.picture('desk', 'A picture')}${g.moduleOff('email')}`;
    const other = (change: Partial<Parameters<typeof whole>[0]>): string[] => differences(record(whole), record((g) => whole({ ...g, ...change })));
    const none = html``;
    assert.deepEqual(other({}), []);
    assert.deepEqual(other({ code: () => none }), ['code: ls\ncd / none']);
    assert.deepEqual(differences(record((g) => g.code('ls  # list')), record((g) => g.code('ls  # zeigen'))), [], 'a comment is translated');
    assert.equal(differences(record((g) => g.code('ls')), record((g) => g.code('rm'))).length, 1);
    for (const [name, list] of [['steps', 'steps'], ['table', 'tables'], ['note', 'notes'], ['warn', 'notes'], ['moduleOff', 'off'], ['picture', 'pictures'], ['part', 'parts'], ['see', 'see'], ['file', 'file'], ['w', 'words'], ['path', 'words']] as const)
        assert.ok(other({ [name]: () => none }).every((found) => found.startsWith(`${list}: `)) && other({ [name]: () => none }).length > 0, name);
    const table = (rows: (g: Parameters<typeof whole>[0]) => Parameters<Parameters<typeof whole>[0]['table']>[1]) => record((g) => g.table(['a', 'b'], rows(g)));
    assert.equal(differences(table((g) => [['x', g.yes]]), table((g) => [['x', g.no]])).length, 1, 'yes for no');
    assert.equal(differences(table(() => [['x', 'y']]), table(() => [['x']])).length, 1, 'a cell less');
    assert.deepEqual(differences(record((g) => html`${g.w('Save')}${g.w('Mark Lost')}`), record((g) => g.w('Save'))), ['words: Mark Lost only in one language']);
});

test('the rules find a button written by hand, foreign markup and wrong German', () => {
    const marks = (body: SectionText['body']): string[] => wrongMarkup(record(body), new Set(['Save', 'Cost & Valuation', 'Name']));
    for (const body of [() => html`<strong>Save</strong>`, () => html`<strong>Cost &amp; Valuation</strong>`, () => html`<em>Save</em>`, () => html`<code>Name</code>`,
        () => html`<strong>Save → Name</strong>`, () => html`<strong>Save &rarr; Name</strong>`, () => html`<strong>Save → Name is off</strong>`, () => html`<a href="#kits">x</a>`,
        () => html`<h3>x</h3>`, () => html`<p class="x">x</p>`, () => html`<table>`, (g) => g.note(html`<strong>Save</strong>`), (g) => g.steps([html`<img src="/x.png">`]),
        (g) => g.table(['a'], [[html`<strong>Save</strong>`]]), (g) => g.see('kits', 'Save')] as SectionText['body'][]) assert.notDeepEqual(marks(body), [], body.toString());
    assert.deepEqual(marks((g) => html`<p>Save <strong>Save:</strong> ${g.w('Save')} <strong>${g.w('Save')}</strong> <strong>${g.path('Save', 'Name')} x → y</strong> <kbd>x</kbd> ${g.file('Name')} ${g.see('kits', 'kits')}</p>`), []);
    for (const text of ['<p>Klicken Sie hier.</p>', '<p>In Ihrem Konto.</p>', '<p>Hier kannst du es.</p>', '<p>Dein Konto.</p>', '<p>Dann bitte warten.</p>', `<p>${'Wort '.repeat(26)}</p>`])
        assert.equal(wrongGerman('', text).length, 1, text);
    assert.equal(wrongGerman('Ihr Konto', '').length, 1, 'a title too');
    assert.deepEqual(wrongGerman('', record((g) => g.code('ls  # zeigt Ihre Daten\n# Sie\ncd /Ihr#Sie')).markup), ['Ihre', 'Sie'], 'the comments of commands too');
    assert.deepEqual(wrongGerman('Konto', `<p>Danach sind sie in ihrem Regal, z. B. bei den Dienstleistern. ${'Wort '.repeat(25)}</p><p>${'Wort '.repeat(25)}</p>`), []);
    for (const [page, ok] of [['<p>a</p><ul><li>b</li></ul>', true], ['<p><b>a</p></b>', false], ['<p>a', false], ['<p><ol></ol></p>', false], ['<li>a</li>', false], ['<ol><p>a</p></ol>', false]] as const)
        assert.equal(brokenHtml(page) === null, ok, page);
});
