// Reports > Expiry (#65 step 9), a 1:1 port of its part of Index.cshtml: what has expired, and what expires within 90
// days with the days left.
import type { ExpiryRow } from '../data/stock.ts';
import type { PageContext } from '../../../pages/context.ts';
import { shortDate } from '../../../pages/dates.ts';
import { html, type Html } from '../../../pages/html.ts';
import { mark, placeCell } from './marks.ts';
import { pager, PAGERS } from './pagers.ts';

const about = (ctx: PageContext, { item }: ExpiryRow): Html => html`
                            <td class="fw-semibold">${item.name}</td>
                            <td class="small text-muted d-none d-md-table-cell">${item.category ?? '-'}</td>
                            <td class="small text-muted">${placeCell(ctx, item.location)}</td>
                            <td class="small text-muted d-none d-md-table-cell">${item.sku ?? '-'}</td>
                            <td class="text-end">${item.quantity}</td>`;

function* expiredItems(ctx: PageContext, rows: readonly ExpiryRow[]): Generator<Html> {
    const { t } = ctx.texts;
    if (rows.length === 0) {
        yield html`
        <div class="alert alert-success"><i class="bi bi-check-circle me-1"></i>${t('No expired items.')}</div>`;
        return;
    }
    yield html`
        <h2 class="h5 mb-2 il-paper-bad"><i class="bi bi-x-circle me-1 il-bad" aria-hidden="true"></i>${t('Expired')} (${rows.length})</h2>
        <div class="il-sheet mb-4">
            <div class="table-responsive">
                <table class="table table-sm mb-0">
                    <thead class="table-light">
                        <tr><th>${t('Name')}</th><th class="d-none d-md-table-cell">${t('Category')}</th><th>${t('Location')}</th><th class="d-none d-md-table-cell">${t('SKU')}</th><th class="text-end">${t('Qty')}</th><th>${t('Expired')}</th></tr>
                    </thead>
                    <tbody id="rexp-tbody">`;
    yield* rows.values().map((row) => html`
                        <tr class="il-paper-bad">${about(ctx, row)}
                            <td class="small">${mark('bad', 'calendar-x', shortDate(ctx.texts, row.expiry))}</td>
                        </tr>`);
    yield html`
                    </tbody>
                </table>
            </div>${pager(ctx, PAGERS.expired)}
        </div>`;
}

function* expiringItems(ctx: PageContext, rows: readonly ExpiryRow[]): Generator<Html> {
    const { t, tn } = ctx.texts;
    if (rows.length === 0) return;
    yield html`
        <h2 class="h5 mb-2 il-paper-warn"><i class="bi bi-exclamation-triangle me-1 il-warn" aria-hidden="true"></i>${t('Expiring within 90 days')} (${rows.length})</h2>
        <div class="il-sheet">
            <div class="table-responsive">
                <table class="table table-sm mb-0">
                    <thead class="table-light">
                        <tr><th>${t('Name')}</th><th class="d-none d-md-table-cell">${t('Category')}</th><th>${t('Location')}</th><th class="d-none d-md-table-cell">${t('SKU')}</th><th class="text-end">${t('Qty')}</th><th>${t('Expires')}</th><th>${t('Days Left')}</th></tr>
                    </thead>
                    <tbody id="rexpiring-tbody">`;
    yield* rows.values().map((row) => html`
                        <tr class="${row.days <= 30 ? 'il-paper-warn' : ''}">${about(ctx, row)}
                            <td class="small">${shortDate(ctx.texts, row.expiry)}</td>
                            <td>${mark(row.days <= 7 ? 'bad' : row.days <= 30 ? 'warn' : null, 'clock-history', tn(row.days, '{0} day', '{0} days'))}</td>
                        </tr>`);
    yield html`
                    </tbody>
                </table>
            </div>${pager(ctx, PAGERS.expiring)}
        </div>`;
}

export function* expiryTab(ctx: PageContext, { expired, expiring }: { expired: readonly ExpiryRow[]; expiring: readonly ExpiryRow[] }): Generator<Html> {
    yield* expiredItems(ctx, expired);
    yield* expiringItems(ctx, expiring);
}
