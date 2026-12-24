// The hand-written part of the module's screen in the settings: a notice while every service is off, what the services get,
// and the card that deletes the saved lookups. The screen of the safety data sheets has the same card, as both modules save
// in one table (cache.ts), each with the route of its own module, so that it works whichever of the two is on.
import { html, type Html } from '../../pages/html.ts';
import { read } from '../manifest.ts';
import type { View } from '../settings/types.ts';
import { lookup } from './module.ts';

/** The button of each module: whose route it asks (wwwroot/js/settings-lookups.js). Written whole, as no value is inside an on* handler. */
const CLEAR = {
    lookup: html`<button type="button" class="btn btn-outline-secondary" id="saved-lookups-clear" onclick="clearSavedLookups('lookup')">`,
    sds: html`<button type="button" class="btn btn-outline-secondary" id="saved-lookups-clear" onclick="clearSavedLookups('sds')">`,
} as const satisfies Record<string, Html>;

export function savedLookupsCard(v: View, module: keyof typeof CLEAR): Html {
    const { t } = v.ctx.texts;
    return html`
    <div class="card mt-3" style="max-width: 720px;">
        <div class="card-header fw-semibold">${t('Saved lookups')}</div>
        <div class="card-body">
            <p class="text-muted small">
                ${t('The server keeps the answers of the lookup services for a while: one day when a service found nothing, 30 days for the safety data from PubChem. Clearing deletes the answers of all services, and the next lookup asks them again. Stored product data and safety data sheets stay.')}
            </p>
            ${CLEAR[module]}${t('Clear saved lookups')}</button>
            <div id="saved-lookups-alert" class="d-none" role="status"></div>
        </div>
    </div>`;
}

export function lookupPanel(v: View): Html {
    const { t } = v.ctx.texts;
    const off = Object.values(lookup.form).every((service) => !read(v.db, service));
    return html`${off ? html`
    <div id="lookup-all-off" class="alert alert-warning py-2 small" style="max-width: 720px;">
        ${t('Every product lookup service is off; switch the module off to hide the buttons.')}
    </div>` : ''}
    <p class="text-muted small" style="max-width: 720px;">
        ${t('Each service gets the barcode that is looked up. The server never contacts a service that is off; product pictures saved earlier still load in the browser while the module is on.')}
    </p>${savedLookupsCard(v, 'lookup')}`;
}
