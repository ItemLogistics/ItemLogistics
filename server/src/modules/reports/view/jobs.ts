// Reports > Jobs (#65 step 9), a 1:1 port of _Jobs.cshtml: the form of the filter, and a card for each job number with
// the consumables used and each checkout of its reusables. Without a filter and without a job only a sentence.
import { isEmptyFilter, jobUnits, totalTimeOut, type JobCheckout, type JobFilter, type JobReusable, type JobSummary } from '../data/jobs.ts';
import type { PageContext } from '../../../pages/context.ts';
import { durationText } from '../../../pages/dates.ts';
import { attrs, html, join, type Html } from '../../../pages/html.ts';
import type { PageTexts } from '../../../pages/texts.ts';
import { utcTime } from '../../../pages/utc-time.ts';
import { spanMs } from '../../../lib/zone.ts';
import { JOB_LINES, type JobLines } from '../query.ts';
import { standingText } from './pagers.ts';

function linesText({ t }: PageTexts, lines: JobLines): string {
    switch (lines) {
        case 'All': return t('Everything');
        case 'Reusable': return t('Reusable items');
        case 'Out': return t('Out now');
        case 'Returned': return t('Returned');
        case 'Lost': return t('Lost');
        case 'WrittenOff': return t('Written off');
        case 'Used': return t('Used up');
    }
}

function form(ctx: PageContext, filter: JobFilter): Html {
    const { t } = ctx.texts;
    return html`
<form method="get" class="card card-body py-2 mb-3 no-print">
    <input type="hidden" name="tab" value="jobs" />
    <div class="row g-2 align-items-end">
        <div class="col-6 col-lg">
            <label class="form-label small mb-1" for="jobs-client">${t('Client')}</label>
            <input type="search" id="jobs-client" name="client" class="form-control form-control-sm"${attrs({ value: filter.client })} autocomplete="off" />
        </div>
        <div class="col-6 col-lg">
            <label class="form-label small mb-1" for="jobs-job">${t('Job number')}</label>
            <input type="search" id="jobs-job" name="job" class="form-control form-control-sm"${attrs({ value: filter.jobNumber })} autocomplete="off" />
        </div>
        <div class="col-6 col-lg">
            <label class="form-label small mb-1" for="jobs-item">${t('Item or SKU')}</label>
            <input type="search" id="jobs-item" name="item" class="form-control form-control-sm"${attrs({ value: filter.item })} autocomplete="off" />
        </div>
        <div class="col-6 col-lg">
            <label class="form-label small mb-1" for="jobs-show">${t('Show')}</label>
            <select id="jobs-show" name="show" class="form-select form-select-sm" autocomplete="off">${join(JOB_LINES.map((lines) => html`
                <option value="${lines}"${attrs({ selected: lines === filter.show ? 'selected' : null })}>${linesText(ctx.texts, lines)}</option>`))}
            </select>
        </div>
        <div class="col-12 col-lg-auto d-flex gap-2">
            <button type="submit" class="btn btn-sm btn-primary">${t('Apply')}</button>${isEmptyFilter(filter) ? '' : html`
            <a href="/Reports?tab=jobs" class="btn btn-sm btn-outline-secondary">${t('Clear')}</a>`}
        </div>
    </div>
</form>`;
}

/** The filter in words, for the print. */
function activeFilter({ texts }: PageContext, filter: JobFilter): string {
    const { t } = texts;
    return [
        filter.client === null ? null : `${t('Client')}: ${filter.client}`,
        filter.jobNumber === null ? null : `${t('Job number')}: ${filter.jobNumber}`,
        filter.item === null ? null : `${t('Item')}: ${filter.item}`,
        filter.show === 'All' ? null : linesText(texts, filter.show),
    ].filter((text) => text !== null).join(', ');
}

function* consumables(ctx: PageContext, job: JobSummary): Generator<Html> {
    const { t } = ctx.texts;
    yield html`
            <h6 class="fw-semibold">${t('Consumables used')}</h6>
            <div class="table-responsive">
                <table class="table table-sm">
                    <thead><tr><th>${t('Item')}</th><th class="text-end">${t('Quantity')}</th></tr></thead>
                    <tbody>`;
    yield* job.consumables.values().map((used) => html`
                        <tr>
                            <td>
                                ${used.itemName}${used.client === null ? '' : html`
                                <div class="text-muted small">${used.client}</div>`}
                            </td>
                            <td class="text-end">${used.quantityUsed}</td>
                        </tr>`);
    yield html`
                    </tbody>
                </table>
            </div>`;
}

function checkoutRow(ctx: PageContext, c: JobCheckout): Html {
    const { texts } = ctx;
    const duration = durationText(texts, spanMs(c.duration));
    return html`
                        <tr class="${c.standing === 'Lost' || c.standing === 'Written off' ? 'table-danger' : ''}">
                            <td>
                                ${c.who}${c.client === null || c.client === c.who ? '' : html`
                                <div class="text-muted">${c.client}</div>`}
                            </td>
                            <td class="text-end">${c.quantity}</td>
                            <td>${utcTime(c.checkedOutAt, 'datetime-short')}</td>
                            <td>${c.endedAt === null ? html`<span>-</span>` : utcTime(c.endedAt, 'datetime-short')}</td>
                            <td>${c.endedAt === null ? texts.t('{0} so far', duration) : duration}</td>
                            <td>${standingText(texts, c.standing)}</td>
                        </tr>`;
}

function* reusable(ctx: PageContext, item: JobReusable): Generator<Html> {
    const { texts } = ctx;
    const { t, tn } = texts;
    yield html`
            <div class="d-flex justify-content-between flex-wrap gap-2 mt-2">
                <span class="fw-semibold small">${item.itemName}</span>
                <span class="text-muted small">
                    ${tn(item.checkouts.length, '{0} checkout, {1} in total', '{0} checkouts, {1} in total', durationText(texts, spanMs(totalTimeOut(item))))}
                </span>
            </div>
            <div class="table-responsive">
                <table class="table table-sm small mb-0">
                    <thead><tr><th>${t('Who')}</th><th class="text-end">${t('Qty')}</th><th>${t('Out')}</th><th>${t('Ended')}</th><th>${t('Duration')}</th><th>${t('Status')}</th></tr></thead>
                    <tbody>`;
    yield* item.checkouts.values().map((c) => checkoutRow(ctx, c));
    yield html`
                    </tbody>
                </table>
            </div>`;
}

function* card(ctx: PageContext, job: JobSummary): Generator<Html> {
    const { t } = ctx.texts;
    const [lost, writtenOff] = [jobUnits(job, 'Lost'), jobUnits(job, 'Written off')];
    yield html`
<div class="card mb-3 job-card">
    <div class="card-header d-flex justify-content-between align-items-center flex-wrap gap-2">
        <span class="fw-semibold">${t('Job {0}', job.jobNumber)}</span>
        <span class="small text-muted">${lost > 0 ? html`
            <span class="badge bg-danger me-2">${t('{0} lost', lost)}</span>` : ''}${writtenOff > 0 ? html`
            <span class="badge bg-dark me-2">${t('{0} written off', writtenOff)}</span>` : ''}
            ${t('Last activity')} ${utcTime(job.lastActivityAt, 'date')}
        </span>
    </div>
    <div class="card-body">`;
    if (job.consumables.length > 0) yield* consumables(ctx, job);
    if (job.reusables.length > 0) {
        yield html`
            <h6 class="fw-semibold">${t('Reusables checked out')}</h6>`;
        for (const item of job.reusables) yield* reusable(ctx, item);
    }
    yield html`
    </div>
</div>`;
}

export function* jobsTab(ctx: PageContext, filter: JobFilter, jobs: readonly JobSummary[]): Generator<Html> {
    const { t } = ctx.texts;
    const all = isEmptyFilter(filter);
    if (jobs.length === 0 && all) {
        yield html`
    <div class="text-center py-5 text-muted">
        <i class="bi bi-hash display-4"></i>
        <p class="mt-2">${t('Nothing has been checked out or used against a job number yet.')}</p>
    </div>`;
        return;
    }
    yield form(ctx, filter);
    if (!all) yield html`
<p class="d-none d-print-block small mb-2">${t('Filter: {0}', activeFilter(ctx, filter))}</p>`;
    if (jobs.length === 0) yield html`
<p class="text-muted">${t('Nothing matches the filter.')}</p>`;
    for (const job of jobs) yield* card(ctx, job);
}
