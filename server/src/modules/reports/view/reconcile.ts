// Reports > Kit Reconciliation (#65 step 9): the kits that came back without a
// count of their consumables, and the window reports-reconcile.js counts them in. The button is for Admin and Manager,
// who may count (modules/kits/kit-routes.ts).
import { isInRole, type PageContext } from '../../../pages/context.ts';
import { html, num, type Html } from '../../../pages/html.ts';
import { failure, slot } from '../../../pages/parts.ts';
import { windowHead } from '../../../pages/sheet.ts';
import { FROM_MD, NUMBER, tableSheet, type Column } from '../../../pages/table.ts';
import { utcTime } from '../../../pages/utc-time.ts';
import { leave, popup, popupBody, popupFoot } from '../../../pages/window.ts';
import type { PendingReconciliation } from '../../../stock/kits.ts';
import { allDone } from './marks.ts';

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
        yield allDone(t('Nothing to reconcile. Every checked-in kit has been accounted for.'));
        return;
    }
    const counts = isInRole(ctx, 'Admin') || isInRole(ctx, 'Manager');
    const action: Column[] = counts ? [[t('Action'), 'text-end no-print']] : [];
    yield* tableSheet([[t('Kit')], [t('Checked Out By')], [t('Checked In'), FROM_MD], [t('Consumables'), NUMBER], ...action], kits.values().map((kit) => row(ctx, kit, counts)));
    yield html`
        <p class="text-muted small mt-3 no-print">${tn(kits.length, '{0} kit awaiting reconciliation', '{0} kits awaiting reconciliation')}</p>`;
}

/** Counts what came back of a kit: a line for each of its consumables. */
const countWindow = ({ texts }: PageContext): Html => {
    const { t } = texts;
    return popup({ id: 'reconcileModal', name: 'reconcile-title', stands: 'centered', more: { 'aria-hidden': 'true' } }, html`${windowHead(texts, 'reconcile-title', t('Reconcile kit consumables'))}${popupBody(html`
            <p class="text-muted small mb-3">${t('For each item, count how many came back unused. The leftover is returned to stock.')}</p>
            ${failure('rec-error')}${slot('rec-lines')}`)}${popupFoot(html`${leave(t('Cancel'))}
            <button type="button" class="btn il-btn il-btn-go" id="rec-confirm" onclick="submitReconcile()">${t('Confirm')}</button>`)}`);
};

export function* reconcileTab(ctx: PageContext, kits: readonly PendingReconciliation[]): Generator<Html> {
    const { t } = ctx.texts;
    yield html`
    <p class="text-muted small no-print">${t('Kits that were checked in without counting their consumables. Reconcile each to return the unused remainder to stock.')}</p>`;
    yield* list(ctx, kits);
    yield countWindow(ctx);
}
