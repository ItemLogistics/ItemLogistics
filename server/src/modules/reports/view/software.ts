// Reports > Software (#459): the form of the filter, which the address, the print and the file share, how much it leaves, and a row for each entry and device. The
// additional number (#457) has its column while that module is on.
import type { PageContext } from '../../../pages/context.ts';
import { shortDate } from '../../../pages/dates.ts';
import { attrs, html, join, type Html } from '../../../pages/html.ts';
import { FROM_LG, FROM_MD, FROM_SM, tableSheet } from '../../../pages/table.ts';
import { kindChoices, shownChoices } from '../../software/filter.ts';
import type { SoftwareFilter, SoftwareRow } from '../data/software.ts';
import { mark, placeCell } from './marks.ts';
import { pager, PAGERS } from './pagers.ts';

/** The rows the pager shows first. The browser is much faster if the others start hidden. */
const FIRST_ROWS = 50;

export interface SoftwareData {
    readonly filter: SoftwareFilter;
    readonly rows: readonly SoftwareRow[];
    /** What the additional number of a piece is called; null while its module is off */
    readonly name: string | null;
    /** yyyy-MM-dd */
    readonly today: string;
}

const select = (id: string, name: string, label: string, chosen: string, choices: readonly (readonly [string, string])[]): Html => html`
    <div>
        <label for="${id}">${label}</label>
        <select id="${id}" name="${name}" class="form-select" autocomplete="off">${join(choices.map(([value, text]) => html`
            <option value="${value}"${attrs({ selected: value === chosen ? 'selected' : null })}>${text}</option>`))}
        </select>
    </div>`;

function form({ texts: { t } }: PageContext, { text, kind, show }: SoftwareFilter): Html {
    const isPlain = text === null && kind === 'all' && show === 'current';
    return html`
<form method="get" class="il-sheet il-rep-form mb-3 no-print">
    <input type="hidden" name="tab" value="software" />
    <div>
        <label for="sw-text">${t('Search')}</label>
        <input type="search" id="sw-text" name="q" class="form-control"${attrs({ value: text })} autocomplete="off" />
    </div>${select('sw-kind', 'kind', t('Kind'), kind, kindChoices(t))}${select('sw-show', 'show', t('Show'), show, shownChoices(t))}
    <div class="il-rep-go">
        <button type="submit" class="btn il-btn il-btn-go">${t('Apply')}</button>${isPlain ? '' : html`
        <a href="/Reports?tab=software" class="btn il-btn">${t('Clear')}</a>`}
    </div>
</form>`;
}

const below = (text: string | Html): Html => html`
                            <div class="text-muted small fw-normal">${text}</div>`;

/** The end and where the entry stands; a licence without one has none, that of software nobody entered. */
function endCell({ texts }: PageContext, { endsOn, state, isLicence }: SoftwareRow): Html {
    const { t } = texts;
    if (endsOn === null) return html`${isLicence ? t('No end') : t('Not entered')}`;
    return html`${shortDate(texts, endsOn)}${state === 'current' ? '' : below(state === 'soon' ? mark('warn', 'hourglass-split', t('Expiring soon'), '') : mark('bad', 'x-circle', t('Expired'), ''))}`;
}

function checkCell({ texts }: PageContext, { nextCheckOn, isLicence, used }: SoftwareRow, today: string): Html {
    if (nextCheckOn === null) return html`-`;
    // As on the page of the module: nothing is due of software on no device
    const isDue = nextCheckOn <= today && (isLicence || used > 0), { t } = texts;
    return html`${shortDate(texts, nextCheckOn)}${!isDue ? '' : below(nextCheckOn < today ? mark('bad', 'clipboard-check', t('Overdue'), '') : mark('warn', 'clipboard-check', t('Check due'), ''))}`;
}

function rowOf(ctx: PageContext, row: SoftwareRow, index: number, { name, today }: SoftwareData): Html {
    const { t } = ctx.texts, { label, isLicence, seats, used, device } = row;
    return html`
                    <tr${attrs({ style: index < FIRST_ROWS ? null : 'display:none!important' })}>
                        <td class="fw-semibold text-break">${label}${below(isLicence ? t('Licence') : t('Software'))}</td>
                        <td class="${FROM_SM}">${seats === null ? '-' : used > seats ? t('{0} of {1} seats used', used, seats) : t('{0} of {1} free', seats - used, seats)}</td>
                        <td>${endCell(ctx, row)}</td>
                        <td class="${FROM_LG}">${checkCell(ctx, row, today)}</td>
                        <td>${device === null ? html`<span class="text-muted">${t('On no device')}</span>` : html`${device.item}${device.sku === null ? '' : below(device.sku)}`}</td>
                        <td class="text-break">${device?.serialNumber ?? '-'}</td>${name === null ? '' : html`
                        <td class="text-break">${device?.asset ?? '-'}</td>`}
                        <td class="text-muted small ${FROM_MD}">${placeCell(ctx, device?.place ?? null)}</td>
                        <td>${device?.holder(t) ?? '-'}</td>
                    </tr>`;
}

export function* softwareTab(ctx: PageContext, data: SoftwareData): Generator<Html> {
    const { t, tn } = ctx.texts, { filter, rows, name } = data;
    const chosen = <T extends string>(choices: readonly (readonly [T, string])[], value: T): string => choices.find(([one]) => one === value)![1];
    const entries = new Set(rows.map(({ id }) => id)).size, devices = new Set(rows.flatMap(({ device }) => (device === null ? [] : [device.unitId]))).size;
    yield form(ctx, filter);
    // The list leaves out what has expired as long as nothing else is asked for, so paper says it too
    const active = [filter.kind === 'all' ? null : `${t('Kind')}: ${chosen(kindChoices(t), filter.kind)}`, filter.show === 'all' ? null : `${t('Show')}: ${chosen(shownChoices(t), filter.show)}`,
        filter.text === null ? null : `${t('Search')}: ${filter.text}`].filter((text) => text !== null);
    if (active.length > 0) yield html`
<p class="d-none d-print-block small mb-2">${t('Filter: {0}', active.join(', '))}</p>`;
    yield html`
<p class="text-muted">${rows.length === 0 ? t('Nothing matches the filter.') : html`${tn(entries, '{0} entry', '{0} entries')}${devices === 0 ? '' : ` · ${tn(devices, 'on {0} device', 'on {0} devices')}`}`}</p>`;
    if (rows.length === 0) return;
    yield* tableSheet([[t('Name'), undefined, 'min-width:7rem'], [t('Seats'), FROM_SM], [t('End')], [t('Next check'), FROM_LG], [t('Item')], [t('Serial number')], ...(name === null ? [] : [[name]] as const), [t('Location'), FROM_MD], [t('With')]],
        rows.values().map((row, index) => rowOf(ctx, row, index, data)), { id: 'software-table', rows: 'rsw-tbody', foot: pager(ctx, PAGERS.software) });
}
