// The page of what is agreed with the clients (#461, model: modules/clients/view.ts): the entries, the earliest end first, narrowed down by a form that
// works by the address, and the windows js/services.js fills. It is called what an admin chose for it (name.ts). The rows are given on their own
// (rowsOfServices), as those of the clients.
import { upperOrdinal, trimNet } from '../../lib/dotnet-case.ts';
import { urlEncode } from '../../lib/url-encode.ts';
import type { PageContext } from '../../pages/context.ts';
import { shortDate } from '../../pages/dates.ts';
import { attrs, html, join, jsonData, type Html } from '../../pages/html.ts';
import { layout } from '../../pages/layout/index.ts';
import { field, input, kept, message, needed, slot, textarea, waiting } from '../../pages/parts.ts';
import { state, windowHead } from '../../pages/sheet.ts';
import { leave, popup, popupBody, popupFoot } from '../../pages/window.ts';
import { serviceState, type countsUnder, type ClientService, type ServiceState } from '../../stock/service-read.ts';
import { NAME_MAX, NUMBER_MAX } from '../../stock/services.ts';
import { reports } from '../dashboard/view/parts.ts';

/** current: what has not ended, or has something out under it */
export type Shown = 'current' | 'ended' | 'all';

export interface ServicesView {
    readonly query: string | null;
    readonly show: Shown;
    /** Only the entries of this client; its name is null when there is none with this Id */
    readonly client: { readonly id: number; readonly name: string | null } | null;
    /** The day in the zone of the site, yyyy-MM-dd */
    readonly today: string;
    readonly count: number;
    /** Admin and Manager */
    readonly canManage: boolean;
    /** They and Staff: what is out can be put under an entry */
    readonly canAssign: boolean;
    /** The names that were used before, for the form */
    readonly names: readonly string[];
    /** The entry whose window opens with the page (?open=) */
    readonly open: number | null;
    /** The form for a new one opens with the page (?add=1) */
    readonly add: boolean;
}

/** How much is out and how much was lost under an entry, by its Id (countsUnder in stock/service-read.ts) */
export type Counts = ReturnType<typeof countsUnder>;
const NOTHING_OUT: Counts = new Map();

/** The entries the page shows. */
export function chosen(services: readonly ClientService[], today: string, query: string | null, show: Shown, out: Counts = NOTHING_OUT): ClientService[] {
    const text = query === null ? '' : upperOrdinal(trimNet(query));
    const isEnded = (service: ClientService): boolean => serviceState(service, today) === 'ended';
    return services.filter((service) => (show === 'all' || (show === 'ended' ? isEnded(service) : !isEnded(service) || (out.get(service.id)?.open ?? 0) > 0))
        && (text === '' || [service.name, service.number, service.client.name].some((value) => value !== null && upperOrdinal(value).includes(text))));
}

function stateWord({ texts: { t } }: PageContext, is: ServiceState): Html {
    switch (is) {
        case 'planned': return state('info', 'bi-calendar-event', t('Not started yet'));
        case 'active': return state('ok', 'bi-check-circle', t('Active'));
        case 'soon': return state('warn', 'bi-hourglass-split', t('Ends soon'));
        case 'ended': return state(null, 'bi-x-circle', t('Ended'));
    }
}

/** The whole row opens the entry with the mouse; its name is a button, for the keyboard. */
function row(ctx: PageContext, today: string, service: ClientService, out: Counts): Html {
    const { texts } = ctx, { t } = texts, { id, name, client, number, startsOn, endsOn } = service, { open, lost } = out.get(id) ?? { open: 0, lost: 0 };
    const day = (word: string, value: string): Html => html`<span class="il-srv-word">${word} </span>${shortDate(texts, value)}`;
    return html`
            <tr class="il-line" data-service="${id}">
                <td><button type="button" class="il-cl-name"><span><b>${name}</b></span></button></td>
                <td class="il-srv-client">${client.name}</td>
                <td>${number ?? ''}</td>
                <td>${startsOn === null ? '' : day(t('Start'), startsOn)}</td>
                <td>${endsOn === null ? t('No end') : day(t('End'), endsOn)}</td>
                <td class="il-srv-state">${stateWord(ctx, serviceState(service, today))}</td>
                <td class="il-srv-out">${open + lost === 0 ? '' : html`<span class="il-srv-word">${t('Checkouts')} </span>${open}${lost === 0 ? '' : html` <span class="il-bad">${t('{0} lost', lost)}</span>`}`}</td>
            </tr>`;
}

/** The rows of the list, one after the other. */
export function* rowsOfServices(ctx: PageContext, today: string, services: readonly ClientService[], out: Counts = NOTHING_OUT): Generator<Html> {
    for (const service of services) yield row(ctx, today, service, out);
}

function list(ctx: PageContext, { query, show, client, count }: ServicesView, rows: Html): Html {
    const { t, tn } = ctx.texts, isPlain = query === null && client === null && show === 'current';
    const without = [query === null ? null : `q=${urlEncode(query)}`, show === 'current' ? null : `show=${show}`].filter((part) => part !== null).join('&');
    const options: readonly (readonly [Shown, string])[] = [['current', t('Not ended or still out')], ['ended', t('Ended')], ['all', t('Everything')]];
    const whose = client === null ? '' : `${t('Client')}: ${client.name ?? '-'}`;
    return html`
<section class="il-sheet il-inv" id="services-list" aria-label="${ctx.services!.all}">
    <form method="get" class="il-inv-order">
        <div class="il-inv-search">
            <input type="search" name="q" autocomplete="off"${attrs({ value: query })} class="form-control" aria-label="${t('Search')}" placeholder="${t('Name, number or client…')}" />
            <button type="submit" class="btn il-btn il-btn-sq" title="${t('Search')}" aria-label="${t('Search')}"><i class="bi bi-search" aria-hidden="true"></i></button>
        </div>${client === null ? '' : html`
        <input type="hidden" name="client" value="${client.id}" />
        <a class="il-chip il-srv-whose" href="/Services${without === '' ? '' : `?${without}`}" aria-label="${t('Remove')}: ${whose}"><span>${whose}</span><i class="bi bi-x-lg" aria-hidden="true"></i></a>`}
        <span class="il-inv-count">
            <span>${tn(count, '{0} entry', '{0} entries')}</span>${isPlain ? '' : html`
            <a href="/Services">${t('Clear filters')}</a>`}
        </span>
        <div class="il-inv-sort">
            <select name="show" class="form-select" aria-label="${t('Show')}" autocomplete="off" onchange="this.form.submit()">${join(options.map(([value, text]) => html`
                <option value="${value}"${attrs({ selected: value === show ? 'selected' : null })}>${text}</option>`))}
            </select>
        </div>
    </form>${count === 0 ? html`
    <div class="il-inv-none">
        <p>${isPlain ? t('Nothing here.') : t('Nothing matches the filter.')}</p>
    </div>${rows}` : html`
    <table class="il-cl il-srv">
        <thead>
            <tr>
                <th scope="col">${t('Name')}</th>
                <th scope="col">${t('Client')}</th>
                <th scope="col">${t('Number')}</th>
                <th scope="col">${t('Start')}</th>
                <th scope="col">${t('End')}</th>
                <th scope="col" class="il-srv-state">${t('Status')}</th>
                <th scope="col" class="il-srv-out">${t('Checkouts')}</th>
            </tr>
        </thead>
        <tbody>${rows}
        </tbody>
    </table>`}
</section>`;
}

/** The windows js/services.js fills: an entry, and for Admin and Manager its fields and the question before it is deleted. */
function windows(ctx: PageContext, { canManage, names }: ServicesView): Html {
    const { texts } = ctx, { t, THtml } = texts;
    return html`${popup({ id: 'serviceViewModal', name: 'service-title', look: 'il-win il-srv-win', stands: 'scrollable' }, html`${windowHead(texts, 'service-title', ctx.services!.one)}${popupBody(html`
        ${message('service-alert')}
        ${waiting('service-wait', { later: true })}
        ${slot('service-facts')}
        ${slot('service-out')}`)}${popupFoot(html`${canManage ? html`
            <button type="button" class="btn il-btn il-btn-risk" id="service-delete"><i class="bi bi-trash" aria-hidden="true"></i>${t('Delete')}</button>
            <button type="button" class="btn il-btn" id="service-edit"><i class="bi bi-pencil" aria-hidden="true"></i>${t('Edit')}</button>` : ''}
            ${leave(t('Close'))}`)}`)}${canManage ? html`
${popup({ id: 'serviceEditModal', name: 'service-edit-title', look: 'il-win il-srv-win', stands: 'scrollable' }, html`${windowHead(texts, 'service-edit-title', t('Add entry'))}${popupBody(html`
        ${message('service-edit-alert')}
        <div class="il-form il-fields">
            ${field('service-for', needed(t('Client')), html`<div class="position-relative">
                ${input('service-for', 'text', { placeholder: t('Name or customer number…'), autocomplete: 'off' })}
                ${kept('service-client')}
                ${slot('service-clients', 'client-list d-none')}
            </div>`, { width: 'full', id: 'service-for-line' })}
            ${field('service-name', needed(t('Name')), input('service-name', 'text', { maxlength: NAME_MAX, list: 'service-names', autocomplete: 'off' }), { width: 'full' })}
            ${field('service-number', t('Number'), input('service-number', 'text', { maxlength: NUMBER_MAX, placeholder: t('Type or scan…'), autocomplete: 'off' }), { width: 'full' })}
            ${field('service-start', t('Start'), input('service-start', 'date'), { width: 'half' })}
            ${field('service-end', t('End'), input('service-end', 'date'), { width: 'half' })}
            ${field('service-notes', t('Notes'), textarea('service-notes', 3), { width: 'full' })}
        </div>
        <datalist id="service-names">${names.map((name) => html`<option value="${name}"></option>`)}</datalist>`)}${popupFoot(html`${leave(t('Cancel'))}
            <button type="button" class="btn il-btn il-btn-go" id="service-save"><i class="bi bi-floppy" aria-hidden="true"></i>${t('Save')}</button>`)}`)}
${popup({ id: 'serviceDeleteModal', name: 'service-delete-title', look: 'il-win il-srv-win' }, html`${windowHead(texts, 'service-delete-title', t('Delete'))}${popupBody(html`
        ${message('service-delete-alert')}
        <p class="mb-0">${THtml('Delete {0}? This cannot be undone.', html`<strong id="service-delete-name"></strong>`)}</p>`)}${popupFoot(html`${leave(t('Cancel'))}
            <button type="button" class="btn il-btn il-btn-risk" id="service-delete-go"><i class="bi bi-trash" aria-hidden="true"></i>${t('Delete')}</button>`)}`)}` : ''}`;
}

/** The page around its rows (rowsOfServices). */
export function servicesPage(ctx: PageContext, view: ServicesView, rows: Html): Html {
    const { t } = ctx.texts, { canManage, canAssign, open, add, client } = view, { all } = ctx.services!;
    const body = html`
<div class="il-inv-head il-srv-head">
    <h1 class="mb-0">${all}</h1>${canManage ? html`
    <div>
        <button type="button" class="btn il-btn il-btn-go" id="service-add"><i class="bi bi-plus-lg" aria-hidden="true"></i>${t('Add entry')}</button>
    </div>` : ''}
</div>
${list(ctx, view, rows)}
${windows(ctx, view)}`;
    const scripts = html`
${jsonData('services-page', { open, ...(add ? { add } : {}), ...(canAssign ? { canAssign } : {}), ...(reports(ctx) ? { canReport: true } : {}), ...(client === null || client.name === null ? {} : { client: { ...client } }) })}
<script src="${ctx.assets.asset('/js/service-words.js')}"></script>
<script src="${ctx.assets.asset('/js/service-out.js')}"></script>
<script src="${ctx.assets.asset('/js/services.js')}"></script>
`;
    return layout(ctx, { title: all, active: 'Services', body, scripts });
}
