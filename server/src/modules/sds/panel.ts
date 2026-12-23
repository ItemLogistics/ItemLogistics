// The hand-written part of the module's screen in the settings: the table of all sheets, filled by
// wwwroot/js/settings-sds.js from /api/sds.
import { html, type Html } from '../../pages/html.ts';
import type { View } from '../settings/types.ts';

export function sdsPanel(v: View): Html {
    const { t } = v.ctx.texts;
    return html`
    <div class="card" style="max-width: 1080px;">
        <div class="card-header d-flex align-items-center justify-content-between">
            <span class="fw-semibold"><i class="bi bi-eyedropper me-2"></i>${t('Safety Data Sheets — Metadata')}</span>
            <button type="button" class="btn btn-sm btn-outline-secondary" onclick="loadSdsTable()" title="${t('Reload list')}">
                <i class="bi bi-arrow-repeat"></i>
            </button>
        </div>
        <div class="card-body">
            <p class="text-muted small">
                ${t('Safety data attached to inventory items. Deleting a row removes the SDS info from that item.')}
            </p>
            <div id="sds-table-error" class="alert alert-danger d-none"></div>
            <div id="sds-table-empty" class="text-center text-muted py-4 d-none">
                ${t("No safety data sheets yet. Attach one from an item's edit panel.")}
            </div>
            <div class="table-responsive">
                <table class="table table-sm align-middle">
                    <thead>
                        <tr>
                            <th>${t('Item')}</th>
                            <th>${t('Chemical')}</th>
                            <th>CAS</th>
                            <th>${t('Signal')}</th>
                            <th>${t('Hazards')}</th>
                            <th>${t('Source')}</th>
                            <th class="text-end">${t('Fetched')}</th>
                            <th></th>
                        </tr>
                    </thead>
                    <tbody id="sds-table-tbody"></tbody>
                </table>
            </div>
        </div>
    </div>`;
}
