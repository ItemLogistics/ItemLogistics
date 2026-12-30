// The list of the overview, "To do today" (#199): a group for what is overdue, in check, expired or about to be, due for
// maintenance and low, for the prepared orders whose day has come (#454) and for the software and the licences that end or need a check (#459), each only while it has rows. A row is a number or a date, the item, which opens over this page, and
// what there is to do with it, for the roles that may. dashboard-todo.js books the returns and the releases (data-book: the
// record) and a check of software that was done (data-checked: the entry, data-due: the day it was due), opens an item at the right place (data-refill, data-service) and moves between the rows with the arrows.
import type { PageContext } from '../../../pages/context.ts';
import { dayMonth, shortDate } from '../../../pages/dates.ts';
import { html, join, num, type Html } from '../../../pages/html.ts';
import { frameFlags } from '../../../pages/layout/flags.ts';
import type { OrderRow } from '../../../stock/order-list.ts';
import type { SoftwareDue } from '../../../stock/software-due.ts';
import { namesOf } from '../../../stock/software-read.ts';
import type { DashboardSummary, DueRow, InCheckRow, LowStockRow, OutRow, Some } from '../summary.ts';
import { chips, shownOf, type Kind } from './chips.ts';
import { holder, line, more, namedPiece, notes, opener, pieceAttr, pieces, reports, serialPart, servicePart } from './parts.ts';

type Texts = PageContext['texts'];
type Tone = 'bad' | 'warn' | 'info';

interface Group<T> {
    /** The state of the inventory list that shows all of them; orders and soft: their pages do */
    readonly state: 'late' | 'check' | 'exp' | 'maint' | 'soft' | 'low' | 'orders';
    readonly title: string;
    readonly icon: Html;
    readonly tone: Tone;
    readonly list: Some<T>;
    /** The chip that shows only this group */
    readonly kind?: Kind;
    /** The query of a report about it */
    readonly report?: string;
    /** A line below the rows, which is there without any row too */
    readonly foot?: Html | string;
    readonly row: (row: T) => Html;
}

/** What stands at the left of a row, with its word below: a number, the days since then (another number tomorrow) or a date. -long: the word needs more room. */
const much = (tone: Tone, big: string, small: string, kind: '' | ' il-when' | ' il-when il-date' | ' il-when il-date il-long' = ''): Html =>
    html`<div class="il-much${kind}"><b class="il-num il-${tone}">${big}</b><small>${small}</small></div>`;

/** "12" and "days", from the one text there is for both. */
function days({ tn }: Texts, count: number): [string, string] {
    const big = String(count);
    return [big, tn(count, '{0} day', '{0} days').replace(big, '').trim()];
}

/** The day and the month, with the year when it is another one. */
const date = (texts: Texts, day: string, today: string): string => (day.slice(0, 4) === today.slice(0, 4) ? dayMonth(texts, day) : shortDate(texts, day));

const row = (number: Html, name: Html, act: Html | string = '', below: Html | string = ''): Html =>
    html`
            <li class="il-job">${number}${name}${act === '' ? '' : html`<div class="il-act">${act}</div>`}${below}</li>`;

function overdueRow(ctx: PageContext, canBook: boolean, r: OutRow): Html {
    const { texts } = ctx, { t } = texts, name = namedPiece(r.itemName, r.serial);
    const below = line(r.isKit ? t('Kit') : null, serialPart(r.serial), holder(texts, r), pieces(texts, r.quantity), ctx.place(r.itemLocation), r.jobNumber === null ? null : t('Job {0}', r.jobNumber), servicePart(ctx, r.service)), said = html`${below}${notes(r.notes)}`;
    let act: Html | string = '', note: Html | string = '';
    if (canBook && r.isKit && r.itemId !== null)
        act = html`<button type="button" class="btn il-btn" onclick="openItemModal(${num(r.itemId)})" aria-label="${t('Open kit')}: ${name}">${t('Open kit')}</button>`;
    else if (canBook && r.recordId !== null) {
        act = html`<button type="button" class="btn il-btn il-btn-quiet" data-note aria-expanded="false" aria-controls="note-${r.recordId}" aria-label="${t('Notes')}: ${name}"><i class="bi bi-pencil" aria-hidden="true"></i><span>${t('Notes')}</span></button>
                <button type="button" class="btn il-btn" data-book="${r.recordId}"${pieceAttr(r.itemName, r.serial)} aria-label="${t('Check In')}: ${name}">${t('Check In')}</button>`;
        note = html`<input type="text" class="form-control il-remark" id="note-${r.recordId}" placeholder="${t('Note for the return')}" aria-label="${t('Note for the return')}: ${name}" autocomplete="off" hidden>`;
    }
    return row(much('bad', ...days(texts, r.daysOut), ' il-when'), opener(r.itemId, r.itemName, said), act, note);
}

function inCheckRow(ctx: PageContext, canBook: boolean, r: InCheckRow): Html {
    const { texts } = ctx, { t } = texts;
    const when: [string, string] = r.days === 0 ? [t('today'), ''] : days(texts, r.days);
    return row(much('info', ...when, ' il-when'), opener(r.itemId, r.itemName, html`${line(serialPart(r.serial), texts.tn(r.quantity, '{0} piece', '{0} pieces'), ctx.place(r.place), r.seal === undefined ? null : r.seal === 'Broken' ? t('Seal broken') : t('Seal opened'))}${notes(r.notes)}`),
        canBook && r.recordId !== null ? html`<button type="button" class="btn il-btn" data-book="${r.recordId}" data-check${pieceAttr(r.itemName, r.serial)} aria-label="${t('OK, back to stock')}: ${namedPiece(r.itemName, r.serial)}">${t('OK, back to stock')}</button>` : '');
}

const expiringRow = (ctx: PageContext, today: string, r: DueRow): Html => {
    const { texts } = ctx;
    return row(much(r.isPast ? 'bad' : 'warn', date(texts, r.date, today), r.isPast ? texts.t('Expired') : texts.t('Expiring soon'), ' il-when il-date'),
        opener(r.itemId, r.itemName, line(ctx.place(r.itemLocation), texts.tn(r.quantity, '{0} piece', '{0} pieces'), r.sku)));
};

function maintenanceRow(ctx: PageContext, canWrite: boolean, today: string, r: DueRow): Html {
    const { texts } = ctx, { t } = texts;
    return row(much(r.isPast ? 'bad' : 'warn', date(texts, r.date, today), r.isPast ? t('Overdue') : t('Due soon'), ' il-when il-date'),
        opener(r.itemId, r.itemName, line(ctx.place(r.itemLocation), r.sku)),
        canWrite ? html`<button type="button" class="btn il-btn" data-service="${r.itemId}" aria-label="${t('Send Out')}: ${r.itemName}">${t('Send Out')}</button>` : '');
}

function lowRow(ctx: PageContext, canWrite: boolean, r: LowStockRow): Html {
    const { texts } = ctx, { t } = texts;
    return row(much(r.available <= 0 ? 'bad' : 'warn', String(r.available), `${t('Min')} ${r.minimum}`), opener(r.itemId, r.itemName, line(ctx.place(r.itemLocation), r.sku)),
        canWrite && r.isConsumable ? html`<button type="button" class="btn il-btn" data-refill="${r.itemId}" aria-label="${t('Refill')}: ${r.itemName}">${t('Refill')}</button>` : '');
}

/** A prepared order whose day has come (#454). Its page has the window that hands it over or cancels it. */
function orderRow(ctx: PageContext, today: string, r: OrderRow): Html {
    const { texts } = ctx, { t, tn } = texts, isToday = r.reviewOn === today;
    const below = line(t('Prepared order {0}', r.id), tn(r.pieces, '{0} piece', '{0} pieces'), ctx.place(r.location), r.jobNumber === null || ctx.modules['jobs'] !== true ? null : t('Job {0}', r.jobNumber));
    return row(much(isToday ? 'warn' : 'bad', date(texts, r.reviewOn, today), isToday ? t('Review today') : t('Overdue'), isToday ? ' il-when il-date il-long' : ' il-when il-date'),
        html`<a class="il-open" href="/Orders?open=${r.id}"><b>${r.forName}</b><small>${below}</small></a>`,
        html`<a class="btn il-btn" href="/Orders?open=${r.id}" aria-label="${t('Open prepared order')}: ${r.forName}">${t('Open prepared order')}</a>`);
}

/** Software or a licence that ends or whose check is due (#459). Its page has the window for everything else that can be done about it. */
function softwareRow(ctx: PageContext, canCheck: boolean, today: string, name: string, r: SoftwareDue): Html {
    const { texts } = ctx, { t, tn } = texts, isCheck = r.why === 'check', word = isCheck ? (r.isPast ? t('Overdue') : t('Check due')) : r.isPast ? t('Expired') : t('Expiring soon');
    const below = r.seats === null ? line(t('Software'), tn(r.devices, 'on {0} device', 'on {0} devices')) : line(t('Licence'), t('{0} of {1} seats free', Math.max(0, r.seats - r.devices), r.seats));
    return row(much(r.isPast ? 'bad' : 'warn', date(texts, r.date, today), word, isCheck && !r.isPast ? ' il-when il-date il-long' : ' il-when il-date'),
        html`<a class="il-open" href="/Software?open=${r.id}"><b>${name}</b><small>${below}</small></a>`,
        isCheck && canCheck ? html`<button type="button" class="btn il-btn" data-checked="${r.id}" data-due="${r.date}" aria-label="${t('Mark as checked')}: ${name}">${t('Mark as checked')}</button>`
            : html`<a class="btn il-btn" href="/Software?open=${r.id}" aria-label="${t('Open')}: ${name}">${t('Open')}</a>`);
}

/** shown: null or all, or the one kind there is to see. */
function group<T>(ctx: PageContext, shown: Kind | null, g: Group<T>): Html | string {
    if (shown !== null && shown !== 'all' && shown !== g.kind) return '';
    const { t } = ctx.texts, { list, foot = '' } = g;
    if (list.count === 0) return foot;
    return html`
        <div class="il-grp"><span class="il-st il-st-${g.tone}">${g.icon}</span><h2>${g.title}</h2><span class="il-cnt" data-fresh="${g.state}">${list.count}</span>${
        g.report !== undefined && reports(ctx) ? html`<a href="/Reports?tab=${g.report}">${t('View report')}</a>` : ''}</div>
        <ul>${join(list.rows.map(g.row))}
        </ul>${more(ctx.texts, list, g.state)}${foot}`;
}

/** The pieces in check that need no work today, as their condition belongs there (#455): one quiet line, with the way to the report that lists them. */
const settled = (ctx: PageContext, count: number): Html | string => (count === 0 ? '' : html`
        <p class="il-rest text-muted" data-settled>${ctx.texts.tn(count, '{0} piece is in check at the standard location of its condition.', '{0} pieces are in check at the standard location of their condition.')}${
        reports(ctx) ? html` <a href="/Reports?tab=pieces&amp;condition=any">${ctx.texts.t('View report')}</a>` : ''}</p>`);

export function todo(ctx: PageContext, s: DashboardSummary, today: string, wanted?: string): Html {
    const { texts } = ctx, { t } = texts, { canWrite, canBookList: canBook } = frameFlags(ctx);
    const shown = shownOf(ctx, s, wanted), names = namesOf(texts, s.software.rows);
    const groups = [
        group(ctx, shown, { state: 'late', kind: 'checkouts', title: shown === null ? t('Overdue') : t('Checkout time overdue'), icon: html`<i class="bi bi-clock-history" aria-hidden="true"></i>`, tone: 'bad', list: s.overdue,
            report: 'checkout&overdue=true', row: (r) => overdueRow(ctx, canBook, r) }),
        group(ctx, shown, { state: 'orders', kind: 'orders', title: t('Overdue prepared orders'), icon: html`<i class="bi bi-bag-check" aria-hidden="true"></i>`,
            tone: (s.orders.rows[0]?.reviewOn ?? today) < today ? 'bad' : 'warn', list: s.orders, row: (r) => orderRow(ctx, today, r) }),
        group(ctx, shown, { state: 'check', title: t('In check'), icon: html`<i class="bi bi-clipboard-check" aria-hidden="true"></i>`, tone: 'info', list: s.inCheck,
            row: (r) => inCheckRow(ctx, canBook, r), foot: settled(ctx, s.settledCount) }),
        group(ctx, shown, { state: 'exp', title: t('Expired or expiring soon'), icon: html`<i class="bi bi-calendar-x" aria-hidden="true"></i>`, tone: s.expiring.rows[0]?.isPast ? 'bad' : 'warn',
            list: s.expiring, row: (r) => expiringRow(ctx, today, r) }),
        group(ctx, shown, { state: 'maint', kind: 'maintenance', title: t('Maintenance due'), icon: html`<i class="bi bi-tools" aria-hidden="true"></i>`, tone: s.maintenance.rows[0]?.isPast ? 'bad' : 'warn',
            list: s.maintenance, row: (r) => maintenanceRow(ctx, canWrite, today, r) }),
        group(ctx, shown, { state: 'soft', kind: 'software', title: t('Software and licences'), icon: html`<i class="bi bi-pc-display" aria-hidden="true"></i>`, tone: s.software.rows[0]?.isPast ? 'bad' : 'warn',
            list: s.software, row: (r) => softwareRow(ctx, canBook, today, names.get(r.id)!, r) }),
        group(ctx, shown, { state: 'low', title: t('Low Stock'), icon: html`<i class="bi bi-exclamation-triangle" aria-hidden="true"></i>`, tone: 'warn', list: s.lowStock,
            report: 'stock', row: (r) => lowRow(ctx, canWrite, r) }),
    ].filter((g) => g !== '');
    const isIdle = [s.overdue, s.orders, s.inCheck, s.expiring, s.maintenance, s.software, s.lowStock].every((list) => list.count === 0);
    const nothing = shown === null || shown === 'all' ? (isIdle ? html`
        <p class="il-none"><i class="bi bi-check-circle" aria-hidden="true"></i>${t('Nothing to do today.')}</p>` : '')
        : groups.length === 0 ? html`
        <p class="il-none">${t('Nothing matches the filter.')} <a href="/">${t('All')}</a></p>` : '';
    return html`
<section class="il-sheet il-todo" id="todo" aria-label="${t('To do today')}">
    <p class="visually-hidden" id="todo-said" role="status"></p>
    <div id="todo-list">${shown === null ? '' : chips(ctx, shown)}${nothing}${join(groups as Html[])}
    </div>
</section>`;
}
