// Reports > Activity Log (#65 step 9), a 1:1 port of its part of Index.cshtml: a form for the period, the filters
// reports.js applies, and a row for each entry.
import type { LogEntry } from '../../../activity/log.ts';
import type { PageContext } from '../../../pages/context.ts';
import { shortDate } from '../../../pages/dates.ts';
import { html, join, type Html } from '../../../pages/html.ts';
import { utcTime } from '../../../pages/utc-time.ts';
import { cultureCompare, sortBy } from '../../../lib/collate.ts';
import type { Days } from '../query.ts';
import { pager, PAGERS, zoneNote } from './pagers.ts';

function resultText(ctx: PageContext, { from, to }: Days, results: number): string {
    const { texts } = ctx;
    const { tn } = texts;
    if (from !== null && to !== null)
        return tn(results, 'Showing {0} result from {1} to {2}', 'Showing {0} results from {1} to {2}', shortDate(texts, from), shortDate(texts, to));
    if (from !== null) return tn(results, 'Showing {0} result from {1}', 'Showing {0} results from {1}', shortDate(texts, from));
    return to === null ? '' : tn(results, 'Showing {0} result to {1}', 'Showing {0} results to {1}', shortDate(texts, to));
}

export function* activityTab(ctx: PageContext, days: Days, entries: readonly LogEntry[]): Generator<Html> {
    const { t } = ctx.texts;
    // An action is stored untranslated (modules/texts/stored.ts)
    const actionText = new Map([...new Set(entries.map((e) => e.action))].map((action) => [action, t(action)]));
    const byText = cultureCompare(ctx.lang);
    const actions = sortBy(actionText, ([, a], [, b]) => byText(a, b));
    const chosen = days.from !== null || days.to !== null;
    yield zoneNote(ctx);
    yield html`
    <form method="get" class="il-sheet il-rep-form mb-3 no-print">
        <input type="hidden" name="tab" value="activity" />
        <div>
            <label for="act-from">${t('From')}</label>
            <input type="date" id="act-from" name="from" autocomplete="off" class="form-control" value="${days.from ?? ''}" />
        </div>
        <div>
            <label for="act-to">${t('To')}</label>
            <input type="date" id="act-to" name="to" autocomplete="off" class="form-control" value="${days.to ?? ''}" />
        </div>
        <div class="il-rep-go">
            <button type="submit" class="btn il-btn il-btn-go">${t('Apply')}</button>${chosen ? html`
            <a href="/Reports?tab=activity" class="btn il-btn">${t('Clear')}</a>` : ''}
        </div>${chosen ? html`
        <p>${resultText(ctx, days, entries.length)}</p>` : ''}
    </form>

    <div class="il-sheet">
        <div class="il-rep-bar no-print">
            <input type="search" id="f-act-q" aria-label="${t('Search')}" class="form-control" placeholder="${t('Search user or details...')}">${actions.length === 0 ? '' : html`
            <select id="f-act-action" aria-label="${t('Action')}" class="form-select">
                <option value="">${t('All Actions')}</option>${join(actions.map(([action, text]) => html`
                <option value="${action}">${text}</option>`))}
            </select>`}
            <span id="f-act-count"></span>
        </div>
        <div class="table-responsive">
            <table class="table table-sm mb-0" id="activity-table">
                <thead class="table-light">
                    <tr><th>${t('Time')}</th><th>${t('User')}</th><th>${t('Action')}</th><th>${t('Details')}</th></tr>
                </thead>
                <tbody id="ract-tbody">`;
    yield* entries.values().map((e) => html`
                    <tr data-action="${e.action}"
                        data-search="${e.username} ${e.details ?? ''}">
                        <td class="text-muted small text-nowrap">${utcTime(e.timestamp, 'date')}</td>
                        <td class="fw-semibold small">${e.username}</td>
                        <td><span class="il-boxed">${actionText.get(e.action)!}</span></td>
                        <td class="small">${e.details ?? ''}</td>
                    </tr>`);
    yield html`
                </tbody>
            </table>
        </div>${pager(ctx, PAGERS.activity)}
    </div>`;
}
