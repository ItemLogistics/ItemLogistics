// Reports > Serial numbers (#457): the form of the filter, which the address, the print and the file share, how many pieces it leaves,
// and a row for each. It is there while the module of the additional number is on, whose name heads that column.
import type { PageContext } from '../../../pages/context.ts';
import { attrs, html, type Html } from '../../../pages/html.ts';
import { FROM_LG, FROM_MD, tableSheet } from '../../../pages/table.ts';
import { holderIn } from '../../../stock/check-places.ts';
import { lastInstalledText, namesText, withText } from '../../../stock/where-text.ts';
import type { PieceFilter, PieceRow } from '../data/pieces.ts';
import { expectedBack, mark, nothingYet, placeCell, standing } from './marks.ts';
import { pager, PAGERS } from './pagers.ts';

/** The rows the pager shows first. The browser is much faster if the others start hidden. */
const FIRST_ROWS = 50;

export interface PiecesData {
    readonly filter: PieceFilter;
    readonly rows: readonly PieceRow[];
    /** What the additional number is called */
    readonly name: string;
}

function form(ctx: PageContext, { filter, name }: PiecesData, plain: boolean): Html {
    const { t } = ctx.texts;
    return html`
<form method="get" class="il-sheet il-rep-form mb-3 no-print">
    <input type="hidden" name="tab" value="pieces" />
    <div>
        <label for="pc-text">${t('Search')}</label>
        <input type="search" id="pc-text" name="q" class="form-control"${attrs({ value: filter.text })} autocomplete="off" />
    </div>
    <div class="form-check">
        <input class="form-check-input" type="checkbox" id="pc-numbered" name="numbered" value="true"${attrs({ checked: filter.onlyNumbered ? 'checked' : null })} autocomplete="off">
        <label class="form-check-label text-break" for="pc-numbered">${t('Only with {0}', name)}</label>
    </div>
    <div class="il-rep-go">
        <button type="submit" class="btn il-btn il-btn-go">${t('Apply')}</button>${plain ? '' : html`
        <a href="/Reports?tab=pieces" class="btn il-btn">${t('Clear')}</a>`}
    </div>
</form>`;
}

function stateCell(ctx: PageContext, { state, expectedBack: isExpected }: PieceRow): Html {
    const { t } = ctx.texts;
    switch (state) {
        case 'On the shelf': return mark('ok', 'check-circle', t('On the shelf'), '');
        case 'Maybe on the shelf': return mark('warn', 'question-circle', t('Maybe on the shelf'), '');
        case 'Not on the shelf': return mark('warn', 'question-circle', t('Not on the shelf'), '');
        case 'In maintenance': return mark('info', 'tools', t('In maintenance'), '');
        default: return html`${standing(ctx, state)}${isExpected ? expectedBack(ctx) : ''}`;
    }
}

const small = (text: string): Html | string => (text === '' ? '' : html`
                            <div class="text-muted small">${text}</div>`);

/** Who has the piece, its check place, or its machine and who has that; of a lost one who had it, or where it was. */
function holderCell(ctx: PageContext, { state, person, clientName, check, installed, machine }: PieceRow): Html {
    const { t } = ctx.texts, isLost = state === 'Lost';
    if (machine !== null) {
        const at = installed ?? { machine, in: [] };
        return isLost ? html`${lastInstalledText(t, at)}` : html`${namesText(t, at)}${small(installed === null ? '' : withText(t, installed))}`;
    }
    const place = check === null ? null : check.place, who = check === null ? person : holderIn(t)(place === null || isLost ? place : ctx.place(place));
    if (who === null) return html`-`;
    return html`${isLost ? `${t('Last With')}: ` : ''}${who}${small(clientName === null || clientName === person ? '' : clientName)}`;
}

const rowOf = (ctx: PageContext, row: PieceRow, index: number): Html => html`
                    <tr${attrs({ style: index < FIRST_ROWS ? null : 'display:none!important' })}>
                        <td class="fw-semibold">${row.itemName}</td>
                        <td class="text-muted small d-none d-lg-table-cell">${row.sku ?? '-'}</td>
                        <td class="text-break">${row.serial}</td>
                        <td class="text-break">${row.asset ?? '-'}</td>
                        <td class="text-muted small d-none d-md-table-cell">${placeCell(ctx, row.location)}</td>
                        <td class="small">${stateCell(ctx, row)}</td>
                        <td>${holderCell(ctx, row)}</td>
                    </tr>`;

export function* piecesTab(ctx: PageContext, data: PiecesData): Generator<Html> {
    const { t, tn } = ctx.texts;
    const { filter, rows, name } = data;
    const active = [filter.onlyNumbered ? t('Only with {0}', name) : null, filter.text === null ? null : `${t('Search')}: ${filter.text}`].filter((text) => text !== null);
    if (rows.length === 0 && active.length === 0) {
        yield nothingYet('tag', t('There are no serial numbers yet.'));
        return;
    }
    yield form(ctx, data, active.length === 0);
    if (active.length > 0) yield html`
<p class="d-none d-print-block small mb-2">${t('Filter: {0}', active.join(', '))}</p>`;
    yield html`
<p class="text-muted">${rows.length === 0 ? t('Nothing matches the filter.') : tn(rows.length, '{0} piece', '{0} pieces')}</p>`;
    if (rows.length === 0) return;
    yield* tableSheet([[t('Item')], [t('SKU'), FROM_LG], [t('Serial number')], [name], [t('Location'), FROM_MD], [t('Status')], [t('With')]],
        rows.values().map((row, index) => rowOf(ctx, row, index)), { id: 'pieces-table', rows: 'rpc-tbody', foot: pager(ctx, PAGERS.pieces) });
}
