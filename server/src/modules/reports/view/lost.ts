// Reports > Lost Items (#65 step 9): what is lost, or, on its second page, what was
// written off in a period, with who wrote it off and the note.
import type { LostReport, LostRow } from '../data/lost.ts';
import type { PageContext } from '../../../pages/context.ts';
import { attrs, html, type Html } from '../../../pages/html.ts';
import { FROM_MD, NUMBER, tableSheet } from '../../../pages/table.ts';
import { utcTime } from '../../../pages/utc-time.ts';
import { isBlank } from '../../../lib/dotnet-case.ts';
import { lastInstalledText } from '../../../stock/where-text.ts';
import type { Days } from '../query.ts';
import { assetLine, conditionLine, placeCell, serialLine } from './marks.ts';
import { pager, PAGERS, periodText, zoneNote } from './pagers.ts';

function writtenOffHead(ctx: PageContext, days: Days, total: number): Html {
    const { t, tn } = ctx.texts;
    const period = periodText(ctx.texts, days);
    return html`${zoneNote(ctx)}
<form method="get" class="il-sheet il-rep-form mb-3 no-print">
    <input type="hidden" name="tab" value="lost" />
    <input type="hidden" name="show" value="writtenoff" />
    <div>
        <label for="wo-from">${t('From')}</label>
        <input type="date" id="wo-from" name="from" autocomplete="off" class="form-control"${attrs({ value: days.from })} />
    </div>
    <div>
        <label for="wo-to">${t('To')}</label>
        <input type="date" id="wo-to" name="to" autocomplete="off" class="form-control"${attrs({ value: days.to })} />
    </div>
    <div class="il-rep-go">
        <button type="submit" class="btn il-btn il-btn-go">${t('Apply')}</button>${period === null ? '' : html`
        <a href="/Reports?tab=lost&show=writtenoff" class="btn il-btn">${t('Clear')}</a>`}
    </div>
</form>
<p class="d-none d-print-block small mb-2">${period ?? ''}</p>
<p class="text-muted">
    ${total === 0 ? t('Nothing was written off.') : tn(total, '{0} piece was written off.', '{0} pieces were written off.')}
</p>`;
}

function lostHead(ctx: PageContext, total: number): Html {
    const { t, THtml } = ctx.texts;
    return total === 0 ? html`
<div class="alert alert-success mb-4">
    <i class="bi bi-check-circle me-1"></i> <strong>${t('No lost items recorded.')}</strong>
</div>` : html`
<div class="alert alert-danger mb-4">
    <i class="bi bi-x-circle me-1"></i> ${total === 1
    ? THtml('<strong>{0} piece</strong> marked as lost.', total)
    : THtml('<strong>{0} pieces</strong> marked as lost.', total)}
</div>`;
}

function rowOf(ctx: PageContext, row: LostRow, writtenOff: boolean, asset: string | null): Html {
    const { t } = ctx.texts, last = row.direct && row.storedBy === '' ? t('On the shelf') : row.wasIn === null ? row.lastCheckedOutBy : lastInstalledText(t, row.wasIn);
    return html`
                    <tr data-search="${row.itemName} ${last} ${row.clientName ?? ''} ${ctx.place(row.itemLocation)} ${row.writtenOffBy ?? ''}${row.serial === null ? '' : ` ${row.serial}`}${asset === null || row.asset === null ? '' : ` ${row.asset}`}">
                        <td class="fw-semibold">
                            ${row.itemName}${serialLine(row.serial)}${assetLine(asset, row.asset)}${conditionLine(ctx, row.condition)}${writtenOff && !isBlank(row.notes) ? html`
                            <div class="text-muted small fw-normal text-break" style="min-width:10rem">${row.notes}</div>` : ''}
                        </td>
                        <td class="text-muted small">${placeCell(ctx, row.itemLocation)}</td>
                        <td>${last}</td>
                        <td class="text-muted small d-none d-md-table-cell">${row.clientName ?? '-'}</td>
                        <td class="text-end fw-bold il-paper-bad">${row.quantity}</td>
                        <td class="small">${row.direct ? '-' : utcTime(row.lostAt, 'date')}</td>${row.writtenOffAt === null ? '' : html`
                        <td class="small">${utcTime(row.writtenOffAt, 'date')}<div class="text-muted">${row.writtenOffBy ?? ''}</div></td>`}
                    </tr>`;
}

/** asset: what the additional number of a piece is called (#457), null while its module is off. */
export function* lostTab(ctx: PageContext, view: Days & { readonly writtenOff: boolean }, report: LostReport, asset: string | null = null): Generator<Html> {
    const { t } = ctx.texts;
    const { writtenOff } = view;
    yield html`
<div class="il-chips no-print" role="group" aria-label="${t('Lost Items')}">
    <a href="/Reports?tab=lost" class="il-chip"${attrs({ 'aria-current': writtenOff ? null : 'true' })}>${t('Lost')}</a>
    <a href="/Reports?tab=lost&show=writtenoff" class="il-chip"${attrs({ 'aria-current': writtenOff ? 'true' : null })}>${t('Written off')}</a>
</div>`;
    yield writtenOff ? writtenOffHead(ctx, view, report.total) : lostHead(ctx, report.total);
    if (report.rows.length === 0) return;
    const bar = html`
        <div class="il-rep-bar no-print">
            <input type="search" id="f-lost-q" aria-label="${t('Search')}" class="form-control" placeholder="${t('Search item or person...')}">
            <span id="f-lost-count"></span>
        </div>`;
    yield* tableSheet([[t('Item')], [t('Location')], [t('Last With')], [t('Client'), FROM_MD], [t('Qty'), NUMBER], [t('Date Lost')], ...(writtenOff ? [[t('Written off')]] as const : [])],
        report.rows.values().map((row) => rowOf(ctx, row, writtenOff, asset)), { id: 'lost-table', rows: 'rlost-tbody', bar, foot: pager(ctx, PAGERS.lost) });
}
