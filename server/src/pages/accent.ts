// The accent colour of the visitor's account in a page (#199): the attribute of <html> css/accents.css goes by, so the first
// paint has the colour, the icon of the browser's tab, and the card of "My Account" where it is chosen. Without a sign-in
// and for petrol a page has neither. The manifest, the icons of the installed app and theme-color stay petrol: a device keeps
// those it was installed with.
import { ACCENTS, DEFAULT_ACCENT, type Accent } from '../accounts/accent.ts';
import type { PageContext } from './context.ts';
import { attrs, html, join, type Html } from './html.ts';
import { tokenField } from './layout/nav.ts';
import type { PageTexts } from './texts.ts';

const accentOfPage = (ctx: PageContext): Accent => ctx.shell.user?.accent ?? DEFAULT_ACCENT;

/** In the tag <html>, after its language. */
export function accentAttribute(ctx: PageContext): Html {
    const accent = accentOfPage(ctx);
    return accent === DEFAULT_ACCENT ? html`` : html` data-accent="${accent}"`;
}

/** The address of the tab's icon: the cat on the visitor's colour. */
export function favicon(ctx: PageContext): string {
    const accent = accentOfPage(ctx);
    return ctx.assets.asset(accent === DEFAULT_ACCENT ? '/favicon.svg' : `/favicon-${accent}.svg`);
}

function accentName({ t }: PageTexts, accent: Accent): string {
    switch (accent) {
        case 'petrol': return t('Petrol');
        case 'blue': return t('Blue');
        case 'violet': return t('Violet');
        case 'berry': return t('Berry');
        case 'copper': return t('Copper');
        case 'green': return t('Green');
        case 'slate': return t('Slate');
    }
}

/**
 * The card "Accent colour": the page shows a choice at once, "Save" stores it. autocomplete is off so that a browser that
 * loads the page again does not tick a choice that was never saved.
 */
export function accentCard(ctx: PageContext, raw: Uint8Array | null): Html {
    const { t } = ctx.texts, chosen = accentOfPage(ctx);
    return html`<div class="card mb-3">
        <h2 class="card-header h6 fw-semibold mb-0" id="accent-title">${t('Accent colour')}</h2>
        <div class="card-body">
            <form method="post" action="/Account?handler=Accent" id="account-accent" autocomplete="off">
                <div class="il-swatches" role="radiogroup" aria-labelledby="accent-title" onchange="document.documentElement.dataset.accent = event.target.value">${join(ACCENTS.map((accent) => html`
                    <label class="il-swatch"><input class="form-check-input" type="radio" name="accent" value="${accent}"${attrs({ checked: accent === chosen })}>
                        <span data-accent="${accent}" aria-hidden="true"></span>${accentName(ctx.texts, accent)}</label>`))}
                </div>
                <button type="submit" class="btn btn-primary mt-3">${t('Save')}</button>
                ${tokenField(raw)}
            </form>
        </div>
    </div>`;
}
