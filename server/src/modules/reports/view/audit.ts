// Reports > Audit history (#236): who changed what, for an admin. A form that asks the server (the period, the user, the kind,
// from where, the item), a row for each entry with its old and new values, and the way to older and newer ones. What it shows
// comes in words from modules/audit/report.ts; a row for the many entries of one change leads to all of them (?batch=). ?print=true has
// all the filter finds on one page and opens the print (js/reports.js).
import { kindText, originText, type ShownEntry } from '../../audit/describe.ts';
import { KINDS } from '../../audit/kinds.ts';
import { FROMS } from '../../audit/read.ts';
import { FILE_MOST, PRINT_MOST, type HistoryQuery, type HistoryReport, type Person, type Refusal } from '../../audit/report.ts';
import { efDate } from '../../../db/sqlite.ts';
import type { PageContext } from '../../../pages/context.ts';
import { attrs, html, join, localUrl, type Html } from '../../../pages/html.ts';
import { utcTime } from '../../../pages/utc-time.ts';
import { auditAsk, byKey } from '../query.ts';
import { queryString } from './page.ts';
import { periodText, zoneNote } from './pagers.ts';

/** The lines of a row that are always in sight; the others are under "... and {0} more", open on paper. */
const LINES = 5;

/** The address of the tab with this filter, and what else is asked for. */
const address = (query: HistoryQuery, item: number | null, more: Readonly<Record<string, string>> = {}): string =>
    `/Reports?${queryString({ tab: 'audit', ...auditAsk({ ...query, item, find: null }), ...more })}`;

const option = (value: string, text: string, chosen: boolean): Html => html`
                <option value="${value}"${attrs({ selected: chosen ? 'selected' : null })}>${text}</option>`;

function form(ctx: PageContext, query: HistoryQuery, report: HistoryReport): Html {
    const { texts } = ctx, { t } = texts, by = byKey(query.by), { item } = report;
    const person = ({ by: who, name }: Person): Html => option(byKey(who)!, name, byKey(who) === by);
    const chosen = query.batch !== null || [query.from, query.to, query.by, query.kind, query.origin, query.item, query.find].some((value) => value !== null);
    return html`
    <form method="get" class="il-sheet il-rep-form mb-3 no-print">
        <input type="hidden" name="tab" value="audit" />${item === null ? '' : html`
        <input type="hidden" name="item" value="${item.id}" />`}
        <div>
            <label for="audit-from">${t('From')}</label>
            <input type="date" id="audit-from" name="from" autocomplete="off" class="form-control" value="${query.from ?? ''}" />
        </div>
        <div>
            <label for="audit-to">${t('To')}</label>
            <input type="date" id="audit-to" name="to" autocomplete="off" class="form-control" value="${query.to ?? ''}" />
        </div>
        <div>
            <label for="audit-user">${t('User')}</label>
            <select id="audit-user" name="user" class="form-select" autocomplete="off">
                <option value="">${t('All')}</option>${join(report.accounts.map(person))}${option('server', t('Server'), by === 'server')}${report.keys.length === 0 ? '' : html`
                <optgroup label="${t('Public API')}">${join(report.keys.map(person))}
                </optgroup>`}
            </select>
        </div>
        <div>
            <label for="audit-kind">${t('Kind')}</label>
            <select id="audit-kind" name="kind" class="form-select" autocomplete="off">
                <option value="">${t('All')}</option>${join(KINDS.map((kind) => option(kind, kindText(texts, kind), kind === query.kind)))}
            </select>
        </div>
        <div>
            <label for="audit-origin">${t('From where')}</label>
            <select id="audit-origin" name="origin" class="form-select" autocomplete="off">
                <option value="">${t('All')}</option>${join(FROMS.filter((from) => from !== 'taken' || report.taken).map((from) => option(from, originText(texts, from), from === query.origin)))}
            </select>
        </div>
        <div>
            <label for="audit-item">${t('Item or SKU')}</label>
            <input type="search" id="audit-item" name="find" class="form-control" value="${item?.name ?? query.find ?? ''}" autocomplete="off" />
        </div>
        <div class="il-rep-go">
            <button type="submit" class="btn il-btn il-btn-go">${t('Apply')}</button>${chosen ? html`
            <a href="/Reports?tab=audit" class="btn il-btn">${t('Clear')}</a>` : ''}
        </div>${report.inBatch === null ? '' : html`
        <p>${texts.tn(report.inBatch, '{0} entry of one change', '{0} entries of one change')}</p>`}
    </form>`;
}

/** The filter in words, for the print. */
function filterText({ texts }: PageContext, query: HistoryQuery, report: HistoryReport): string {
    if (report.inBatch !== null) return texts.tn(report.inBatch, '{0} entry of one change', '{0} entries of one change');
    const { t } = texts, by = byKey(query.by), who = [...report.accounts, ...report.keys].find((person) => byKey(person.by) === by)?.name;
    return [
        periodText(texts, query), by === null ? null : `${t('User')}: ${by === 'server' ? t('Server') : who ?? by}`,
        query.kind === null ? null : `${t('Kind')}: ${kindText(texts, query.kind)}`, query.origin === null ? null : `${t('From where')}: ${originText(texts, query.origin)}`,
        report.item === null ? null : `${t('Item')}: ${report.item.name}`,
    ].filter((text) => text !== null).join(', ');
}

/** More than one item has the text that was typed, or none. */
const choice = ({ texts: { t } }: PageContext, query: HistoryQuery, found: NonNullable<HistoryReport['found']>): Html => (found.length === 0 ? html`
    <p class="text-muted">${t('Nothing matches the filter.')}</p>` : html`
    <div class="il-sheet p-3 no-print" id="audit-found">
        <p>${t('Several matches. Choose one.')}</p>
        <ul class="mb-0">${join(found.map(({ id, name, sku }) => html`
            <li><a href="${localUrl(address(query, id))}">${name}</a>${sku === null ? '' : html` <span class="text-muted">${sku}</span>`}</li>`))}
        </ul>
    </div>`);

const line = (text: string): Html => html`
                            <div>${text}</div>`;

function row({ texts }: PageContext, e: ShownEntry): Html {
    const { t, tn } = texts, { thing, more } = e, shown = e.changes.slice(0, LINES), folded = e.changes.slice(LINES);
    return html`
                    <tr data-entry="${e.id}">
                        <td class="small text-nowrap">${utcTime(e.at, 'datetime')}</td>
                        <td class="fw-semibold small">${e.user ?? '—'}</td>
                        <td class="small">${e.origin}</td>
                        <td><span class="il-boxed">${e.action}</span>${e.entries === null ? '' : html`
                            <div class="small"><a href="/Reports?tab=audit&amp;batch=${e.batch}">${tn(e.entries, '{0} entry', '{0} entries')}</a></div>`}${e.taken ? html`
                            <div class="small text-muted">${originText(texts, 'taken')}</div>` : ''}</td>
                        <td class="small">${thing === null ? '' : html`${thing.kind === null ? '' : html`<span class="text-muted">${thing.kind}</span> `}${
                            thing.name === null ? '' : thing.href === null ? thing.name : html`<a href="${localUrl(thing.href)}">${thing.name}</a>`}`}</td>
                        <td class="small">${join(shown.map(line))}${folded.length === 0 ? '' : html`
                            <details class="il-audit-more"><summary>${t('... and {0} more', folded.length + more)}</summary>${join(folded.map(line))}${more > 0 ? line(t('... and {0} more', more)) : ''}
                            </details>`}</td>
                    </tr>`;
}

function pager({ texts: { t } }: PageContext, query: HistoryQuery, { older, newer, item }: HistoryReport): Html {
    if (older === null && newer === null) return html``;
    const link = (id: string, more: Readonly<Record<string, string>>, text: string): Html => html`
            <a id="${id}" class="btn il-btn" href="${localUrl(address(query, item?.id ?? null, more))}">${text}</a>`;
    return html`
        <nav class="il-inv-pager no-print" aria-label="${t('Audit history')}">${newer === null ? html`
            <span></span>` : link('audit-newer', { after: String(newer.id) }, t('Newer'))}${older === null ? '' : link('audit-older', { before: String(older.id) }, older.further ? t('Search further back') : t('Older'))}
        </nav>`;
}

function refusalText({ lang, texts: { t } }: PageContext, refused: Refusal): string {
    if (refused === 'busy') return t('Other files of the audit history are still being made or downloaded. Try again when they are done.');
    if (refused === 'size') return t('The file would be too large. Choose a shorter period.');
    return t('More than {0} entries. Choose a shorter period.', new Intl.NumberFormat(lang).format(refused === 'print' ? PRINT_MOST : FILE_MOST));
}

/** Only on paper, below the rows: that they are not all, and the end of the history, so that a history written anew later can be told. */
const underPrint = ({ texts: { t } }: PageContext, { older, newer, end }: HistoryReport, now: number): Html => html`${older === null && newer === null ? '' : html`
    <p class="d-none d-print-block small mt-2 mb-0" id="audit-part">${t('Only one page of the entries. "Print" on this page prints all of them.')}</p>`}${end === null ? '' : html`
    <p class="d-none d-print-block small mt-2 mb-0" id="audit-end">${t('Last entry of the history: {0}, check value {1}', end.id, end.hash)} · ${utcTime(efDate(new Date(now)), 'datetime')}</p>`}`;

export function* auditTab(ctx: PageContext, query: HistoryQuery, report: HistoryReport, now: number): Generator<Html> {
    const { t } = ctx.texts, words = filterText(ctx, query, report);
    yield zoneNote(ctx);
    if (report.refused !== null) yield html`
    <div class="alert alert-warning no-print" role="alert" id="audit-refused">${refusalText(ctx, report.refused)}</div>`;
    yield form(ctx, query, report);
    if (words !== '') yield html`
    <p class="d-none d-print-block small mb-2">${t('Filter: {0}', words)}</p>`;
    if (report.found !== null) {
        yield choice(ctx, query, report.found);
        return;
    }
    yield html`
    <div class="il-sheet"${attrs({ 'data-print': report.whole ? 'true' : null })}>`;
    if (report.rows.length === 0) yield html`
        <p class="text-muted p-3 mb-0" id="audit-none">${t('Nothing recorded for this selection.')}</p>`;
    else {
        yield html`
        <div class="table-responsive">
            <table class="table table-sm mb-0" id="audit-table">
                <thead class="table-light">
                    <tr><th>${t('Time')}</th><th>${t('User')}</th><th>${t('From where')}</th><th>${t('Action')}</th><th>${t('Concerns')}</th><th>${t('Changes')}</th></tr>
                </thead>
                <tbody id="audit-tbody">`;
        yield* report.rows.values().map((e) => row(ctx, e));
        yield html`
                </tbody>
            </table>
        </div>`;
    }
    yield pager(ctx, query, report);
    yield html`
    </div>`;
    yield underPrint(ctx, report, now);
}
