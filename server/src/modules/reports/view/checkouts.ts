// Reports > Checked Out (#65 step 9), a 1:1 port of _Checkouts.cshtml: the form of the filter, which the address, the
// print and the file share, the total, and a row for each checkout: what is out with its place and days, any other
// list with when it ended and how.
import type { ClientNames } from '../data/lookups.ts';
import { isOverdue, standingOf, type CheckoutFilter, type CheckoutRow } from '../data/checkout-list.ts';
import type { PageContext } from '../../../pages/context.ts';
import { attrs, html, join, type Html } from '../../../pages/html.ts';
import { utcTime } from '../../../pages/utc-time.ts';
import { cultureCompareIgnoreCase, sortBy } from '../../../lib/collate.ts';
import { endedAt } from '../../../stock/checkouts.ts';
import { sumOf } from '../../dashboard/summary.ts';
import { CHECKOUT_STATES, type CheckoutState } from '../query.ts';
import { pager, PAGERS, periodText, standingText, zoneNote } from './pagers.ts';

/** The rows the pager shows first. The browser is much faster if the others start hidden. */
const FIRST_ROWS = 50;

const stateText = (ctx: PageContext, state: CheckoutState): string =>
    state === 'All' ? ctx.texts.t('Everything') : standingText(ctx.texts, standingOf(state));

export interface CheckoutsData {
    readonly filter: CheckoutFilter;
    readonly rows: readonly CheckoutRow[];
    readonly clients: ReadonlyMap<number, ClientNames>;
}

/** The filter in words, for the print. */
function activeFilter(ctx: PageContext, { filter, clients }: CheckoutsData): string[] {
    const { t } = ctx.texts;
    return [
        filter.show === 'Out' ? null : stateText(ctx, filter.show),
        filter.clientId === null ? null : `${t('Client')}: ${clients.get(filter.clientId)?.name ?? '-'}`,
        filter.text === null ? null : `${t('Search')}: ${filter.text}`,
        filter.onlyOverdue ? t('Overdue Only (>7 days)') : null,
        periodText(ctx.texts, filter),
    ].filter((text) => text !== null);
}

function form(ctx: PageContext, { filter, clients }: CheckoutsData, plain: boolean): Html {
    const { t } = ctx.texts;
    const byName = cultureCompareIgnoreCase(ctx.lang);
    return html`
<form method="get" class="card card-body py-2 mb-3 no-print">
    <input type="hidden" name="tab" value="checkout" />
    <div class="row g-2 align-items-end">
        <div class="col-6 col-lg">
            <label class="form-label small mb-1" for="co-show">${t('Show')}</label>
            <select id="co-show" name="show" class="form-select form-select-sm" autocomplete="off">${
    join(CHECKOUT_STATES.filter((state) => state !== 'Used').map((state) => html`
                <option value="${state}"${attrs({ selected: state === filter.show ? 'selected' : null })}>${stateText(ctx, state)}</option>`))}
            </select>
        </div>
        <div class="col-6 col-lg">
            <label class="form-label small mb-1" for="co-client">${t('Client')}</label>
            <select id="co-client" name="client" class="form-select form-select-sm" autocomplete="off">
                <option value="">${t('All clients')}</option>${
    join(sortBy(clients, ([, a], [, b]) => byName(a.name, b.name)).map(([id, client]) => html`
                <option value="${id}"${attrs({ selected: id === filter.clientId ? 'selected' : null })}>${client.name}</option>`))}
            </select>
        </div>
        <div class="col-12 col-lg">
            <label class="form-label small mb-1" for="co-text">${t('Item or person')}</label>
            <input type="search" id="co-text" name="q" class="form-control form-control-sm"${attrs({ value: filter.text })} autocomplete="off" />
        </div>${filter.show === 'Out' ? html`
        <div class="col-12 col-lg-auto">
            <div class="form-check mb-1">
                <input class="form-check-input" type="checkbox" id="co-overdue" name="overdue" value="true"${attrs({ checked: filter.onlyOverdue ? 'checked' : null })} autocomplete="off">
                <label class="form-check-label small" for="co-overdue">${t('Overdue Only (>7 days)')}</label>
            </div>
        </div>` : html`
        <div class="col-6 col-lg-auto">
            <label class="form-label small mb-1" for="co-from">${t('Ended from')}</label>
            <input type="date" id="co-from" name="from" class="form-control form-control-sm"${attrs({ value: filter.from })} autocomplete="off" />
        </div>
        <div class="col-6 col-lg-auto">
            <label class="form-label small mb-1" for="co-to">${t('To')}</label>
            <input type="date" id="co-to" name="to" class="form-control form-control-sm"${attrs({ value: filter.to })} autocomplete="off" />
        </div>`}
        <div class="col-12 col-lg-auto d-flex gap-2">
            <button type="submit" class="btn btn-sm btn-primary">${t('Apply')}</button>${plain ? '' : html`
            <a href="/Reports?tab=checkout" class="btn btn-sm btn-outline-secondary">${t('Clear')}</a>`}
        </div>
    </div>
</form>`;
}

function total(ctx: PageContext, rows: readonly CheckoutRow[], plainOut: boolean): Html {
    const { t, tn, THtml } = ctx.texts;
    const out = rows.filter((r) => r.standing !== 'In check');
    const pieces = sumOf(out.map((r) => r.quantity));
    const held = out.length === rows.length ? '' : html`
<p class="text-muted">${t('In check: {0}', sumOf(rows.map((r) => r.quantity)) - pieces)}</p>`;
    if (!plainOut) return html`
<p class="text-muted">
    ${rows.length === 0 ? t('Nothing matches the filter.')
        : tn(out.length, '{0} checkout with {1} in total', '{0} checkouts with {1} in total', tn(pieces, '{0} piece', '{0} pieces'))}
</p>${held}`;
    return out.length === 0 ? html`
<div class="alert alert-success mb-4">
    <i class="bi bi-check-circle me-1"></i> ${THtml('<strong>All clear</strong>: no items currently checked out.')}
</div>${held}` : html`
<div class="alert alert-warning mb-4">
    <i class="bi bi-exclamation-triangle me-1"></i> ${pieces === 1
    ? THtml('<strong>{0} piece</strong> currently checked out (checkouts: {1}).', pieces, out.length)
    : THtml('<strong>{0} pieces</strong> currently checked out (checkouts: {1}).', pieces, out.length)}
</div>${held}`;
}

function rowOf(ctx: PageContext, row: CheckoutRow, index: number, onlyOut: boolean): Html {
    const { t } = ctx.texts;
    const overdue = isOverdue(row);
    return html`
                    <tr class="${overdue ? 'table-warning' : ''}"${attrs({ style: index < FIRST_ROWS ? null : 'display:none!important' })}>
                        <td class="fw-semibold">
                            ${row.itemName}${row.kitName === null ? '' : html`
                            <div class="text-muted small fw-normal">${t('Kit: {0}', row.kitName)}</div>`}${row.jobNumber === null ? '' : html`
                            <div class="text-muted small fw-normal">${t('Job {0}', row.jobNumber)}</div>`}
                        </td>${onlyOut ? html`
                        <td class="text-muted small d-none d-md-table-cell">${row.itemLocation ?? '-'}</td>` : ''}
                        <td class="text-muted small d-none d-lg-table-cell">${row.sku ?? '-'}</td>
                        <td>${row.checkedOutBy}</td>
                        <td class="text-muted small d-none d-md-table-cell">${row.clientName ?? '-'}</td>
                        <td class="text-end d-none d-sm-table-cell">${row.quantity}</td>
                        <td class="small d-none d-md-table-cell">${utcTime(row.checkedOutAt, 'date')}</td>${onlyOut ? html`
                        <td class="${overdue ? 'text-end text-warning fw-bold' : 'text-end'}">${row.standing === 'In check' ? '-' : row.daysOut}</td>` : html`
                        <td class="small">${utcTime(endedAt(row), 'date', { empty: '-' })}</td>
                        <td class="small">${standingText(ctx.texts, row.standing)}</td>`}
                    </tr>`;
}

export function* checkoutsTab(ctx: PageContext, data: CheckoutsData): Generator<Html> {
    const { t } = ctx.texts;
    const { filter, rows } = data;
    const onlyOut = filter.show === 'Out';
    const plain = onlyOut && filter.clientId === null && filter.text === null && !filter.onlyOverdue;
    const active = activeFilter(ctx, data);
    if (!onlyOut) yield zoneNote(ctx);
    yield form(ctx, data, plain);
    if (active.length > 0) yield html`
<p class="d-none d-print-block small mb-2">${t('Filter: {0}', active.join(', '))}</p>`;
    yield total(ctx, rows, onlyOut && (plain || rows.length > 0));
    if (rows.length === 0) return;
    yield html`
    <div class="card">
        <div class="table-responsive">
            <table class="table table-sm mb-0" id="checkout-table">
                <thead class="table-light">
                    <tr>
                        <th>${t('Item')}</th>${onlyOut ? html`
                        <th class="d-none d-md-table-cell">${t('Location')}</th>` : ''}
                        <th class="d-none d-lg-table-cell">${t('SKU')}</th>
                        <th>${t('Checked Out By')}</th>
                        <th class="d-none d-md-table-cell">${t('Client')}</th>
                        <th class="text-end d-none d-sm-table-cell">${t('Qty')}</th>
                        <th class="d-none d-md-table-cell">${t('Date Out')}</th>${onlyOut ? html`
                        <th class="text-end">${t('Days Out')}</th>` : html`
                        <th>${t('Ended')}</th>
                        <th>${t('Status')}</th>`}
                    </tr>
                </thead>
                <tbody id="rco-tbody">`;
    yield* rows.values().map((row, index) => rowOf(ctx, row, index, onlyOut));
    yield html`
                </tbody>
            </table>
        </div>${pager(ctx, PAGERS.checkouts)}
    </div>`;
}
