// Reports > Checked Out (#65 step 9), a 1:1 port of _Checkouts.cshtml: the form of the filter, which the address, the
// print and the file share, the total, and a row for each checkout: what is out with its place and days, any other
// list with when it ended and how. What is installed in machines (#11) has a table of its own, with the machine and who has it.
import type { ClientNames } from '../data/lookups.ts';
import { isOverdue, standingOf, type CheckoutFilter, type CheckoutRow } from '../data/checkout-list.ts';
import type { PageContext } from '../../../pages/context.ts';
import { attrs, html, join, type Html } from '../../../pages/html.ts';
import { utcTime } from '../../../pages/utc-time.ts';
import { cultureCompareIgnoreCase, sortBy } from '../../../lib/collate.ts';
import { holderIn } from '../../../stock/check-places.ts';
import { endedAt } from '../../../stock/checkouts.ts';
import { namesText, withText } from '../../../stock/where-text.ts';
import { sumOf } from '../../dashboard/summary.ts';
import { canBeOverdue, CHECKOUT_STATES, isInstalled, isOpen, REPORT_VIEWS, type CheckoutShow } from '../query.ts';
import { mark, placeCell, serialLine, standing } from './marks.ts';
import { pager, PAGERS, periodText, standingText, zoneNote } from './pagers.ts';

/** The rows the pager shows first. The browser is much faster if the others start hidden. */
const FIRST_ROWS = 50;

const stateText = (ctx: PageContext, state: CheckoutShow): string =>
    state === 'All' ? ctx.texts.t('Everything') : state === 'People' ? ctx.texts.t('With people') : state === 'ExpectedBack' ? ctx.texts.t('Expected back') : standingText(ctx.texts, standingOf(state));

export interface CheckoutsData {
    readonly filter: CheckoutFilter;
    readonly rows: readonly CheckoutRow[];
    readonly clients: ReadonlyMap<number, ClientNames>;
    /** The pieces installed in machines: all, and those in the machines of the client the filter names */
    readonly installed: { readonly all: number; readonly here: number };
    /** Whether the list of what is expected back is offered */
    readonly expected: boolean;
}

/** The choices of the list: what is installed only while something is, what is expected back only while that is asked or something is; and each while it is shown. */
const choices = ({ filter, installed, expected }: CheckoutsData): CheckoutShow[] => {
    const [out, ...ended] = CHECKOUT_STATES.filter((state) => state !== 'Used');
    return [out!, ...REPORT_VIEWS.filter((view) => view === filter.show || (view === 'Installed' ? installed.all > 0 : view !== 'ExpectedBack' || expected)), ...ended];
};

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

function form(ctx: PageContext, data: CheckoutsData, plain: boolean): Html {
    const { filter, clients } = data;
    const { t } = ctx.texts;
    const byName = cultureCompareIgnoreCase(ctx.lang);
    return html`
<form method="get" class="il-sheet il-rep-form mb-3 no-print">
    <input type="hidden" name="tab" value="checkout" />
    <div>
        <label for="co-show">${t('Show')}</label>
        <select id="co-show" name="show" class="form-select" autocomplete="off">${
    join(choices(data).map((state) => html`
            <option value="${state}"${attrs({ selected: state === filter.show ? 'selected' : null })}>${stateText(ctx, state)}</option>`))}
        </select>
    </div>
    <div>
        <label for="co-client">${t('Client')}</label>
        <select id="co-client" name="client" class="form-select" autocomplete="off">
            <option value="">${t('All clients')}</option>${
    join(sortBy(clients, ([, a], [, b]) => byName(a.name, b.name)).map(([id, client]) => html`
            <option value="${id}"${attrs({ selected: id === filter.clientId ? 'selected' : null })}>${client.name}</option>`))}
        </select>
    </div>
    <div>
        <label for="co-text">${t('Item or person')}</label>
        <input type="search" id="co-text" name="q" class="form-control"${attrs({ value: filter.text })} autocomplete="off" />
    </div>${canBeOverdue(filter.show) ? html`
    <div class="form-check">
        <input class="form-check-input" type="checkbox" id="co-overdue" name="overdue" value="true"${attrs({ checked: filter.onlyOverdue ? 'checked' : null })} autocomplete="off">
        <label class="form-check-label" for="co-overdue">${t('Overdue Only (>7 days)')}</label>
    </div>` : isOpen(filter.show) ? '' : html`
    <div>
        <label for="co-from">${t('Ended from')}</label>
        <input type="date" id="co-from" name="from" class="form-control"${attrs({ value: filter.from })} autocomplete="off" />
    </div>
    <div>
        <label for="co-to">${t('To')}</label>
        <input type="date" id="co-to" name="to" class="form-control"${attrs({ value: filter.to })} autocomplete="off" />
    </div>`}
    <div class="il-rep-go">
        <button type="submit" class="btn il-btn il-btn-go">${t('Apply')}</button>${plain ? '' : html`
        <a href="/Reports?tab=checkout" class="btn il-btn">${t('Clear')}</a>`}
    </div>
</form>`;
}

/** Under the list of what is out: how much is installed, which is not in it, and the way to that list. */
function installedLink(ctx: PageContext, { filter, installed }: CheckoutsData): Html | string {
    if (filter.show !== 'Out' || filter.text !== null || filter.onlyOverdue || installed.here === 0) return '';
    return html`
<p class="il-rep-more"><a href="/Reports?tab=checkout&show=Installed${filter.clientId === null ? '' : html`&client=${filter.clientId}`}">${ctx.texts.t('Installed: {0}', installed.here)}</a></p>`;
}

function total(ctx: PageContext, show: CheckoutShow, rows: readonly CheckoutRow[], plainOut: boolean): Html {
    const { t, tn, THtml } = ctx.texts;
    const { check = [], installed = [], out = [] } = Object.groupBy(rows, ({ standing: is }) => (is === 'In check' ? 'check' : is === 'Installed' ? 'installed' : 'out'));
    const count = (of: readonly CheckoutRow[]): number => sumOf(of.map((r) => r.quantity));
    if (isInstalled(show) && rows.length > 0) return html`
<p class="text-muted">${tn(count(rows), '{0} part installed in machines.', '{0} parts installed in machines.')}</p>`;
    const pieces = count(out);
    const held = html`${check.length === 0 ? '' : html`
<p class="text-muted">${t('In check: {0}', count(check))}</p>`}${installed.length === 0 ? '' : html`
<p class="text-muted">${t('Installed: {0}', count(installed))}</p>`}`;
    if (show === 'InCheck' && rows.length > 0) return held;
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

/** Below where a part is: the client gives it back. */
const expectedBack = (ctx: PageContext): Html => html`
                            <div class="small">${mark('info', 'arrow-return-left', ctx.texts.t('Expected back'), '')}</div>`;

function rowOf(ctx: PageContext, row: CheckoutRow, index: number, onlyOut: boolean): Html {
    const { t } = ctx.texts;
    const overdue = isOverdue(row);
    return html`
                    <tr class="${overdue ? 'il-paper-warn' : ''}"${attrs({ style: index < FIRST_ROWS ? null : 'display:none!important' })}>
                        <td class="fw-semibold">
                            ${row.itemName}${serialLine(row.serial)}${row.kitName === null ? '' : html`
                            <div class="text-muted small fw-normal">${t('Kit: {0}', row.kitName)}</div>`}${row.jobNumber === null ? '' : html`
                            <div class="text-muted small fw-normal">${t('Job {0}', row.jobNumber)}</div>`}
                        </td>${onlyOut ? html`
                        <td class="text-muted small d-none d-md-table-cell">${placeCell(ctx, row.itemLocation)}</td>` : ''}
                        <td class="text-muted small d-none d-lg-table-cell">${row.sku ?? '-'}</td>
                        <td>${row.checkPlace === null ? row.checkedOutBy : holderIn(t)(ctx.place(row.checkPlace))}</td>
                        <td class="text-muted small d-none d-md-table-cell">${row.clientName ?? '-'}</td>
                        <td class="text-end d-none d-sm-table-cell">${row.quantity}</td>
                        <td class="small d-none d-md-table-cell">${utcTime(row.checkedOutAt, 'date')}</td>${onlyOut ? html`
                        <td class="${overdue ? 'text-end fw-bold il-warn il-paper-warn' : 'text-end'}">${overdue ? mark('warn', 'clock-history', t('Overdue'), 'il-late no-print') : ''}${row.standing === 'In check' ? '-' : row.daysOut}</td>` : html`
                        <td class="small">${utcTime(endedAt(row), 'date', { empty: '-' })}</td>
                        <td class="small">${standing(ctx, row.standing)}${overdue && row.standing === 'Checked out' ? html`
                            <div class="no-print">${mark('warn', 'clock-history', t('Overdue'), '')}</div>` : ''}${row.expectedBack ? expectedBack(ctx) : ''}</td>`}
                    </tr>`;
}

/** The rows of what is installed: the machine with those it is in, and who has it or where it stands. */
function* installedTable(ctx: PageContext, rows: readonly CheckoutRow[]): Generator<Html> {
    const { t } = ctx.texts;
    yield html`
    <div class="il-sheet">
        <div class="table-responsive">
            <table class="table table-sm mb-0" id="checkout-table">
                <thead class="table-light">
                    <tr>
                        <th>${t('Item')}</th>
                        <th>${t('Machine')}</th>
                        <th>${t('With')}</th>
                        <th class="text-end d-none d-sm-table-cell">${t('Qty')}</th>
                        <th class="d-none d-md-table-cell">${t('Installed since')}</th>
                    </tr>
                </thead>
                <tbody id="rco-tbody">`;
    yield* rows.values().map((row, index) => html`
                    <tr${attrs({ style: index < FIRST_ROWS ? null : 'display:none!important' })}>
                        <td class="fw-semibold">
                            ${row.itemName}${serialLine(row.serial)}${row.jobNumber === null ? '' : html`
                            <div class="text-muted small fw-normal">${t('Job {0}', row.jobNumber)}</div>`}
                        </td>
                        <td class="text-break">${namesText(t, row.installed!)}</td>
                        <td>${withText(t, row.installed!) || '-'}${row.expectedBack ? expectedBack(ctx) : ''}</td>
                        <td class="text-end d-none d-sm-table-cell">${row.quantity}</td>
                        <td class="small d-none d-md-table-cell">${utcTime(row.checkedOutAt, 'date')}</td>
                    </tr>`);
    yield html`
                </tbody>
            </table>
        </div>${pager(ctx, PAGERS.checkouts)}
    </div>`;
}

export function* checkoutsTab(ctx: PageContext, data: CheckoutsData): Generator<Html> {
    const { t } = ctx.texts;
    const { filter, rows } = data;
    const onlyOut = isOpen(filter.show), isOut = filter.show === 'Out';
    const plain = isOut && filter.clientId === null && filter.text === null && !filter.onlyOverdue;
    const active = activeFilter(ctx, data);
    if (!onlyOut) yield zoneNote(ctx);
    yield form(ctx, data, plain);
    if (active.length > 0) yield html`
<p class="d-none d-print-block small mb-2">${t('Filter: {0}', active.join(', '))}</p>`;
    yield total(ctx, filter.show, rows, isOut && (plain || rows.length > 0));
    yield html`${installedLink(ctx, data)}`;
    if (rows.length === 0) return;
    if (isInstalled(filter.show)) return yield* installedTable(ctx, rows);
    yield html`
    <div class="il-sheet">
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
