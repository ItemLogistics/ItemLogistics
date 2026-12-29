// Reports > Checked Out (#65 step 9): the form of the filter, which the address, the
// print and the file share, the total, and a row for each checkout: what is out with its place and days, any other
// list with when it ended and how. What is installed in machines (#11) has a table of its own, with the machine and who has it.
import type { ClientNames } from '../data/lookups.ts';
import { isHeld, isOverdue, standingOf, type CheckoutFilter, type CheckoutRow } from '../data/checkout-list.ts';
import type { PageContext } from '../../../pages/context.ts';
import { shortDate } from '../../../pages/dates.ts';
import { attrs, html, join, type Html } from '../../../pages/html.ts';
import { FROM_LG, FROM_MD, FROM_SM, NUMBER, tableSheet, type Column } from '../../../pages/table.ts';
import { utcTime } from '../../../pages/utc-time.ts';
import { cultureCompareIgnoreCase, sortBy } from '../../../lib/collate.ts';
import { holderIn } from '../../../stock/check-places.ts';
import { endedAt } from '../../../stock/checkouts.ts';
import type { ClientService } from '../../../stock/service-read.ts';
import { namesText, withText } from '../../../stock/where-text.ts';
import { sumOf } from '../../dashboard/summary.ts';
import { canBeOverdue, CHECKOUT_STATES, isInstalled, isOpen, REPORT_VIEWS, type CheckoutShow } from '../query.ts';
import { expectedBack, mark, placeCell, serialLine, standing } from './marks.ts';
import { pager, PAGERS, periodText, standingText, zoneNote } from './pagers.ts';

/** The rows the pager shows first. The browser is much faster if the others start hidden. */
const FIRST_ROWS = 50;

const stateText = (ctx: PageContext, state: CheckoutShow): string =>
    state === 'All' ? ctx.texts.t('Everything') : state === 'People' ? ctx.texts.t('With people') : state === 'ExpectedBack' ? ctx.texts.t('Expected back') : standingText(ctx.texts, standingOf(state));

/** What is agreed with the clients (#461), as a filter. */
export interface ServiceChoices {
    /** What a single one is called */
    readonly name: string;
    readonly entries: readonly ClientService[];
}

export interface CheckoutsData {
    readonly filter: CheckoutFilter;
    readonly rows: readonly CheckoutRow[];
    readonly clients: ReadonlyMap<number, ClientNames>;
    /** The pieces installed in machines: all, and those in the machines of the client the filter names */
    readonly installed: { readonly all: number; readonly here: number };
    /** Whether the list of what is expected back is offered */
    readonly expected: boolean;
    /** Whether anything is set aside in a prepared order (#454) */
    readonly prepared: boolean;
    /** null: there is nothing of it, or its module is off */
    readonly services: ServiceChoices | null;
}

/** An entry in the filter, its name first, as a closed select cuts off the end. A client can have two of the same name, as after a renewal: they say their number and end too. */
function entryText({ texts }: PageContext, { id, client, name, number, endsOn }: ClientService, entries: readonly ClientService[]): string {
    const { t } = texts, isTwice = entries.some((other) => other.id !== id && other.client.id === client.id && other.name === name);
    const apart = [number, endsOn === null ? t('No end') : `${t('End')} ${shortDate(texts, endsOn)}`].filter((text) => text !== null);
    return [isTwice ? `${name} (${apart.join(' · ')})` : name, client.name].join(' · ');
}

/** The filter by entry in words. */
function serviceText(ctx: PageContext, { filter: { service }, services }: CheckoutsData): string | null {
    if (service === undefined || services === null) return null;
    if (service === 'any') return ctx.texts.t('With any entry');
    const entry = services.entries.find(({ id }) => id === service);
    return ctx.texts.t('{0}: {1}', services.name, entry === undefined ? '-' : entryText(ctx, entry, services.entries));
}

/** The choices of the list: what is installed or set aside only while something is, what is expected back only while that is asked or something is; and each while it is shown. */
const choices = ({ filter, installed, expected, prepared }: CheckoutsData): CheckoutShow[] => {
    const [out, ...ended] = CHECKOUT_STATES.filter((state) => state !== 'Used');
    const isThere: Partial<Record<CheckoutShow, boolean>> = { Installed: installed.all > 0, ExpectedBack: expected, Prepared: prepared };
    return [out!, ...REPORT_VIEWS.filter((view) => view === filter.show || (isThere[view] ?? true)), ...ended];
};

/** The filter in words, for the print. */
function activeFilter(ctx: PageContext, data: CheckoutsData): string[] {
    const { t } = ctx.texts, { filter, clients } = data;
    return [
        filter.show === 'Out' ? null : stateText(ctx, filter.show),
        filter.clientId === null ? null : `${t('Client')}: ${clients.get(filter.clientId)?.name ?? '-'}`,
        serviceText(ctx, data),
        filter.text === null ? null : `${t('Search')}: ${filter.text}`,
        filter.onlyOverdue ? t('Overdue Only (>7 days)') : null,
        periodText(ctx.texts, filter),
    ].filter((text) => text !== null);
}

/** Which entry the list is about: all, any, or one of those with a checkout. */
function serviceSelect(ctx: PageContext, { filter, services }: CheckoutsData): Html | string {
    if (services === null) return '';
    const { t } = ctx.texts, byName = cultureCompareIgnoreCase(ctx.lang);
    // By name and client; of two that are the same in both, the one that ends first (listServices)
    const entries = sortBy(services.entries, (a, b) => byName(a.name, b.name) || byName(a.client.name, b.client.name)).map((entry) => [String(entry.id), entryText(ctx, entry, services.entries)] as const);
    return html`
    <div>
        <label for="co-entry" class="text-break">${services.name}</label>
        <select id="co-entry" name="service" class="form-select" autocomplete="off">${
    join([['', t('All')] as const, ['any', t('With any entry')] as const, ...entries].map(([value, words]) => html`
            <option value="${value}"${attrs({ selected: value === String(filter.service ?? '') ? 'selected' : null })}>${words}</option>`))}
        </select>
    </div>`;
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
    </div>${serviceSelect(ctx, data)}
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
<p class="il-rep-more"><a href="/Reports?tab=checkout&show=Installed${filter.clientId === null ? '' : html`&client=${filter.clientId}`}${filter.service === undefined ? '' : html`&service=${filter.service}`}">${ctx.texts.t('Installed: {0}', installed.here)}</a></p>`;
}

function total(ctx: PageContext, show: CheckoutShow, rows: readonly CheckoutRow[], plainOut: boolean): Html {
    const { t, tn, THtml } = ctx.texts;
    const { check = [], prepared = [], installed = [], out = [] } = Object.groupBy(rows, ({ standing: is }) => (is === 'In check' ? 'check' : is === 'Prepared' ? 'prepared' : is === 'Installed' ? 'installed' : 'out'));
    const count = (of: readonly CheckoutRow[]): number => sumOf(of.map((r) => r.quantity));
    if (isInstalled(show) && rows.length > 0) return html`
<p class="text-muted">${tn(count(rows), '{0} part installed in machines.', '{0} parts installed in machines.')}</p>`;
    const pieces = count(out);
    const held = html`${prepared.length === 0 ? '' : html`
<p class="text-muted">${t('Set aside: {0}', count(prepared))}</p>`}${check.length === 0 ? '' : html`
<p class="text-muted">${t('In check: {0}', count(check))}</p>`}${installed.length === 0 ? '' : html`
<p class="text-muted">${t('Installed: {0}', count(installed))}</p>`}`;
    if ((show === 'InCheck' || show === 'Prepared') && rows.length > 0) return held;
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

/** Below an item: its job, and what was agreed with the client that it belongs to. */
const itsLines = ({ texts: { t } }: PageContext, { jobNumber, service }: CheckoutRow, services: ServiceChoices | null): Html => html`${jobNumber === null ? '' : html`
                            <div class="text-muted small fw-normal">${t('Job {0}', jobNumber)}</div>`}${service === null || services === null ? '' : html`
                            <div class="text-muted small fw-normal text-break">${t('{0}: {1}', services.name, service.name)}</div>`}`;

function rowOf(ctx: PageContext, row: CheckoutRow, index: number, { filter, services }: CheckoutsData): Html {
    const { t } = ctx.texts;
    const overdue = isOverdue(row), onlyOut = isOpen(filter.show);
    return html`
                    <tr class="${overdue ? 'il-paper-warn' : ''}"${attrs({ style: index < FIRST_ROWS ? null : 'display:none!important' })}>
                        <td class="fw-semibold">
                            ${row.itemName}${serialLine(row.serial)}${row.kitName === null ? '' : html`
                            <div class="text-muted small fw-normal">${t('Kit: {0}', row.kitName)}</div>`}${itsLines(ctx, row, services)}
                        </td>${onlyOut ? html`
                        <td class="text-muted small d-none d-md-table-cell">${placeCell(ctx, row.itemLocation)}</td>` : ''}
                        <td class="text-muted small d-none d-lg-table-cell">${row.sku ?? '-'}</td>
                        <td>${row.checkPlace === null ? row.checkedOutBy : holderIn(t)(ctx.place(row.checkPlace), row.storedBy)}</td>
                        <td class="text-muted small d-none d-md-table-cell">${row.clientName ?? '-'}</td>
                        <td class="text-end d-none d-sm-table-cell">${row.quantity}</td>
                        <td class="small d-none d-md-table-cell">${utcTime(row.checkedOutAt, 'date')}</td>${onlyOut ? html`
                        <td class="${overdue ? 'text-end fw-bold il-warn il-paper-warn' : 'text-end'}">${overdue ? mark('warn', 'clock-history', t('Overdue'), 'il-late no-print') : ''}${isHeld(row.standing) ? '-' : row.daysOut}</td>` : html`
                        <td class="small">${utcTime(endedAt(row), 'date', { empty: '-' })}</td>
                        <td class="small">${standing(ctx, row.standing)}${overdue && row.standing === 'Checked out' ? html`
                            <div class="no-print">${mark('warn', 'clock-history', t('Overdue'), '')}</div>` : ''}${row.expectedBack ? expectedBack(ctx) : ''}</td>`}
                    </tr>`;
}

/** Both lists have the same ids and the same pager. */
const list = (ctx: PageContext, columns: readonly Column[], lines: Iterable<Html>): Generator<Html> =>
    tableSheet(columns, lines, { id: 'checkout-table', rows: 'rco-tbody', foot: pager(ctx, PAGERS.checkouts) });

/** What is installed: the machine with those it is in, and who has it or where it stands. */
function installedTable(ctx: PageContext, { rows, services }: CheckoutsData): Generator<Html> {
    const { t } = ctx.texts;
    return list(ctx, [[t('Item')], [t('Machine')], [t('With')], [t('Qty'), `${NUMBER} ${FROM_SM}`], [t('Installed since'), FROM_MD]], rows.values().map((row, index) => html`
                    <tr${attrs({ style: index < FIRST_ROWS ? null : 'display:none!important' })}>
                        <td class="fw-semibold">
                            ${row.itemName}${serialLine(row.serial)}${itsLines(ctx, row, services)}
                        </td>
                        <td class="text-break">${namesText(t, row.installed!)}</td>
                        <td>${withText(t, row.installed!) || '-'}${row.expectedBack ? expectedBack(ctx) : ''}</td>
                        <td class="text-end d-none d-sm-table-cell">${row.quantity}</td>
                        <td class="small d-none d-md-table-cell">${utcTime(row.checkedOutAt, 'date')}</td>
                    </tr>`));
}

/** What is out has its place and its days, any other list when a checkout ended and how. */
function checkoutTable(ctx: PageContext, data: CheckoutsData): Generator<Html> {
    const { t } = ctx.texts, onlyOut = isOpen(data.filter.show);
    const place: Column[] = onlyOut ? [[t('Location'), FROM_MD]] : [];
    const end: Column[] = onlyOut ? [[t('Days Out'), NUMBER]] : [[t('Ended')], [t('Status')]];
    return list(ctx, [[t('Item')], ...place, [t('SKU'), FROM_LG], [t('Checked Out By')], [t('Client'), FROM_MD], [t('Qty'), `${NUMBER} ${FROM_SM}`], [t('Date Out'), FROM_MD], ...end],
        data.rows.values().map((row, index) => rowOf(ctx, row, index, data)));
}

export function* checkoutsTab(ctx: PageContext, data: CheckoutsData): Generator<Html> {
    const { t } = ctx.texts;
    const { filter, rows } = data;
    const onlyOut = isOpen(filter.show), isOut = filter.show === 'Out';
    const plain = isOut && filter.clientId === null && filter.service === undefined && filter.text === null && !filter.onlyOverdue;
    const active = activeFilter(ctx, data);
    if (!onlyOut) yield zoneNote(ctx);
    yield form(ctx, data, plain);
    if (active.length > 0) yield html`
<p class="d-none d-print-block small mb-2">${t('Filter: {0}', active.join(', '))}</p>`;
    yield total(ctx, filter.show, rows, isOut && (plain || rows.length > 0));
    yield html`${installedLink(ctx, data)}`;
    if (rows.length === 0) return;
    yield* isInstalled(filter.show) ? installedTable(ctx, data) : checkoutTable(ctx, data);
}
