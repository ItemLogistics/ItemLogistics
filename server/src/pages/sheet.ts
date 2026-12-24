// The parts of the Settings page, of the screens of its modules and of "My Account" (#199): a sheet with its name, the head of
// a tab and of a window, a state, and the style sheet of these pages, which no other page loads.
import type { PageContext } from './context.ts';
import { html, type Html } from './html.ts';
import type { PageTexts } from './texts.ts';

/** First in the body: its rules come after those every page has. */
export const settingsStyle = (ctx: PageContext): Html => html`<link rel="stylesheet" href="${ctx.assets.asset('/css/settings.css')}" />`;

interface SheetParts {
    /** The name of a Bootstrap icon with "bi-", for the sheet of a module */
    readonly icon?: string;
    /** At the right of the name: a state, a number or a button */
    readonly side?: Html;
}

export const sheet = (title: string | Html, body: Html, { icon, side }: SheetParts = {}): Html => html`
    <section class="il-sheet il-set-sheet">
        <div class="il-grp">${icon === undefined ? '' : html`<i class="bi ${icon}" aria-hidden="true"></i>`}<h2>${title}</h2>${side ?? ''}</div>
        <div class="il-set-body">${body}
        </div>
    </section>`;

/** A sheet of a list: its table goes from edge to edge. */
export const listSheet = (title: string | Html, body: Html, side: Html): Html => html`
    <section class="il-sheet il-set-sheet">
        <div class="il-grp"><h2>${title}</h2>${side}</div>${body}
    </section>`;

/** The name of a tab with a list, and the button that adds to it. */
export const tabHead = (title: string, add: Html): Html => html`
    <div class="il-set-head">
        <h2>${title}</h2>
        ${add}
    </div>`;

/** A list without a row, with the icon of its tab. */
export const emptyList = (icon: string, text: string): Html => html`
    <div class="il-sheet il-inv-none">
        <i class="bi ${icon}" aria-hidden="true"></i>
        <p>${text}</p>
    </div>`;

/** The head of a window: its name, which screen readers say when it opens (aria-labelledby), and the cross. */
export const windowHead = ({ t }: PageTexts, id: string, title: string | Html): Html => html`
                <div class="modal-header">
                    <h2 class="modal-title" id="${id}">${title}</h2>
                    <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="${t('Close')}"></button>
                </div>`;

/** The actions of a window with a form: the way out, and the main one. */
export const windowFoot = ({ t }: PageTexts, action: string): Html => html`
                    <div class="modal-footer">
                        <button type="button" class="btn il-btn" data-bs-dismiss="modal">${t('Cancel')}</button>
                        <button type="submit" class="btn il-btn il-btn-go">${action}</button>
                    </div>`;

/** A state: an icon and its word. tone: its colour, null for an ordinary one. */
export const state = (tone: 'ok' | 'warn' | 'bad' | 'info' | null, icon: string, text: string): Html =>
    html`<span class="il-st${tone === null ? '' : ` il-st-${tone}`}"><i class="bi ${icon}" aria-hidden="true"></i>${text}</span>`;

/** On or off, in the words of the page. */
export const onOff = (on: boolean, text: string): Html => state(on ? 'ok' : null, on ? 'bi-check-circle' : 'bi-dash-circle', text);
