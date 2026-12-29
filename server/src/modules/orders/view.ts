// The page of the prepared orders (#454, model: modules/clients/view.ts): the ones that wait, the overdue ones first, or the last ones that ended.
// The window of an order is in window.ts, and js/orders.js fills it. The rows are given on their own (rowsOfOrders), as those of the clients.
import type { PageContext } from '../../pages/context.ts';
import { shortDate } from '../../pages/dates.ts';
import { html, jsonData, type Html } from '../../pages/html.ts';
import { layout } from '../../pages/layout/index.ts';
import { state } from '../../pages/sheet.ts';
import { utcTime } from '../../pages/utc-time.ts';
import type { OrderRow } from '../../stock/order-list.ts';
import { orderWindow, type OrderPlace } from './view/window.ts';

export interface OrdersView {
    /** The last ones that ended, not the ones that wait */
    readonly ended: boolean;
    /** The day in the zone of the site, yyyy-MM-dd */
    readonly today: string;
    readonly count: number;
    /** The order whose window opens with the page (?open=) */
    readonly open: number | null;
    /** Admin, Manager and Staff */
    readonly canBook: boolean;
    readonly locations: readonly OrderPlace[];
}

/** What an order is waiting for, and whether its day has come. */
function states({ texts: { t } }: PageContext, order: OrderRow, today: string): Html {
    const is = order.state === 'handedOver' ? state('ok', 'bi-check-circle', t('Handed over')) : order.state === 'cancelled' ? state(null, 'bi-x-circle', t('Cancelled'))
        : order.pieces === 0 ? state(null, 'bi-bag', t('Nothing set aside yet')) : order.state === 'ready' ? state('ok', 'bi-bag-check', t('Ready to hand over')) : state('info', 'bi-hourglass-split', t('In preparation'));
    const due = !order.isOverdue ? '' : order.reviewOn === today ? state('warn', 'bi-calendar-event', t('Review today')) : state('bad', 'bi-exclamation-triangle', t('Overdue'));
    return html`${due}${is}`;
}

/** The whole row opens the order with the mouse; its name is a button, for the keyboard. */
function row(ctx: PageContext, view: OrdersView, order: OrderRow): Html {
    const { texts } = ctx, { t, tn } = texts;
    return html`
            <tr class="il-line" data-order="${order.id}">
                <td><button type="button" class="il-cl-name"><span><b>${order.forName}</b> <small>${t('Prepared order {0}', order.id)}</small></span></button></td>${ctx.modules['jobs'] === true ? html`
                <td class="il-ord-job">${order.jobNumber === null ? '' : t('Job {0}', order.jobNumber)}</td>` : ''}
                <td class="il-ord-place">${ctx.place(order.location)}</td>
                <td class="il-ord-day">${view.ended ? utcTime(order.endedAt, 'date') : html`<span class="il-ord-word">${t('Review on')} </span>${shortDate(texts, order.reviewOn)}`}</td>
                <td class="il-ord-pieces">${tn(order.pieces, '{0} piece', '{0} pieces')}</td>
                <td class="il-ord-state">${states(ctx, order, view.today)}</td>
            </tr>`;
}

/** The rows of the list, one after the other. */
export function* rowsOfOrders(ctx: PageContext, view: Omit<OrdersView, 'count'>, orders: readonly OrderRow[]): Generator<Html> {
    for (const order of orders) yield row(ctx, { ...view, count: orders.length }, order);
}

function list(ctx: PageContext, { ended, count }: OrdersView, rows: Html): Html {
    const { t } = ctx.texts, jobs = ctx.modules['jobs'] === true;
    const here = (on: boolean): Html | '' => (on ? html` aria-current="page"` : '');
    return html`
<section class="il-sheet il-inv" id="orders-list" aria-label="${t('Prepared Orders')}">
    <nav class="il-inv-order" aria-label="${t('Prepared Orders')}">
        <a class="il-chip" href="/Orders"${here(!ended)}>${t('Waiting')}</a>
        <a class="il-chip" href="/Orders?show=ended"${here(ended)}>${t('Ended')}</a>
    </nav>${count === 0 ? html`
    <div class="il-inv-none">
        <p>${ended ? t('No prepared order has ended yet.') : t('No prepared order is waiting.')}</p>
    </div>${rows}` : html`
    <table class="il-cl il-ord${jobs ? ' has-jobs' : ''}">
        <thead>
            <tr>
                <th scope="col">${t('For')}</th>${jobs ? html`
                <th scope="col">${t('Job number')}</th>` : ''}
                <th scope="col">${t('Location')}</th>
                <th scope="col">${ended ? t('Ended on') : t('Review on')}</th>
                <th scope="col">${t('Pieces')}</th>
                <th scope="col" class="il-ord-state">${t('Status')}</th>
            </tr>
        </thead>
        <tbody>${rows}
        </tbody>
    </table>`}
</section>`;
}

/** The page around its rows (rowsOfOrders). */
export function ordersPage(ctx: PageContext, view: OrdersView, rows: Html): Html {
    const { t } = ctx.texts, { canBook, open } = view, canAdd = canBook && ctx.modules['orders'] === true;
    const body = html`
<div class="il-inv-head">
    <h1 class="mb-0">${t('Prepared Orders')}</h1>${canAdd ? html`
    <div>
        <button type="button" class="btn il-btn il-btn-go" onclick="openOrder(null)"><i class="bi bi-plus-lg" aria-hidden="true"></i>${t('New prepared order')}</button>
    </div>` : ''}
</div>
${list(ctx, view, rows)}
${orderWindow(ctx, canBook, canAdd, view.locations)}`;
    const scripts = html`
${jsonData('orders-page', { open, ...(canBook ? { locations: view.locations.map(({ id, name, check }) => ({ id, name, ...(check ? { check } : {}) })) } : {}) })}
<script src="${ctx.assets.asset('/js/order-view.js')}"></script>${canBook ? html`
<script src="${ctx.assets.asset('/js/order-edit.js')}"></script>${canAdd ? html`
<script src="${ctx.assets.asset('/js/order-scan.js')}"></script>` : ''}
<script src="${ctx.assets.asset('/js/order-steps.js')}"></script>` : ''}
<script src="${ctx.assets.asset('/js/orders.js')}"></script>
`;
    return layout(ctx, { title: t('Prepared Orders'), active: 'Orders', body, scripts });
}
