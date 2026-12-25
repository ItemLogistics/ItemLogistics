// What a text of the user guide is made of (#200). A body in text/<language>/<chapter>.ts gets these functions as g and uses
// plain <p>, <ul><li>, <strong> (a lead word, never a button), <em>, <kbd> and <code> beside them, nothing else.
// test/guide-text.test.ts runs each body with a recorder in place of g and compares both languages by its calls.
import { guidePicture, PICTURE_SIZES, type Assets, type PictureName } from '../../pages/assets.ts';
import { attrs, html, join, type Html } from '../../pages/html.ts';
import type { PageTexts } from '../../pages/texts.ts';
import type { TextValue } from '../../lib/texts.ts';
import { MODULES, type ModuleMap } from '../registry.ts';
import { CHAPTERS, type ChapterKey, type PartId, type Place, type SectionOf } from './sections.ts';

/** Plain text, which is escaped, or markup. */
export type Text = string | Html;

export interface Guide {
    /** The name of a button, field, page or state, from the text catalog in the language of the guide. The key comes from the
     *  view: "Restock" is an entry of the activity log ("Aufgefüllt"), the buttons are "Refill" and "Restock (add stock)".
     *  Not called t: the guide does not count as a use of a text (test/texts-used.test.ts) */
    w(text: string, ...values: TextValue[]): Html;
    /** The way to a page, each step as w() with arrows between: path('Settings', 'Modules') */
    path(...texts: string[]): Html;
    /** A word that stands like this in a file, such as a heading of a CSV file: never translated */
    file(word: string): Html;
    /** A link to a section or part, with its title or, where the sentence needs them, other words */
    see(id: Place, words?: Text): Html;
    /** A heading inside a section, with an id where an address points to it (sections.ts) */
    part(id: PartId | null, title: string): Html;
    /** A numbered list */
    steps(items: readonly Text[]): Html;
    /** A table that scrolls on a phone */
    table(head: readonly Text[], rows: readonly (readonly Text[])[]): Html;
    /** The cells of a table of who may do what, with a word for screen readers */
    readonly yes: Html;
    readonly no: Html;
    /** A hint */
    note(text: Text): Html;
    /** A warning */
    warn(text: Text): Html;
    /** Commands or the lines of a file, with a button that copies them */
    code(text: string): Html;
    /** A picture of a page in the language and the theme of the guide, made by tests/e2e/guide-pictures.sh. alt: what it shows */
    picture(name: PictureName, alt: string): Html;
    /** A note while that module is off, else nothing. For a part: a whole section has its modules in sections.ts */
    moduleOff(key: string): Html;
}

export interface SectionText {
    readonly title: string;
    readonly body: (g: Guide) => Html;
}
/** The text of a chapter in one language: its title and every section sections.ts has for it. */
export type ChapterText<K extends ChapterKey> = { readonly title: string } & { readonly [S in SectionOf<K>]: SectionText };
/** The chapters of a guide in one language. */
export type GuideText = { readonly [K in ChapterKey]: ChapterText<K> };

/** Every section with its text, in the order of the guide. */
export const sectionsOf = (text: GuideText): { readonly id: string; readonly text: SectionText }[] => CHAPTERS.flatMap(({ key, sections }) =>
    sections.map(({ id }) => ({ id, text: (text[key] as unknown as Readonly<Record<string, SectionText>>)[id]! })));

/** The titles see() shows: of the sections, and of the parts with an id, which only their bodies know. */
export function titlesOf(text: GuideText): ReadonlyMap<string, string> {
    const titles = new Map<string, string>(), none = html``, nothing = () => none;
    const reader: Guide = {
        w: nothing, path: nothing, file: nothing, see: nothing, steps: nothing, table: nothing, note: nothing, warn: nothing, code: nothing, picture: nothing, moduleOff: nothing, yes: none, no: none,
        part: (id, title) => {
            if (id !== null) titles.set(id, title);
            return none;
        },
    };
    for (const { id, text: { title, body } } of sectionsOf(text)) {
        titles.set(id, title);
        body(reader);
    }
    return titles;
}

/** The parts for a page. texts: in the language of the guide, which can differ from that of the page around it. */
export function guideParts({ t, lang }: PageTexts, modules: ModuleMap, titles: ReadonlyMap<string, string>, assets: Assets): Guide {
    const w: Guide['w'] = (text, ...values) => html`<b class="il-word">${t(text, ...values)}</b>`;
    const see: Guide['see'] = (id, words) => html`<a href="#${id}">${words ?? titles.get(id)!}</a>`;
    const note = (kind: string, icon: string, text: Text): Html => html`<div class="${kind}"><i class="bi ${icon}" aria-hidden="true"></i><div>${text}</div></div>`;
    const cells = (row: readonly Text[]): Html => join(row.map((cell) => html`<td>${cell}</td>`));
    return {
        w, see,
        path: (...texts) => join(texts.map((text, i) => html`${i === 0 ? '' : ' → '}${w(text)}`)),
        file: (word) => html`<code>${word}</code>`,
        part: (id, title) => html`<h3${attrs({ id })}>${title}</h3>`,
        steps: (items) => html`<ol>${join(items.map((item) => html`<li>${item}</li>`))}</ol>`,
        table: (head, rows) => html`<div class="table-responsive"><table class="table"><thead><tr>${
            join(head.map((cell) => (cell === '' ? html`<td></td>` : html`<th scope="col">${cell}</th>`)))}</tr></thead><tbody>${
            join(rows.map((row) => html`<tr>${cells(row)}</tr>`))}</tbody></table></div>`,
        yes: html`<span aria-hidden="true">✓</span><span class="visually-hidden">${t('yes')}</span>`,
        no: html`<span class="visually-hidden">${t('no')}</span>`,
        note: (text) => note('il-note', 'bi-info-circle', text),
        warn: (text) => note('il-note il-note-alarm', 'bi-exclamation-triangle', text),
        code: (text) => html`<div class="guide-code"><pre><code>${text}</code></pre><button type="button" class="btn il-btn guide-copy no-print" data-copied="${t('Copied')}">${t('Copy')}</button></div>`,
        // guide.css shows the one of the theme. The light one is always loaded, as paper is light; the dark one only where it is seen
        picture: (name, alt) => {
            const [width, height] = PICTURE_SIZES[name], tall = height > width ? ' guide-picture-tall' : '';
            return html`<div class="guide-picture${tall}"><img class="guide-light" src="${guidePicture(assets, name, lang, 'light')}" width="${width}" height="${height}" alt="${alt}">${
                html`<img class="guide-dark" src="${guidePicture(assets, name, lang, 'dark')}" width="${width}" height="${height}" alt="${alt}" loading="lazy">`}</div>`;
        },
        moduleOff: (key) => {
            const module = MODULES.find((m) => m.key === key);
            if (module === undefined) throw new RangeError(`no module ${key}`);
            return modules[key] !== false ? html`` : note('il-note', 'bi-info-circle',
                html`${t('The {0} module is disabled.', t(module.name))} ${t('An administrator can enable the module.')} ${see('modules')}`);
        },
    };
}
