// The window of a prepared order (#454), filled by js/order-view.js. Its fields, the scan field and the two steps "Hand over" and "Cancel" are
// only written for those who may book (order-edit.js, order-scan.js, order-steps.js); everybody else sees what is entered as text.
// The locations are typed or chosen from a list, not a select: a scan with the cursor in it would choose another one.
import type { PageContext } from '../../../pages/context.ts';
import { html, type Html } from '../../../pages/html.ts';
import { cameraView, field, group, input, kept, message, photo, slot, textarea, waiting } from '../../../pages/parts.ts';
import { windowHead } from '../../../pages/sheet.ts';
import { popup, popupBody, popupFoot } from '../../../pages/window.ts';

export interface OrderPlace { readonly id: number; readonly name: string; readonly check: boolean }

const button = (id: string, look: string, text: string): Html => html`<button type="button" class="btn il-btn${look === '' ? '' : ` ${look}`}" id="${id}">${text}</button>`;

/** What is entered about an order. The job number stays what it is while its module is off (order-edit.js). */
function form({ texts: { t }, modules }: PageContext): Html {
    return html`
<form id="order-form" class="il-form il-fields d-none" autocomplete="off" novalidate>
    ${field('order-for', t('For'), html`<div class="position-relative">
            ${input('order-for', 'text', { placeholder: t('Name or customer number…') })}
            ${kept('order-client')}
            ${slot('order-clients', 'client-list d-none')}
        </div>`, { width: 'full' })}
    ${field('order-wanted', t('Wanted'), textarea('order-wanted', 2), { width: 'full' })}
    ${field('order-job', t('Job number'), input('order-job', 'text', { maxlength: 50 }), { width: 'half', hidden: modules['jobs'] !== true })}
    ${field('order-place', t('Location'), input('order-place', 'text', { list: 'order-places' }), { width: 'half' })}
    ${group(t('Review on'), html`<div class="il-ord-days" role="group" aria-label="${t('Review on')}">
            <button type="button" class="il-chip" data-days="7" aria-pressed="false">${t('In 7 days')}</button>
            <button type="button" class="il-chip" data-months="1" aria-pressed="false">${t('In 1 month')}</button>
            <input type="date" id="order-day" class="form-control" aria-label="${t('Own date')}" />
        </div>`, { width: 'full' })}
    <div class="il-full il-ord-save">
        <button type="submit" class="btn il-btn" id="order-save">${t('Save')}</button>
        <div class="form-check d-none" id="order-ready-line">
            <input class="form-check-input" type="checkbox" id="order-ready" />
            <label class="form-check-label" for="order-ready">${t('Ready to hand over')}</label>
        </div>
    </div>
</form>`;
}

/** The scan field with the camera, the answer to the last scan, and the questions that are still open. */
function scan({ texts: { t } }: PageContext): Html {
    return html`
<section id="order-scan" class="il-ord-scan d-none" aria-label="${t('Set aside')}">
    <label class="il-label" for="order-code">${t('Set aside')}</label>
    <div class="il-join">
        <input type="text" id="order-code" class="form-control" placeholder="${t('Type or scan…')}" autocomplete="off" data-own-scans />
        <button type="button" class="btn il-btn il-btn-sq" id="order-search" title="${t('Search')}" aria-label="${t('Search')}"><i class="bi bi-search" aria-hidden="true"></i></button>
        <button type="button" class="btn il-btn il-btn-sq" id="order-camera" title="${t('Start Camera')}" aria-label="${t('Start Camera')}" aria-pressed="false"><i class="bi bi-camera" aria-hidden="true"></i></button>
    </div>
    <div id="order-picture" class="d-none">${cameraView('order')}</div>
    ${photo('order-photo')}
    <div id="order-said" class="il-ord-said" role="status"></div>
    <div id="order-asked"></div>
</section>`;
}

/** The step that hands over or cancels: the lines again, with what is asked about them. */
const step = (): Html => html`
<div id="order-step" class="d-none"></div>`;

/** canBook: with the fields, the scan field and the buttons that book. canAdd: something can be set aside, as the module is on. */
export function orderWindow(ctx: PageContext, canBook: boolean, canAdd: boolean, places: readonly OrderPlace[]): Html {
    const { t } = ctx.texts;
    return popup({ id: 'orderModal', name: 'order-title', look: 'il-win il-win-full il-ord-win', stands: 'scrollable' }, html`${windowHead(ctx.texts, 'order-title', t('New prepared order'))}${popupBody(html`
        ${message('order-alert')}
        ${waiting('order-wait', { later: true })}
        <div id="order-main">
            ${slot('order-state', 'il-ord-line')}${canBook ? form(ctx) : ''}
            ${slot('order-facts')}${canAdd ? scan(ctx) : ''}
            ${slot('order-lines')}
        </div>${canBook ? html`${step()}
        <datalist id="order-places">${places.map(({ name }) => html`<option value="${name}"></option>`)}</datalist>` : ''}`)}${popupFoot(html`${canBook ? html`
            <div id="order-unsaved" class="il-ord-unsaved d-none" role="alert">
                <span>${t('The changes are not saved yet.')}</span>
                ${button('order-unsaved-save', 'il-btn-go', t('Save'))}
                ${button('order-unsaved-drop', '', t('Discard'))}
                ${button('order-unsaved-stay', '', t('Keep editing'))}
            </div>
            ${button('order-hand', 'il-btn-go d-none', t('Hand over'))}
            ${button('order-cancel', 'il-btn-risk d-none', t('Cancel prepared order'))}
            ${button('order-back', 'd-none', t('Back'))}
            ${button('order-do', 'il-btn-go d-none', t('Hand over'))}` : ''}
            <button type="button" class="btn il-btn" id="order-close" data-bs-dismiss="modal">${t('Close')}</button>`)}`);
}
