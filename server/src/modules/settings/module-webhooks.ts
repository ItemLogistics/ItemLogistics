// The section "Webhooks & Integrations" of the tab "Modules" of the Settings page (#65 step 11), a 1:1 port of its part of
// Index.cshtml: a new endpoint with its events, and the table of the endpoints, which wwwroot/js/settings-webhooks.js fills from
// /api/webhooks.
import { html, join, type Html } from '../../pages/html.ts';
import { section } from './module-sections.ts';
import type { View } from './types.ts';

/** The events a new endpoint may be told, all chosen at first. */
export const EVENTS = ['item.checkout', 'item.checkin', 'item.lost', 'item.found', 'item.writtenoff', 'item.consumed', 'item.restocked',
    'item.lowstock', 'item.created', 'item.updated', 'item.deleted'] as const;

export function webhooksSection(v: View): Html {
    const { t } = v.ctx.texts;
    return section(v, 'webhooks', t('Webhooks'), () => html`
    <div class="card mb-3" style="max-width: 820px;">
        <div class="card-header fw-semibold"><i class="bi bi-broadcast me-2"></i>${t('Add endpoint')}</div>
        <div class="card-body">
            <div class="mb-2">
                <label class="form-label small mb-1">${t('Payload URL')}</label>
                <input type="url" id="wh-url" class="form-control" placeholder="https://example.com/hook" />
            </div>
            <div class="mb-2">
                <label class="form-label small mb-1">${t('Shared secret')} <span class="text-muted">${t('(optional, for HMAC signature)')}</span></label>
                <input type="text" id="wh-secret" class="form-control" placeholder="${t('Leave blank for unsigned')}" />
            </div>
            <div class="mb-2">
                <label class="form-label small mb-1">${t('Events')}</label>
                <div id="wh-events" class="d-flex flex-wrap gap-2">${join(EVENTS.map((event) => html`
                    <div class="form-check">
                        <input class="form-check-input wh-event" type="checkbox" value="${event}" id="wh-ev-${event}" checked />
                        <label class="form-check-label small" for="wh-ev-${event}">${event}</label>
                    </div>`))}
                </div>
            </div>
            <button type="button" class="btn btn-primary btn-sm" onclick="addWebhook()"><i class="bi bi-plus-lg me-1"></i>${t('Add')}</button>
            <span id="wh-add-status" class="small ms-2"></span>
        </div>
    </div>

    <div class="card" style="max-width: 1080px;">
        <div class="card-header d-flex align-items-center justify-content-between">
            <span class="fw-semibold">${t('Endpoints')}</span>
            <button type="button" class="btn btn-sm btn-outline-secondary" onclick="loadWebhooks()" title="${t('Reload')}"><i class="bi bi-arrow-repeat"></i></button>
        </div>
        <div class="card-body">
            <div id="wh-error" class="alert alert-danger d-none"></div>
            <div id="wh-empty" class="text-center text-muted py-3 d-none">${t('No endpoints yet.')}</div>
            <div class="table-responsive">
                <table class="table table-sm align-middle">
                    <thead><tr><th>URL</th><th>${t('Events')}</th><th>${t('Signed')}</th><th>${t('Last status')}</th><th></th></tr></thead>
                    <tbody id="wh-tbody"></tbody>
                </table>
            </div>
        </div>
    </div>`);
}
