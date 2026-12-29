// Beside the list of the overview (#199): what can be checked out (dashboard.js fills it from /api/inventory/available), the
// checkouts that are not overdue and the lost items, these two only while there are any, and below them the newest rows of the
// activity log. What has more than a few rows is turned by pages, 10 at a time (pgInit in site.js).
import { shownDetails } from '../../../activity/text.ts';
import { isInRole, type PageContext } from '../../../pages/context.ts';
import { attrs, html, join, type Html } from '../../../pages/html.ts';
import { frameFlags } from '../../../pages/layout/flags.ts';
import { utcTime } from '../../../pages/utc-time.ts';
import { lastInstalledText } from '../../../stock/where-text.ts';
import type { DashboardSummary } from '../summary.ts';
import { holder, line, more, opener, pieces, reports, serialPart, servicePart } from './parts.ts';

type Texts = PageContext['texts'];

/** The link to all items of a state; there may be none, when the item of a checkout is gone. */
const all = ({ t }: Texts, count: number, query: Html): Html | string => (count === 0 ? '' : html`<a href="/Inventory?${query}">${t('All {0}', count)}</a>`);

function available(ctx: PageContext, s: DashboardSummary): Html {
    const { t } = ctx.texts, { canWrite, canBookList } = frameFlags(ctx);
    return html`
    <section id="avail"${attrs({ 'data-can-book': canBookList })}>
        <div class="il-bar"><h2>${t('Available to Checkout')}</h2><span class="il-all" data-fresh="free">${all(ctx.texts, s.items.free, html`type=reusable&amp;state=free`)}</span></div>
        <input type="search" id="avail-filter" class="form-control no-print" placeholder="${t('Filter by name, category or location…')}" aria-label="${t('Filter by name, category or location…')}" oninput="filterAvailItems()" autocomplete="off">
        <p id="avail-loading" class="il-none"><span class="spinner-border spinner-border-sm" aria-hidden="true"></span>${t('Loading…')}</p>
        <p id="avail-error" class="il-none il-bad d-none" role="alert"><i class="bi bi-exclamation-circle" aria-hidden="true"></i>${t('Could not load items.')}</p>
        <div id="avail-empty" class="il-none d-none"><span role="status">${t('No reusable items match the filter.')}</span>${canWrite ? html`
            <button type="button" class="btn il-btn" onclick="openScannerModal(document.getElementById('avail-filter').value.trim() || null)"><i class="bi bi-plus-lg" aria-hidden="true"></i>${t('Add Item')}</button>` : ''}
        </div>
        <div id="avail-results" class="d-none">
            <ul id="avail-rows"></ul>
            <div class="il-turn">
                <span id="avail-range-label"></span>
                <select id="avail-page-size" class="form-select" onchange="changeAvailPageSize(this.value)">
                    <option value="5" selected>${t('{0} / page', 5)}</option>
                    <option value="10">${t('{0} / page', 10)}</option>
                    <option value="50">${t('{0} / page', 50)}</option>
                    <option value="100">${t('{0} / page', 100)}</option>
                </select>
                <button type="button" id="avail-prev" class="btn il-btn il-btn-sq" onclick="changeAvailPage(-1)" aria-label="${t('Previous page')}"><i class="bi bi-chevron-left" aria-hidden="true"></i></button>
                <button type="button" id="avail-next" class="btn il-btn il-btn-sq" onclick="changeAvailPage(1)" aria-label="${t('Next page')}"><i class="bi bi-chevron-right" aria-hidden="true"></i></button>
            </div>
        </div>
    </section>`;
}

const PREV = html`<i class="bi bi-chevron-left" aria-hidden="true"></i></button>`, NEXT = html`<i class="bi bi-chevron-right" aria-hidden="true"></i></button>`;

function otherOut(ctx: PageContext, s: DashboardSummary): Html | string {
    const { texts } = ctx, { t, tn } = texts, { otherOut: list } = s;
    if (list.count === 0) return '';
    return html`
    <section>
        <div class="il-bar"><h2>${t('Other checkouts')}</h2><span class="il-cnt">${list.count}</span><span class="il-all">${all(texts, s.items.out, html`state=out`)}</span></div>
        <ul id="co-rows">${join(list.rows.map((r) => html`
            <li class="il-line">${opener(r.itemId, r.itemName, line(r.isKit ? t('Kit') : null, serialPart(r.serial), holder(texts, r), pieces(texts, r.quantity), ctx.place(r.itemLocation), servicePart(ctx, r.service)))}<span class="il-when">${
        r.daysOut <= 0 ? t('today') : tn(r.daysOut, '{0} day ago', '{0} days ago')}</span></li>`))}
        </ul>
        <div class="il-turn" id="co-pg-bar"><span id="co-pg-range"></span>${list.rows.length <= 10 ? '' : html`
            <button type="button" class="btn il-btn il-btn-sq" id="co-pg-prev" onclick="pgGo('co-pg',-1)" aria-label="${t('Previous page')}">${PREV}
            <button type="button" class="btn il-btn il-btn-sq" id="co-pg-next" onclick="pgGo('co-pg',1)" aria-label="${t('Next page')}">${NEXT}`}</div>${more(texts, list, 'out')}
    </section>`;
}

function lost(ctx: PageContext, s: DashboardSummary): Html | string {
    const { texts } = ctx, { t, tn, THtml } = texts, { lost: list } = s;
    if (list.count === 0) return '';
    return html`
    <section>
        <div class="il-bar"><h2>${t('Lost Items')}</h2><span class="il-all">${reports(ctx) ? html`<a href="/Reports?tab=lost">${t('View report')}</a>` : ''}${all(texts, s.items.lost, html`state=lost`)}</span></div>
        <ul id="lost-rows">${join(list.rows.map((r) => html`
            <li class="il-line">${opener(r.itemId, r.itemName, line(serialPart(r.serial), r.wasIn === null ? html`${t('Last With')}: <span>${r.lastCheckedOutBy}</span>` : lastInstalledText(t, r.wasIn), ctx.place(r.itemLocation), THtml('Since {0}', utcTime(r.lostAt, 'date'))))}<b class="il-bad">${
        tn(r.quantity, '{0} piece', '{0} pieces')}</b></li>`))}
        </ul>
        <div class="il-turn" id="lost-pg-bar"><span id="lost-pg-range"></span>${list.rows.length <= 10 ? '' : html`
            <button type="button" class="btn il-btn il-btn-sq" id="lost-pg-prev" onclick="pgGo('lost-pg',-1)" aria-label="${t('Previous page')}">${PREV}
            <button type="button" class="btn il-btn il-btn-sq" id="lost-pg-next" onclick="pgGo('lost-pg',1)" aria-label="${t('Next page')}">${NEXT}`}</div>${more(texts, list, 'lost')}
    </section>`;
}

export const side = (ctx: PageContext, s: DashboardSummary): Html => html`
<div class="il-beside">${available(ctx, s)}
    <div class="il-beside" data-fresh="side">${otherOut(ctx, s)}${lost(ctx, s)}
    </div>
</div>`;

export function activity(ctx: PageContext, s: DashboardSummary): Html {
    const { t } = ctx.texts;
    return html`
<section class="il-log" data-fresh="activity">
    <div class="il-bar"><h2>${t('Recent Activity')}</h2>${reports(ctx) ? html`<a href="/Reports?tab=activity">${t('Full log')}</a>` : ''}</div>${s.activity.length === 0 ? html`
    <p class="il-none">${t('No activity recorded yet.')}</p>` : html`
    <ul>${join(s.activity.map((log) => html`
        <li>${utcTime(log.timestamp, 'datetime-short')}<span><b>${log.username}</b>: ${shownDetails(t, log.action, log.details) ?? ''}</span></li>`))}
    </ul>`}
</section>`;
}

/** Without an item there is nothing to do and nothing to check out: the way to the first one, for the roles that may add it. */
export const noItems = (ctx: PageContext, mark: Html): Html => html`
<section class="il-sheet il-empty">
    ${mark}
    <p>${ctx.texts.t('No items yet. The cat is waiting.')}</p>${isInRole(ctx, 'Admin') || isInRole(ctx, 'Manager') ? html`
    <button type="button" class="btn il-btn il-btn-go" onclick="openScannerModal(null)"><i class="bi bi-plus-lg" aria-hidden="true"></i>${ctx.texts.t('Add Item')}</button>` : ''}
</section>`;
