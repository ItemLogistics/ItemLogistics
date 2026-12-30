// The scan views (#462) in the scan window and on the Terminal: the tiles to choose one, the bar inside one, and the way back from a card. js/scan-switch.ts
// fills and shows them; without the module there is nothing of them. A tile is all a view needs to be offered: its name and icon are taken from it.
import type { PageContext } from '../../pages/context.ts';
import { attrs, html, join, type Html } from '../../pages/html.ts';

const areOn = (ctx: PageContext): boolean => ctx.modules['scan-views'] === true;

/** Which views there are, in their order. Review has its place, but is seen only once the page knows that there is something for it (scan-switch.ts). Install and Take Out
 *  are the two sides of one, Parts. It is hidden while neither Installed Parts nor Software is on, until the page hears that something is installed. software: it can be changed on a device; the Terminal only shows it. */
function views({ modules, texts: { t } }: PageContext, isTerminal: boolean): readonly { view: string; name: string; icon: string; hidden?: string; software?: boolean }[] {
    const machines = modules['machines'] === true, software = modules['software'] === true && !isTerminal;
    return [
        { view: 'out', name: t('Check Out'), icon: 'bi-box-arrow-up-right' },
        { view: 'in', name: t('Check In'), icon: 'bi-box-arrow-in-down' },
        { view: 'review', name: t('Review'), icon: 'bi-clipboard-check', hidden: 'invisible' },
        { view: 'parts', name: !software ? t('Parts') : machines ? t('Parts and software') : t('Software'), icon: 'bi-pc-display', ...(machines || software ? {} : { hidden: 'd-none' }), software },
        { view: 'everything', name: t('Everything'), icon: 'bi-upc-scan' },
    ];
}

/** isTerminal: the scan window says in its title what the tiles are for. The tiles, and the bar: one line on a phone, on a desk and on the Terminal a button for each view (css/windows.css, css/terminal.css). */
export function scanViewPicker(ctx: PageContext, isTerminal = false): Html | '' {
    if (!areOn(ctx)) return '';
    const { t } = ctx.texts, all = views(ctx, isTerminal);
    const button = (look: string, { view, name, icon, hidden, software }: (typeof all)[number], pressed: boolean): Html =>
        html`<button${attrs({ type: 'button', class: hidden ? `${look} ${hidden}` : look, 'data-view': view, 'data-software': software ? '' : null, 'aria-pressed': pressed ? 'false' : null })}><i class="bi ${icon}" aria-hidden="true"></i><span>${name}</span></button>`;
    return html`<div id="scan-views">
        <div id="scan-tiles" class="d-none" role="group" aria-label="${t('What is next?')}">${isTerminal ? html`
            <h3>${t('What is next?')}</h3>` : ''}
            ${join(all.map((one) => button('scan-tile', one, false)))}
        </div>
        <div id="scan-bar">
            <div class="scan-now"><i id="scan-now-icon" aria-hidden="true"></i><span id="scan-now"></span><button type="button" class="btn btn-link" data-other>${t('Other view')}</button></div>
            <div class="scan-all" role="group" aria-label="${t('Scan Views')}">${join(all.map((one) => button('scan-one', one, true)))}</div>
        </div>
    </div>
    `;
}

/** Above the card of one item that lies over a list: back to that list. */
export const cardBack = (ctx: PageContext, look: string): Html | '' => (areOn(ctx) ? html`
                    <div id="scan-back" class="d-none"><button type="button" class="${look}"><i class="bi bi-arrow-left" aria-hidden="true"></i><span></span></button></div>` : '');
