// The page of the software and the licences that can be on devices (#459, model: modules/services/view.ts): the entries, the earliest end first, narrowed
// down by a form that works by the address, and the windows js/software.js, js/software-devices.js and js/software-due.js fill, for Admin and Manager with
// the form of js/software-form.js. The rows are given on their own (rowsOfSoftware). Whether there is a key, and the notes, are not on the page: the window asks for them.
import { upperOrdinal, trimNet } from '../../lib/dotnet-case.ts';
import type { PageContext } from '../../pages/context.ts';
import { shortDate } from '../../pages/dates.ts';
import { attrs, html, join, jsonData, type Html } from '../../pages/html.ts';
import { layout } from '../../pages/layout/index.ts';
import { cameraView, field, input, message, needed, photo, slot, textarea, tick, waiting } from '../../pages/parts.ts';
import { state, windowHead } from '../../pages/sheet.ts';
import { leave, popup, popupBody, popupFoot } from '../../pages/window.ts';
import { DAYS, MONTHS, YEARS } from '../../stock/maintenance-due.ts';
import { labelOf } from '../../stock/software-label.ts';
import { isLicence, namesOf, REMIND_DAYS, softwareState, type SoftwareEntry } from '../../stock/software-read.ts';
import { EVERY_MAX, NAME_MAX, REMIND_MAX, SEATS_MAX, VERSION_MAX, type SoftwareKind } from '../../stock/software.ts';

export type Kinds = 'all' | SoftwareKind;
/**
 * current: what has not expired, or is on a device all the same. due: what ends or needs a check (stock/software-due.ts). free: licences that have not expired and have a free seat. noend: software on a device
 * whose end nobody entered. unused: software on no device
 */
export const SHOWN = ['current', 'due', 'free', 'noend', 'unused', 'expired', 'all'] as const;
export type Shown = (typeof SHOWN)[number];

interface Asked {
    readonly query: string | null;
    readonly kind: Kinds;
    readonly show: Shown;
}
export interface SoftwareView extends Asked {
    readonly count: number;
    /** There is no entry at all */
    readonly isEmpty: boolean;
    /** A category lets its devices have software */
    readonly isAnywhere: boolean;
    /** Admin and Manager */
    readonly canManage: boolean;
    /** They and Staff: puts it on devices and takes it off */
    readonly canPut: boolean;
    /** The entry whose window opens with the page (?open=) */
    readonly open: number | null;
    /** The form for a new one opens with the page (?add=) */
    readonly add: SoftwareKind | null;
}

/** It has expired, and a device has it. */
const isLate = (entry: SoftwareEntry, today: string): boolean => entry.used > 0 && softwareState(entry, today) === 'expired';

/** The entries the page shows; what has expired and is still on a device comes first. due: the Ids of those there is something to do about */
export function chosen(entries: readonly SoftwareEntry[], today: string, { query, kind, show }: Asked, due: ReadonlySet<number>): SoftwareEntry[] {
    const text = query === null ? '' : upperOrdinal(trimNet(query));
    const isIn = (entry: SoftwareEntry): boolean => {
        const isExpired = softwareState(entry, today) === 'expired', { seats, used, endsOn } = entry;
        switch (show) {
            case 'current': return !isExpired || used > 0;
            case 'due': return due.has(entry.id);
            case 'free': return seats !== null && !isExpired && used < seats;
            case 'noend': return seats === null && used > 0 && endsOn === null;
            case 'unused': return seats === null && used === 0;
            case 'expired': return isExpired;
            case 'all': return true;
        }
    };
    const isShown = (entry: SoftwareEntry): boolean =>
        (kind === 'all' || isLicence(entry) === (kind === 'licence')) && isIn(entry)
            && (text === '' || upperOrdinal(labelOf(entry.name, entry.version)).includes(text));
    const found = entries.filter(isShown);
    return [...found.filter((entry) => isLate(entry, today)), ...found.filter((entry) => !isLate(entry, today))];
}

/** The end of an entry and where it stands; nobody entered that of software without one, while a licence without one has none. */
function end({ texts }: PageContext, today: string, entry: SoftwareEntry): Html {
    const { t } = texts, { endsOn } = entry, is = softwareState(entry, today);
    if (endsOn === null) return isLicence(entry) ? html`${t('No end')}` : html`<span class="il-soft-word">${t('End')}: </span>${t('Not entered')}`;
    const word = is === 'soon' ? state('warn', 'bi-hourglass-split', t('Expiring soon')) : is === 'expired' ? state(isLate(entry, today) ? 'bad' : null, 'bi-x-circle', t('Expired')) : '';
    return html`<span class="il-soft-word">${t('End')} </span>${shortDate(texts, endsOn)}${word === '' ? '' : html` ${word}`}`;
}

/** The seats of a licence that are free, and software on how many devices it is. */
function use({ texts: { t, tn } }: PageContext, { seats, used }: SoftwareEntry): Html {
    if (seats === null) return html`${used === 0 ? t('On no device') : tn(used, 'on {0} device', 'on {0} devices')}`;
    return html`<span class="il-soft-word">${t('Seats')}: </span>${t('{0} of {1} free', Math.max(0, seats - used), seats)}${used <= seats ? '' : html`
                    ${state('warn', 'bi-exclamation-triangle', t('{0} of {1} seats used', used, seats))}`}`;
}

/** The next check of an entry, with a word once its day has come and there is something to check. */
function check({ texts }: PageContext, today: string, { nextCheckOn, seats, used }: SoftwareEntry): Html | '' {
    if (nextCheckOn === null) return '';
    const isDue = nextCheckOn <= today && (seats !== null || used > 0), { t } = texts;
    const word = nextCheckOn < today ? state('bad', 'bi-clipboard-check', t('Overdue')) : state('warn', 'bi-clipboard-check', t('Check due'));
    return html`<span class="il-soft-word">${t('Next check')} </span>${shortDate(texts, nextCheckOn)}${isDue ? html` ${word}` : ''}`;
}

/** The whole row opens the entry with the mouse; its name is a button, for the keyboard. */
function row(ctx: PageContext, today: string, entry: SoftwareEntry, name: string): Html {
    const { t } = ctx.texts, { id } = entry;
    return html`
            <tr class="il-line" data-software="${id}">
                <td><button type="button" class="il-cl-name"><span><b>${name}</b></span></button></td>
                <td>${isLicence(entry) ? t('Licence') : t('Software')}</td>
                <td>${use(ctx, entry)}</td>
                <td class="il-soft-end">${end(ctx, today, entry)}</td>
                <td class="il-soft-check">${check(ctx, today, entry)}</td>
            </tr>`;
}

/** The rows of the list, one after the other. */
export function* rowsOfSoftware(ctx: PageContext, today: string, entries: readonly SoftwareEntry[]): Generator<Html> {
    const names = namesOf(ctx.texts, entries);
    for (const entry of entries) yield row(ctx, today, entry, names.get(entry.id)!);
}

const addButtons = ({ texts: { t } }: PageContext): Html => html`
        <button type="button" class="btn il-btn il-btn-go" data-add="software"><i class="bi bi-plus-lg" aria-hidden="true"></i>${t('Add software')}</button>
        <button type="button" class="btn il-btn il-btn-go" data-add="licence"><i class="bi bi-plus-lg" aria-hidden="true"></i>${t('Add licence')}</button>`;

/** For who can change that: no device can have software yet. */
const noPlace = ({ texts: { t } }: PageContext): Html => html`
<p class="il-note" id="software-nowhere"><i class="bi bi-info-circle" aria-hidden="true"></i><span>${t('No category can have software yet. Settings > Categories says which ones can.')}
    <a href="/Settings?tab=categories">${t('Categories')}</a></span></p>`;

/** The place of the list while there is no entry. */
const nothing = (ctx: PageContext, canManage: boolean): Html => html`
<section class="il-sheet il-inv-none" id="software-list">
    <p><b>${ctx.texts.t('No software and no licences yet.')}</b><br />
        ${ctx.texts.t('Keep which software and licences are on which device, and be reminded before they end. Settings > Categories says which devices can have software.')}</p>${canManage ? html`
    <div>${addButtons(ctx)}
    </div>` : ''}
</section>`;

function list(ctx: PageContext, { query, kind, show, count }: SoftwareView, rows: Html): Html {
    const { t, tn } = ctx.texts, isPlain = query === null && kind === 'all' && show === 'current';
    const choice = (name: string, label: string, is: string, options: readonly (readonly [string, string])[]): Html => html`
            <select name="${name}" class="form-select" aria-label="${label}" autocomplete="off" onchange="this.form.submit()">${join(options.map(([value, text]) => html`
                <option value="${value}"${attrs({ selected: value === is ? 'selected' : null })}>${text}</option>`))}
            </select>`;
    return html`
<section class="il-sheet il-inv" id="software-list" aria-label="${t('Software and licences')}">
    <form method="get" class="il-inv-order">
        <div class="il-inv-search">
            <input type="search" name="q" autocomplete="off"${attrs({ value: query })} class="form-control" aria-label="${t('Search')}" placeholder="${t('Name or version…')}" />
            <button type="submit" class="btn il-btn il-btn-sq" title="${t('Search')}" aria-label="${t('Search')}"><i class="bi bi-search" aria-hidden="true"></i></button>
        </div>
        <span class="il-inv-count">
            <span>${tn(count, '{0} entry', '{0} entries')}</span>${isPlain ? '' : html`
            <a href="/Software">${t('Clear filters')}</a>`}
        </span>
        <div class="il-inv-sort">${choice('kind', t('Kind'), kind, [['all', t('Software and licences')], ['licence', t('Licences')], ['software', t('Software')]])}${choice('show', t('Show'), show, [
            ['current', t('Not expired or still on a device')], ['due', t('Due')], ['free', t('With free seats')], ['noend', t('Without an end date')], ['unused', t('On no device')],
            ['expired', t('Expired')], ['all', t('Everything')]])}
        </div>
    </form>${count === 0 ? html`
    <div class="il-inv-none">
        <p>${isPlain ? t('Nothing here.') : t('Nothing matches the filter.')}</p>
    </div>${rows}` : html`
    <table class="il-cl il-soft">
        <thead>
            <tr>
                <th scope="col">${t('Name')}</th>
                <th scope="col">${t('Kind')}</th>
                <th scope="col">${t('Seats')}</th>
                <th scope="col">${t('End')}</th>
                <th scope="col">${t('Next check')}</th>
            </tr>
        </thead>
        <tbody>${rows}
        </tbody>
    </table>`}
</section>`;
}

/** What a key is typed into and shown in: nothing keeps it or corrects it. */
const AS_TYPED = { autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' } as const;

/** The fields of an entry. Those with data-only are for one kind alone; js/software-form.js shows them. */
function form(ctx: PageContext): Html {
    const { t, THtml } = ctx.texts, number = (id: string, min: number, max: number, more = {}): Html => input(id, 'number', { min, max, step: 1, inputmode: 'numeric', autocomplete: 'off', ...more });
    const forLicence = { more: { 'data-only': 'licence' } } as const;
    return html`<div class="il-form il-fields">
            ${field('software-name', needed(t('Name')), input('software-name', 'text', { maxlength: NAME_MAX, autocomplete: 'off' }), { width: 'full' })}
            ${field('software-version', t('Version'), input('software-version', 'text', { maxlength: VERSION_MAX, autocomplete: 'off' }), { width: 'half' })}
            <p class="il-note il-full d-none" id="software-all"></p>
            ${field('software-seats', needed(t('Seats')), number('software-seats', 1, SEATS_MAX), { width: 'half', ...forLicence })}
            ${field('software-key', t('Licence key'), html`${textarea('software-key', 3, { 'aria-describedby': 'software-key-hint', class: 'form-control il-soft-key d-print-none', ...AS_TYPED })}
                <div class="il-soft-hint" id="software-key-hint">${t('Only Admin and Manager can see it. It is part of every backup.')}</div>
                ${tick('software-remove-key', t('Remove key'), { look: 'il-check' })}`, { width: 'full', ...forLicence })}
            ${field('software-end', t('End'), input('software-end', 'date'), { width: 'half', labelId: 'software-end-label' })}
            <div class="il-f il-full"><label class="il-soft-remind" for="software-remind">${THtml('Remind {0} days before the end', number('software-remind', 0, REMIND_MAX, { placeholder: REMIND_DAYS }))}</label></div>
            ${field('software-every', t('Repeat check every'), html`<div class="il-join">
                ${number('software-every', 1, EVERY_MAX)}
                <select id="software-unit" class="form-select" aria-label="${t('Unit of the interval')}" autocomplete="off">
                    <option value="${DAYS}">${t('Days')}</option>
                    <option value="${MONTHS}">${t('Months')}</option>
                    <option value="${YEARS}">${t('Years')}</option>
                </select>
            </div>`, { width: 'half' })}
            ${field('software-next', t('Next check on'), input('software-next', 'date'), { width: 'half' })}
            ${field('software-notes', t('Notes'), textarea('software-notes', 3, AS_TYPED), { width: 'full' })}
        </div>`;
}

/** The devices an entry is on, which js/software-devices.js fills; for who may put it on one, above them, as there can be many, the field for that, which takes scans, typed words and the camera. */
const devices = ({ texts: { t } }: PageContext, canPut: boolean): Html => html`
        <section id="software-on" class="d-none" aria-labelledby="software-on-title">
            <div class="il-bar"><h3 class="mb-0" id="software-on-title">${t('Devices')}</h3>${canPut ? html`
                <button type="button" class="btn il-btn d-none" id="software-version-open">${t('Change version')}</button>` : ''}</div>
            ${canPut ? html`
            <label class="il-label" for="software-scan">${t('Put on a device')}</label>
            <div class="il-join">
                <input type="text" id="software-scan" class="form-control" inputmode="none" placeholder="${t('Type or scan…')}" ${attrs(AS_TYPED)} />
                <button type="button" class="btn il-btn il-btn-sq" id="software-scan-go" title="${t('Search')}" aria-label="${t('Search')}"><i class="bi bi-search" aria-hidden="true"></i></button>
                <button type="button" class="btn il-btn il-btn-sq" id="software-camera" title="${t('Start Camera')}" aria-label="${t('Start Camera')}" aria-pressed="false"><i class="bi bi-camera" aria-hidden="true"></i></button>
            </div>
            <div id="software-picture" class="d-none">${cameraView('software')}</div>
            ${photo('software-photo')}
            ${slot('software-said', 'il-ord-said', { role: 'status' })}
            ${slot('software-asked')}` : ''}
            ${slot('software-on-list')}
        </section>`;

/** Another version for devices of a software: each has a tick, and js/software-devices.js sends them. */
const versionWindow = ({ texts }: PageContext): Html => popup({ id: 'softwareVersionModal', name: 'software-version-title', look: 'il-win il-soft-win', stands: 'scrollable' }, html`
        ${windowHead(texts, 'software-version-title', texts.t('Change version'))}${popupBody(html`
        ${message('software-version-alert')}
        <label class="il-label" for="software-new-version">${texts.t('New version')}</label>
        ${input('software-new-version', 'text', { maxlength: VERSION_MAX, ...AS_TYPED })}
        ${slot('software-version-units')}
        ${slot('software-version-done', 'il-soft-hint', { role: 'status' })}`)}${popupFoot(html`${leave(texts.t('Cancel'))}
            <button type="button" class="btn il-btn il-btn-go" id="software-version-go"></button>`)}`);

/** What can be done about the end and the check of an entry; js/software-due.js shows what fits it. */
const doing = ({ texts: { t } }: PageContext, canManage: boolean): Html => html`
        <div id="software-do" class="il-soft-do d-none">
            <button type="button" class="btn il-btn d-none" id="software-checked">${t('Mark as checked')}</button>${canManage ? html`
            <button type="button" class="btn il-btn d-none" id="software-renew">${t('Renew')}</button>
            <button type="button" class="btn il-btn d-none" id="software-quiet">${t('No more reminder')}</button>` : ''}
        </div>`;

/** A new end for an entry, which stays on its devices; of a licence also its seats and a new key. js/software-due.js sends it. */
function renewWindow({ texts }: PageContext): Html {
    const { t } = texts, forLicence = { more: { 'data-only': 'licence' } } as const;
    return popup({ id: 'softwareRenewModal', name: 'software-renew-title', look: 'il-win il-soft-win', stands: 'scrollable' }, html`
        ${windowHead(texts, 'software-renew-title', t('Renew'))}${popupBody(html`
        ${message('software-renew-alert')}
        <p id="software-renew-now"></p>
        <div class="il-form il-fields">
            ${field('software-renew-end', needed(t('New end')), input('software-renew-end', 'date'), { width: 'half' })}
            ${field('software-renew-seats', needed(t('Seats')), input('software-renew-seats', 'number', { min: 1, max: SEATS_MAX, step: 1, inputmode: 'numeric', autocomplete: 'off' }), { width: 'half', ...forLicence })}
            ${field('software-renew-key', t('Licence key'), html`${textarea('software-renew-key', 3, { 'aria-describedby': 'software-renew-hint', class: 'form-control il-soft-key d-print-none', ...AS_TYPED })}
                <div class="il-soft-hint" id="software-renew-hint">${t('Only Admin and Manager can see it. It is part of every backup.')}</div>`, { width: 'full', ...forLicence })}
        </div>`)}${popupFoot(html`${leave(t('Cancel'))}
            <button type="button" class="btn il-btn il-btn-go" id="software-renew-go"><i class="bi bi-floppy" aria-hidden="true"></i>${t('Save')}</button>`)}`);
}

/** The windows js/software.js fills: an entry with its devices, and for Admin and Manager its fields and the question before it is deleted. */
function windows(ctx: PageContext, { canManage, canPut }: SoftwareView): Html {
    const { texts } = ctx, { t, THtml } = texts;
    return html`${popup({ id: 'softwareViewModal', name: 'software-title', look: 'il-win il-soft-win', stands: 'scrollable' }, html`${windowHead(texts, 'software-title', t('Software'))}${popupBody(html`
        ${message('software-alert')}
        ${waiting('software-wait', { later: true })}
        ${slot('software-facts')}${canPut ? doing(ctx, canManage) : ''}${canManage ? html`
        <div id="software-key-part" class="d-none d-print-none">
            <button type="button" class="btn il-btn" id="software-key-show"><i class="bi bi-eye" aria-hidden="true"></i>${t('Show key')}</button>
            <div id="software-key-box" class="d-none">
                <label class="il-label" for="software-key-text">${t('Licence key')}</label>
                ${textarea('software-key-text', 3, { readonly: true, class: 'form-control il-soft-key', ...AS_TYPED })}
                <div class="il-soft-do">
                    <button type="button" class="btn il-btn" id="software-key-copy"><i class="bi bi-copy" aria-hidden="true"></i><span id="software-key-copied">${t('Copy')}</span></button>
                    <button type="button" class="btn il-btn" id="software-key-hide"><i class="bi bi-eye-slash" aria-hidden="true"></i>${t('Hide key')}</button>
                </div>
            </div>
        </div>` : ''}${devices(ctx, canPut)}`)}${popupFoot(html`${canManage ? html`
            <button type="button" class="btn il-btn il-btn-risk" id="software-delete"><i class="bi bi-trash" aria-hidden="true"></i>${t('Delete')}</button>
            <button type="button" class="btn il-btn" id="software-edit"><i class="bi bi-pencil" aria-hidden="true"></i>${t('Edit')}</button>` : ''}
            ${leave(t('Close'))}`)}`)}${canPut ? versionWindow(ctx) : ''}${canManage ? html`${renewWindow(ctx)}
${popup({ id: 'softwareEditModal', name: 'software-edit-title', look: 'il-win il-soft-win', stands: 'scrollable' }, html`${windowHead(texts, 'software-edit-title', t('Add software'))}${popupBody(html`
        ${message('software-edit-alert')}
        ${form(ctx)}`)}${popupFoot(html`${leave(t('Cancel'))}
            <button type="button" class="btn il-btn il-btn-go" id="software-save"><i class="bi bi-floppy" aria-hidden="true"></i>${t('Save')}</button>`)}`)}
${popup({ id: 'softwareDeleteModal', name: 'software-delete-title', look: 'il-win il-soft-win' }, html`${windowHead(texts, 'software-delete-title', t('Delete'))}${popupBody(html`
        ${message('software-delete-alert')}
        <p class="mb-0">${THtml('Delete {0}? This cannot be undone.', html`<strong id="software-delete-name"></strong>`)}</p>`)}${popupFoot(html`${leave(t('Cancel'))}
            <button type="button" class="btn il-btn il-btn-risk" id="software-delete-go"><i class="bi bi-trash" aria-hidden="true"></i>${t('Delete')}</button>`)}`)}` : ''}`;
}

/** The page around its rows (rowsOfSoftware). */
export function softwarePage(ctx: PageContext, view: SoftwareView, rows: Html): Html {
    const { t } = ctx.texts, { canManage, canPut, open, add, isEmpty, isAnywhere } = view;
    const body = html`
<div class="il-inv-head">
    <h1 class="mb-0">${t('Software')}</h1>${canManage && !isEmpty ? html`
    <div>${addButtons(ctx)}
    </div>` : ''}
</div>${canManage && !isAnywhere ? noPlace(ctx) : ''}
${isEmpty ? html`${nothing(ctx, canManage)}${rows}` : list(ctx, view, rows)}
${windows(ctx, view)}`;
    const scripts = html`
${jsonData('software-page', { open, ...(add === null ? {} : { add }) })}
<script src="${ctx.assets.asset('/js/software.js')}"></script>
<script src="${ctx.assets.asset('/js/software-devices.js')}"></script>${canPut ? html`
<script src="${ctx.assets.asset('/js/software-due.js')}"></script>` : ''}${canManage ? html`
<script src="${ctx.assets.asset('/js/software-form.js')}"></script>` : ''}
`;
    return layout(ctx, { title: t('Software'), active: 'Software', body, scripts });
}
