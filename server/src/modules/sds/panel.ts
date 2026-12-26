// The hand-written part of the module's screen in the settings: what PubChem gets, the table of all sheets,
// filled by js/settings-sds.js from /api/sds, and the card that deletes the saved lookups.
import { html, type Html } from '../../pages/html.ts';
import { listSheet } from '../../pages/sheet.ts';
import { FROM_LG, FROM_SM, NUMBER, tableToFill } from '../../pages/table.ts';
import { savedLookupsCard } from '../lookup/panel.ts';
import type { View } from '../settings/types.ts';

export function sdsPanel(v: View): Html {
    const { t } = v.ctx.texts;
    return html`
    <p class="il-set-say">
        ${t('PubChem gets the chemical name that is looked up. While it is off, the server never contacts it; the sheets already stored stay.')}
    </p>${listSheet(t('Safety Data Sheets — Metadata'), html`
        <p class="il-set-say il-set-in">${t('Safety data attached to inventory items. Deleting a row removes the SDS info from that item.')}</p>
        <div id="sds-table-error" class="alert alert-danger d-none" role="alert"></div>
        <div id="sds-table-empty" class="il-inv-none d-none">${t("No safety data sheets yet. Attach one from an item's edit panel.")}</div>
        <div class="table-responsive">${tableToFill([[t('Item')], [t('Chemical')], ['CAS', FROM_SM], [t('Signal'), FROM_SM], [t('Hazards')], [t('Source'), FROM_LG],
        [t('Fetched'), `${NUMBER} ${FROM_LG}`], ['']], 'sds-table-tbody', '', false)}
        </div>`, html`<button type="button" class="btn il-btn il-btn-quiet il-btn-sq" onclick="loadSdsTable()" title="${t('Reload list')}"><i class="bi bi-arrow-repeat" aria-hidden="true"></i></button>`)}${savedLookupsCard(v, 'sds')}`;
}
