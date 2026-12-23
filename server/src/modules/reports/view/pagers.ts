// What several tabs of the Reports page share (#65 step 9): the bar under a list that reports.js drives, the line about
// the time zone of the days, the Kit choice of a type filter, and the texts of a period, an item type and the state of a
// checkout.
import { cultureCompare, sortBy } from '../../../lib/collate.ts';
import { zoneOfPage } from '../../../lib/zone.ts';
import { isInRole, type PageContext } from '../../../pages/context.ts';
import { shortDate } from '../../../pages/dates.ts';
import { html, type Html } from '../../../pages/html.ts';
import type { PageTexts } from '../../../pages/texts.ts';
import type { Standing } from '../../../stock/checkouts.ts';
import { KIT, type ReportItem } from '../../../stock/items.ts';
import type { TypeName } from '../data/stock.ts';
import type { Days } from '../query.ts';

/** The handlers of a bar, each written whole (no value inside an on* handler, test/pages-lint.test.ts). */
interface PagerTags { readonly id: string; readonly select: Html; readonly prev: Html; readonly next: Html }
export const PAGERS = {
    stock: { id: 'stock-pg',
        select: html`<select class="form-select form-select-sm py-0" style="width:auto" onchange="pgSz('stock-pg',this.value)">`,
        prev: html`<button class="btn btn-sm btn-outline-secondary py-0 px-2" id="stock-pg-prev" onclick="pgGo('stock-pg',-1)">`,
        next: html`<button class="btn btn-sm btn-outline-secondary py-0 px-2" id="stock-pg-next" onclick="pgGo('stock-pg',1)">` },
    inventory: { id: 'rinv-pg',
        select: html`<select class="form-select form-select-sm py-0" style="width:auto" onchange="pgSz('rinv-pg',this.value)">`,
        prev: html`<button class="btn btn-sm btn-outline-secondary py-0 px-2" id="rinv-pg-prev" onclick="pgGo('rinv-pg',-1)">`,
        next: html`<button class="btn btn-sm btn-outline-secondary py-0 px-2" id="rinv-pg-next" onclick="pgGo('rinv-pg',1)">` },
    expired: { id: 'rexp-pg',
        select: html`<select class="form-select form-select-sm py-0" style="width:auto" onchange="pgSz('rexp-pg',this.value)">`,
        prev: html`<button class="btn btn-sm btn-outline-secondary py-0 px-2" id="rexp-pg-prev" onclick="pgGo('rexp-pg',-1)">`,
        next: html`<button class="btn btn-sm btn-outline-secondary py-0 px-2" id="rexp-pg-next" onclick="pgGo('rexp-pg',1)">` },
    expiring: { id: 'rexpiring-pg',
        select: html`<select class="form-select form-select-sm py-0" style="width:auto" onchange="pgSz('rexpiring-pg',this.value)">`,
        prev: html`<button class="btn btn-sm btn-outline-secondary py-0 px-2" id="rexpiring-pg-prev" onclick="pgGo('rexpiring-pg',-1)">`,
        next: html`<button class="btn btn-sm btn-outline-secondary py-0 px-2" id="rexpiring-pg-next" onclick="pgGo('rexpiring-pg',1)">` },
    activity: { id: 'ract-pg',
        select: html`<select class="form-select form-select-sm py-0" style="width:auto" onchange="pgSz('ract-pg',this.value)">`,
        prev: html`<button class="btn btn-sm btn-outline-secondary py-0 px-2" id="ract-pg-prev" onclick="pgGo('ract-pg',-1)">`,
        next: html`<button class="btn btn-sm btn-outline-secondary py-0 px-2" id="ract-pg-next" onclick="pgGo('ract-pg',1)">` },
    checkouts: { id: 'rco-pg',
        select: html`<select class="form-select form-select-sm py-0" style="width:auto" onchange="pgSz('rco-pg',this.value)">`,
        prev: html`<button class="btn btn-sm btn-outline-secondary py-0 px-2" id="rco-pg-prev" onclick="pgGo('rco-pg',-1)">`,
        next: html`<button class="btn btn-sm btn-outline-secondary py-0 px-2" id="rco-pg-next" onclick="pgGo('rco-pg',1)">` },
    lost: { id: 'rlost-pg',
        select: html`<select class="form-select form-select-sm py-0" style="width:auto" onchange="pgSz('rlost-pg',this.value)">`,
        prev: html`<button class="btn btn-sm btn-outline-secondary py-0 px-2" id="rlost-pg-prev" onclick="pgGo('rlost-pg',-1)">`,
        next: html`<button class="btn btn-sm btn-outline-secondary py-0 px-2" id="rlost-pg-next" onclick="pgGo('rlost-pg',1)">` },
} as const satisfies Record<string, PagerTags>;

/** Below the available pieces of an item: those in check, which are neither available nor with anybody (#9). */
export const inCheckLine = ({ t }: PageTexts, pieces: number): Html | string =>
    (pieces === 0 ? '' : html`<div class="text-muted small fw-normal text-nowrap">${t('In check: {0}', pieces)}</div>`);

/** The rows shown, the page sizes with 50 selected, and the buttons. */
export function pager(ctx: PageContext, p: PagerTags): Html {
    const { t } = ctx.texts;
    return html`
        <div class="d-flex align-items-center justify-content-between px-3 py-2 border-top small text-muted no-print" id="${p.id}-bar">
            <span id="${p.id}-range"></span>
            <div class="d-flex align-items-center gap-1">
                ${p.select}
                    <option value="5">${t('{0} / page', 5)}</option>
                    <option value="10">${t('{0} / page', 10)}</option>
                    <option value="50" selected>${t('{0} / page', 50)}</option>
                    <option value="100">${t('{0} / page', 100)}</option>
                </select>
                ${p.prev}&#8249;</button>
                <span class="px-1" id="${p.id}-lbl"></span>
                ${p.next}&#8250;</button>
            </div>
        </div>`;
}

/**
 * Above a form with days, while the site has no time zone or one that is not known here: the zone they are counted in, as
 * the page shows its times in the zone of the viewer's device then. An admin gets the way to set one.
 */
export function zoneNote(ctx: PageContext): Html {
    if (ctx.shell.tz === ctx.shell.zone) return html``;
    const { t } = ctx.texts;
    return html`
<p class="text-muted small mb-2 no-print">
    ${t("Dates are counted in the server's time zone ({0}).", zoneOfPage(ctx.shell))}${isInRole(ctx, 'Admin') ? html`
    <a href="/Settings?tab=general">${t('Set the time zone')}</a>` : ''}
</p>`;
}

/** The choice Kit of a type filter: while the kits module is on and the list has a kit. */
export const kitOption = (ctx: PageContext, items: Iterable<ReportItem>): Html | string =>
    (ctx.modules['kits'] === true && Iterator.from(items).some((i) => i.type === KIT) ? html`
                <option value="Kit">${ctx.texts.t('Kit')}</option>` : '');

/** The days of a period in words; null without any. */
export function periodText(texts: PageTexts, { from, to }: Days): string | null {
    const { t } = texts;
    if (from !== null && to !== null) return t('{0} to {1}', shortDate(texts, from), shortDate(texts, to));
    if (from !== null) return t('From {0}', shortDate(texts, from));
    return to === null ? null : t('Until {0}', shortDate(texts, to));
}

export const typeText = ({ t }: PageTexts, type: TypeName): string =>
    type === 'Reusable' ? t('Reusable') : type === 'Kit' ? t('Kit') : t('Consumable');

export function standingText({ t }: PageTexts, standing: Standing): string {
    switch (standing) {
        case 'Checked out': return t('Checked out');
        case 'In check': return t('In check');
        case 'Returned': return t('Returned');
        case 'Lost': return t('Lost');
        case 'Written off': return t('Written off');
        case 'Used': return t('Used');
    }
}

/** The choices of a filter by place: each once in the order of the language, none that is empty. */
export const placeOptions = (ctx: PageContext, places: Iterable<string | null>): Html[] =>
    sortBy([...new Set(places)].filter((place) => place !== null && place !== ''), cultureCompare(ctx.lang)).map((place) => html`
                <option value="${place}">${place}</option>`);
