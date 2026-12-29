// Reports > Expiry (#65 step 9): what has expired, and what expires within 90
// days with the days left.
import type { ExpiryRow } from '../data/stock.ts';
import type { PageContext } from '../../../pages/context.ts';
import { shortDate } from '../../../pages/dates.ts';
import { html, type Html } from '../../../pages/html.ts';
import { FROM_MD, NUMBER, tableSheet, type Column } from '../../../pages/table.ts';
import type { AsideByItem } from '../../../stock/order-lines.ts';
import { mark, placeCell } from './marks.ts';
import { asideLine, pager, PAGERS } from './pagers.ts';

/** aside: what is set aside of it in prepared orders (#454), which is not in its quantity. */
const about = (ctx: PageContext, { item }: ExpiryRow, aside: AsideByItem): Html => html`
                            <td class="fw-semibold">${item.name}</td>
                            <td class="small text-muted d-none d-md-table-cell">${item.category ?? '-'}</td>
                            <td class="small text-muted">${placeCell(ctx, item.location)}</td>
                            <td class="small text-muted d-none d-md-table-cell">${item.sku ?? '-'}</td>
                            <td class="text-end">${item.quantity}${asideLine(ctx.texts, item, aside)}</td>`;

/** The columns of `about`. */
const columns = ({ texts: { t } }: PageContext): Column[] => [[t('Name')], [t('Category'), FROM_MD], [t('Location')], [t('SKU'), FROM_MD], [t('Qty'), NUMBER]];

function* expiredItems(ctx: PageContext, rows: readonly ExpiryRow[], aside: AsideByItem): Generator<Html> {
    const { t } = ctx.texts;
    if (rows.length === 0) {
        yield html`
        <div class="alert alert-success"><i class="bi bi-check-circle me-1"></i>${t('No expired items.')}</div>`;
        return;
    }
    yield html`
        <h2 class="h5 mb-2 il-paper-bad"><i class="bi bi-x-circle me-1 il-bad" aria-hidden="true"></i>${t('Expired')} (${rows.length})</h2>`;
    yield* tableSheet([...columns(ctx), [t('Expired')]], rows.values().map((row) => html`
                        <tr class="il-paper-bad">${about(ctx, row, aside)}
                            <td class="small">${mark('bad', 'calendar-x', shortDate(ctx.texts, row.expiry))}</td>
                        </tr>`), { sheet: 'mb-4', rows: 'rexp-tbody', foot: pager(ctx, PAGERS.expired) });
}

function* expiringItems(ctx: PageContext, rows: readonly ExpiryRow[], aside: AsideByItem): Generator<Html> {
    const { t, tn } = ctx.texts;
    if (rows.length === 0) return;
    yield html`
        <h2 class="h5 mb-2 il-paper-warn"><i class="bi bi-exclamation-triangle me-1 il-warn" aria-hidden="true"></i>${t('Expiring within 90 days')} (${rows.length})</h2>`;
    yield* tableSheet([...columns(ctx), [t('Expires')], [t('Days Left')]], rows.values().map((row) => html`
                        <tr class="${row.days <= 30 ? 'il-paper-warn' : ''}">${about(ctx, row, aside)}
                            <td class="small">${shortDate(ctx.texts, row.expiry)}</td>
                            <td>${mark(row.days <= 7 ? 'bad' : row.days <= 30 ? 'warn' : null, 'clock-history', row.days === 0 ? t('today') : tn(row.days, '{0} day', '{0} days'))}</td>
                        </tr>`), { rows: 'rexpiring-tbody', foot: pager(ctx, PAGERS.expiring) });
}

export function* expiryTab(ctx: PageContext, { expired, expiring }: { expired: readonly ExpiryRow[]; expiring: readonly ExpiryRow[] }, aside: AsideByItem): Generator<Html> {
    yield* expiredItems(ctx, expired, aside);
    yield* expiringItems(ctx, expiring, aside);
}
