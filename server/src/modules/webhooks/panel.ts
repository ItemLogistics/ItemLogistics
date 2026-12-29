// The hand-written part of the module's screen in the settings: the form for a new endpoint and for changing one, and the table of
// the endpoints, which js/settings-webhooks.ts fills from /api/webhooks.
import { html, join, type Html } from '../../pages/html.ts';
import { input } from '../../pages/parts.ts';
import { listSheet, sheet } from '../../pages/sheet.ts';
import type { ModuleMap } from '../registry.ts';
import type { View } from '../settings/types.ts';

/** The events an endpoint may be told, all chosen at first for a new one: those of items, and those of a module only while it is on. */
const EVENTS = ['item.checkout', 'item.checkin', 'item.lost', 'item.found', 'item.writtenoff', 'item.consumed', 'item.restocked',
    'item.lowstock', 'item.created', 'item.updated', 'item.deleted'];

export const eventsOf = (modules: ModuleMap): string[] => [...EVENTS, ...(modules['kits'] === true ? ['kit.checkout'] : []),
    ...(modules['maintenance'] === true ? ['maintenance.out', 'maintenance.returned'] : []), ...(modules['software'] === true ? ['software.due'] : [])];

export function webhooksPanel(v: View): Html {
    const { t } = v.ctx.texts;
    return html`${sheet(html`<span id="wh-title">${t('Add endpoint')}</span>`, html`
            <div class="il-form">
                <label for="wh-url">${t('Payload URL')}</label>
                ${input('wh-url', 'url', { placeholder: 'https://example.com/hook' })}
                <label for="wh-secret">${t('Shared secret')} <small>${t('(optional, for HMAC signature)')}</small></label>
                <div>
                    <input type="text" id="wh-secret" class="form-control" placeholder="${t('Leave blank for unsigned')}" />
                    <div id="wh-unsign-row" class="form-check mt-2 d-none">
                        <input class="form-check-input" type="checkbox" id="wh-unsign" />
                        <label class="form-check-label" for="wh-unsign">${t('Send without a signature')}</label>
                    </div>
                </div>
                <span class="il-set-label" id="wh-events-label">${t('Events')}</span>
                <div id="wh-events" class="il-set-ticks" role="group" aria-labelledby="wh-events-label">${join(eventsOf(v.ctx.modules).map((event) => html`
                    <div class="form-check">
                        <input class="form-check-input wh-event" type="checkbox" value="${event}" id="wh-ev-${event}" checked />
                        <label class="form-check-label" for="wh-ev-${event}">${event}</label>
                    </div>`))}
                </div>
            </div>
            <div class="il-set-go">
                <button type="button" class="btn il-btn il-btn-go" onclick="saveWebhook()"><i id="wh-save-icon" class="bi bi-plus-lg" aria-hidden="true"></i><span id="wh-save-text">${t('Add')}</span></button>
                <button type="button" id="wh-cancel" class="btn il-btn d-none" onclick="editWebhook(null)">${t('Cancel')}</button>
                <span id="wh-add-status" class="small" role="status"></span>
            </div>`)}${listSheet(t('Endpoints'), html`
        <div id="wh-error" class="alert alert-danger d-none" role="alert"></div>
        <div id="wh-empty" class="il-inv-none d-none">${t('No endpoints yet.')}</div>
        <div class="table-responsive">
            <table class="table">
                <thead><tr><th>URL</th><th class="d-none d-sm-table-cell">${t('Events')}</th><th class="d-none d-sm-table-cell">${t('Signed')}</th><th>${t('Last status')}</th><th></th></tr></thead>
                <tbody id="wh-tbody"></tbody>
            </table>
        </div>`, html`<button type="button" class="btn il-btn il-btn-quiet il-btn-sq" onclick="loadWebhooks()" title="${t('Reload')}"><i class="bi bi-arrow-repeat" aria-hidden="true"></i></button>`)}`;
}
