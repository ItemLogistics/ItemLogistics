// The tables of the reports and of the windows: the head from a list of columns, and the rows, which come one after the other, so
// that a long list is rendered in parts (renderParts in html.ts).
import { attrs, html, join, type Html } from './html.ts';

/** The name of a column, the classes of its head and, for a column of a fixed width, its style. */
export type Column = readonly [name: string, look?: string, style?: string];

/** Columns only a wider screen has: from a tablet held upright, from a tablet held across, from a large screen. */
export const FROM_SM = 'd-none d-sm-table-cell';
export const FROM_MD = 'd-none d-md-table-cell';
export const FROM_LG = 'd-none d-lg-table-cell';
/** Numbers stand at the right */
export const NUMBER = 'text-end';

const headRow = (columns: readonly Column[], shaded = true): Html => html`
        <thead${attrs({ class: shaded ? 'table-light' : null })}><tr>${join(columns.map(([name, look, style]) => html`<th${attrs({ class: look, style })}>${name}</th>`))}</tr></thead>`;

export interface TableLook {
    readonly id?: string;
    /** The id of the body, whose rows a pager or a filter looks at */
    readonly rows?: string;
    /** The classes beside "table table-sm" */
    readonly look?: string;
}

/** A table that is scrolled sideways where it is too wide. */
export function* table(columns: readonly Column[], lines: Iterable<Html>, { id, rows, look = 'mb-0' }: TableLook = {}): Generator<Html> {
    yield html`
    <div class="table-responsive"><table${attrs({ class: `table table-sm ${look}`.trimEnd(), id })}>${headRow(columns)}
        <tbody${attrs({ id: rows })}>`;
    yield* lines;
    yield html`
        </tbody>
    </table></div>`;
}

export interface SheetLook extends TableLook {
    /** The classes of the sheet beside il-sheet */
    readonly sheet?: string;
    /** The filters above the table */
    readonly bar?: Html;
    /** The pager below it */
    readonly foot?: Html;
}

/** The same on a sheet of its own. */
export function* tableSheet(columns: readonly Column[], lines: Iterable<Html>, { sheet = '', bar, foot, ...look }: SheetLook = {}): Generator<Html> {
    yield html`
    <div class="${`il-sheet ${sheet}`.trimEnd()}">${bar ?? ''}`;
    yield* table(columns, lines, look);
    yield html`${foot ?? ''}
    </div>`;
}

/** A table a script fills. */
export const tableToFill = (columns: readonly Column[], rows: string, look: string, shaded = true): Html => html`
    <table class="${`table ${look}`.trimEnd()}">${headRow(columns, shaded)}
        <tbody id="${rows}"></tbody>
    </table>`;
