// How the tabs of the Reports page mark a state and the type of an item (#199): an icon and the word on the screen. Paper
// has them as before, without the icon and, where they were badges, in a box (il-boxed, print.css).
import type { PageContext } from '../../../pages/context.ts';
import { html, join, type Html } from '../../../pages/html.ts';
import type { Standing } from '../../../stock/checkouts.ts';
import type { Condition } from '../../../stock/units.ts';
import { KIND_ICON } from '../../inventory/view/filters.ts';
import { conditionPill } from '../../settings/tags.ts';
import type { TypeName } from '../data/stock.ts';
import { standingText, typeText } from './pagers.ts';

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | null;
/** tone: the colour of the state, null for an ordinary one. more: classes beside it. */
export const mark = (tone: Tone, icon: string, text: string | Html, more = 'il-boxed'): Html => {
    const classes = ['il-st', tone === null ? '' : `il-st-${tone}`, more].filter((name) => name !== '').join(' ');
    return html`<span class="${classes}"><i class="bi bi-${icon}" aria-hidden="true"></i>${text}</span>`;
};

const KINDS = { Reusable: 'reusable', Kit: 'kit', Consumable: 'consumable' } as const satisfies Record<TypeName, keyof typeof KIND_ICON>;
export const kind = (ctx: PageContext, type: TypeName): Html =>
    html`<span class="il-rep-kind il-boxed"><i class="bi bi-${KIND_ICON[KINDS[type]]}" aria-hidden="true"></i>${typeText(ctx.texts, type)}</span>`;

const STANDINGS: Readonly<Record<Standing, readonly [Tone, string]>> = {
    'Checked out': [null, 'box-arrow-up-right'], 'In check': ['info', 'clipboard-check'], Prepared: ['info', 'bag-check'], Installed: [null, 'pc-display'], Returned: ['ok', 'check-circle'],
    Lost: ['bad', 'x-circle'], 'Written off': ['bad', 'dash-circle'], Used: [null, 'box'],
};
/** What became of a checkout. */
export const standing = (ctx: PageContext, state: Standing): Html => mark(...STANDINGS[state], standingText(ctx.texts, state), '');

/** Below where a part is: the client gives it back. */
export const expectedBack = (ctx: PageContext): Html => html`
                            <div class="small">${mark('info', 'arrow-return-left', ctx.texts.t('Expected back'), '')}</div>`;

/** Below the name of an item: the serial number of the piece the row is about (#10), nothing without one. */
export const serialLine = (serial: string | null): Html | string => (serial === null ? '' : html`
                            <div class="text-muted small fw-normal text-break">S/N ${serial}</div>`);

/** Below that, the additional number of the piece (#457) under its name; nothing without one, and while the module is off (name: null). */
export const assetLine = (name: string | null, asset: string | null): Html | string => (name === null || asset === null ? '' : html`
                            <div class="text-muted small fw-normal text-break">${name}: ${asset}</div>`);

/** Below that, the condition of the piece (#455); nothing without one. Paper has the word alone (print.css). */
export const conditionLine = (ctx: PageContext, condition: Condition | null): Html | string => (condition === null ? '' : html`
                            <div class="text-muted small fw-normal text-break">${ctx.texts.t('Condition')}: <span class="il-condition">${conditionPill(condition)}</span></div>`);

/** Where something is, with the places that place is in (#23), in a cell of a table; a dash without a place. */
export const placeCell = (ctx: PageContext, name: string | null): string => (name === null ? '-' : ctx.place(name));

/** The figures above a list: a number and what it counts. */
export const figures = (...all: readonly (readonly [number, string])[]): Html => html`
    <div class="il-sheet il-rep-figs mb-3 no-print">${join(all.map(([number, text]) => html`
        <div><b class="il-num">${number}</b><span>${text}</span></div>`))}
    </div>`;

/** In the place of a list: there is nothing yet that it could show. */
export const nothingYet = (icon: string, text: string): Html => html`
    <div class="text-center py-5 text-muted"><i class="bi bi-${icon} display-4"></i>
        <p class="mt-2">${text}</p>
    </div>`;

/** In the place of a list of what is still to do: nothing is. */
export const allDone = (text: string): Html => html`
    <div class="il-sheet p-3 py-5 text-center text-muted"><i class="bi bi-check-circle display-6 d-block mb-2 text-success opacity-75"></i>
        ${text}
    </div>`;
