// The tab "General" of the item window (item-detail.ts): for each kind of item its form to book with and what is out.
// inventory-detail.js and inventory-book.js fill it and book. The forms are for the roles that may book one item (Admin, Manager
// and Staff); filling the stock up is for Admin and Manager; the job number fields only while the jobs module is on.
import { html, type Html } from '../html.ts';
import type { PageContext } from '../context.ts';
import { kept, slot } from '../parts.ts';
import type { FrameFlags } from './flags.ts';
import { serviceField } from './service-field.ts';

/** Minus, the number, plus: the two buttons change the field beside them (inventory-detail.js), the arrow keys do it too. */
const step = (id: string): Html => html`<div class="il-step">
                          <button type="button" data-step="-1" tabindex="-1" aria-hidden="true"><i class="bi bi-dash-lg"></i></button>
                          <input type="number" id="${id}" value="1" min="1" inputmode="numeric">
                          <button type="button" data-step="1" tabindex="-1" aria-hidden="true"><i class="bi bi-plus-lg"></i></button>
                        </div>`;

function numberAndJob({ texts: { t } }: PageContext, jobsOn: boolean, qty: string, job: string): Html {
    return html`<div class="il-f${jobsOn ? '' : ' il-full'}"><label for="${qty}">${t('Qty')}</label>${step(qty)}</div>
                      ${jobsOn ? html`<div class="il-f"><label for="${job}">${t('Job number')}</label><input type="text" id="${job}" class="form-control" maxlength="50" placeholder="${t('Optional')}" autocomplete="off"></div>` : ''}`;
}

/** Handing out a reusable item. Nothing on the shelf: a line says so in place of the form. */
function checkOut(ctx: PageContext, jobsOn: boolean): Html {
    const { t } = ctx.texts;
    return html`<section class="il-work-do">
                    <h3>${t('Check Out')}</h3>
                    <p id="co-none" class="il-note d-none"><i class="bi bi-info-circle"></i>${t('Out of stock - no units are available to check out.')}</p>
                    <form id="co-form" class="il-book" novalidate autocomplete="off">
                      <div class="il-f il-full">
                        <label for="co-by">${t('Client')}</label>
                        <div class="position-relative">
                          <input type="text" id="co-by" class="form-control" placeholder="${t('Search by name…')}" autocomplete="off" />
                          ${kept('co-client-id')}
                          <div id="co-client-dd" class="client-list d-none"></div>
                        </div>
                        <div id="co-client-err" class="il-err d-none" role="alert">${t('Please enter a name.')}</div>
                      </div>${serviceField(ctx, 'co-service', { box: 'il-f il-full', select: 'form-select' })}
                      ${numberAndJob(ctx, jobsOn, 'co-qty', 'co-job')}
                      <div class="il-f il-full"><label for="co-notes">${t('Notes')}</label><input type="text" id="co-notes" class="form-control" placeholder="${t('Optional')}"></div>
                      <button type="submit" class="btn il-btn il-btn-go il-full"><i class="bi bi-box-arrow-up-right"></i>${t('Check Out')}</button>
                    </form>
                  </section>`;
}

/** Using a consumable, which Enter does as well, and filling it up. */
function adjust(ctx: PageContext, { canWrite, jobsOn }: FrameFlags): Html {
    const { t } = ctx.texts;
    return html`<section class="il-work-do">
                    <h3>${t('Adjust Stock')}</h3>
                    <div id="adjust-for" class="mb-3"></div>
                    <form id="adjust-form" class="il-book" novalidate autocomplete="off">
                      ${numberAndJob(ctx, jobsOn, 'adjust-qty', 'adjust-job')}
                      <div class="il-f il-full"><label for="adjust-notes">${t('Notes')}</label><input type="text" id="adjust-notes" class="form-control" placeholder="${t('Optional')}"></div>
                      <button type="submit" class="btn il-btn il-btn-go${canWrite ? '' : ' il-full'}"><i class="bi bi-dash-lg"></i>${t('Consume stock')}</button>
                      ${canWrite ? html`<button type="button" class="btn il-btn" onclick="handleRestock()"><i class="bi bi-plus-lg"></i>${t('Refill')}</button>` : ''}
                    </form>
                  </section>`;
}

/** What is in a kit and its bookings are made by inventory-book.js (populateKitView) and item-kits.js. #serials-section is the place of the serial numbers (#10). */
export function itemGeneral(ctx: PageContext, flags: FrameFlags): Html {
    const { t } = ctx.texts, { canWrite, canBookList: canBook, jobsOn } = flags;
    return html`<div id="actions-reusable" class="il-work d-none">
                  ${canBook ? checkOut(ctx, jobsOn) : ''}
                  <section class="il-work-out">
                    <h3>${t('Active Checkouts')}</h3>
                    ${slot('active-checkouts-list')}
                    <div id="lost-checkouts-section" class="d-none">
                      <h3 class="il-st-bad"><i class="bi bi-x-circle me-2"></i>${t('Lost Items')}</h3>
                      ${slot('lost-checkouts-list')}
                    </div>
                    <div id="serials-section" class="d-none"></div>
                  </section>
                </div>
                <div id="actions-consumable" class="il-work d-none">
                  ${canBook ? adjust(ctx, flags) : ''}
                </div>
                <div id="actions-kit" class="il-work d-none" data-can-write="${canWrite ? '1' : '0'}" data-can-book="${canBook ? '1' : '0'}"></div>`;
}
