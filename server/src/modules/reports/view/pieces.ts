// Reports > Serial numbers (#457): the form of the filter, which the address, the print and the file share, how many pieces it leaves,
// and a row for each. The additional number has its column and its filter while that module is on, under the name an admin gave it, and the
// condition of a piece (#455) while there is one; without both there is no such tab (tabs.ts).
import type { PageContext } from '../../../pages/context.ts';
import { attrs, html, join, type Html } from '../../../pages/html.ts';
import { FROM_LG, FROM_MD, tableSheet } from '../../../pages/table.ts';
import { holderIn } from '../../../stock/check-places.ts';
import { lastInstalledText, namesText, withText } from '../../../stock/where-text.ts';
import type { Condition } from '../../../stock/units.ts';
import { conditionPill } from '../../settings/tags.ts';
import type { PieceFilter, PieceRow } from '../data/pieces.ts';
import { expectedBack, mark, nothingYet, placeCell, standing } from './marks.ts';
import { pager, PAGERS } from './pagers.ts';

/** The rows the pager shows first. The browser is much faster if the others start hidden. */
const FIRST_ROWS = 50;

export interface PiecesData {
    readonly filter: PieceFilter;
    readonly rows: readonly PieceRow[];
    /** What the additional number is called; null while its module is off */
    readonly name: string | null;
    /** The conditions a piece can have, by name */
    readonly conditions: readonly Condition[];
}

/** What the filter by condition can be, and how it is called. */
const choices = ({ texts: { t } }: PageContext, conditions: readonly Condition[]): (readonly [PieceFilter['condition'], string])[] =>
    [[null, t('All')], ['any', t('With a condition')], ['none', t('Without a condition')], ...conditions.map(({ id, name }) => [id, name] as const)];

function form(ctx: PageContext, { filter, name, conditions }: PiecesData, plain: boolean): Html {
    const { t } = ctx.texts;
    return html`
<form method="get" class="il-sheet il-rep-form mb-3 no-print">
    <input type="hidden" name="tab" value="pieces" />
    <div>
        <label for="pc-text">${t('Search')}</label>
        <input type="search" id="pc-text" name="q" class="form-control"${attrs({ value: filter.text })} autocomplete="off" />
    </div>${conditions.length === 0 ? '' : html`
    <div>
        <label for="pc-condition">${t('Condition')}</label>
        <select id="pc-condition" name="condition" class="form-select" autocomplete="off">${join(choices(ctx, conditions).map(([value, words]) => html`
            <option value="${value ?? ''}"${attrs({ selected: value === filter.condition ? 'selected' : null })}>${words}</option>`))}
        </select>
    </div>`}${name === null ? '' : html`
    <div class="form-check">
        <input class="form-check-input" type="checkbox" id="pc-numbered" name="numbered" value="true"${attrs({ checked: filter.onlyNumbered ? 'checked' : null })} autocomplete="off">
        <label class="form-check-label text-break" for="pc-numbered">${t('Only with {0}', name)}</label>
    </div>`}
    <div class="il-rep-go">
        <button type="submit" class="btn il-btn il-btn-go">${t('Apply')}</button>${plain ? '' : html`
        <a href="/Reports?tab=pieces" class="btn il-btn">${t('Clear')}</a>`}
    </div>
</form>`;
}

function stateCell(ctx: PageContext, { state, check, expectedBack: isExpected }: PieceRow): Html {
    const { t } = ctx.texts;
    switch (state) {
        case 'On the shelf': return mark('ok', 'check-circle', t('On the shelf'), '');
        case 'Maybe on the shelf': return mark('warn', 'question-circle', t('Maybe on the shelf'), '');
        case 'Not on the shelf': return mark('warn', 'question-circle', t('Not on the shelf'), '');
        case 'In maintenance': return mark('info', 'tools', t('In maintenance'), '');
        case 'Prepared': return mark('info', 'bag-check', t('In prepared order {0}', check!.order!.id), '');
        default: return html`${standing(ctx, state)}${isExpected ? expectedBack(ctx) : ''}`;
    }
}

const small = (text: string): Html | string => (text === '' ? '' : html`
                            <div class="text-muted small">${text}</div>`);

/** Who has the piece, its check place, where its prepared order stands, or its machine and who has that; of a lost one who had it, or where it was. */
function holderCell(ctx: PageContext, { state, person, clientName, check, storedBy, installed, machine }: PieceRow): Html {
    const { t } = ctx.texts, isLost = state === 'Lost';
    if (machine !== null) {
        const at = installed ?? { machine, in: [] };
        return isLost ? html`${lastInstalledText(t, at)}` : html`${namesText(t, at)}${small(installed === null ? '' : withText(t, installed))}`;
    }
    if (check?.order !== undefined) return html`${placeCell(ctx, check.order.location)}`;
    const place = check === null ? null : check.place, who = check === null ? person : holderIn(t)(place === null || isLost ? place : ctx.place(place), storedBy ?? '');
    if (who === null) return html`-`;
    return html`${isLost ? `${t('Last With')}: ` : ''}${who}${small(clientName === null || clientName === person ? '' : clientName)}`;
}

const rowOf = (ctx: PageContext, row: PieceRow, index: number, { name, conditions }: PiecesData): Html => html`
                    <tr${attrs({ style: index < FIRST_ROWS ? null : 'display:none!important' })}>
                        <td class="fw-semibold">${row.itemName}</td>
                        <td class="text-muted small d-none d-lg-table-cell">${row.sku ?? '-'}</td>
                        <td class="text-break">${row.serial}</td>${name === null ? '' : html`
                        <td class="text-break">${row.asset ?? '-'}</td>`}
                        <td class="text-muted small d-none d-md-table-cell">${placeCell(ctx, row.location)}</td>
                        <td class="small">${stateCell(ctx, row)}</td>${conditions.length === 0 ? '' : html`
                        <td data-condition>${row.condition === null ? '-' : conditionPill(row.condition)}</td>`}
                        <td>${holderCell(ctx, row)}</td>
                    </tr>`;

export function* piecesTab(ctx: PageContext, data: PiecesData): Generator<Html> {
    const { t, tn } = ctx.texts;
    const { filter, rows, name, conditions } = data;
    const chosen = filter.condition === null ? undefined : choices(ctx, conditions).find(([value]) => value === filter.condition);
    const active = [filter.onlyNumbered && name !== null ? t('Only with {0}', name) : null, chosen === undefined ? null : `${t('Condition')}: ${chosen[1]}`, filter.text === null ? null : `${t('Search')}: ${filter.text}`].filter((text) => text !== null);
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
    yield* tableSheet([[t('Item')], [t('SKU'), FROM_LG], [t('Serial number')], ...(name === null ? [] : [[name]] as const), [t('Location'), FROM_MD], [t('Status')], ...(conditions.length === 0 ? [] : [[t('Condition')]] as const), [t('With')]],
        rows.values().map((row, index) => rowOf(ctx, row, index, data)), { id: 'pieces-table', rows: 'rpc-tbody', foot: pager(ctx, PAGERS.pieces) });
}
