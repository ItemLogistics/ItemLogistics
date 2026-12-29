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
import { asideOf, type AsideByItem } from '../../../stock/order-lines.ts';
import type { TypeName } from '../data/stock.ts';
import type { Days } from '../query.ts';

/** The handlers of a bar, each written whole (no value inside an on* handler, test/pages-lint.test.ts). */
interface PagerTags { readonly id: string; readonly select: Html; readonly prev: Html; readonly next: Html }
export const PAGERS = {
    stock: { id: 'stock-pg',
        select: html`<select class="form-select" onchange="pgSz('stock-pg',this.value)">`,
        prev: html`<button type="button" class="btn il-btn il-btn-sq" id="stock-pg-prev" onclick="pgGo('stock-pg',-1)">`,
        next: html`<button type="button" class="btn il-btn il-btn-sq" id="stock-pg-next" onclick="pgGo('stock-pg',1)">` },
    inventory: { id: 'rinv-pg',
        select: html`<select class="form-select" onchange="pgSz('rinv-pg',this.value)">`,
        prev: html`<button type="button" class="btn il-btn il-btn-sq" id="rinv-pg-prev" onclick="pgGo('rinv-pg',-1)">`,
        next: html`<button type="button" class="btn il-btn il-btn-sq" id="rinv-pg-next" onclick="pgGo('rinv-pg',1)">` },
    expired: { id: 'rexp-pg',
        select: html`<select class="form-select" onchange="pgSz('rexp-pg',this.value)">`,
        prev: html`<button type="button" class="btn il-btn il-btn-sq" id="rexp-pg-prev" onclick="pgGo('rexp-pg',-1)">`,
        next: html`<button type="button" class="btn il-btn il-btn-sq" id="rexp-pg-next" onclick="pgGo('rexp-pg',1)">` },
    expiring: { id: 'rexpiring-pg',
        select: html`<select class="form-select" onchange="pgSz('rexpiring-pg',this.value)">`,
        prev: html`<button type="button" class="btn il-btn il-btn-sq" id="rexpiring-pg-prev" onclick="pgGo('rexpiring-pg',-1)">`,
        next: html`<button type="button" class="btn il-btn il-btn-sq" id="rexpiring-pg-next" onclick="pgGo('rexpiring-pg',1)">` },
    activity: { id: 'ract-pg',
        select: html`<select class="form-select" onchange="pgSz('ract-pg',this.value)">`,
        prev: html`<button type="button" class="btn il-btn il-btn-sq" id="ract-pg-prev" onclick="pgGo('ract-pg',-1)">`,
        next: html`<button type="button" class="btn il-btn il-btn-sq" id="ract-pg-next" onclick="pgGo('ract-pg',1)">` },
    checkouts: { id: 'rco-pg',
        select: html`<select class="form-select" onchange="pgSz('rco-pg',this.value)">`,
        prev: html`<button type="button" class="btn il-btn il-btn-sq" id="rco-pg-prev" onclick="pgGo('rco-pg',-1)">`,
        next: html`<button type="button" class="btn il-btn il-btn-sq" id="rco-pg-next" onclick="pgGo('rco-pg',1)">` },
    lost: { id: 'rlost-pg',
        select: html`<select class="form-select" onchange="pgSz('rlost-pg',this.value)">`,
        prev: html`<button type="button" class="btn il-btn il-btn-sq" id="rlost-pg-prev" onclick="pgGo('rlost-pg',-1)">`,
        next: html`<button type="button" class="btn il-btn il-btn-sq" id="rlost-pg-next" onclick="pgGo('rlost-pg',1)">` },
    pieces: { id: 'rpc-pg',
        select: html`<select class="form-select" onchange="pgSz('rpc-pg',this.value)">`,
        prev: html`<button type="button" class="btn il-btn il-btn-sq" id="rpc-pg-prev" onclick="pgGo('rpc-pg',-1)">`,
        next: html`<button type="button" class="btn il-btn il-btn-sq" id="rpc-pg-next" onclick="pgGo('rpc-pg',1)">` },
    software: { id: 'rsw-pg',
        select: html`<select class="form-select" onchange="pgSz('rsw-pg',this.value)">`,
        prev: html`<button type="button" class="btn il-btn il-btn-sq" id="rsw-pg-prev" onclick="pgGo('rsw-pg',-1)">`,
        next: html`<button type="button" class="btn il-btn il-btn-sq" id="rsw-pg-next" onclick="pgGo('rsw-pg',1)">` },
} as const satisfies Record<string, PagerTags>;

/** By the Id of the item, the pieces that are neither available nor with anybody: those set aside in prepared orders (#454), in check (#9) and installed in machines (#11). */
export interface Held {
    readonly inCheck: ReadonlyMap<number, number>;
    readonly installed: ReadonlyMap<number, number>;
    readonly aside: AsideByItem;
}
const line = (pieces: number, text: string): Html | string => (pieces === 0 ? '' : html`<div class="text-muted small fw-normal text-nowrap">${text}</div>`);
/** What is set aside of an item, below its number; nothing without any. */
export function asideLine({ t }: PageTexts, { id }: ReportItem, aside: AsideByItem): Html | string {
    const pieces = asideOf(aside, id);
    return line(pieces, t('Set aside: {0}', pieces));
}
/** The pieces of an item that are out, and the lines about those held, below its available ones. */
export function outAndHeld(texts: PageTexts, item: ReportItem, held: Held): { readonly out: number; readonly lines: Html } {
    const { t } = texts, { id, checkedOut } = item;
    const inCheck = held.inCheck.get(id) ?? 0, installed = held.installed.get(id) ?? 0;
    return { out: checkedOut - inCheck - installed - (held.aside.pieces.get(id) ?? 0), lines: html`${asideLine(texts, item, held.aside)}${line(inCheck, t('In check: {0}', inCheck))}${line(installed, t('Installed: {0}', installed))}` };
}

/** The rows shown, the page sizes with 50 selected, and the buttons. */
export function pager(ctx: PageContext, p: PagerTags): Html {
    const { t } = ctx.texts;
    return html`
        <div class="il-inv-pager no-print" id="${p.id}-bar">
            <span id="${p.id}-range"></span>
            <div>
                ${p.select}
                    <option value="5">${t('{0} / page', 5)}</option>
                    <option value="10">${t('{0} / page', 10)}</option>
                    <option value="50" selected>${t('{0} / page', 50)}</option>
                    <option value="100">${t('{0} / page', 100)}</option>
                </select>
                ${p.prev}<i class="bi bi-chevron-left" aria-hidden="true"></i><span class="visually-hidden">${t('Previous page')}</span></button>
                <span id="${p.id}-lbl"></span>
                ${p.next}<i class="bi bi-chevron-right" aria-hidden="true"></i><span class="visually-hidden">${t('Next page')}</span></button>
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
        case 'Prepared': return t('Prepared');
        case 'Installed': return t('Installed');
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
