// GET /UserGuide (alias /UserGuide/Index), for any signed-in visitor (#200): the whole user guide on one page of the app, so every
// address (/UserGuide#phone-app) works without a script and the search of the browser finds everything. The texts are in text/,
// their order and addresses in sections.ts. It opens in the language of the app; ?lang= shows it in another one and leaves the
// app as it is, so contents, notes and buttons of the guide speak its language, desk and menu that of the app.
// The page holds the sign-in's token (the layout), so tokenHeaders.
import type { Context, Hono } from 'hono';
import { decodeQueryPart, queryValues, unescapeDataString } from '../../lib/aspnet-query.ts';
import { escapeDataString } from '../../lib/dotnet-case.ts';
import { refused, SIGNED_IN } from '../../lib/guard.ts';
import { APP_NAME } from '../../pages/brand.ts';
import { pageContext, type PageContext, type PageDeps } from '../../pages/context.ts';
import { markPage } from '../../pages/error-page.ts';
import { tokenHeaders } from '../../pages/headers.ts';
import { attrs, html, join, pageResponse, type Html } from '../../pages/html.ts';
import { layout } from '../../pages/layout/index.ts';
import { LANGUAGE_NAMES } from '../../pages/layout/nav.ts';
import { pageTexts, type PageTexts } from '../../pages/texts.ts';
import type { Texts } from '../texts/catalog.ts';
import { guideParts, titlesOf, type GuideText, type SectionText } from './parts.ts';
import { CHAPTERS } from './sections.ts';
import { de, en, LEAD } from './text/index.ts';

export type GuideLanguage = keyof typeof LEAD;
const OTHER: Readonly<Record<GuideLanguage, GuideLanguage>> = { en: 'de', de: 'en' };
const isLanguage = (code: string | undefined): code is GuideLanguage => code !== undefined && Object.hasOwn(LEAD, code);

export interface GuideDeps extends PageDeps {
    /** The version of the app, for the first line on paper */
    readonly version: string;
}

interface Section {
    readonly id: string;
    readonly icon: string;
    readonly text: SectionText;
    /** The modules it needs */
    readonly modules: readonly string[];
}
interface Chapter {
    readonly key: string;
    readonly title: string;
    /** Not in the language of the guide yet, so it is in English */
    readonly foreign: boolean;
    readonly sections: readonly Section[];
}

function chaptersOf(lang: GuideLanguage): { readonly chapters: readonly Chapter[]; readonly titles: ReadonlyMap<string, string> } {
    const written: { readonly [K in keyof GuideText]: GuideText[K] | null } = lang === 'en' ? en : de;
    const text = Object.fromEntries(CHAPTERS.map(({ key }) => [key, written[key] ?? en[key]])) as unknown as GuideText;
    const chapters = CHAPTERS.map(({ key, sections }) => ({
        key, title: text[key].title, foreign: written[key] === null,
        sections: sections.map(({ id, icon, modules = [] }) => ({ id, icon, modules, text: (text[key] as unknown as Readonly<Record<string, SectionText>>)[id]! })),
    }));
    return { chapters, titles: titlesOf(text) };
}
const GUIDES = { en: chaptersOf('en'), de: chaptersOf('de') };

/** The first module of a section that is off. */
const offModule = (ctx: PageContext, { modules }: Section): string | undefined => modules.find((key) => ctx.modules[key] === false);
/** The language of a part that is not in the one around it. */
const inEnglish = (chapter: Chapter): Html => attrs({ lang: chapter.foreign ? 'en' : null });

/** The contents: a list beside the text, up to 899px a select above it. guide.js marks the section in view. */
function contents(ctx: PageContext, chapters: readonly Chapter[], { t, lang }: PageTexts): Html {
    const off = (section: Section): boolean => offModule(ctx, section) !== undefined;
    return html`
<nav id="guide-contents" class="page-sidenav il-side no-print" aria-label="${t('Contents')}" lang="${lang}">
    <select id="guide-select" class="form-select page-sidenav-select" aria-label="${t('Go to a section')}">${join(chapters.map((chapter) => html`
        <optgroup label="${chapter.title}"${inEnglish(chapter)}>${join(chapter.sections.map((section) => html`
            <option value="${section.id}">${section.text.title}${off(section) ? ` (${t('Disabled')})` : ''}</option>`))}
        </optgroup>`))}
    </select>
    <div class="guide-list">${join(chapters.map((chapter) => html`
        <div class="page-sidenav-section"${inEnglish(chapter)}>${chapter.title}</div>${join(chapter.sections.map((section) => html`
        <a href="#${section.id}" class="nav-link il-line"><i class="bi ${section.icon}" aria-hidden="true"></i><span><span${inEnglish(chapter)}>${section.text.title}</span>${
            off(section) ? html` <small>${t('Disabled')}</small>` : ''}</span></a>`))}`))}
    </div>
</nav>`;
}

export function userGuideBody(ctx: PageContext, lang: GuideLanguage, texts: PageTexts, version: string): Html {
    const { t } = texts, { chapters, titles } = GUIDES[lang], other = OTHER[lang];
    const g = guideParts(texts, ctx.modules, titles);
    const section = (chapter: Chapter, one: Section): Html => {
        const off = offModule(ctx, one), own = attrs({ lang: chapter.foreign ? lang : null });
        return html`
    <section id="${one.id}" class="il-sheet"${inEnglish(chapter)}>
        <div class="il-grp"><i class="bi ${one.icon}" aria-hidden="true"></i><h2>${one.text.title}</h2>
            <button type="button" class="btn il-btn il-btn-quiet il-btn-sq guide-print no-print" title="${t('Print this section')}" aria-label="${t('Print this section')}"${own}><i class="bi bi-printer" aria-hidden="true"></i></button></div>
        <div class="guide-body">${off === undefined ? '' : html`<div${own}>${g.moduleOff(off)}</div>`}${
            chapter.foreign ? html`<p class="guide-foreign"${own}>${t('This section is not translated yet.')}</p>` : ''}${one.text.body(g)}
        </div>
    </section>`;
    };
    // The contract test cuts out what is in the article and in the contents, and nothing else (tests/contract/lib/digest.mjs)
    return html`
<link rel="stylesheet" href="${ctx.assets.asset('/css/guide.css')}" />
<div class="page-layout">${contents(ctx, chapters, texts)}
<article id="guide-text" class="page-content" lang="${lang}">
    <div class="print-title">${APP_NAME} - ${t('User Guide')} - v${version}</div>
    <div class="guide-head">
        <h1>${t('User Guide')}</h1>
        <a href="/UserGuide${lang === ctx.lang ? `?lang=${other}` : ''}" id="guide-language" class="btn il-btn no-print" lang="${other}" hreflang="${other}"><i class="bi bi-translate" aria-hidden="true"></i>${LANGUAGE_NAMES[other]}</a>
        <button type="button" id="guide-print" class="btn il-btn no-print"><i class="bi bi-printer" aria-hidden="true"></i>${t('Print the guide')}</button>
    </div>
    <p class="guide-lead">${LEAD[lang]}</p>${join(chapters.map((chapter) => html`
    <div class="guide-chapter" role="group" aria-labelledby="guide-chapter-${chapter.key}">
    <p id="guide-chapter-${chapter.key}" class="guide-chapter-title"${inEnglish(chapter)}>${chapter.title}</p>${join(chapter.sections.map((one) => section(chapter, one)))}
    </div>`))}
</article>
</div>
`;
}

/** The address the language links of the app return to: without ?lang=, or the guide would stay in the language of before. */
export function withoutLang(returnUrl: string): string {
    const typed = unescapeDataString(returnUrl), at = typed.indexOf('?');
    if (at === -1) return returnUrl;
    const pairs = typed.slice(at + 1).split('&'), rest = pairs.filter((pair) => decodeQueryPart(pair.split('=', 1)[0]!).toLowerCase() !== 'lang');
    if (rest.length === pairs.length) return returnUrl;
    const kept = rest.join('&');
    return escapeDataString(typed.slice(0, at) + (kept === '' ? '' : `?${kept}`));
}

/** asked: ?lang= of the address; an unknown one counts as none. */
export function userGuidePage(ctx: PageContext, deps: { readonly texts: Texts; readonly version: string }, asked?: string): Html {
    const lang = isLanguage(asked) ? asked : isLanguage(ctx.lang) ? ctx.lang : 'en';
    const shell = { ...ctx.shell, returnUrl: withoutLang(ctx.shell.returnUrl) };
    return layout({ ...ctx, shell }, {
        title: ctx.texts.t('User Guide'), active: 'UserGuide', body: userGuideBody(ctx, lang, pageTexts(deps.texts, lang), deps.version),
        scripts: html`<script src="${ctx.assets.asset('/js/guide.js')}"></script>
`,
    });
}

export function registerUserGuidePage(app: Hono, deps: GuideDeps): void {
    app.get('/UserGuide', (c: Context) => {
        const no = refused(c, deps.db, SIGNED_IN);
        if (no !== null) return no;
        markPage(c, (failed) => pageContext(failed, deps));
        const page = userGuidePage(pageContext(c, deps), deps, queryValues(c.req.url, 'lang')[0]);
        tokenHeaders(c);
        return pageResponse(c, page);
    });
}
