// Reports > Kit Reconciliation (#65 step 9), a 1:1 port of its part of Index.cshtml: the kits that came back without a
// count of their consumables, and the window reports-reconcile.js counts them in. The button is for Admin and Manager,
// who may count (modules/kits/kit-routes.ts).
import { isInRole, type PageContext } from '../../../pages/context.ts';
import { html, num, type Html } from '../../../pages/html.ts';
import { utcTime } from '../../../pages/utc-time.ts';
import type { PendingReconciliation } from '../../../stock/kits.ts';

const row = (ctx: PageContext, kit: PendingReconciliation, counts: boolean): Html => html`
                        <tr>
                            <td class="fw-semibold align-middle">${kit.kitName}</td>
                            <td class="align-middle">${kit.checkedOutBy}</td>
                            <td class="small text-muted align-middle d-none d-md-table-cell">${kit.checkedInAt === null ? '-' : utcTime(kit.checkedInAt, 'date')}</td>
                            <td class="text-end align-middle">${kit.lines.length}</td>${counts ? html`
                            <td class="text-end align-middle no-print">
                                <button type="button" class="btn il-btn" onclick="openReconcile(${num(kit.kitCheckoutId)})">
                                    <i class="bi bi-clipboard-check" aria-hidden="true"></i>${ctx.texts.t('Reconcile')}
                                </button>
                            </td>` : ''}
                        </tr>`;

function* list(ctx: PageContext, kits: readonly PendingReconciliation[]): Generator<Html> {
    const { t, tn } = ctx.texts;
    if (kits.length === 0) {
        yield html`
        <div class="il-sheet p-3 py-5 text-center text-muted">
            <i class="bi bi-check-circle display-6 d-block mb-2 text-success opacity-75"></i>
            ${t('Nothing to reconcile. Every checked-in kit has been accounted for.')}
        </div>`;
        return;
    }
    const counts = isInRole(ctx, 'Admin') || isInRole(ctx, 'Manager');
    yield html`
        <div class="il-sheet">
            <div class="table-responsive">
                <table class="table table-sm mb-0">
                    <thead class="table-light">
                        <tr>
                            <th>${t('Kit')}</th>
                            <th>${t('Checked Out By')}</th>
                            <th class="d-none d-md-table-cell">${t('Checked In')}</th>
                            <th class="text-end">${t('Consumables')}</th>${counts ? html`
                            <th class="text-end no-print">${t('Action')}</th>` : ''}
                        </tr>
                    </thead>
                    <tbody>`;
    yield* kits.values().map((kit) => row(ctx, kit, counts));
    yield html`
                    </tbody>
                </table>
            </div>
        </div>
        <p class="text-muted small mt-3 no-print">${tn(kits.length, '{0} kit awaiting reconciliation', '{0} kits awaiting reconciliation')}</p>`;
}

export function* reconcileTab(ctx: PageContext, kits: readonly PendingReconciliation[]): Generator<Html> {
    const { t } = ctx.texts;
    yield html`
    <p class="text-muted small no-print">${t('Kits that were checked in without counting their consumables. Reconcile each to return the unused remainder to stock.')}</p>`;
    yield* list(ctx, kits);
    yield html`
    <div class="modal fade il-win" id="reconcileModal" tabindex="-1" aria-labelledby="reconcile-title" aria-hidden="true">
        <div class="modal-dialog modal-dialog-centered">
            <div class="modal-content">
                <div class="modal-header">
                    <h2 class="modal-title" id="reconcile-title">${t('Reconcile kit consumables')}</h2>
                    <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="${t('Close')}"></button>
                </div>
                <div class="modal-body">
                    <p class="text-muted small mb-3">${t('For each item, count how many came back unused. The leftover is returned to stock.')}</p>
                    <div id="rec-error" class="alert alert-danger d-none"></div>
                    <div id="rec-lines"></div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn il-btn" data-bs-dismiss="modal">${t('Cancel')}</button>
                    <button type="button" class="btn il-btn il-btn-go" id="rec-confirm" onclick="submitReconcile()">${t('Confirm')}</button>
                </div>
            </div>
        </div>
    </div>`;
}
