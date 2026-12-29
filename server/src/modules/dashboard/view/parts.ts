// What the lists of the overview share (#199).
import { REPORT_READERS } from '../../reports/tabs.ts';
import { isInRole, type PageContext } from '../../../pages/context.ts';
import { attrs, html, join, num, type Html } from '../../../pages/html.ts';
import { frameFlags } from '../../../pages/layout/flags.ts';
import { itemText } from '../../../stock/units.ts';

type Texts = PageContext['texts'];
type Part = Html | string | null;

/** The links to the reports are there while the Reports module is on, for the roles that may open them. */
export const reports = (ctx: PageContext): boolean => frameFlags(ctx).reportsOn && REPORT_READERS.some((role) => isInRole(ctx, role));

/** The line below a name: what there is to say, with dots between. */
export const line = (...parts: readonly Part[]): Html =>
    join(parts.filter((p) => p !== null && p !== '').map((p, i) => html`${i === 0 ? '' : ' · '}<span>${p}</span>`));

/** What was noted at the checkout, on a line of its own. */
export const notes = (text: string | null): Html | string => (text === null ? '' : html`<i>${text}</i>`);

/** The name of a row and the line below it. It opens the item over this page; an item whose row is gone cannot be opened. */
export const opener = (itemId: number | null, name: string, below: Html): Html => (itemId === null
    ? html`<div class="il-open"><b>${name}</b><small>${below}</small></div>`
    : html`<button type="button" class="il-open" onclick="openItemModal(${num(itemId)})"><b>${name}</b><small>${below}</small></button>`);

/** The serial number of the piece a row is about (#10), the first word of the line below the name. */
export const serialPart = (serial: string | null): string | null => (serial === null ? null : `S/N ${serial}`);

/** The contract with the client a checkout belongs to (#461), after what such an entry is called. */
export const servicePart = ({ services, texts: { t } }: PageContext, name: string | null): string | null => (name === null || services === null ? null : t('{0}: {1}', services.one, name));

/** The name a button gives the item it is about: Drill (S/N FXC). */
export const namedPiece = (name: string, serial: string | null): string => itemText({ name }, { unit: serial === null ? null : { serialNumber: serial } });

/** The same for dashboard-todo.js, which names the piece in its messages; an item without a serial number has no such attribute. */
export const pieceAttr = (name: string, serial: string | null): Html => attrs({ 'data-piece': serial === null ? null : namedPiece(name, serial) });

/** "3 pieces", only when it is not one. */
export const pieces = ({ tn }: Texts, quantity: number): string | null => (quantity > 1 ? tn(quantity, '{0} piece', '{0} pieces') : null);

/** Who has it, and for whom when that is somebody else. */
export const holder = ({ t }: Texts, row: { readonly checkedOutBy: string; readonly clientName: string | null }): string =>
    t('With {0}', row.clientName === null || row.clientName === row.checkedOutBy ? row.checkedOutBy : `${row.checkedOutBy}, ${row.clientName}`);

/** The last line of a list that shows only its first rows: how many more there are, as a link to all of them. */
export const more = ({ t }: Texts, list: { readonly count: number; readonly rows: readonly unknown[] }, state: string): Html | string => {
    if (list.count <= list.rows.length) return '';
    const rest = t('... and {0} more', list.count - list.rows.length);
    if (state === 'orders') return html`<p class="il-rest"><a href="/Orders">${rest}</a></p>`;
    return state === 'soft' ? html`<p class="il-rest"><a href="/Software?show=due">${rest}</a></p>` : html`<p class="il-rest"><a href="/Inventory?state=${state}">${rest}</a></p>`;
};
