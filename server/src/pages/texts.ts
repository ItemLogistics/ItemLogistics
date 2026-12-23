// The texts of a page in the visitor's language (#65 step 8), with the names test/texts-used.test.ts reads from the source: t
// for a sentence, tn for one of two by a count, THtml for a sentence with markup, N for a text kept for later. Their
// first argument (the first two for tn) is always the whole literal text, so the gate finds every text a page uses.
import type { Texts } from '../modules/texts/catalog.ts';
import type { TextValue } from '../lib/texts.ts';
import { tHtml, type Html } from './html.ts';

export interface PageTexts {
    readonly lang: string;
    /** Texts.T: the sentence translated, the values filled in ({0}, {1} ...). */
    t(text: string, ...values: TextValue[]): string;
    /** Texts.Tn: one for a count of exactly 1, else many; the count is {0}, further values follow from {1}. */
    tn(count: number, one: string, many: string, ...values: TextValue[]): string;
    /** HtmlTexts.THtml: the sentence as markup, its values escaped unless they are markup already. */
    THtml(text: string, ...values: (string | number | Html)[]): Html;
    /** Texts.N: the literal itself, marked for the gate; it is translated later with t(). */
    N(text: string): string;
}

export function pageTexts(texts: Texts, lang: string): PageTexts {
    const translate = texts.translator(lang);
    const plural = texts.plural(lang);
    return {
        lang,
        t: translate,
        tn: plural,
        THtml: (text, ...values) => tHtml(translate(text), values),
        N: (text) => text,
    };
}
