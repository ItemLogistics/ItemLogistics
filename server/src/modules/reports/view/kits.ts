// Reports > Incomplete Kits (#65 step 9), a 1:1 port of its part of Index.cshtml: each kit that cannot be put together
// once, with what is missing for it.
import { typeName, type IncompleteKit } from '../data/stock.ts';
import type { PageContext } from '../../../pages/context.ts';
import { html, join, type Html } from '../../../pages/html.ts';
import type { ReportItem } from '../../../stock/items.ts';
import type { Shortfall } from '../../../stock/kits.ts';
import { typeText } from './pagers.ts';

/** A line of what is missing: the item, what about it, and the pieces it is short of. */
function line(ctx: PageContext, item: ReportItem, text: string, short: Html | string): Html {
    const type = typeName(item.type);
    return html`
                                    <li>
                                        <span class="badge ${type === 'Reusable' ? 'bg-info' : 'bg-secondary'} me-1">${typeText(ctx.texts, type)}</span>
                                        <span class="fw-semibold">${item.name}</span>
                                        <span class="text-muted">- ${text}</span>${short}
                                    </li>`;
}

const missing = (ctx: PageContext, s: Shortfall): Html => line(ctx, s.item, ctx.texts.t('need {0}, {1} available', s.perKit, s.available), html`
                                        <span class="badge bg-danger-subtle text-danger border border-danger-subtle ms-1">${ctx.texts.t('short {0}', s.short)}</span>`);

const lines = (ctx: PageContext, kit: IncompleteKit): Html[] => [
    ...kit.shortfalls.map((s) => missing(ctx, s)), ...kit.withoutQuantity.map((item) => line(ctx, item, ctx.texts.t('Quantity per kit is not set'), '')),
];

const row = (ctx: PageContext, incomplete: IncompleteKit): Html => {
    const { kit, buildable, memberCount } = incomplete;
    return html`
                        <tr>
                            <td class="fw-semibold align-middle">${kit.name}</td>
                            <td class="text-muted small d-none d-md-table-cell align-middle">${kit.sku ?? '-'}</td>
                            <td class="text-muted small d-none d-md-table-cell align-middle">${kit.location ?? '-'}</td>
                            <td class="text-end align-middle"><span class="badge bg-danger">${buildable}</span></td>
                            <td>${memberCount === 0 ? html`
                                <span class="text-muted small">${ctx.texts.t('No items linked to this kit yet.')}</span>` : html`
                                <ul class="list-unstyled mb-0 small">${join(lines(ctx, incomplete))}
                                </ul>`}
                            </td>
                        </tr>`;
};

export function* kitsTab(ctx: PageContext, kits: readonly IncompleteKit[]): Generator<Html> {
    const { t, tn } = ctx.texts;
    yield html`
    <p class="text-muted small no-print">${t('Kits that can\'t be assembled right now. Each one is missing stock for at least one of its items (or has no items yet).')}</p>`;
    if (kits.length === 0) {
        yield html`
        <div class="card"><div class="card-body text-center text-muted py-5">
            <i class="bi bi-check-circle display-6 d-block mb-2 text-success opacity-75"></i>
            ${t('All kits can be assembled. Nothing is incomplete.')}
        </div></div>`;
        return;
    }
    yield html`
        <div class="row g-2 g-sm-3 mb-4 no-print">
            <div class="col-6"><div class="card text-center p-2 p-sm-3"><div class="fs-4 fw-bold text-danger">${kits.length}</div><div class="text-muted small">${t('Incomplete Kits')}</div></div></div>
            <div class="col-6"><div class="card text-center p-2 p-sm-3"><div class="fs-4 fw-bold text-warning">${kits.reduce((sum, k) => sum + k.shortfalls.length + k.withoutQuantity.length, 0)}</div><div class="text-muted small">${t('Items Short')}</div></div></div>
        </div>

        <div class="card">
            <div class="table-responsive">
                <table class="table table-sm mb-0" id="kits-table">
                    <thead class="table-light">
                        <tr>
                            <th>${t('Kit')}</th>
                            <th class="d-none d-md-table-cell">${t('SKU')}</th>
                            <th class="d-none d-md-table-cell">${t('Location')}</th>
                            <th class="text-end">${t('Buildable')}</th>
                            <th>${t('Missing Items')}</th>
                        </tr>
                    </thead>
                    <tbody>`;
    yield* kits.values().map((k) => row(ctx, k));
    yield html`
                    </tbody>
                </table>
            </div>
        </div>
        <p class="text-muted small mt-3 no-print">${tn(kits.length, '{0} incomplete kit', '{0} incomplete kits')}</p>`;
}
